"""
Write AI findings back into the study as images a radiologist can look at.

For every analysed source series two new series are stored in Orthanc:

1. **AI Findings (DICOM SEG)** — standard DICOM Segmentation.  OHIF shows each
   finding as a named, coloured region on the original images and lets the
   user switch each one on/off (findings vs original on the same image).
2. **AI Findings Overlay (colour)** — Secondary Capture copies of the slices
   that contain findings, with the coloured regions, outlines, labels and a
   legend burned in.  Each instance references its original slice, so the app
   can show original and overlay side by side.

Masks come from each model's own grid and are resampled (nearest neighbour,
in patient coordinates) onto the original DICOM slices, so overlays line up
with the images the radiologist reads.
"""

from __future__ import annotations

import io
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import structlog

log = structlog.get_logger()

SOFTWARE = "MNH AI Router 2.1 (MONAI)"


# ── Segment definitions ──────────────────────────────────────────────────────


@dataclass
class Segment:
    """One coloured finding/structure in a model's grid (RAS affine, mm)."""

    name: str  # shown in legend / OHIF segment list
    color: tuple[int, int, int]  # sRGB
    mask: np.ndarray  # bool (X, Y, Z) in the model grid
    affine: np.ndarray  # 4×4 RAS voxel→mm
    category: str  # "lesion" | "organ"
    snomed: tuple[str, str]  # (code, meaning) for SegmentedPropertyType
    model: str
    model_version: str
    region_index: int | None = None  # index into the job's region list (set later)
    is_lesion: bool = True


@dataclass
class SeriesOverlay:
    """All segments to draw on one source series, plus how to window it."""

    series_id: str  # Orthanc series ID of the source series
    window: tuple[float, float] | None  # (centre, width); None → percentile window (MR)
    segments: list[Segment] = field(default_factory=list)


# Colours chosen to stay distinct on grey-scale images
COLORS = {
    "enhancing": (229, 57, 53),  # red
    "core": (255, 152, 0),  # orange
    "oedema": (255, 235, 59),  # yellow
    "nodule": (0, 229, 255),  # cyan
    "pancreatic_lesion": (224, 64, 251),  # magenta
    "pancreas": (102, 187, 106),  # green
    "liver": (161, 136, 127),
    "spleen": (126, 87, 194),
    "kidney right": (66, 165, 245),
    "kidney left": (30, 136, 229),
    "gallbladder": (38, 166, 154),
    "stomach": (255, 183, 77),
    "adrenal gland right": (240, 98, 146),
    "adrenal gland left": (236, 64, 122),
    "urinary bladder": (77, 208, 225),
    "heart": (239, 83, 80),
    "aorta": (244, 67, 54),
}

SNOMED = {
    "enhancing": ("108369006", "Neoplasm"),
    "core": ("6574001", "Necrosis"),
    "oedema": ("79654002", "Edema"),
    "nodule": ("27925004", "Nodule"),
    "pancreatic_lesion": ("108369006", "Neoplasm"),
    "pancreas": ("15776009", "Pancreas"),
    "liver": ("10200004", "Liver"),
    "spleen": ("78961009", "Spleen"),
    "kidney right": ("64033007", "Kidney"),
    "kidney left": ("64033007", "Kidney"),
    "gallbladder": ("28231008", "Gallbladder"),
    "stomach": ("69695003", "Stomach"),
    "adrenal gland right": ("23451007", "Adrenal gland"),
    "adrenal gland left": ("23451007", "Adrenal gland"),
    "urinary bladder": ("89837001", "Urinary bladder"),
    "heart": ("80891009", "Heart"),
    "aorta": ("15825003", "Aorta"),
}

CT_WINDOWS = {"lung": (-600.0, 1500.0), "soft": (40.0, 400.0)}


def hex_color(rgb: tuple[int, int, int]) -> str:
    return "#{:02x}{:02x}{:02x}".format(*rgb)


# ── Model grid → original DICOM slices ──────────────────────────────────────


def _read_source(dicom_dir: Path):
    """(sitk image, ordered file paths) exactly as dicom_loader assembled them."""
    import SimpleITK as sitk

    reader = sitk.ImageSeriesReader()
    uids = reader.GetGDCMSeriesIDs(str(dicom_dir)) or []
    files = max((reader.GetGDCMSeriesFileNames(str(dicom_dir), u) for u in uids), key=len)
    reader.SetFileNames(files)
    return reader.Execute(), list(files)


def resample_to_source(mask: np.ndarray, affine: np.ndarray, source) -> np.ndarray:
    """Nearest-neighbour resample of a RAS-grid mask onto the source image → (slices, rows, cols)."""
    import SimpleITK as sitk

    ras_to_lps = np.diag([-1.0, -1.0, 1.0])
    m = ras_to_lps @ np.asarray(affine, dtype=float)[:3, :3]
    spacing = np.linalg.norm(m, axis=0)
    direction = m / spacing
    origin = ras_to_lps @ np.asarray(affine, dtype=float)[:3, 3]

    img = sitk.GetImageFromArray(np.ascontiguousarray(mask.astype(np.uint8).transpose(2, 1, 0)))
    img.SetSpacing([float(s) for s in spacing])
    img.SetDirection([float(v) for v in direction.flatten()])
    img.SetOrigin([float(v) for v in origin])
    out = sitk.Resample(img, source, sitk.Transform(), sitk.sitkNearestNeighbor, 0, sitk.sitkUInt8)
    return sitk.GetArrayFromImage(out).astype(bool)  # (z, y, x) = (slice, row, col)


# ── DICOM SEG ────────────────────────────────────────────────────────────────


def build_seg(datasets: list, masks: list[np.ndarray], segments: list[Segment]):
    import highdicom as hd
    from pydicom.sr.codedict import codes
    from pydicom.uid import ExplicitVRLittleEndian

    descriptions = []
    for n, seg in enumerate(segments, start=1):
        code, meaning = seg.snomed
        descriptions.append(
            hd.seg.SegmentDescription(
                segment_number=n,
                segment_label=seg.name[:64],
                segmented_property_category=(
                    codes.SCT.MorphologicallyAbnormalStructure if seg.is_lesion else codes.SCT.Organ
                ),
                segmented_property_type=hd.sr.CodedConcept(code, "SCT", meaning),
                algorithm_type=hd.seg.SegmentAlgorithmTypeValues.AUTOMATIC,
                algorithm_identification=hd.AlgorithmIdentificationSequence(
                    name=seg.model,
                    version=seg.model_version,
                    family=codes.cid7162.ArtificialIntelligence,
                ),
                display_color=hd.color.CIELabColor.from_rgb(*seg.color),
            )
        )
    pixel_array = np.stack(masks, axis=-1).astype(np.uint8)  # (frames, rows, cols, segments)
    first = datasets[0]
    return hd.seg.Segmentation(
        source_images=datasets,
        pixel_array=pixel_array,
        segmentation_type=hd.seg.SegmentationTypeValues.BINARY,
        segment_descriptions=descriptions,
        series_instance_uid=hd.UID(),
        series_number=int(getattr(first, "SeriesNumber", 0) or 0) + 9000,
        sop_instance_uid=hd.UID(),
        instance_number=1,
        manufacturer="MNH Mloganzila",
        manufacturer_model_name="AI Router",
        software_versions=SOFTWARE,
        device_serial_number="MNH-AI-001",
        content_label="AI_FINDINGS",
        content_description="AI findings — advisory, radiologist confirmation required",
        series_description="AI Findings (segmentation)",
        transfer_syntax_uid=ExplicitVRLittleEndian,
        omit_empty_frames=True,
    )


# ── Colour overlay (Secondary Capture) ───────────────────────────────────────


def _window(
    pixels: np.ndarray, window: tuple[float, float] | None, volume: np.ndarray
) -> np.ndarray:
    if window is None:
        lo, hi = np.percentile(volume[volume > 0] if (volume > 0).any() else volume, [1, 99.5])
    else:
        c, w = window
        lo, hi = c - w / 2, c + w / 2
    return (np.clip((pixels - lo) / max(hi - lo, 1e-6), 0, 1) * 255).astype(np.uint8)


def _boundary(mask: np.ndarray) -> np.ndarray:
    from scipy import ndimage

    return mask & ~ndimage.binary_erosion(mask, iterations=1)


def render_slice(
    gray: np.ndarray, masks: list[np.ndarray], segments: list[Segment], title: str
) -> np.ndarray:
    """RGB uint8: grey image + translucent colour fill + solid outline + labels + legend."""
    from PIL import Image, ImageDraw, ImageFont

    rgb = np.repeat(gray[..., None], 3, axis=-1).astype(np.float32)
    present = []
    # organs first, lesions on top
    for i in sorted(range(len(segments)), key=lambda k: segments[k].is_lesion):
        m = masks[i]
        if not m.any():
            continue
        present.append(i)
        col = np.array(segments[i].color, dtype=np.float32)
        alpha = 0.45 if segments[i].is_lesion else 0.30
        rgb[m] = rgb[m] * (1 - alpha) + col * alpha
        rgb[_boundary(m)] = col

    img = Image.fromarray(rgb.clip(0, 255).astype(np.uint8))
    draw = ImageDraw.Draw(img)
    h, w = gray.shape
    size = max(10, int(min(h, w) / 40))
    try:
        font = ImageFont.truetype("DejaVuSans-Bold.ttf", size)
    except OSError:
        # Slim images ship no system fonts; Pillow ≥ 10.1 has a built-in scalable font
        font = ImageFont.load_default(size=size)

    def text(xy, s, fill):
        x, y = xy
        draw.text((x + 1, y + 1), s, fill=(0, 0, 0), font=font)
        draw.text((x, y), s, fill=fill, font=font)

    # label beside each lesion, on whichever side has room; never cut off at the edge
    for i in present:
        if not segments[i].is_lesion:
            continue
        ys, xs = np.nonzero(masks[i])
        label = segments[i].name
        tw = draw.textlength(label, font=font)
        right = xs.max() + 6
        x = right if right + tw <= w - 4 else max(xs.min() - 6 - tw, 4)
        y = min(max(ys.min() - size - 2, 4), h - size - 4)
        text((int(x), int(y)), label, segments[i].color)

    # title + colour key in the bottom-left corner (top edge stays clear for viewer captions)
    rows = [(None, title, (255, 255, 255))] + [
        (segments[i].color, segments[i].name, (255, 255, 255)) for i in present
    ]
    y = h - 6 - len(rows) * (size + 3)
    for colour, label, fill in rows:
        x = 6
        if colour is not None:
            draw.rectangle([x, y + 2, x + size - 2, y + size], fill=colour)
            x += size + 6
        text((x, y), label, fill)
        y += size + 3
    return np.asarray(img)


def build_overlay_instances(
    datasets: list,
    volume: np.ndarray,
    masks: list[np.ndarray],
    segments: list[Segment],
    window: tuple[float, float] | None,
    max_slices: int = 200,
) -> list:
    """Secondary Capture RGB instances for slices that contain any finding."""
    import pydicom
    from pydicom.dataset import FileDataset, FileMetaDataset
    from pydicom.uid import ExplicitVRLittleEndian, generate_uid

    union = np.zeros(volume.shape, dtype=bool)
    for m in masks:
        union |= m
    lesion_union = np.zeros(volume.shape, dtype=bool)
    for m, s in zip(masks, segments, strict=False):
        if s.is_lesion:
            lesion_union |= m
    slices = [k for k in range(volume.shape[0]) if union[k].any()]
    if len(slices) > max_slices:  # keep every lesion slice, thin out organ-only slices
        lesion_slices = [k for k in slices if lesion_union[k].any()]
        other = [k for k in slices if k not in set(lesion_slices)]
        step = max(1, len(other) // max(1, max_slices - len(lesion_slices)))
        slices = sorted(set(lesion_slices) | set(other[::step]))

    series_uid = generate_uid()
    out = []
    for n, k in enumerate(slices, start=1):
        src = datasets[k]
        gray = _window(volume[k], window, volume)
        rgb = render_slice(
            gray,
            [m[k] for m in masks],
            segments,
            f"AI FINDINGS - advisory  |  slice {k + 1}/{volume.shape[0]}",
        )
        meta = FileMetaDataset()
        meta.MediaStorageSOPClassUID = "1.2.840.10008.5.1.4.1.1.7"  # Secondary Capture
        meta.MediaStorageSOPInstanceUID = generate_uid()
        meta.TransferSyntaxUID = ExplicitVRLittleEndian
        ds = FileDataset(None, {}, file_meta=meta, preamble=b"\0" * 128)
        for tag in (
            "PatientName",
            "PatientID",
            "PatientBirthDate",
            "PatientSex",
            "StudyInstanceUID",
            "StudyDate",
            "StudyTime",
            "StudyID",
            "AccessionNumber",
            "StudyDescription",
            "ReferringPhysicianName",
            "FrameOfReferenceUID",
            "ImagePositionPatient",
            "ImageOrientationPatient",
            "PixelSpacing",
            "SliceThickness",
        ):
            if tag in src:
                setattr(ds, tag, getattr(src, tag))
        ds.SOPClassUID = meta.MediaStorageSOPClassUID
        ds.SOPInstanceUID = meta.MediaStorageSOPInstanceUID
        ds.SeriesInstanceUID = series_uid
        ds.SeriesNumber = int(getattr(src, "SeriesNumber", 0) or 0) + 9100
        ds.SeriesDescription = "AI Findings Overlay (colour)"
        ds.Modality = "OT"
        ds.ConversionType = "WSD"
        ds.InstanceNumber = n
        ds.ImageType = ["DERIVED", "SECONDARY", "AI_OVERLAY"]
        ds.BurnedInAnnotation = "YES"
        ds.Manufacturer = "MNH Mloganzila"
        ds.SoftwareVersions = SOFTWARE
        on_slice = [str(i + 1) for i, m in enumerate(masks) if m[k].any()]
        # Parsed by the app's side-by-side page: slice, segments shown, source image
        ds.ImageComments = (
            f"AI overlay of slice {k + 1}; segments {','.join(on_slice)}; "
            f"source SOP {src.SOPInstanceUID}"
        )
        ref = pydicom.Dataset()
        ref.ReferencedSOPClassUID = src.SOPClassUID
        ref.ReferencedSOPInstanceUID = src.SOPInstanceUID
        ds.SourceImageSequence = [ref]
        ds.Rows, ds.Columns = rgb.shape[:2]
        ds.SamplesPerPixel, ds.PhotometricInterpretation, ds.PlanarConfiguration = 3, "RGB", 0
        ds.BitsAllocated, ds.BitsStored, ds.HighBit, ds.PixelRepresentation = 8, 8, 7, 0
        ds.PixelData = np.ascontiguousarray(rgb).tobytes()
        out.append(ds)
    return out


# ── Orchestration ────────────────────────────────────────────────────────────


def _to_bytes(ds) -> bytes:
    buf = io.BytesIO()
    ds.save_as(buf, enforce_file_format=True)
    return buf.getvalue()


def build_series_outputs(dicom_dir: Path, overlay: SeriesOverlay) -> tuple[list[bytes], dict]:
    """Build SEG + colour overlay for one source series.  Returns (dicom blobs, info)."""
    import pydicom
    import SimpleITK as sitk

    source, files = _read_source(dicom_dir)
    datasets = [pydicom.dcmread(f) for f in files]
    volume = sitk.GetArrayFromImage(source).astype(np.float32)  # (slices, rows, cols)

    segs, masks = [], []
    for s in overlay.segments:
        m = resample_to_source(s.mask, s.affine, source)
        if m.any():
            segs.append(s)
            masks.append(m)
    if not segs:
        return [], {}

    seg = build_seg(datasets, masks, segs)
    sc = build_overlay_instances(datasets, volume, masks, segs, overlay.window)
    info = {
        "seg_series_uid": str(seg.SeriesInstanceUID),
        "overlay_series_uid": str(sc[0].SeriesInstanceUID) if sc else None,
        "source_series_uid": str(datasets[0].SeriesInstanceUID),
        "segments": [
            {
                "segment_number": n,
                "name": s.name,
                "color": hex_color(s.color),
                "region_index": s.region_index,
                "is_lesion": s.is_lesion,
            }
            for n, s in enumerate(segs, start=1)
        ],
    }
    log.info("overlay_built", series=overlay.series_id, segments=len(segs), overlay_slices=len(sc))
    return [_to_bytes(seg)] + [_to_bytes(d) for d in sc], info


async def upload(blobs: list[bytes]) -> None:
    """Store instances in Orthanc (internal REST; the study gains the two AI series)."""
    from app.pipelines.dicom_loader import _client

    async with _client() as client:
        for b in blobs:
            r = await client.post(
                "/instances", content=b, headers={"Content-Type": "application/dicom"}
            )
            r.raise_for_status()
