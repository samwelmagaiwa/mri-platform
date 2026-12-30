"""
Tests for routing, DICOM assembly, measurements and every model runner.

Model runners are exercised with the real bundle configs and network
architectures but *random* weights (TEST_BUNDLE_DIR), so these tests prove
the plumbing (preprocessing, inference, measurement, laterality) — not
clinical accuracy.  A stub network is used where a known output is needed.
"""

from __future__ import annotations

import numpy as np
import pytest
import torch

from app.core.config import settings
from app.pipelines import measure
from app.pipelines.dicom_loader import SeriesInfo, assemble_volume
from app.pipelines.routing import (
    BRAIN_MR,
    LUNG_NODULE,
    PANCREAS,
    WHOLEBODY,
    UnsupportedStudyError,
    classify_mr_sequence,
    plan_study,
)
from tests.synthetic import body_phantom, write_series


def S(
    desc="", modality="CT", body="", study="", n=120, orient="1\\0\\0\\0\\1\\0", **kw
) -> SeriesInfo:
    return SeriesInfo(
        orthanc_id=f"id-{desc or 'x'}-{n}",
        modality=modality,
        series_description=desc,
        study_description=study,
        body_part=body,
        num_instances=n,
        orientation=orient,
        **kw,
    )


# ── Routing ──────────────────────────────────────────────────────────────────


class TestRouting:
    def test_brain_mri_uses_all_four_sequences_in_brats_order(self):
        plan = plan_study(
            [
                S("AX FLAIR", "MR", "BRAIN", n=30),
                S("AX T2 TSE", "MR", n=30),
                S("AX T1 SE", "MR", n=30),
                S("AX T1 POST GAD", "MR", n=30),
                S("DWI b1000", "MR", n=30),
                S("3-plane loc", "MR", n=3),
            ]
        )
        assert plan.modality == "MR" and list(plan.tasks) == [BRAIN_MR]
        assert [classify_mr_sequence(s) for s in plan.tasks[BRAIN_MR]] == [
            "T1C",
            "T1",
            "T2",
            "FLAIR",
        ]

    def test_contrast_agent_tag_marks_t1_as_post_contrast(self):
        assert classify_mr_sequence(S("T1 MPRAGE", "MR", contrast_agent="Gadovist")) == "T1C"
        assert classify_mr_sequence(S("T1 MPRAGE", "MR")) == "T1"

    def test_chest_abdomen_pelvis_ct_runs_all_ct_models(self):
        plan = plan_study(
            [S("CT CHEST/ABD/PELVIC", study="CT CHEST/ABD/PELVIC", slice_thickness=1.0)]
        )
        assert set(plan.tasks) == {LUNG_NODULE, PANCREAS, WHOLEBODY}

    def test_chest_ct_picks_lung_kernel_for_nodules(self):
        plan = plan_study(
            [
                S("Body 3.0 B31f", body="CHEST", slice_thickness=3.0, kernel="B31f"),
                S("Lung 1.0 B70f", body="CHEST", slice_thickness=1.0, kernel="B70f"),
            ]
        )
        assert list(plan.tasks) == [LUNG_NODULE]
        assert plan.tasks[LUNG_NODULE][0].kernel == "B70f"

    def test_abdomen_ct_uses_soft_tissue_series(self):
        plan = plan_study(
            [
                S("Lung 1.0", body="ABDOMEN", slice_thickness=1.0, kernel="LUNG"),
                S("Abd 1.5 soft", body="ABDOMEN", slice_thickness=1.5, kernel="B30f"),
            ]
        )
        assert set(plan.tasks) == {PANCREAS, WHOLEBODY}
        assert plan.tasks[PANCREAS][0].kernel == "B30f"

    def test_abdomen_prefers_full_coverage_over_thin_chest_only_recon(self):
        # Real CAP layout: the 0.625 mm "SOFT" recon stops at the diaphragm (≈28 cm);
        # the 1.25 mm soft series covers chest, abdomen and pelvis (≈60 cm).
        study = "CT CHEST/ABD/PELVIC"
        series = [
            S("SOFT", study=study, n=449, slice_thickness=0.625),
            S("SOFT", study=study, n=477, slice_thickness=1.25),
            S("LUNGWINDOW", study=study, n=449, slice_thickness=0.625, kernel="LUNG"),
            S("CONTRAST", study=study, n=121, slice_thickness=5.0),
        ]
        plan = plan_study(series)
        abd = plan.tasks[PANCREAS][0]
        assert (abd.num_instances, abd.slice_thickness) == (477, 1.25)
        assert plan.tasks[WHOLEBODY][0] is abd
        assert plan.tasks[LUNG_NODULE][0].series_description == "LUNGWINDOW"

    def test_platform_ai_output_series_are_never_inputs(self):
        study = "CT CHEST/ABD/PELVIC"
        plan = plan_study(
            [
                S("AI Findings Overlay (colour)", study=study, n=60, slice_thickness=0.5),
                S("Abd soft", study=study, n=300, slice_thickness=2.0),
            ]
        )
        assert plan.tasks[PANCREAS][0].series_description == "Abd soft"

    @pytest.mark.parametrize(
        "series,reason",
        [
            ([S("CT HEAD NON-CONTRAST", study="CT HEAD")], "head"),
            ([S("MR KNEE PD", "MR", body="KNEE")], "brain"),
            ([S("AXIAL", study="")], "body region"),
            ([S("CHEST PA", "CR", body="CHEST", n=1)], "No volumetric"),
            ([S("Scout", body="CHEST", n=2)], "No volumetric"),
        ],
    )
    def test_unsupported_studies_fail_with_reason(self, series, reason):
        with pytest.raises(UnsupportedStudyError, match=reason):
            plan_study(series)

    def test_short_keywords_are_whole_words(self):
        # "CAP" must not match "CAPSULE"; "ABD" must match "ABD/PELVIS"
        with pytest.raises(UnsupportedStudyError):
            plan_study([S("JOINT CAPSULE")])
        assert PANCREAS in plan_study([S("ABD/PELVIS")]).tasks


# ── DICOM assembly + measurement + laterality (end to end) ──────────────────


def _ct_phantom_nifti(tmp_path, lesion_col: int):
    nz, ny, nx = 40, 96, 96
    vol = body_phantom(nz, ny, nx, (20, 48, lesion_col), lesion_radius_vox=6)
    write_series(tmp_path / "dcm", vol, spacing_xy=0.8, slice_mm=1.25)
    return assemble_volume(tmp_path / "dcm", tmp_path / "ct.nii.gz"), tmp_path / "ct.nii.gz"


def test_ct_padding_below_air_is_clamped(tmp_path):
    import nibabel as nib

    vol = body_phantom(24, 64, 64, (12, 32, 32), lesion_radius_vox=4, air_hu=-3024.0)
    # Intercept -3024 so the unsigned stored pixels can represent the padding value
    write_series(tmp_path / "dcm", vol, spacing_xy=1.0, slice_mm=1.0, rescale_intercept=-3024.0)
    assemble_volume(tmp_path / "dcm", tmp_path / "raw.nii.gz")
    assemble_volume(tmp_path / "dcm", tmp_path / "ct.nii.gz", clamp_min=-1024.0)

    raw = np.asarray(nib.load(str(tmp_path / "raw.nii.gz")).dataobj)
    ct = np.asarray(nib.load(str(tmp_path / "ct.nii.gz")).dataobj)
    assert raw.min() < -2000  # padding present without the clamp
    assert ct.min() == pytest.approx(-1024.0)
    assert ct.max() == pytest.approx(raw.max())  # tissue untouched


class TestAssemblyAndLaterality:
    def test_shuffled_slices_are_sorted_and_spacing_kept(self, tmp_path):
        img, _ = _ct_phantom_nifti(tmp_path, lesion_col=25)
        assert img.GetSize() == (96, 96, 40)
        assert np.allclose(img.GetSpacing(), (0.8, 0.8, 1.25), atol=1e-3)

    @pytest.mark.parametrize("col,expected", [(25, "right"), (71, "left"), (48, "midline")])
    def test_lesion_side_survives_dicom_to_model_grid(self, tmp_path, col, expected):
        from monai.transforms import (
            Compose,
            EnsureChannelFirstd,
            LoadImaged,
            Orientationd,
            Spacingd,
        )

        _, nifti = _ct_phantom_nifti(tmp_path, lesion_col=col)
        data = Compose(
            [
                LoadImaged(keys="i", image_only=True),
                EnsureChannelFirstd(keys="i"),
                Orientationd(keys="i", axcodes="RAS"),
                Spacingd(keys="i", pixdim=(1.0, 1.0, 1.0)),
            ]
        )({"i": str(nifti)})
        hu = np.asarray(data["i"][0])
        aff = np.asarray(data["i"].affine)
        midline = measure.body_midline_x(hu, aff, threshold=-500)
        comps = measure.components(hu > 80, min_voxels=20)
        assert len(comps) == 1
        m = measure.mask_measurements(comps[0], aff, midline)
        assert m["side"] == expected
        # radius 6 voxels: 0.8 mm in-plane → ~9.6 mm wide; 1.25 mm slices → ~15 mm tall
        assert 8.0 <= m["size_mm"]["rl"] <= 12.5 and 8.0 <= m["size_mm"]["ap"] <= 12.5
        assert 13.0 <= m["size_mm"]["si"] <= 17.5
        # ellipsoid (4/3)π · 4.8 · 4.8 · 7.5 mm³ ≈ 0.72 mL
        assert 0.55 <= m["volume_ml"] <= 0.9


class TestMeasure:
    def test_volume_and_size_on_known_box(self):
        aff = np.diag([2.0, 2.0, 2.0, 1.0])
        mask = np.zeros((50, 50, 50), bool)
        mask[10:20, 10:15, 10:30] = True  # 20 × 10 × 40 mm
        m = measure.mask_measurements(mask, aff, midline_x=50.0)
        assert m["size_mm"] == {"rl": 20.0, "ap": 10.0, "si": 40.0}
        assert m["volume_ml"] == pytest.approx(10 * 5 * 20 * 8 / 1000, rel=1e-6)
        assert m["side"] == "left"  # centre x≈29 mm < midline 50 → patient's left

    def test_components_drop_specks(self):
        mask = np.zeros((20, 20, 20), bool)
        mask[2:8, 2:8, 2:8] = True
        mask[15, 15, 15] = True
        assert len(measure.components(mask, min_voxels=5)) == 1

    def test_confidence_clamped(self):
        r = measure.region("x", 1.7, "f", {})
        assert r.confidence == 1.0


# ── Model runners with real bundle configs (random weights) ─────────────────

pytestmark_bundles = pytest.mark.skipif(
    not (settings.bundle_dir / BRAIN_MR).exists(), reason="TEST_BUNDLE_DIR not set up"
)


class _SphereLogits(torch.nn.Module):
    """Stub network: strong positive logits inside a sphere at a fixed voxel."""

    def __init__(
        self,
        channels: int,
        centre_frac: tuple[float, float, float],
        radius: int,
        positive_channels: tuple[int, ...],
    ):
        super().__init__()
        self.c, self.f, self.r, self.pos = channels, centre_frac, radius, positive_channels

    def forward(self, x):
        b, _, X, Y, Z = x.shape
        out = torch.full((b, self.c, X, Y, Z), -8.0)
        gx, gy, gz = torch.meshgrid(
            torch.arange(X), torch.arange(Y), torch.arange(Z), indexing="ij"
        )
        cx, cy, cz = (int(f * s) for f, s in zip(self.f, (X, Y, Z), strict=False))
        inside = (gx - cx) ** 2 + (gy - cy) ** 2 + (gz - cz) ** 2 <= self.r**2
        for ch in self.pos:
            out[:, ch][:, inside] = 8.0
        return out


@pytestmark_bundles
class TestRunners:
    def _brain_series(self, tmp_path):
        files, series = {}, []
        vol = body_phantom(
            40, 80, 80, (20, 40, 20), lesion_radius_vox=5, body_hu=300, lesion_hu=600, air_hu=0
        )
        for seq in ("AX T1 POST GAD", "AX FLAIR"):
            d = tmp_path / seq.replace(" ", "_")
            write_series(
                d,
                vol,
                spacing_xy=1.0,
                slice_mm=1.0,
                modality="MR",
                description=seq,
                rescale_intercept=0.0,
            )
            s = S(seq, "MR", "BRAIN", n=40)
            s.orthanc_id = d.name
            assemble_volume(d, tmp_path / f"{d.name}.nii.gz")
            files[d.name] = tmp_path / f"{d.name}.nii.gz"
            series.append(s)
        return series, files

    def test_brain_runner_real_architecture(self, tmp_path, monkeypatch):
        from app.pipelines import brain_mr

        monkeypatch.setattr(settings, "sliding_window_roi", (64, 64, 32))
        series, files = self._brain_series(tmp_path)
        regions, _ = brain_mr.run(series, files)  # random weights: any count is valid
        for r in regions:
            assert r.geometry["model"] == BRAIN_MR and "volume_ml" in r.geometry

    def test_brain_runner_measures_known_lesion_on_right(self, tmp_path, monkeypatch):
        from app.pipelines import brain_mr, bundles

        # One window covering the whole 80×80×40 mm volume so the stub sphere appears once
        monkeypatch.setattr(settings, "sliding_window_roi", (96, 96, 48))
        series, files = self._brain_series(tmp_path)
        b = bundles.load(BRAIN_MR)
        # RAS grid: x index 0 = patient's LEFT … so 0.75 of the x-axis is the patient's right
        monkeypatch.setattr(b, "network", _SphereLogits(3, (0.75, 0.5, 0.5), 6, (0, 1)))
        regions, overlays = brain_mr.run(series, files)
        assert len(regions) == 1
        assert [sg.name for sg in overlays[0].segments] == ["Necrotic / non-enhancing core"]
        g = regions[0].geometry
        assert g["side"] == "right"
        assert g["channels_substituted"] == {"T1": "T1C", "T2": "FLAIR"}
        assert g["volume_ml"] == pytest.approx(4 / 3 * np.pi * 6**3 / 1000, rel=0.15)
        assert g["tumour_core_ml"] == pytest.approx(g["volume_ml"], rel=0.01)
        assert g["enhancing_ml"] == 0.0

    def test_lung_runner_real_architecture(self, tmp_path, monkeypatch):
        from app.pipelines import chest_ct

        vol = body_phantom(
            48, 128, 128, (24, 64, 30), lesion_radius_vox=5, body_hu=-850, lesion_hu=40
        )
        write_series(tmp_path / "dcm", vol, spacing_xy=0.7, slice_mm=1.25, description="LUNG")
        assemble_volume(tmp_path / "dcm", tmp_path / "c.nii.gz")
        s = S("LUNG", body="CHEST")
        monkeypatch.setattr(settings, "nodule_score_threshold", 0.0)  # force the reporting path
        regions, overlays = chest_ct.run([s], {s.orthanc_id: tmp_path / "c.nii.gz"})
        assert len(overlays[0].segments if overlays else []) == len(regions)
        assert len(regions) <= settings.max_nodules_reported
        for r in regions:
            g = r.geometry
            assert g["finding"] == "lung_nodule" and g["side"] in {"right", "left", "midline"}
            assert g["max_diameter_mm"] > 0 and g["volume_is_estimate"] is True

    def test_abdomen_runners_real_architecture(self, tmp_path):
        from app.pipelines import abdomen_ct

        vol = body_phantom(48, 112, 112, (24, 56, 40), lesion_radius_vox=8)
        write_series(tmp_path / "dcm", vol, spacing_xy=1.0, slice_mm=1.5, description="ABD SOFT")
        assemble_volume(tmp_path / "dcm", tmp_path / "a.nii.gz")
        s = S("ABD SOFT", body="ABDOMEN")
        files = {s.orthanc_id: tmp_path / "a.nii.gz"}
        for r in abdomen_ct.run_pancreas([s], files)[0]:
            assert r.geometry["model"] == PANCREAS and "pancreas_volume_ml" in r.geometry
        for r in abdomen_ct.run_wholebody([s], files)[0]:
            assert r.geometry["finding"] == "organ_volumetry"
            assert all(o["volume_ml"] > 0 for o in r.geometry["organs"])

    def test_wholebody_reports_named_organ_volume(self, tmp_path, monkeypatch):
        from app.pipelines import abdomen_ct, bundles

        vol = body_phantom(48, 112, 112, (24, 56, 40), lesion_radius_vox=8)
        write_series(tmp_path / "dcm", vol, spacing_xy=1.0, slice_mm=1.5, description="ABD SOFT")
        assemble_volume(tmp_path / "dcm", tmp_path / "a.nii.gz")
        s = S("ABD SOFT", body="ABDOMEN")
        b = bundles.load(WHOLEBODY)
        monkeypatch.setattr(
            b, "network", _SphereLogits(105, (0.5, 0.5, 0.5), 5, (1,))
        )  # 1 = spleen
        regions, overlays = abdomen_ct.run_wholebody([s], {s.orthanc_id: tmp_path / "a.nii.gz"})
        assert [sg.name for sg in overlays[0].segments] == ["Spleen"]
        assert len(regions) == 1
        organs = regions[0].geometry["organs"]
        assert [o["name"] for o in organs] == ["spleen"]
        # radius 5 voxels on the 3 mm grid → (4/3)π(15 mm)³ ≈ 14.1 mL
        assert organs[0]["volume_ml"] == pytest.approx(4 / 3 * np.pi * 15**3 / 1000, rel=0.2)


# ── Orchestration: job status, routing and cleanup ──────────────────────────


class TestJobFlow:
    async def _run_job(self, monkeypatch, series, files=None):
        from app.api import infer
        from app.pipelines import segmentation

        async def fake_list(_):
            return series

        async def fake_nifti(s, work):
            return files[s.orthanc_id]

        monkeypatch.setattr(segmentation, "list_series", fake_list)
        monkeypatch.setattr(segmentation, "series_to_nifti", fake_nifti)
        job_id = "test-job"
        infer._jobs[job_id] = {
            "job_id": job_id,
            "status": infer.JobStatus.QUEUED,
            "model_name": "brain-tumour-seg",
            "model_version": "1.0.0",
            "orthanc_study_id": "orth-1",
            "requested_at": "",
            "completed_at": None,
            "suggested_regions": [],
            "error_message": None,
        }
        await infer._run_inference(job_id)
        return infer._jobs.pop(job_id)

    async def test_ct_head_fails_once_with_reason(self, monkeypatch):
        job = await self._run_job(monkeypatch, [S("CT HEAD", study="CT HEAD")])
        assert job["status"] == "FAILED"  # not FAILED_RETRYABLE
        assert job["error_message"].startswith("Not analysed:") and "head" in job["error_message"]

    @pytestmark_bundles
    async def test_chest_ct_job_done_and_work_dir_cleaned(self, monkeypatch, tmp_path):
        vol = body_phantom(
            40, 96, 96, (20, 48, 25), lesion_radius_vox=4, body_hu=-850, lesion_hu=40
        )
        write_series(tmp_path / "dcm", vol, spacing_xy=0.7, slice_mm=1.25)
        assemble_volume(tmp_path / "dcm", tmp_path / "c.nii.gz")
        s = S("LUNG 1.0", body="CHEST")
        before = set(settings.work_dir.glob("*")) if settings.work_dir.exists() else set()
        job = await self._run_job(monkeypatch, [s], {s.orthanc_id: tmp_path / "c.nii.gz"})
        assert job["status"] == "DONE"
        after = set(settings.work_dir.glob("*"))
        assert after == before  # per-job scratch folder removed

    async def test_jobs_run_one_at_a_time(self, monkeypatch):
        import asyncio

        from app.api import infer

        monkeypatch.setattr(infer, "_run_slots", asyncio.Semaphore(1))
        running, peak = 0, 0

        async def fake_run(**_):
            nonlocal running, peak
            running += 1
            peak = max(peak, running)
            await asyncio.sleep(0.05)
            running -= 1
            return []

        from app.pipelines import segmentation

        monkeypatch.setattr(segmentation, "run_segmentation", fake_run)
        for jid in ("j1", "j2", "j3"):
            infer._jobs[jid] = {
                "job_id": jid,
                "status": infer.JobStatus.QUEUED,
                "model_name": "m",
                "model_version": "1",
                "orthanc_study_id": "o",
                "requested_at": "",
                "completed_at": None,
                "suggested_regions": [],
                "error_message": None,
            }
        await asyncio.gather(*(infer._run_inference(j) for j in ("j1", "j2", "j3")))
        assert peak == 1
        assert all(infer._jobs.pop(j)["status"] == "DONE" for j in ("j1", "j2", "j3"))

    async def test_resubmitting_an_active_job_does_not_start_a_second_run(self):
        from fastapi import BackgroundTasks

        from app.api import infer

        req = infer.InferRequest(
            orthanc_study_id="o", model_name="m", model_version="1", job_id="dup"
        )
        first, second = BackgroundTasks(), BackgroundTasks()
        await infer.submit_inference(req, first)
        res = await infer.submit_inference(req, second)
        assert res.status == "QUEUED"
        assert len(first.tasks) == 1 and len(second.tasks) == 0
        infer._jobs.pop("dup")


# ── Model catalogue / selection ─────────────────────────────────────────────


class TestSelection:
    CAP = [S("CT CHEST/ABD/PELVIS", study="CT CHEST/ABD/PELVIS", slice_thickness=1.0)]

    def test_functions_are_named_by_what_they_do(self):
        from app.pipelines.routing import FUNCTIONS

        assert [f.name for f in FUNCTIONS] == [
            "Brain Tumour Segmentation",
            "Lung Nodule Detection",
            "Pancreatic Lesion Detection",
            "Abdominal Organ Volumetry",
        ]

    def test_single_model_selected(self):
        plan = plan_study(self.CAP, ["lung-nodule-detection"])
        assert list(plan.tasks) == [LUNG_NODULE]

    def test_selection_that_does_not_fit_explains_alternatives(self):
        with pytest.raises(UnsupportedStudyError, match="does not apply.*Lung Nodule Detection"):
            plan_study(self.CAP, ["brain-tumour-segmentation"])

    def test_empty_selection_runs_everything_that_fits(self):
        assert set(plan_study(self.CAP, []).tasks) == {LUNG_NODULE, PANCREAS, WHOLEBODY}

    def test_unknown_id_rejected(self):
        with pytest.raises(UnsupportedStudyError, match="Unknown"):
            plan_study(self.CAP, ["xray-magic"])


# ── Coloured overlays: SEG + colour series land on the lesion ───────────────


class TestOverlay:
    def _phantom(self, tmp_path):
        from monai.transforms import (
            Compose,
            EnsureChannelFirstd,
            LoadImaged,
            Orientationd,
            Spacingd,
        )

        # Lesion on the patient's RIGHT: low column index (DICOM +x = patient left)
        vol = body_phantom(30, 80, 80, (15, 40, 22), lesion_radius_vox=5)
        write_series(tmp_path / "dcm_S1", vol, spacing_xy=0.9, slice_mm=1.5)
        assemble_volume(tmp_path / "dcm_S1", tmp_path / "S1.nii.gz")
        # Model-grid mask (1 mm RAS) found by thresholding, like a model would output
        d = Compose(
            [
                LoadImaged(keys="i", image_only=True),
                EnsureChannelFirstd(keys="i"),
                Orientationd(keys="i", axcodes="RAS"),
                Spacingd(keys="i", pixdim=(1, 1, 1)),
            ]
        )({"i": str(tmp_path / "S1.nii.gz")})
        return vol, np.asarray(d["i"][0]) > 80, np.asarray(d["i"].affine)

    def test_mask_maps_back_onto_original_lesion(self, tmp_path):
        from app.pipelines import overlay

        vol, mask, aff = self._phantom(tmp_path)
        source, _ = overlay._read_source(tmp_path / "dcm_S1")
        back = overlay.resample_to_source(mask, aff, source)
        truth = vol > 80
        dice = 2 * (back & truth).sum() / (back.sum() + truth.sum())
        assert back.shape == truth.shape and dice > 0.85

    def test_seg_and_colour_overlay_are_valid_and_on_the_right(self, tmp_path):
        import pydicom

        from app.pipelines import overlay

        vol, mask, aff = self._phantom(tmp_path)
        ov = overlay.SeriesOverlay(
            "S1",
            overlay.CT_WINDOWS["soft"],
            [
                overlay.Segment(
                    name="Pancreatic lesion 1",
                    color=overlay.COLORS["pancreatic_lesion"],
                    mask=mask,
                    affine=aff,
                    category="lesion",
                    snomed=overlay.SNOMED["pancreatic_lesion"],
                    model=PANCREAS,
                    model_version="0.5.2",
                    region_index=0,
                )
            ],
        )
        blobs, info = overlay.build_series_outputs(tmp_path / "dcm_S1", ov)
        dss = [pydicom.dcmread(__import__("io").BytesIO(b)) for b in blobs]

        seg = dss[0]
        assert (
            seg.Modality == "SEG" and seg.SegmentSequence[0].SegmentLabel == "Pancreatic lesion 1"
        )
        assert seg.SeriesInstanceUID == info["seg_series_uid"]
        assert 8 <= int(seg.NumberOfFrames) <= 12  # only slices containing the lesion
        sc = dss[1:]
        assert all(d.Modality == "OT" and d.PhotometricInterpretation == "RGB" for d in sc)
        assert len(sc) == int(seg.NumberOfFrames)
        assert info["segments"][0]["color"] == "#e040fb"

        # Middle overlay slice: magenta pixels must sit on the patient's right (low columns)
        mid = sc[len(sc) // 2]
        rgb = mid.pixel_array.astype(int)
        magenta = (rgb[..., 0] > 180) & (rgb[..., 1] < 120) & (rgb[..., 2] > 180)
        cols = np.nonzero(magenta)[1]
        assert len(cols) > 20 and np.median(cols) < 40
        src_uid = mid.SourceImageSequence[0].ReferencedSOPInstanceUID
        assert src_uid.startswith("1.") and f"source SOP {src_uid}" in mid.ImageComments
        assert "segments 1;" in mid.ImageComments


class TestOverlayWiring:
    async def test_findings_get_series_uids_and_colour(self, monkeypatch, tmp_path):
        """Orchestrator: each finding records the SEG / overlay series and its colour."""
        from app.api.infer import SuggestedRegion
        from app.pipelines import overlay, segmentation

        vol, mask, aff = TestOverlay()._phantom(tmp_path)
        uploaded = []

        async def fake_upload(blobs):
            uploaded.extend(blobs)

        monkeypatch.setattr(overlay, "upload", fake_upload)
        region = SuggestedRegion(
            label="Pancreatic lesion 1", confidence=0.8, geometry={"model": PANCREAS}
        )
        ov = overlay.SeriesOverlay(
            "S1",
            overlay.CT_WINDOWS["soft"],
            [
                overlay.Segment(
                    name="Pancreatic lesion 1",
                    color=overlay.COLORS["pancreatic_lesion"],
                    mask=mask,
                    affine=aff,
                    category="lesion",
                    snomed=overlay.SNOMED["pancreatic_lesion"],
                    model=PANCREAS,
                    model_version="0.5.2",
                    region_index=0,
                )
            ],
        )
        await segmentation._write_overlays({"S1": ov}, tmp_path, [region])
        g = region.geometry
        assert uploaded and g["seg_series_uid"] and g["overlay_series_uid"]
        assert g["color"] == "#e040fb" and g["segment_number"] == 1
        assert g["legend"][0]["name"] == "Pancreatic lesion 1"

    async def test_overlay_failure_keeps_findings(self, monkeypatch, tmp_path):
        from app.api.infer import SuggestedRegion
        from app.pipelines import overlay, segmentation

        region = SuggestedRegion(label="x", confidence=0.5, geometry={"model": PANCREAS})
        ov = overlay.SeriesOverlay("missing", None, [])
        await segmentation._write_overlays({"missing": ov}, tmp_path, [region])
        assert "overlay_error" in region.geometry


def test_cuda_hardcoded_in_bundle_config_is_forced_to_service_device():
    """pancreas_ct_dints_segmentation 0.5.2 (released) hard-codes CUDA; must load on CPU."""
    from app.pipelines.bundles import _force_device

    cfg = {
        "device": "$torch.device('cpu')",
        "dints_space": {"device": "$torch.device('cuda')", "num_blocks": 12},
        "inferer": {"device": "$torch.device('cuda:0' if torch.cuda.is_available() else 'cpu')"},
        "detector_ops": ["$@detector.set_sliding_window_inferer(device='cpu')"],
    }
    _force_device(cfg)
    assert cfg["dints_space"]["device"] == "@device"
    assert cfg["inferer"]["device"] == "@device"
    assert cfg["device"] == "$torch.device('cpu')"  # service device untouched
    assert cfg["detector_ops"][0].endswith("device='cpu')")  # non-device strings untouched


# ── Pancreatic lesion plausibility ───────────────────────────────────────────


class TestPancreaticLesionPlausibility:
    """A DiNTS tumour blob is only reported next to a segmented pancreas."""

    SPACING = np.array([1.0, 1.0, 1.0])

    @staticmethod
    def _box(shape, lo, hi):
        m = np.zeros(shape, dtype=bool)
        m[tuple(slice(a, b) for a, b in zip(lo, hi, strict=False))] = True
        return m

    def _pancreas(self, shape=(120, 120, 60)):
        return self._box(shape, (40, 40, 20), (80, 70, 40))  # 40×30×20 mm = 24 mL

    def test_lesion_without_pancreas_is_rejected(self):
        from app.pipelines.abdomen_ct import _plausible_pancreatic_lesions

        shape = (120, 120, 60)
        lesion = self._box(shape, (50, 50, 25), (60, 60, 35))
        assert (
            _plausible_pancreatic_lesions([lesion], np.zeros(shape, bool), 0.0, self.SPACING) == []
        )

    def test_lesion_inside_or_next_to_pancreas_is_kept(self):
        from app.pipelines.abdomen_ct import _plausible_pancreatic_lesions

        pancreas = self._pancreas()
        inside = self._box(pancreas.shape, (50, 50, 25), (60, 60, 35))
        adjacent = self._box(pancreas.shape, (85, 50, 25), (92, 57, 32))  # 5 mm from the edge
        kept = _plausible_pancreatic_lesions([inside, adjacent], pancreas, 24.0, self.SPACING)
        assert len(kept) == 2

    def test_lesion_far_from_pancreas_is_rejected(self):
        from app.pipelines.abdomen_ct import _plausible_pancreatic_lesions

        pancreas = self._pancreas()
        far = self._box(pancreas.shape, (100, 100, 25), (110, 110, 35))  # ~30 mm away
        assert _plausible_pancreatic_lesions([far], pancreas, 24.0, self.SPACING) == []

    def test_tiny_pancreas_segmentation_is_not_trusted(self, monkeypatch):
        from app.pipelines.abdomen_ct import _plausible_pancreatic_lesions

        monkeypatch.setattr(settings, "min_pancreas_ml", 10.0)
        pancreas = self._box((120, 120, 60), (50, 50, 25), (54, 54, 29))  # 0.06 mL
        lesion = self._box(pancreas.shape, (50, 50, 25), (56, 56, 31))
        assert _plausible_pancreatic_lesions([lesion], pancreas, 0.1, self.SPACING) == []
