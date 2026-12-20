# PACSPLUS desktop viewer — saved annotations and key images

The desktop viewer keeps a radiologist's **measurements, annotations and key images** on the PACS, so
they survive closing the window and are available on every workstation. No new API endpoint is
involved: the viewer uses the existing DICOMweb proxy (`/api/v1/dicomweb`).

## What is stored

| Data | DICOM object | Written by |
|---|---|---|
| Measurements and annotations (Length, Angle, Cobb, ROIs, Probe, Arrow annotation, Freehand …) | **Structured Report**, TID 1500 *Measurement Report* (`Modality SR`) | `@cornerstonejs/adapters` |
| Key images | **Key Object Selection** document, TID 2010 (`Modality KO`) | `reading-docs.ts` |

* One series per user and kind, named `MNH PACS annotations - <username>` / `MNH PACS key images - <username>`
  (series numbers 9001 / 9002), inside the exam's study.
* **Every save adds a new instance** (DICOM objects are immutable and the proxy has no `DELETE`). The newest
  instance of the signed-in user's series is the one loaded; older ones stay on the server as an audit trail.
  An SR is a few kilobytes, so growth is negligible.
* The viewer never shows these series as images; exams that contain them open as before.
* Save with **Ctrl+S** (File → *Save Annotations and Key Images*). The status bar shows *Unsaved changes*; closing a
  viewer window with unsaved changes asks first.
* Exams read from a CD/USB folder are never stored.

## Security model

* **Authentication:** the same JWT as every other call. In the desktop app the main process holds the token and
  adds it to the request; the renderer never sees it.
* **Authorization (server):** `DicomWebProxyController` allows a login session to `POST` only
  * to `/studies/{StudyInstanceUID}` (STOW-RS into one named study),
  * with role `ADMIN`, `RADIOLOGIST` or `TECHNICIAN` (clinicians stay read-only) — see `StowPolicy`,
  * as `multipart/related`, and at most **64 MiB** (the body is read with a hard cap, whatever `Content-Length`
    says or omits).
  Personal DICOMweb tokens (3D Slicer) are unchanged and still governed by `DicomWebTokenGrant`.
  Before this change any authenticated role could `POST` arbitrary DICOM through the proxy.
* **Audit:** every login-session write is logged as `DICOM_STOW` (user, study, client address, outcome).
* **Untrusted input on load.** A document read back from the server is checked before it reaches Cornerstone:
  size ≤ 4 MiB; SOP class is an SR (resp. KO); `StudyInstanceUID` equals the open exam; `Manufacturer` is `MNH PACS`;
  every referenced image must belong to the open exam; only the viewer's own tool names are accepted; at most 2000
  annotations / key images; every coordinate must be a finite number; free text is stripped of control and bidi
  characters and cut to 256 characters (it is drawn on a canvas, never inserted as HTML). Cached statistics from the
  file are discarded and recomputed.
* **Multipart parsing** (`core/stow.ts`) validates the boundary, caps parts and part size and never reads past the buffer.
* **Error messages** shown to the user never contain server internals.

### Trust boundary — read this

Anyone who may STOW can write a document that *looks like* another user's (the author is a series description,
not a signature). The viewer therefore loads only documents of its own format for the same study, but it cannot
prove who wrote them. Treat the saved annotations as **working notes, not a signed report**; the signed report
remains the legal record. Strong provenance would need server-side stamping of the author at STOW time.

## Known limitations

* Per-user: a radiologist sees their own saved annotations and key images, not a colleague's.
* Not stored: the pixel-size calibration (a re-opened measurement uses the image's own spacing, so a calibrated
  length can read differently after reopening) and any drawing whose Cornerstone tool has no SR form. A save reports
  how many drawings were left out.
* Last save wins per user; two windows of the same user saving the same exam overwrite each other's *latest* set
  (older sets are still on the server).
* The mock PACS (`projects/pacsplus/dev/mock-pacs.mjs`) implements STOW-RS for SR/KO only, for development.

## Transfer syntaxes and the proxy

For WADO-RS frames the API proxy forces `Accept: multipart/related; type="application/octet-stream"` (no
`transfer-syntax=*`), so Orthanc is asked for the default **uncompressed** syntax and transcodes compressed
studies on the server. The viewer's decode worker nevertheless handles RLE, JPEG-LS, JPEG 2000 and JPEG baseline
(verified with `mock-pacs`: lossless syntaxes decode bit-exact), so lifting that override is possible if
server-side transcoding ever becomes a bottleneck.
