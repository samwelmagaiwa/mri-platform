"""
POST /infer   — submit an inference job
GET  /jobs/{job_id} — poll job status and retrieve results

This is the internal API consumed by the Spring Boot API only.
It is never exposed through Nginx.
"""

import asyncio
import uuid
from datetime import UTC, datetime
from enum import Enum
from typing import Any

import structlog
from fastapi import APIRouter, BackgroundTasks, HTTPException
from pydantic import BaseModel, Field

log = structlog.get_logger()

router = APIRouter()

# In-memory job store — replace with Redis or PostgreSQL for production.
# Jobs are lost on restart; the API treats a 404 on poll as "lost" and resubmits.
_jobs: dict[str, dict[str, Any]] = {}

# Each analysis loads multi-GB models and uses every CPU core, so running two at
# once risks running out of memory and makes both slower. Extra jobs wait QUEUED.
_run_slots: asyncio.Semaphore | None = None


def _slots() -> asyncio.Semaphore:
    global _run_slots
    if _run_slots is None:
        from app.core.config import settings

        _run_slots = asyncio.Semaphore(max(1, settings.max_concurrent_jobs))
    return _run_slots


# Not StrEnum (UP042): that would change what str() and f-strings give for these values.
class JobStatus(str, Enum):  # noqa: UP042
    QUEUED = "QUEUED"
    RUNNING = "RUNNING"
    DONE = "DONE"
    FAILED_RETRYABLE = "FAILED_RETRYABLE"
    FAILED = "FAILED"


class InferRequest(BaseModel):
    orthanc_study_id: str = Field(..., description="Orthanc internal study ID")
    model_name: str = Field(
        ..., description="Model name (must be APPROVED in model_versions table)"
    )
    model_version: str = Field(..., description="Exact model version string")
    job_id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    models: list[str] | None = Field(
        default=None,
        description="AI function ids to run (see GET /functions); omit to run every model that fits",
    )


class PlanRequest(BaseModel):
    orthanc_study_id: str


class FunctionInfo(BaseModel):
    id: str
    name: str
    description: str
    modality: str
    region: str
    typical_minutes: str
    installed: bool
    applicable: bool | None = None


class PlanResult(BaseModel):
    orthanc_study_id: str
    modality: str | None
    regions: list[str]
    functions: list[FunctionInfo]
    reason: str | None = None  # why nothing applies (e.g. CT head)


class SuggestedRegion(BaseModel):
    label: str
    confidence: float
    geometry: dict[str, Any]  # GeoJSON-compatible polygon or bounding box


class JobResult(BaseModel):
    job_id: str
    status: JobStatus
    model_name: str
    model_version: str
    orthanc_study_id: str
    requested_at: str
    completed_at: str | None = None
    suggested_regions: list[SuggestedRegion] = []
    error_message: str | None = None


@router.post("/infer", response_model=JobResult, status_code=202)
async def submit_inference(request: InferRequest, background_tasks: BackgroundTasks) -> JobResult:
    existing = _jobs.get(request.job_id)
    if existing and existing["status"] in (JobStatus.QUEUED, JobStatus.RUNNING):
        # The API retries with the same job id; never start a second copy of a live job.
        log.info("inference_job_already_active", job_id=request.job_id, status=existing["status"])
        return JobResult(**existing)

    job = {
        "job_id": request.job_id,
        "status": JobStatus.QUEUED,
        "model_name": request.model_name,
        "model_version": request.model_version,
        "orthanc_study_id": request.orthanc_study_id,
        "requested_at": datetime.now(UTC).isoformat(),
        "completed_at": None,
        "suggested_regions": [],
        "error_message": None,
        "models": request.models,
    }
    _jobs[request.job_id] = job
    background_tasks.add_task(_run_inference, request.job_id)

    log.info("inference_job_queued", job_id=request.job_id, model=request.model_name)
    return JobResult(**job)


def _function_infos(applicable: set[str] | None) -> list[FunctionInfo]:
    from app.pipelines import bundles
    from app.pipelines.routing import FUNCTIONS

    return [
        FunctionInfo(
            id=f.id,
            name=f.name,
            description=f.description,
            modality=f.modality,
            region=f.region,
            typical_minutes=f.typical_minutes,
            installed=bundles.available(f.bundle),
            applicable=None if applicable is None else f.bundle in applicable,
        )
        for f in FUNCTIONS
    ]


@router.get("/functions", response_model=list[FunctionInfo])
async def list_functions() -> list[FunctionInfo]:
    """Every AI model, named by its clinical function."""
    return _function_infos(None)


@router.post("/plan", response_model=PlanResult)
async def plan(request: PlanRequest) -> PlanResult:
    """Which AI models fit this study (used to build the "Run AI" choice list)."""
    from app.pipelines.dicom_loader import list_series
    from app.pipelines.routing import applicable_functions

    series = await list_series(request.orthanc_study_id)
    p, reason = applicable_functions(series)
    return PlanResult(
        orthanc_study_id=request.orthanc_study_id,
        modality=p.modality if p else None,
        regions=p.regions if p else [],
        functions=_function_infos(set(p.tasks) if p else set()),
        reason=reason,
    )


@router.get("/jobs/{job_id}", response_model=JobResult)
async def get_job(job_id: str) -> JobResult:
    job = _jobs.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail=f"Job {job_id} not found")
    return JobResult(**job)


async def _run_inference(job_id: str) -> None:
    """Background task: waits for a run slot, runs the MONAI pipeline, updates job state."""
    async with _slots():
        await _run_inference_now(job_id)


async def _run_inference_now(job_id: str) -> None:
    job = _jobs[job_id]
    job["status"] = JobStatus.RUNNING
    log.info("inference_job_running", job_id=job_id)

    from app.pipelines.routing import UnsupportedStudyError

    try:
        from app.pipelines.segmentation import run_segmentation

        regions = await run_segmentation(
            orthanc_study_id=job["orthanc_study_id"],
            model_name=job["model_name"],
            model_version=job["model_version"],
            selected=job.get("models"),
        )
        job["suggested_regions"] = [r.model_dump() for r in regions]
        job["status"] = JobStatus.DONE
        job["completed_at"] = datetime.now(UTC).isoformat()
        log.info("inference_job_done", job_id=job_id, region_count=len(regions))

    except UnsupportedStudyError as exc:
        # No model applies (e.g. CT head, knee MRI): retrying cannot help.
        job["status"] = JobStatus.FAILED
        job["error_message"] = f"Not analysed: {exc}"
        job["completed_at"] = datetime.now(UTC).isoformat()
        log.info("inference_job_unsupported", job_id=job_id, reason=str(exc))

    except Exception as exc:
        job["status"] = JobStatus.FAILED_RETRYABLE
        job["error_message"] = str(exc)
        job["completed_at"] = datetime.now(UTC).isoformat()
        log.error("inference_job_failed", job_id=job_id, error=str(exc))
