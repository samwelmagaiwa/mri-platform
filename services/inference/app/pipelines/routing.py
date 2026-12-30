"""
Decide which AI pipelines may run on a study, and which series each one uses.

The Spring Boot API always submits the single APPROVED model-registry entry, so
the choice of clinical model is made here, from the study's own DICOM tags:

    MR  + head/brain             → brats_mri_segmentation  (brain tumour)
    CT  + chest/thorax/lung      → lung_nodule_ct_detection (pulmonary nodules)
    CT  + abdomen/pelvis         → pancreas_ct_dints_segmentation (pancreas lesion)
                                   + wholeBody_ct_segmentation (organ volumes)
    anything else                → UnsupportedStudyError (job FAILED with reason)

Every model is advisory only (FR-034).
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from app.pipelines.dicom_loader import SeriesInfo

BRAIN_MR = "brats_mri_segmentation"
LUNG_NODULE = "lung_nodule_ct_detection"
PANCREAS = "pancreas_ct_dints_segmentation"
WHOLEBODY = "wholeBody_ct_segmentation"

ALL_BUNDLES = (BRAIN_MR, LUNG_NODULE, PANCREAS, WHOLEBODY)


@dataclass(frozen=True)
class AiFunction:
    """A model as users see it: named by the clinical job it performs."""

    id: str  # stable id used by the API / UI
    name: str
    description: str
    bundle: str
    modality: str
    region: str
    typical_minutes: str


FUNCTIONS: tuple[AiFunction, ...] = (
    AiFunction(
        "brain-tumour-segmentation",
        "Brain Tumour Segmentation",
        "Outlines brain tumours on MRI: enhancing tumour, necrotic core and oedema, with volumes.",
        BRAIN_MR,
        "MR",
        "brain",
        "2–5",
    ),
    AiFunction(
        "lung-nodule-detection",
        "Lung Nodule Detection",
        "Finds pulmonary nodules on chest CT with size, location and probability.",
        LUNG_NODULE,
        "CT",
        "chest",
        "2–5",
    ),
    AiFunction(
        "pancreatic-lesion-detection",
        "Pancreatic Lesion Detection",
        "Outlines the pancreas and suspected pancreatic tumours on abdominal CT.",
        PANCREAS,
        "CT",
        "abdomen",
        "5–10",
    ),
    AiFunction(
        "abdominal-organ-volumetry",
        "Abdominal Organ Volumetry",
        "Measures liver, spleen, kidney and other organ volumes on abdominal CT.",
        WHOLEBODY,
        "CT",
        "abdomen",
        "3–8",
    ),
)
FUNCTION_BY_ID = {f.id: f for f in FUNCTIONS}
FUNCTION_BY_BUNDLE = {f.bundle: f for f in FUNCTIONS}


class UnsupportedStudyError(Exception):
    """The study cannot be analysed by any installed model (not retryable)."""


# Word-boundary keyword sets (upper-case; matched against all text tags)
_BRAIN = ("BRAIN", "HEAD", "CEREBR", "CRANI", "SKULL", "NEURO", "PITUIT", "IAM", "ORBIT")
_CHEST = ("CHEST", "THORAX", "THORAC", "LUNG", "PULMON", "CTPA", "HRCT", "TORSO")
_ABDOMEN = (
    "ABD",
    "ABDOMEN",
    "ABDOMINAL",
    "PELVIS",
    "PELVIC",
    "PANCREA",
    "LIVER",
    "HEPAT",
    "KUB",
    "UROGRAM",
    "RENAL",
    "KIDNEY",
    "TORSO",
)
_WHOLEBODY = ("WHOLE BODY", "WHOLEBODY", "TRAUMA", "CAP", "TAP", "C/A/P", "CH/ABD")
# Body-part tag values (DICOM CID 4031 style)
_BP_BRAIN = {"HEAD", "BRAIN", "SKULL"}
_BP_CHEST = {"CHEST", "THORAX", "LUNG"}
_BP_ABDOMEN = {
    "ABDOMEN",
    "PELVIS",
    "ABDOMENPELVIS",
    "ABDOMEN_PELVIS",
    "KIDNEY",
    "LIVER",
    "PANCREAS",
}
_BP_WHOLEBODY = {"WHOLEBODY", "WHOLE BODY", "CHEST_ABDOMEN_PELVIS", "CHESTABDOMENPELVIS", "TORSO"}


# Short tokens that must be whole words ("CAP" must not match "CAPSULE")
_WHOLE_WORD = {"CAP", "TAP", "KUB", "IAM", "GD", "CE", "SWI", "TOF", "MRS", "YB", "ABD"}


def _has(text: str, words: tuple[str, ...]) -> bool:
    """Prefix match at a word start (e.g. "PANCREA" hits "PANCREAS"); short tokens are whole-word."""
    for w in words:
        tail = r"(?![A-Z])" if w.strip() in _WHOLE_WORD else ""
        if re.search(rf"(?<![A-Z]){re.escape(w.strip())}{tail}", text):
            return True
    return False


@dataclass
class Plan:
    """Which bundles run and on which series."""

    modality: str
    regions: list[str] = field(default_factory=list)  # e.g. ["chest", "abdomen"]
    tasks: dict[str, list[SeriesInfo]] = field(default_factory=dict)  # bundle → series

    def describe(self) -> str:
        return ", ".join(f"{b} on {len(s)} series" for b, s in self.tasks.items())


def _regions_from(text: str, parts: set[str]) -> set[str]:
    regions: set[str] = set()
    if parts & _BP_WHOLEBODY or _has(text, _WHOLEBODY):
        regions |= {"chest", "abdomen"}
    if parts & _BP_BRAIN or _has(text, _BRAIN):
        regions.add("brain")
    if parts & _BP_CHEST or _has(text, _CHEST):
        regions.add("chest")
    if parts & _BP_ABDOMEN or _has(text, _ABDOMEN):
        regions.add("abdomen")
    return regions


def _body_regions(series: list[SeriesInfo]) -> set[str]:
    """
    Body region(s) covered by the study.  The study description and Body Part
    Examined decide; series names are only a fallback, because reconstruction
    names mislead (an abdominal CT often has a "Lung" series for the lung bases).
    """
    parts = {s.body_part.upper().replace(" ", "").replace("-", "_") for s in series if s.body_part}
    study_text = " ".join({s.study_description.upper() for s in series})
    regions = _regions_from(study_text, parts)
    if not regions:
        regions = _regions_from(" ".join(s.series_description.upper() for s in series), set())
    return regions


# ── MRI: map series to the four BraTS input sequences ───────────────────────


def classify_mr_sequence(s: SeriesInfo) -> str | None:
    """Return 'FLAIR' | 'T1C' | 'T1' | 'T2' | None for one MR series."""
    t = s.text
    if _has(
        t,
        (
            "DWI",
            "ADC",
            "DIFFUS",
            "TRACE",
            "PERF",
            "DSC",
            "SWI",
            "SWAN",
            "MRA",
            "TOF",
            "ANGIO",
            "SPECT",
            "MRS",
            "FIESTA",
            "CISS",
        ),
    ):
        return None
    if "FLAIR" in t:
        return "FLAIR"
    contrast = bool(s.contrast_agent.strip()) or _has(
        t, ("POST", "GAD", "GD", "+C", "C+", "CONTRAST", "CE ", "T1CE", "T1C", "ENHANC", "MPRAGE+")
    )
    if _has(t, ("T1", "MPRAGE", "SPGR", "BRAVO", "TFE", "FSPGR", "VIBE")):
        return "T1C" if contrast else "T1"
    if _has(t, ("T2", "TSE", "FSE")):
        return "T2"
    return None


def _is_platform_output(s: SeriesInfo) -> bool:
    """Series this service wrote back to Orthanc (DICOM SEG / colour overlays) are never inputs."""
    return s.series_description.upper().startswith("AI FINDINGS")


def _volumetric(series: list[SeriesInfo], modality: str) -> list[SeriesInfo]:
    return [
        s
        for s in series
        if s.modality == modality and not s.is_localizer and not _is_platform_output(s)
    ]


def _pick_mr_channels(candidates: list[SeriesInfo]) -> dict[str, SeriesInfo]:
    """Best series for each sequence: prefer axial, then most slices."""
    best: dict[str, SeriesInfo] = {}
    for s in candidates:
        seq = classify_mr_sequence(s)
        if not seq:
            continue
        cur = best.get(seq)
        key = (s.is_axial, s.num_instances)
        if cur is None or key > (cur.is_axial, cur.num_instances):
            best[seq] = s
    return best


_LUNG_KERNEL = ("LUNG", "B60", "B70", "BONE", "SHARP", "YB", "FC5", "FC8", "I70")


def _z_coverage_mm(s: SeriesInfo) -> float:
    """Approximate cranio-caudal extent: slice count × slice thickness."""
    return s.num_instances * (s.slice_thickness or 5.0)


def _pick_ct(candidates: list[SeriesInfo], prefer_lung_kernel: bool) -> SeriesInfo:
    """Axial, thin-slice, many-slice series; lung or soft-tissue kernel as requested."""

    def score(s: SeriesInfo) -> tuple:
        lungish = _has(s.text, _LUNG_KERNEL)
        thin = -(s.slice_thickness or 5.0)
        kernel_ok = lungish if prefer_lung_kernel else not lungish
        return (s.is_axial, kernel_ok, thin, s.num_instances)

    return max(candidates, key=score)


def _pick_ct_abdomen(candidates: list[SeriesInfo]) -> SeriesInfo:
    """
    Soft-tissue axial series that covers the abdomen.

    Chest/abdomen/pelvis studies often include a thin reconstruction of the
    chest only (e.g. 0.625 mm, neck to diaphragm). Picking the thinnest series
    would leave the pancreas and most abdominal organs out of the volume, so
    coverage decides first: among series within 10 % of the longest z-extent,
    the thinnest (then most slices) wins.
    """
    pool = [s for s in candidates if s.is_axial and not _has(s.text, _LUNG_KERNEL)]
    pool = pool or [s for s in candidates if s.is_axial] or candidates
    longest = max(_z_coverage_mm(s) for s in pool)
    full = [s for s in pool if _z_coverage_mm(s) >= 0.9 * longest]
    return max(full, key=lambda s: (-(s.slice_thickness or 5.0), s.num_instances))


def plan_study(series: list[SeriesInfo], selected: list[str] | None = None) -> Plan:
    """
    Build the run plan or raise UnsupportedStudyError with a human-readable reason.
    ``selected``: AI function ids chosen by the user (None/empty = every applicable one).
    """
    plan = _plan_all(series)
    if not selected:
        return plan
    unknown = [s for s in selected if s not in FUNCTION_BY_ID]
    if unknown:
        raise UnsupportedStudyError(f"Unknown AI model(s): {', '.join(unknown)}.")
    wanted = {FUNCTION_BY_ID[s].bundle for s in selected}
    chosen = {b: ss for b, ss in plan.tasks.items() if b in wanted}
    if not chosen:
        names = ", ".join(FUNCTION_BY_ID[s].name for s in selected)
        fits = ", ".join(FUNCTION_BY_BUNDLE[b].name for b in plan.tasks) or "none"
        raise UnsupportedStudyError(
            f"{names} does not apply to this study. Models that fit it: {fits}."
        )
    plan.tasks = chosen
    return plan


def applicable_functions(series: list[SeriesInfo]) -> tuple[Plan | None, str | None]:
    """(plan, None) when at least one model fits the study, else (None, reason)."""
    try:
        return _plan_all(series), None
    except UnsupportedStudyError as exc:
        return None, str(exc)


def _plan_all(series: list[SeriesInfo]) -> Plan:
    if not series:
        raise UnsupportedStudyError("The study has no series.")

    modalities = {s.modality for s in series}
    regions = _body_regions(series)

    # ── MRI ──────────────────────────────────────────────────────────────
    mr = _volumetric(series, "MR")
    if mr and "MR" in modalities:
        if "brain" not in regions:
            raise UnsupportedStudyError(
                "MRI of a body region other than the brain — no approved AI model for it "
                f"(detected region: {', '.join(sorted(regions)) or 'unknown'})."
            )
        channels = _pick_mr_channels(mr)
        if not channels:
            raise UnsupportedStudyError(
                "Brain MRI without a T1, T1 post-contrast, T2 or FLAIR series — "
                "the brain-tumour model needs at least one of these sequences."
            )
        order = ["T1C", "T1", "T2", "FLAIR"]
        return Plan(
            modality="MR",
            regions=["brain"],
            tasks={BRAIN_MR: [channels[k] for k in order if k in channels]},
        )

    # ── CT ───────────────────────────────────────────────────────────────
    ct = _volumetric(series, "CT")
    if ct:
        if regions == {"brain"} or (regions and regions <= {"brain"}):
            raise UnsupportedStudyError(
                "CT of the head — no approved head-CT model is installed "
                "(available CT models cover the chest and abdomen)."
            )
        if not (regions & {"chest", "abdomen"}):
            raise UnsupportedStudyError(
                "Could not tell which body region this CT covers from its DICOM tags "
                "(Body Part Examined / study and series descriptions)."
            )
        plan = Plan(modality="CT", regions=sorted(regions & {"chest", "abdomen"}))
        if "chest" in regions:
            plan.tasks[LUNG_NODULE] = [_pick_ct(ct, prefer_lung_kernel=True)]
        if "abdomen" in regions:
            soft = _pick_ct_abdomen(ct)
            plan.tasks[PANCREAS] = [soft]
            plan.tasks[WHOLEBODY] = [soft]
        return plan

    found = ", ".join(sorted(m for m in modalities if m)) or "none"
    raise UnsupportedStudyError(
        f"No volumetric MR or CT series to analyse (modalities in study: {found})."
    )
