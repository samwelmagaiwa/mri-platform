# Using 3D Slicer with the MRI Platform

OHIF is the primary reading viewer. 3D Slicer is an optional desktop tool for
3D volume rendering, surgical planning, and drawing or correcting segmentations.
Both read the same images from the platform; see [ADR-009](adr/ADR-009-3d-slicer-desktop-viewer.md).

Who can use it: **Admin, Radiologist and ML Engineer** accounts.

---

## 1. Install (once per workstation)

### 1.1 Install 3D Slicer

1. Download **3D Slicer 5.2 or newer** (5.12.4 recommended) from <https://download.slicer.org>.
2. Run the installer and start Slicer once — this registers the `slicer://` protocol
   handler used by the platform's **Open in 3D Slicer** button.

### 1.2 Install DICOMwebBrowser extension

Required for browsing and downloading studies from inside Slicer.

1. In Slicer: **View → Extensions Manager → Install Extensions**.
2. Search for **DICOMwebBrowser**, click **Install**, then restart Slicer.

### 1.3 Windows Defender exclusion (Windows only)

Slicer loads ~1 000 Python module files at startup. Without an exclusion,
Defender scans each file and startup takes 5–10 minutes.

1. Open **Windows Security → Virus & threat protection → Manage settings**.
2. Under **Exclusions**, click **Add or remove exclusions → Add a folder**.
3. Add both:
   - `C:\Users\<you>\AppData\Local\slicer.org`
   - The Slicer install folder (shown in the desktop shortcut → Properties → Start in)
4. Restart Slicer — startup should take under 30 seconds.

### 1.4 Fix pydicom compatibility (Slicer 5.6+)

Newer versions of pydicom shipped with Slicer renamed `write_file` to `dcmwrite`.
DICOMwebBrowser still calls the old name, so you must patch it **once per Slicer session**
before downloading:

1. In Slicer: **View → Python Interactor**.
2. Run:
   ```python
   import pydicom.filewriter
   pydicom.filewriter.write_file = pydicom.filewriter.dcmwrite
   ```
3. Close the Python Interactor. The fix stays active until Slicer is restarted.

> **Tip:** you need to do this every time you restart Slicer before downloading studies.
> If Slicer ever ships a fixed DICOMwebBrowser this step will no longer be needed.

---

## 2. Open one study from the platform (launch token)

The quickest way — the platform creates a one-time token automatically.

1. In the platform, open a study: **Worklist → study row → Study details**.
2. Click the **3D Slicer** button in the study header.
3. The browser asks to open 3D Slicer — allow it.
4. Slicer opens the DICOMweb Browser, downloads the study, and lists its series.
5. Select a series and click the **download + load** button (stack + brain icon, bottom right).

The launch token is valid for **one hour**, is **read-only**, and covers **only that study**.
Each click is recorded in the audit log (`SLICER_LAUNCH`).

### 2.1 Open AI findings in 3D (segmentation over the scan)

The AI saves each finding as a **DICOM Segmentation (SEG)** next to the series it analysed.
Slicer shows it as coloured 3D objects on the scan.

**Once per workstation:** install the **QuantitativeReporting** extension (View → Extensions
Manager → search "QuantitativeReporting" → Install → restart). Without it Slicer cannot read DICOM SEG.

1. Open the study's **AI findings** page (Study details → AI findings).
2. Click **3D Slicer** in the header. Only the **analysed series** (e.g. the 449-image lung
   series) and the **AI segmentation** are sent, not the whole study. The token cannot read
   any other series.
3. In Slicer's DICOM browser select **both** series and click **Load**. The segmentation
   appears over the scan, one colour per finding.
4. 3D view: **Segmentations** module → *Show 3D*; or **Volume Rendering** for the scan itself.

The coloured "AI Findings Overlay" pictures are 2D snapshots for the web page and are not sent.

---

## 3. Browse all studies from Slicer (personal token)

Use this when you want to search and open studies directly from inside Slicer
without going through the platform's web UI each time.

### Step 1 — Create a personal token

1. Log into the platform.
2. Click your name (top right) → **3D Slicer Access**.
3. Under **New token**: enter a name (e.g. the workstation name), choose an expiry
   (7, 30 or 90 days), click **Create token**.
4. **Copy the token immediately** — it is shown only once.

### Step 2 — Connect DICOMwebBrowser to the platform

1. In Slicer: open the **DICOMweb Browser** module (Modules search → "DICOMweb Browser").
2. Apply the pydicom fix first (see §1.4 above).
3. In the **Server URL** field enter the token-in-path URL:

   ```
   http://<platform-address>/api/v1/dicomweb-token/<your-token>
   ```

   **Example for local development:**
   ```
   http://localhost:4200/api/v1/dicomweb-token/mnhdw_XXXXXXXXXXXXXXXXXXXX
   ```

   > **Important:** put the full token-in-path URL in the Server URL field.
   > Do **not** put the token in a separate field — DICOMwebBrowser has no such field.
   > Do **not** append `?access_token=...` to the URL — that breaks URL construction.

4. Click **Connect**. The Studies table fills with studies from the platform.

### Step 3 — Download and view a study

1. Click a study row — the Series panel below populates.
2. Select the series you want. Prefer series that show an **image count** (e.g. "121")
   — series with no image count are scouts or dose reports and may fail to load.
3. Click **Select All** to highlight all valid series, or click individual rows.
4. Click the **download + load** button (stack + brain icon, bottom right).
5. Slicer loads the series. Switch to **Volume Rendering** (Modules → "Volume Rendering")
   to get a 3D view.

### Step 4 — Full 3D rendering

1. Open **Volume Rendering** module.
2. Click the **eye icon** next to the volume name to enable rendering.
3. Choose a preset from the **Preset** dropdown — e.g. `CT-Chest-Contrast-Enhanced`
   for a contrast CT.
4. Click **Fit to Volume** to centre the view.
5. In the 3D viewport (top right), click the **□ square icon** in the blue bar to
   maximise it to full screen. Drag to rotate.

---

## 4. Revoke or manage tokens

Treat the token like a password.

- If a token is lost or the workstation is handed over: platform → **3D Slicer Access** →
  click **Revoke** next to the token. Slicer loses access immediately.
- A user may have up to **5 active personal tokens**.
- Tokens stop working immediately if the account is deactivated or locked.
- Expired tokens are deleted automatically 30 days after expiry.

---

## 5. Send a segmentation back to the platform

Only personal tokens can write back (launch tokens are read-only).

1. In Slicer, finish the segmentation in **Segment Editor**.
2. **Data** module → right-click the segmentation → **Export to DICOM…** →
   select the reference series → export as **DICOM Segmentation Object**.
3. Name the series description `SLICER SEG – <what it shows>`.
   Never start with `AI FINDINGS` — that prefix is reserved for platform AI output.
4. **DICOM** module → **Send** → DICOMweb → enter the token-in-path URL.
   The segmentation appears in OHIF as an overlay on the study.

Every store is recorded in the audit log (`DICOMWEB_TOKEN_STORE`).

---

## 6. For IT / administrators

| Topic | Detail |
|---|---|
| **Network** | Workstations need HTTPS to the platform only. No Orthanc ports (8042, 4242) need to be opened. |
| **Token URL format** | `/api/v1/dicomweb-token/{token}/...` — token is in the URL path; no auth header needed. |
| **Audit events** | `DICOMWEB_TOKEN_CREATED`, `DICOMWEB_TOKEN_REVOKED`, `SLICER_LAUNCH`, `DICOMWEB_TOKEN_STUDY_ACCESS` (once per token+study per 15 min), `DICOMWEB_TOKEN_SEARCH`, `DICOMWEB_TOKEN_STORE`, `DICOMWEB_TOKEN_DENIED` |
| **Token limits** | Max 5 active personal tokens per user. Launch tokens: 1 hour, read-only, single-study; from the AI findings page also limited to the analysed series + AI segmentation (other series are hidden from the series list and refused). |
| **Expiry clean-up** | Expired tokens deleted 30 days after expiry (scheduled nightly). |
| **DICOM C-STORE** | A Slicer workstation can be registered under *DICOM Nodes* (AE title, IP, port 11112). Works on internal network only; **not audited** by the platform. Prefer token-based access. |
| **Known limitation** | Slicer writes the `slicer://` launch link (including the one-hour token) to its own application log on the workstation. The token is short-lived and study-scoped to limit exposure. |
