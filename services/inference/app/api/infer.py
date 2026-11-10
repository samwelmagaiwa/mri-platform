"""
POST /infer   — submit an inference job
GET  /jobs/{job_id} — poll job status and retrieve results

This is the internal API consumed by the Spring Boot API only.
It is never exposed through Nginx.
"""

import uuid
from datetime import datetime, timezone
from enum import Enum
from typing import Any

import structlog
from fastapi import APIRouter, BackgroundTasks, HTTPException
from pydantic import BaseModel, Field

log = structlog.get_logger()

router = APIRouter()

# In-memory job store — replace with Redis or PostgreSQL for production
_jobs: dict[str, dict[str, Any]] = {}


class JobStatus(str, Enum):
    QUEUED = "QUEUED"
    RUNNING = "RUNNING"
    DONE = "DONE"
    FAILED_RETRYABLE = "FAILED_RETRYABLE"
    FAILED = "FAILED"


class InferRequest(BaseModel):
    orthanc_study_id: str = Field(..., description="Orthanc internal study ID")
    model_name: str = Field(..., description="Model name (must be APPROVED in model_versions table)")
    model_version: str = Field(..., description="Exact model version string")
    job_id: str = Field(default_factory=lambda: str(uuid.uuid4()))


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
    job = {
        "job_id": request.job_id,
        "status": JobStatus.QUEUED,
        "model_name": request.model_name,
        "model_version": request.model_version,
        "orthanc_study_id": request.orthanc_study_id,
        "requested_at": datetime.now(timezone.utc).isoformat(),
        "completed_at": None,
        "suggested_regions": [],
        "error_message": None,
    }
    _jobs[request.job_id] = job
    background_tasks.add_task(_run_inference, request.job_id)

    log.info("inference_job_queued", job_id=request.job_id, model=request.model_name)
    return JobResult(**job)


@router.get("/jobs/{job_id}", response_model=JobResult)
async def get_job(job_id: str) -> JobResult:
    job = _jobs.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail=f"Job {job_id} not found")
    return JobResult(**job)


async def _run_inference(job_id: str) -> None:
    """Background task: runs the MONAI pipeline and updates job state."""
    job = _jobs[job_id]
    job["status"] = JobStatus.RUNNING
    log.info("inference_job_running", job_id=job_id)

    try:
        from app.pipelines.segmentation import run_segmentation
        regions = await run_segmentation(
            orthanc_study_id=job["orthanc_study_id"],
            model_name=job["model_name"],
            model_version=job["model_version"],
        )
        job["suggested_regions"] = [r.model_dump() for r in regions]
        job["status"] = JobStatus.DONE
        job["completed_at"] = datetime.now(timezone.utc).isoformat()
        log.info("inference_job_done", job_id=job_id, region_count=len(regions))

    except Exception as exc:
        job["status"] = JobStatus.FAILED_RETRYABLE
        job["error_message"] = str(exc)
        job["completed_at"] = datetime.now(timezone.utc).isoformat()
        log.error("inference_job_failed", job_id=job_id, error=str(exc))
