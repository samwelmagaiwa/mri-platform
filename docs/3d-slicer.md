# Using 3D Slicer with the MRI Platform

OHIF stays the main reading viewer. 3D Slicer is an optional desktop tool for
3D rendering, surgical planning, and correcting or drawing segmentations. Both read
the same images from the platform; see [ADR-009](adr/ADR-009-3d-slicer-desktop-viewer.md).

Who can use it: **Admin, Radiologist and ML Engineer** accounts.

## 1. Install (once per workstation)

1. Install **3D Slicer 5.2 or newer** from <https://download.slicer.org> (the stable release).
2. Start Slicer once after installing. The installer registers the `slicer://` link
   handler that the platform's "3D Slicer" button uses.
3. Optional, for browsing studies inside Slicer: *View → Extensions Manager →* install
   **DICOMwebBrowser**, then restart Slicer.

## 2. Open one study (recommended)

1. In the platform, open the study (**Worklist → study → Study details**).
2. Click **3D Slicer** in the header. The browser may ask to open 3D Slicer; allow it.
3. Slicer downloads the study and lists its series in the DICOM browser; select a
   series and click **Load**.

The button issues a token that is valid for **one hour**, is **read-only**, and covers
**only that study**. Each launch is recorded in the audit log (`SLICER_LAUNCH`).

If nothing happens: Slicer is not installed, or it is older than 5.2. If Slicer
opens but shows an error, check that this computer can reach the platform's address.

## 3. Browse studies from Slicer (personal token)

1. In the platform: user menu (top right) → **3D Slicer Access**.
2. Copy the **DICOMweb endpoint** (e.g. `https://mri.mnh.local/api/v1/dicomweb`).
3. Under **New token**, name it after the workstation, pick an expiry (7, 30 or 90 days)
   and click **Create token**. Copy the token **now**; it is shown only once.
4. In Slicer: **DICOMweb Browser** → *Server URL* = the endpoint, *Access token* =
   the token. Search and download studies.

Treat the token like a password. If it is lost, or the workstation is handed over,
**Revoke** it on the same page; Slicer loses access immediately. A user may have up to
5 active tokens. Tokens stop working at once if the account is deactivated or locked.

## 4. Send a segmentation back to the platform

Only with a personal token (launch tokens are read-only):

1. In Slicer, finish the segmentation in **Segment Editor**.
2. **Data** module → right-click the segmentation → **Export to DICOM…** → choose the
   reference series → export as **DICOM Segmentation Object**.
3. Name the series description **`SLICER SEG – <what it shows>`**. Never start it with
   `AI FINDINGS`: that prefix is reserved for the platform's own AI output.
4. Send it to the DICOMweb endpoint with the token (DICOM module → *Send* →
   DICOMweb). It appears in OHIF as a segmentation of the study.

Every store is audited (`DICOMWEB_TOKEN_STORE`).

## 5. For IT / administrators

- **Network:** workstations need HTTPS access to the platform only. No Orthanc port
  (8042, 4242) needs to be opened.
- **Audit entries:** `DICOMWEB_TOKEN_CREATED`, `DICOMWEB_TOKEN_REVOKED`, `SLICER_LAUNCH`,
  `DICOMWEB_TOKEN_STUDY_ACCESS` (once per token and study per 15 minutes),
  `DICOMWEB_TOKEN_SEARCH`, `DICOMWEB_TOKEN_STORE`, `DICOMWEB_TOKEN_DENIED`.
- **Clean-up:** expired tokens are deleted automatically 30 days after expiry.
- **DICOM C-STORE alternative:** a Slicer workstation can be added under
  *DICOM Nodes* (its AE title, IP, port 11112, Slicer's DICOM listener enabled) and
  studies pushed to it. This works only on the internal network and is **not audited**
  by the platform; prefer the token-based paths above.
- **Known limitation:** Slicer writes the `slicer://` link, including the one-hour
  launch token, to its own log file on the workstation.
