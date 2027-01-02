/**
 * Development-only mock of the platform API + DICOMweb, serving SYNTHETIC phantom images
 * (no patient data) so the desktop renderer can be exercised without the hospital stack.
 *
 *   node projects/pacsplus/dev/mock-pacs.mjs            (port 3999)
 *   PACS_API=http://127.0.0.1:3999 ng serve pacsplus
 *
 * Login: mock / mock.
 */
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { TS, encodeFrame } from './codec-fixtures.mjs';
import { data as dcm } from '../../../node_modules/@dcmjs-org/dcmjs/build/dcmjs.es.js';

const PORT = Number(process.env.MOCK_PORT ?? 3999);
const BOUNDARY = 'mockboundary7f3a9c';

// ── Synthetic HIS orders ─────────────────────────────────────────────────────
/** Two made-up orders a day, for one day (`date`) or a range (`from`..`to`), newest first like the real endpoint. */
function hisOrders(params) {
  const iso = (s) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  const now = new Date();
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  const given = params.get('to') ?? params.get('date');
  const last = given ? iso(given) : today;
  const first = params.get('from') ? iso(params.get('from')) : last;
  const content = [];
  for (let t = Date.parse(last); t >= Date.parse(first); t -= 86_400_000) {
    const day = new Date(t).toISOString().slice(0, 10);
    // One order still waiting and one reported, under names that show the A-to-Z order.
    for (const [n, modality, serviceName, patientName, orderStatus, orderStatusLabel] of [
      [1, 'CT', 'CT CHEST (SYNTHETIC)', 'Zawadi Testpatient', 'P', 'PENDING'],
      [2, 'MR', 'MRI BRAIN (SYNTHETIC)', 'Asha Testpatient', 'R', 'REPORTED']]) {
      content.push({
        orderNumber: `MOCK-${day}-${n}`, medicalRecordNumber: `MOCK-${n}`, registrationNumber: '', patientName,
        ageDisplay: '40 yrs', sex: n === 1 ? 'F' : 'M', orderDate: day, orderTime: `${String(8 + n).padStart(2, '0')}:00:00`, orderType: 'R', serviceName,
        modality, orderStatus, orderStatusLabel, sequenceNumber: n, testCode: 'T1', serviceCode: 'S1', department: 'Radiology',
      });
    }
  }
  return { content, total: content.length, hisAvailable: true, failedDays: [] };
}

// ── Synthetic DICOM data ─────────────────────────────────────────────────────
const uid = (n) => `1.2.826.0.1.3680043.8.498.${n}`;

function makeSeries({ studyUid, seriesNo, desc, modality, rows, cols, count, plane, sliceThickness, spacing, wc, ww, slope, intercept, pr, kind, base, syntax = TS.explicit, bits = 16, forTag = 9, padding }) {
  const seriesUid = uid(`${base}.${seriesNo}`);
  const forUid = uid(`${base}.${forTag}`);
  const orient = plane === 'AX' ? [1, 0, 0, 0, 1, 0] : plane === 'SAG' ? [0, 1, 0, 0, 0, -1] : [1, 0, 0, 0, 0, -1];
  const normal = plane === 'AX' ? [0, 0, 1] : plane === 'SAG' ? [1, 0, 0] : [0, 1, 0];
  const instances = [];
  for (let i = 0; i < count; i++) {
    const pos = normal.map((n) => n * (i - count / 2) * sliceThickness);
    if (plane === 'AX') { pos[0] = -(cols * spacing) / 2; pos[1] = -(rows * spacing) / 2; }
    if (plane === 'SAG') { pos[1] = -(cols * spacing) / 2; pos[2] = (rows * spacing) / 2; }
    if (plane === 'COR') { pos[0] = -(cols * spacing) / 2; pos[2] = (rows * spacing) / 2; }
    instances.push({
      sopUid: uid(`${base}.${seriesNo}.${i + 1}`),
      number: i + 1,
      position: pos,
      pixels: null,
    });
  }
  return { studyUid, seriesUid, forUid, seriesNo, desc, modality, rows, cols, plane, sliceThickness, spacing, wc, ww, slope, intercept, pr, kind, orient, instances, syntax, bits, padding };
}

function phantomPixels(series, idx) {
  const { rows, cols, kind, count } = { ...series, count: series.instances.length };
  const px = new Int16Array(rows * cols);
  const t = (idx + 0.5) / count;                       // 0..1 through the volume
  const r = Math.sin(Math.PI * t) * 0.9 + 0.1;         // body/head radius profile
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const nx = (x - cols / 2) / (cols / 2);
      const ny = (y - rows / 2) / (rows / 2);
      const d = Math.hypot(nx / (0.78 * r + 0.05), ny / (0.92 * r + 0.05));
      let v = 0;
      if (kind === 'mr') {
        if (d < 1.0) v = 380;                          // soft tissue
        if (d < 0.93) v = 650;                         // brain
        if (d < 0.38) v = 260 + 40 * Math.cos(idx / 2); // ventricles (dark)
        const lesion = Math.hypot(nx - 0.28, ny + 0.12) < 0.12 * r;
        if (lesion && d < 0.9) v = 1000;               // bright "lesion"
        if (d >= 1.0 && d < 1.04) v = 900;             // skin ring
        v += ((x * 7 + y * 13 + idx * 31) % 23) - 11;  // mild texture
      } else if (kind === 'pet') {
        // FDG-like uptake on the same normalised anatomy as the CT phantom: stored values are Bq/ml (slope 1).
        if (d < 0.97) v = 900;                         // soft-tissue background
        if (d < 0.8 && (Math.hypot(nx + 0.38, ny) < 0.34 * r + 0.02 || Math.hypot(nx - 0.38, ny) < 0.34 * r + 0.02)) v = 150; // lungs: little uptake
        if (Math.hypot(nx, ny - 0.05) < 0.16 * r + 0.02) v = 5200;     // myocardium
        if (Math.hypot(nx - 0.3, ny + 0.2) < 0.05 * Math.max(r, 0.4)) v = 21000; // the CT "nodule" is avid
        if (Math.hypot(nx + 0.1, ny - 0.7) < 0.1) v = 12000;           // a second focus
        if (t > 0.9 && d < 0.5) v = 9000;                              // "bladder"
        v += ((x * 5 + y * 3 + idx * 11) % 41) - 20;
        if (d >= 0.97) v = 0;
      } else if (kind === 'ct') {
        // stored values = HU - intercept (intercept -1024)
        let hu = -1000;
        if (d < 1.0) hu = 40;                          // body
        if (d < 0.8 && Math.hypot(nx + 0.38, ny) < 0.34 * r + 0.02) hu = -820; // lung L
        if (d < 0.8 && Math.hypot(nx - 0.38, ny) < 0.34 * r + 0.02) hu = -820; // lung R
        if (Math.hypot(nx, ny - 0.05) < 0.16 * r + 0.02) hu = 55; // heart
        if (d >= 0.94 && d < 1.0 && Math.abs(Math.atan2(ny, nx)) > 0.4) hu = 600; // ribs/bone ring
        if (Math.hypot(nx - 0.3, ny + 0.2) < 0.05) hu = 150; // nodule
        hu += ((x * 3 + y * 5 + idx * 17) % 9) - 4;
        v = hu + 1024;
      } else {
        // digital radiograph, 12-bit, bright = dense
        let a = 400;
        if (Math.abs(nx) < 0.75 && Math.abs(ny) < 0.92) a = 900;
        if (Math.hypot(nx + 0.35, ny + 0.1) < 0.33 || Math.hypot(nx - 0.35, ny + 0.1) < 0.33) a = 500; // lungs
        if (Math.abs(nx) < 0.07 && Math.abs(ny) < 0.9) a = 1700; // spine
        v = a + ((x * 11 + y * 7) % 31) - 15;
      }
      // A CT field is a circle: what lies outside was not scanned and holds the padding value, as on a real scanner.
      if (series.padding !== undefined && Math.hypot(x - cols / 2, y - rows / 2) > Math.min(rows, cols) / 2) v = series.padding;
      px[y * cols + x] = series.pr ? v : Math.max(0, v); // unsigned data must not wrap
    }
  }
  return px;
}

const STUDIES = [];
function addStudy(s) { STUDIES.push(s); return s; }

function buildStudies() {
  const now = new Date();
  const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');
  const dayAgo = (n) => new Date(now.getTime() - n * 86400000);

  const mk = (n, patient, date, desc, modality, seriesDefs) => {
    const studyUid = uid(`${n}`);
    const series = seriesDefs.map((d, i) => makeSeries({ studyUid, seriesNo: i + 1, modality, base: n, ...d }));
    return addStudy({
      id: randomUUID(),
      studyUid,
      accession: `ACC${1000 + n}`,
      patient,
      date,
      desc,
      modality,
      status: n % 3 === 0 ? 'REPORTED' : 'RECEIVED',
      priority: n === 2 ? 'STAT' : 'ROUTINE',
      series,
      receivedAt: date.toISOString(),
    });
  };
  const brainSeries = [
    { desc: 'MR HEAD Ax T1', plane: 'AX', rows: 256, cols: 256, count: 24, sliceThickness: 5, spacing: 0.9, wc: 600, ww: 900, slope: 1, intercept: 0, pr: 0, kind: 'mr' },
    { desc: 'MR HEAD Ax T2 FLAIR', plane: 'AX', rows: 256, cols: 256, count: 24, sliceThickness: 5, spacing: 0.9, wc: 600, ww: 900, slope: 1, intercept: 0, pr: 0, kind: 'mr' },
    { desc: 'MR HEAD Sag T1', plane: 'SAG', rows: 256, cols: 256, count: 20, sliceThickness: 6, spacing: 0.9, wc: 600, ww: 900, slope: 1, intercept: 0, pr: 0, kind: 'mr' },
  ];
  const patientA = { id: 'G01-03-09', name: 'DOE^JANE^A', sex: 'F', birth: '19560101' };
  mk(1, patientA, dayAgo(0), 'BRAIN', 'MR', brainSeries);
  mk(2, { id: 'M66-33-35', name: 'ROE^RICHARD', sex: 'M', birth: '19800612' }, dayAgo(0), 'CHEST', 'CT',
    [{ desc: 'Chest 1.25mm Lung', plane: 'AX', rows: 512, cols: 512, count: 40, sliceThickness: 1.25, spacing: 0.7, wc: -600, ww: 1500, slope: 1, intercept: -1024, pr: 1, padding: -2000, kind: 'ct' }]);
  mk(3, { id: 'G01-09-35', name: 'POE^PAT', sex: 'M', birth: '19940210' }, dayAgo(1), 'CHEST', 'DX',
    [{ desc: 'CHEST PA', plane: 'AX', rows: 768, cols: 768, count: 1, sliceThickness: 1, spacing: 0.3, wc: 1000, ww: 1600, slope: 1, intercept: 0, pr: 0, kind: 'dx' }]);
  mk(4, patientA, dayAgo(400), 'BRAIN (prior)', 'MR', brainSeries.slice(0, 2));

  // PET/CT for the fusion view: a 128² / 3 mm CT and 64² / 6 mm PET covering the same 384 mm field in one frame of reference.
  const ctBody = { modality: 'CT', desc: 'CT 3mm', plane: 'AX', rows: 128, cols: 128, count: 64, sliceThickness: 3, spacing: 3, wc: 40, ww: 400, slope: 1, intercept: -1024, pr: 0, kind: 'ct' };
  const pet = (desc, extra = {}) => ({ modality: 'PT', desc, plane: 'AX', rows: 64, cols: 64, count: 32, sliceThickness: 6, spacing: 6, wc: 8000, ww: 16000, slope: 1, intercept: 0, pr: 0, kind: 'pet', ...extra });
  mk(7, { id: 'PETCT-SYNTH', name: 'PHANTOM^PETCT', sex: 'O', birth: '19700101' }, dayAgo(0), 'PET/CT WHOLE BODY', 'PT\\CT', [
    ctBody, pet('PET Uncorrected'), pet('AC PET'),
  ]);
  // A PET/CT whose two series do not share a frame of reference: fusion must be refused.
  mk(8, { id: 'PETCT-NOFOR', name: 'PHANTOM^NOFUSION', sex: 'O', birth: '19700101' }, dayAgo(0), 'PET/CT (unregistered)', 'PT\\CT', [
    ctBody, pet('AC PET', { forTag: 8 }),
  ]);

  if (process.env.MOCK_EXTRA !== '0') {
    // Decoder coverage: the same phantom stored in every transfer syntax the viewer must read.
    const ct = (desc, syntax, extra = {}) => ({ desc, plane: 'AX', rows: 256, cols: 256, count: 6, sliceThickness: 2, spacing: 1, wc: -600, ww: 1500, slope: 1, intercept: -1024, pr: 0, kind: 'ct', syntax, ...extra });
    mk(5, { id: 'CODEC-TEST', name: 'CODEC^TEST', sex: 'O', birth: '20000101' }, dayAgo(0), 'CODEC TEST', 'CT', [
      ct('Explicit VR LE', TS.explicit), ct('RLE Lossless', TS.rle), ct('JPEG-LS Lossless', TS.jpegLsLossless),
      ct('JPEG 2000 Lossless', TS.j2kLossless), ct('JPEG Baseline 8-bit', TS.jpegBaseline, { bits: 8 }),
    ]);
    // Size coverage: a CT the size of a real chest/abdomen/pelvis study.
    mk(6, { id: 'STRESS-2400', name: 'STRESS^LARGE', sex: 'O', birth: '20000101' }, dayAgo(0), 'CT CHEST/ABD/PELVIS (2400 images)', 'CT', [
      { desc: 'Thin 0.6mm', plane: 'AX', rows: 512, cols: 512, count: 2400, sliceThickness: 0.6, spacing: 0.7, wc: 40, ww: 400, slope: 1, intercept: -1024, pr: 0, kind: 'ct' },
    ]);
  }
}
buildStudies();

// ── DICOM JSON helpers ──────────────────────────────────────────────────────
const T = (vr, ...Value) => (Value.length ? { vr, Value } : { vr });
const instanceJson = (st, se, inst) => ({
  '00080005': T('CS', 'ISO_IR 100'),
  '00080016': T('UI', se.modality === 'MR' ? '1.2.840.10008.5.1.4.1.1.4' : se.modality === 'CT' ? '1.2.840.10008.5.1.4.1.1.2' : se.modality === 'PT' ? '1.2.840.10008.5.1.4.1.1.128' : '1.2.840.10008.5.1.4.1.1.1.1'),
  '00080018': T('UI', inst.sopUid),
  '00080020': T('DA', ymdOf(st.date)),
  '00080030': T('TM', '101500'),
  '00080050': T('SH', st.accession),
  '00080060': T('CS', se.modality),
  '00080070': T('LO', 'GE MEDICAL SYSTEMS'),
  '00080080': T('LO', 'MUHIMBILI-MLOGANZILA'),
  '00081030': T('LO', st.desc),
  '0008103E': T('LO', se.desc),
  '00100010': { vr: 'PN', Value: [{ Alphabetic: st.patient.name }] },
  '00100020': T('LO', st.patient.id),
  '00100030': T('DA', st.patient.birth),
  '00100040': T('CS', st.patient.sex),
  '00180015': T('CS', st.modality === 'MR' ? 'HEAD' : 'CHEST'),
  '00180050': T('DS', se.sliceThickness),
  '00181030': T('LO', 'PROTOCOL'),
  '0020000D': T('UI', st.studyUid),
  '0020000E': T('UI', se.seriesUid),
  '00200010': T('SH', String(st.id).slice(0, 8)),
  '00200011': T('IS', se.seriesNo),
  '00200013': T('IS', inst.number),
  '00200032': T('DS', ...inst.position),
  '00200037': T('DS', ...se.orient),
  '00200052': T('UI', se.forUid),
  '00201041': T('DS', inst.position[se.plane === 'AX' ? 2 : se.plane === 'SAG' ? 0 : 1]),
  '00280002': T('US', 1),
  '00280004': T('CS', 'MONOCHROME2'),
  '00280010': T('US', se.rows),
  '00280011': T('US', se.cols),
  '00280030': T('DS', se.spacing, se.spacing),
  '00280100': T('US', se.bits),
  '00280101': T('US', se.bits),
  '00280102': T('US', se.bits - 1),
  '00280103': T('US', se.pr),
  '00281050': T('DS', se.wc),
  '00281051': T('DS', se.ww),
  '00281052': T('DS', se.intercept),
  '00281053': T('DS', se.slope),
  ...(se.padding !== undefined ? { '00280120': T(se.pr ? 'SS' : 'US', se.padding) } : {}),
  ...(se.modality === 'PT' ? { '00541001': T('CS', 'BQML') } : {}),
});
const ymdOf = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');
const qidoStudy = (st) => ({
  '00080020': T('DA', ymdOf(st.date)), '00080050': T('SH', st.accession),
  '00080061': T('CS', st.modality), '00081030': T('LO', st.desc),
  '00100010': { vr: 'PN', Value: [{ Alphabetic: st.patient.name }] },
  '00100020': T('LO', st.patient.id), '00100030': T('DA', st.patient.birth), '00100040': T('CS', st.patient.sex),
  '0020000D': T('UI', st.studyUid),
  '00201206': T('IS', st.series.length), '00201208': T('IS', st.series.reduce((a, s) => a + s.instances.length, 0)),
});
const qidoSeries = (se) => ({
  '00080060': T('CS', se.modality), '0008103E': T('LO', se.desc),
  '0020000D': T('UI', se.studyUid), '0020000E': T('UI', se.seriesUid), '00200011': T('IS', se.seriesNo),
  '00201209': T('IS', se.instances.length),
});

// ── REST payloads ────────────────────────────────────────────────────────────
const summary = (st) => ({
  id: st.id, orthancId: st.id.replace(/-/g, ''), studyInstanceUid: st.studyUid, patientId: st.patient.id,
  patientName: st.patient.name.replace(/\^/g, ' '), studyDate: st.date.toISOString(), description: st.desc,
  modality: st.modality, status: st.status, priority: st.priority, seriesCount: st.series.length,
  imageCount: st.series.reduce((a, s) => a + s.instances.length, 0), receivedAt: st.receivedAt,
});
const detail = (st) => ({
  ...summary(st), accessionNumber: st.accession, updatedAt: st.receivedAt,
  series: st.series.map((s) => ({ id: `${st.id}-${s.seriesNo}`, orthancId: s.seriesUid, seriesNumber: s.seriesNo, description: s.desc, modality: s.modality, imageCount: s.instances.length })),
});

function jwt(exp) {
  const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b({ alg: 'none' })}.${b({ sub: 'mock', exp })}.sig`;
}
const authResponse = () => ({
  accessToken: jwt(Math.floor(Date.now() / 1000) + 3600), refreshToken: `refresh-${randomUUID()}`, tokenType: 'Bearer',
  expiresIn: 3600, username: 'mock', roles: ['ADMIN', 'RADIOLOGIST'], mustChangePassword: false,
});


// ── STOW-RS / saved reading documents (SR annotations, KO key images) ─────────
const MAX_STOW_BYTES = 8 * 1024 * 1024;
const readBuffer = (req, max) => new Promise((resolve, reject) => {
  const chunks = []; let n = 0;
  req.on('data', (d) => { n += d.length; if (n > max) { reject(new Error('too large')); req.destroy(); } else chunks.push(d); });
  req.on('end', () => resolve(Buffer.concat(chunks)));
  req.on('error', reject);
});
function splitMultipart(buf, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType ?? '');
  const b = m?.[1] ?? m?.[2];
  if (!b) return [];
  const delim = Buffer.from(`--${b}`);
  const parts = []; let pos = buf.indexOf(delim);
  while (pos >= 0) {
    const start = pos + delim.length;
    if (buf[start] === 0x2d && buf[start + 1] === 0x2d) break;
    const next = buf.indexOf(delim, start);
    if (next < 0) break;
    const he = buf.indexOf('\r\n\r\n', start);
    parts.push(buf.subarray(he + 4, next - 2));
    pos = next;
  }
  return parts;
}
const first = (v) => (Array.isArray(v) ? v[0] : v);

const reports = new Map();
const corrections = [];

function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body);
  const payload = isBuf ? body : body === undefined ? '' : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': isBuf ? 'application/octet-stream' : 'application/json', ...headers });
  res.end(payload);
}
const readBody = (req) => new Promise((resolve) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => resolve(Buffer.concat(c).toString() || '{}')); });
const studyByUid = (u) => STUDIES.find((s) => s.studyUid === u);
const studyById = (i) => STUDIES.find((s) => s.id === i);

const dicomNodes = new Map();
const nodeOf = (b) => ({
  name: b.name, aet: b.aet, host: b.host, port: b.port, manufacturer: b.manufacturer ?? null, nodeType: b.nodeType,
  location: b.location || null, autoSearch: b.autoSearch !== false,
  permissions: { store: b.allowStore, worklist: b.allowWorklist, find: b.allowFind, move: b.allowMove, get: b.allowGet, storageCommitment: b.allowStorageCommitment },
});

// ── Backups: a stand-in for the server's backup service (a requested run "finishes" after a few seconds) ─────────
const backupDefaults = {
  records: { enabled: true, frequency: 'MONTHLY', time: '02:00', weekday: 7, monthDay: 1 },
  images: { enabled: true, frequency: 'MONTHLY', time: '03:00', weekday: 7, monthDay: 1 },
  keepDays: 365, keepCount: 6,
};
let backupConfig = null;
let backupPending = null;
const hoursAgo = (h) => new Date(Date.now() - h * 3600_000).toISOString();
const backupRun = (what, hours, extra = {}) => ({
  id: randomUUID(), what, trigger: 'SCHEDULED', requestedBy: null, startedAt: hoursAgo(hours), finishedAt: hoursAgo(hours - 0.02),
  status: 'SUCCEEDED', sizeBytes: what === 'images' ? 1_257_000_000 : 21_500_000, message: null, ...extra,
});
const backupRuns = [backupRun('records', 30), backupRun('images', 29), backupRun('records', 750, { status: 'FAILED', sizeBytes: null, message: 'The database could not be reached.' })];
const nextRun = (plan) => {
  const [h, min] = plan.time.split(':').map(Number);
  const at = new Date();
  at.setHours(h, min, 0, 0);
  const matches = () => at > new Date() && (plan.frequency === 'DAILY'
    || (plan.frequency === 'WEEKLY' ? (at.getDay() || 7) === plan.weekday : at.getDate() === plan.monthDay));
  while (!matches()) at.setDate(at.getDate() + 1);
  return at.toISOString();
};
const backupView = () => {
  const config = backupConfig ?? backupDefaults;
  const plans = Object.fromEntries(['records', 'images'].map((k) => [k, {
    nextRunAt: config[k].enabled ? nextRun(config[k]) : null,
    lastSuccessAt: backupRuns.find((r) => r.what === k && r.status === 'SUCCEEDED')?.finishedAt ?? null,
  }]));
  return {
    config, customised: backupConfig !== null, updatedAt: null, updatedBy: null, agentOnline: true, pending: backupPending,
    status: {
      agentSeenAt: new Date().toISOString(), encrypted: false, timeZone: 'Africa/Dar_es_Salaam', running: null, plans,
      runs: backupRuns, freeBytes: 207_000_000_000, offsiteFetchedAt: null,
    },
  };
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname;
  const auth = req.headers.authorization;
  const open = p === '/api/v1/auth/login' || p === '/api/v1/auth/refresh' || p === '/api/v1/auth/logout';
  if (!open && !auth?.startsWith('Bearer ')) return send(res, 401, { error: 'unauthenticated' });

  if (p === '/api/v1/auth/login' && req.method === 'POST') {
    const b = JSON.parse(await readBody(req));
    return b.login === 'mock' && b.password === 'mock' ? send(res, 200, authResponse()) : send(res, 401, { error: 'bad credentials' });
  }
  if (p === '/api/v1/auth/refresh') return send(res, 200, authResponse());
  if (p === '/api/v1/auth/logout') return send(res, 204);

  if (p === '/api/v1/studies' && req.method === 'GET') {
    const q = (url.searchParams.get('q') ?? '').toLowerCase();
    const mod = url.searchParams.get('modality');
    const pid = url.searchParams.get('patientId');
    const from = url.searchParams.get('fromDate'); const to = url.searchParams.get('toDate');
    let rows = STUDIES.filter((s) => (!mod || s.modality === mod) && (!pid || s.patient.id === pid)
      && (!q || `${s.patient.name} ${s.patient.id} ${s.desc}`.toLowerCase().includes(q))
      && (!from || s.date.toISOString().slice(0, 10) >= from) && (!to || s.date.toISOString().slice(0, 10) <= to));
    rows.sort((a, b) => b.date - a.date);
    const size = Number(url.searchParams.get('size') ?? 25); const page = Number(url.searchParams.get('page') ?? 0);
    return send(res, 200, { content: rows.slice(page * size, page * size + size).map(summary), totalElements: rows.length, totalPages: Math.ceil(rows.length / size), size, number: page });
  }
  let m = p.match(/^\/api\/v1\/studies\/([^/]+)$/);
  if (m && req.method === 'GET') { const s = studyById(m[1]); return s ? send(res, 200, detail(s)) : send(res, 404, { error: 'not found' }); }
  m = p.match(/^\/api\/v1\/studies\/([^/]+)\/report$/);
  if (m) {
    if (req.method === 'GET') return reports.has(m[1]) ? send(res, 200, reports.get(m[1])) : send(res, 204);
    if (req.method === 'PUT') {
      const b = JSON.parse(await readBody(req));
      const r = { id: randomUUID(), studyId: m[1], authorId: 'u', authorUsername: 'mock', status: 'DRAFT', content: b.content, impression: b.impression, signedAt: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), addenda: [] };
      reports.set(m[1], r); return send(res, 200, r);
    }
  }
  m = p.match(/^\/api\/v1\/studies\/([^/]+)\/report\/sign$/);
  if (m && req.method === 'POST') { const r = reports.get(m[1]); if (!r) return send(res, 404, {}); r.status = 'SIGNED'; r.signedAt = new Date().toISOString(); return send(res, 200, r); }
  m = p.match(/^\/api\/v1\/studies\/([^/]+)\/corrections(\/\w+)?$/);
  if (m) {
    if (req.method === 'GET') return send(res, 200, corrections.filter((c) => c.studyId === m[1]));
    const b = JSON.parse(await readBody(req));
    corrections.push({ id: randomUUID(), studyId: m[1], action: (m[2] ?? '').slice(1).toUpperCase(), outcome: 'OK', reason: b.reason, performedAt: new Date().toISOString() });
    return send(res, 200, { studyId: m[1], message: 'ok (mock)' });
  }
  if (p === '/api/v1/worklist/modality-counts') return send(res, 200, []);
  if (p === '/api/v1/worklist/external') return send(res, 200, hisOrders(url.searchParams));
  // What the report view will show once a HIS report service is connected; the real server says NOT_CONNECTED today.
  if (p === '/api/v1/worklist/external/report') {
    return send(res, 200, {
      state: 'AVAILABLE',
      report: {
        findings: 'Synthetic findings. No real patient.', impression: 'Synthetic impression.', reportedBy: 'Dr Test',
        reportedAt: '2026-12-01T10:30:00', verifiedBy: null, verifiedAt: null, verified: false,
      },
    });
  }
  if (p === '/api/v1/departments') return send(res, 200, [{ id: randomUUID(), name: 'Radiology', code: 'RAD' }]);
  if (p.startsWith('/api/v1/dicomweb-tokens')) return send(res, 200, []);

  if (p === '/api/v1/admin/backups' && req.method === 'GET') return send(res, 200, backupView());
  if (p === '/api/v1/admin/backups/config' && req.method === 'PUT') { backupConfig = JSON.parse(await readBody(req)); return send(res, 200, backupView()); }
  if (p === '/api/v1/admin/backups/runs' && req.method === 'POST') {
    const what = JSON.parse(await readBody(req)).what.toLowerCase();
    backupPending = { id: randomUUID(), what, requestedBy: 'mock', requestedAt: new Date().toISOString() };
    setTimeout(() => {
      for (const k of ['records', 'images']) if (what === k || what === 'all') backupRuns.unshift(backupRun(k, 0.02, { trigger: 'MANUAL', requestedBy: 'mock' }));
      backupPending = null;
    }, 8000).unref();
    return send(res, 202, backupView());
  }

  // DICOM servers: in-memory stand-in for the node, search and retrieve endpoints (nothing speaks DICOM here).
  if (p === '/api/v1/pacs-connection') return send(res, 200, { aeTitle: 'MLG_PACS', hostIp: '192.168.30.246', hostName: null, port: 4242, warnings: [] });
  if (p === '/api/v1/dicom-nodes') {
    if (req.method === 'GET') return send(res, 200, [...dicomNodes.values()]);
    const n = nodeOf(JSON.parse(await readBody(req))); dicomNodes.set(n.name, n); return send(res, 200, n);
  }
  if (p === '/api/v1/dicom-nodes/sources') return send(res, 200, [...dicomNodes.values()].map(({ name, location, autoSearch }) => ({ name, location, autoSearch })));
  if (p === '/api/v1/dicom-nodes/destinations') return send(res, 200, [...dicomNodes.values()].filter((n) => n.nodeType !== 'PRINTER').map(({ name, location }) => ({ name, location })));
  if (p === '/api/v1/dicom-nodes/received') return send(res, 200, { studyId: STUDIES[0].id });
  m = p.match(/^\/api\/v1\/dicom-nodes\/jobs\/([^/]+)$/);
  if (m) return send(res, 200, { jobId: m[1], state: 'Success', progress: 100, error: null });
  m = p.match(/^\/api\/v1\/dicom-nodes\/([^/]+?)(\/echo|\/query|\/retrieve)?$/);
  if (m) {
    const name = decodeURIComponent(m[1]);
    if (!dicomNodes.has(name)) return send(res, 404, { message: 'DICOM node not found' });
    if (m[2] === '/echo') return send(res, 200, { name, reachable: true, latencyMs: 12, message: 'ok' });
    if (m[2] === '/query') return send(res, 200, [{ studyInstanceUid: '1.2.3.4', patientId: 'REMOTE-1', patientName: 'REMOTE^PATIENT', studyDate: '20261201', studyDescription: 'MR BRAIN (remote)', accessionNumber: 'R1', modalitiesInStudy: 'MR', alreadyInPacs: false, studyTime: '101500', patientSex: 'F', patientBirthDate: '19800214', seriesCount: 4, imageCount: 212, studyId: null }]);
    if (m[2] === '/retrieve') return send(res, 200, { jobId: 'job-1', state: 'Running', progress: 40, error: null });
    if (req.method === 'DELETE') { dicomNodes.delete(name); return send(res, 204); }
    const b = JSON.parse(await readBody(req)); dicomNodes.delete(name); const n = nodeOf(b); dicomNodes.set(n.name, n); return send(res, 200, n);
  }

  // DICOMweb ──────────────────────────────────────────────────────────────────
  if (p.startsWith('/api/v1/dicomweb')) {
    const d = p.replace('/api/v1/dicomweb', '');
    if (d === '/studies') {
      const u = url.searchParams.get('StudyInstanceUID');
      return send(res, 200, STUDIES.filter((s) => !u || s.studyUid === u).map(qidoStudy), { 'Content-Type': 'application/dicom+json' });
    }
    m = d.match(/^\/studies\/([^/]+)\/series$/);
    if (m) {
      const s = studyByUid(m[1]);
      if (!s) return send(res, 404, []);
      const docSeries = [...new Map((s.docs ?? []).map((d) => [d.seriesUid, d])).values()].map((d) => qidoSeries({
        modality: d.modality, desc: d.desc, studyUid: s.studyUid, seriesUid: d.seriesUid, seriesNo: d.seriesNo,
        instances: s.docs.filter((x) => x.seriesUid === d.seriesUid),
      }));
      return send(res, 200, [...s.series.map(qidoSeries), ...docSeries], { 'Content-Type': 'application/dicom+json' });
    }
    m = d.match(/^\/studies\/([^/]+)\/series\/([^/]+)\/instances\/([^/]+)$/);
    if (m && req.method === 'GET') {
      const doc = studyByUid(m[1])?.docs?.find((x) => x.seriesUid === m[2] && x.sopUid === m[3]);
      if (!doc) return send(res, 404, {});
      const body = Buffer.concat([Buffer.from(`--${BOUNDARY}\r\nContent-Type: application/dicom\r\n\r\n`), doc.bytes, Buffer.from(`\r\n--${BOUNDARY}--\r\n`)]);
      res.writeHead(200, { 'Content-Type': `multipart/related; type="application/dicom"; boundary=${BOUNDARY}`, 'Content-Length': body.length });
      return res.end(body);
    }
    m = d.match(/^\/studies(?:\/([^/]+))?$/);
    if (m && req.method === 'POST') {
      const st = m[1] ? studyByUid(m[1]) : null;
      let body;
      try { body = await readBuffer(req, MAX_STOW_BYTES); } catch { return send(res, 413, {}); }
      const stored = []; const failed = [];
      for (const part of splitMultipart(body, req.headers['content-type'])) {
        try {
          const ds = dcm.DicomMetaDictionary.naturalizeDataset(dcm.DicomMessage.readFile(part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength)).dict);
          const study = studyByUid(ds.StudyInstanceUID);
          if (!study || (st && st !== study) || !['SR', 'KO'].includes(ds.Modality)) { console.log('STOW rejected', ds.StudyInstanceUID, ds.Modality, !!study); failed.push(ds.SOPInstanceUID); continue; }
          (study.docs ??= []).push({
            seriesUid: ds.SeriesInstanceUID, sopUid: ds.SOPInstanceUID, modality: ds.Modality, desc: ds.SeriesDescription,
            seriesNo: Number(ds.SeriesNumber), instanceNumber: Number(ds.InstanceNumber), bytes: Buffer.from(part),
          });
          stored.push(ds.SOPInstanceUID);
        } catch (e) { console.log('STOW unreadable:', e.message); failed.push('unreadable'); }
      }
      return send(res, 200, {
        '00081199': { vr: 'SQ', Value: stored.map((u) => ({ '00081155': T('UI', u) })) },
        ...(failed.length ? { '00081198': { vr: 'SQ', Value: failed.map((u) => ({ '00081155': T('UI', u) })) } } : {}),
      }, { 'Content-Type': 'application/dicom+json' });
    }
    m = d.match(/^\/studies\/([^/]+)\/series\/([^/]+)\/metadata$/);
    if (m) {
      const docs = studyByUid(m[1])?.docs?.filter((x) => x.seriesUid === m[2]);
      if (docs?.length) return send(res, 200, docs.map((x) => ({ '00080018': T('UI', x.sopUid), '00200013': T('IS', x.instanceNumber), '00080060': T('CS', x.modality) })), { 'Content-Type': 'application/dicom+json' });
    }
    if (m) {
      const st = studyByUid(m[1]); const se = st?.series.find((x) => x.seriesUid === m[2]);
      return se ? send(res, 200, se.instances.map((i) => instanceJson(st, se, i)), { 'Content-Type': 'application/dicom+json' }) : send(res, 404, []);
    }
    m = d.match(/^\/studies\/([^/]+)\/series\/([^/]+)\/instances\/([^/]+)\/frames\/1$/);
    if (m) {
      const st = studyByUid(m[1]); const se = st?.series.find((x) => x.seriesUid === m[2]);
      const idx = se?.instances.findIndex((i) => i.sopUid === m[3]) ?? -1;
      if (!se || idx < 0) return send(res, 404, {});
      const inst = se.instances[idx];
      let payload;
      if (se.syntax === TS.explicit) {
        // The 2400-image study would hold ~1.2 GB if cached; its frames are cheap to regenerate.
        const px = inst.pixels ?? phantomPixels(se, idx);
        if (se.instances.length <= 100) inst.pixels = px;
        payload = Buffer.from(px.buffer, px.byteOffset, px.byteLength);
      } else {
        inst.encoded ??= Buffer.from(await encodeFrame(se.syntax, Uint16Array.from(phantomPixels(se, idx)), se.rows, se.cols, se.bits));
        payload = inst.encoded;
      }
      const body = Buffer.concat([
        // The Cornerstone loader reads the transfer syntax from the part's own Content-Type.
        Buffer.from(`--${BOUNDARY}\r\nContent-Type: application/octet-stream; transfer-syntax=${se.syntax}\r\n\r\n`),
        payload,
        Buffer.from(`\r\n--${BOUNDARY}--\r\n`),
      ]);
      res.writeHead(200, { 'Content-Type': `multipart/related; type="application/octet-stream"; transfer-syntax=${se.syntax}; boundary=${BOUNDARY}`, 'Content-Length': body.length });
      return res.end(body);
    }
  }
  return send(res, 404, { error: `mock: no route for ${req.method} ${p}` });
});

server.listen(PORT, '127.0.0.1', () => console.log(`mock PACS on http://127.0.0.1:${PORT} (login mock/mock, ${STUDIES.length} synthetic studies)`));
