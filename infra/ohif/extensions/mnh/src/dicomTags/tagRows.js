/**
 * DICOM tag listing for the DICOM Tags panel: turns one naturalized instance (OHIF's metadata,
 * keyed by DICOM keyword) into flat, sorted rows, with sequences expanded item by item.
 * Pure functions with the DICOM dictionary passed in, so they are testable without the viewer.
 *
 * A row: { id, tag: '(0010,0010)', vr, keyword, value, depth, parentId, kind }
 *   kind: 'element' | 'sequence' | 'item'
 */

const HEX_KEY = /^[0-9A-Fa-f]{8}$/;

/** Formats eight hex digits as '(GGGG,EEEE)'. */
export function formatTag(hex) {
  const upper = hex.toUpperCase();
  return `(${upper.slice(0, 4)},${upper.slice(4, 8)})`;
}

/** The hex digits of a tag or a typed tag number: '(0010,0010)', '0010,0010', '00100010' → '00100010'. */
export function tagDigits(text) {
  return String(text).replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
}

const asArray = value => (Array.isArray(value) ? value : [value]);

function formatValue(value) {
  if (value === null || value === undefined) {
    return '';
  }
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
    return '[binary]';
  }
  if (Array.isArray(value)) {
    return value.map(formatValue).join('\\');
  }
  if (typeof value === 'object') {
    if (value.Alphabetic !== undefined) {
      return String(value.Alphabetic);
    }
    if (value.InlineBinary !== undefined) {
      return '[inline binary]';
    }
    if (value.BulkDataURI !== undefined) {
      return '[bulk data]';
    }
    return '';
  }
  return String(value);
}

/** Tag, VR and keyword for one metadata key, or null when the key is not a DICOM attribute. */
function describeKey(key, nameMap) {
  const info = nameMap[key];
  if (info) {
    return { tag: info.tag, vr: info.vr, keyword: key.replace(/^RETIRED_/, '') };
  }
  if (HEX_KEY.test(key)) {
    return { tag: formatTag(key), vr: '', keyword: 'Private tag' };
  }
  // OHIF adds non-DICOM fields (imageId, wadoRoot, ...) to its instances: not tags, not shown.
  return null;
}

const byTag = (a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0);

/**
 * All tags of a naturalized instance as flat rows in tag order, sequences followed by their
 * items and the items' tags (one level deeper each).
 */
export function buildTagRows(instance, nameMap) {
  const rows = [];
  let nextId = 0;

  const walk = (dataset, depth, parentId) => {
    const entries = Object.keys(dataset || {})
      .filter(key => key !== '_vrMap')
      .map(key => ({ key, info: describeKey(key, nameMap) }))
      .filter(entry => entry.info)
      .sort((a, b) => byTag(a.info, b.info));

    for (const { key, info } of entries) {
      const value = dataset[key];
      const id = `r${nextId++}`;
      if (info.vr === 'SQ') {
        const items = value === null || value === undefined ? [] : asArray(value);
        rows.push({ id, ...info, value: `${items.length} item${items.length === 1 ? '' : 's'}`, depth, parentId, kind: 'sequence' });
        items.forEach((item, index) => {
          const itemId = `r${nextId++}`;
          rows.push({ id: itemId, tag: '(FFFE,E000)', vr: '', keyword: `Item #${index + 1}`, value: '', depth: depth + 1, parentId: id, kind: 'item' });
          walk(item, depth + 2, itemId);
        });
      } else {
        rows.push({ id, ...info, value: formatValue(value), depth, parentId, kind: 'element' });
      }
    }
  };

  walk(instance, 0, null);
  return rows;
}

/** Whether a row matches a search: keyword or value text, or a tag number with or without the comma. */
export function rowMatches(row, query) {
  const text = query.trim().toLowerCase();
  if (!text) {
    return true;
  }
  if (row.keyword.toLowerCase().includes(text) || row.value.toLowerCase().includes(text)) {
    return true;
  }
  const digits = tagDigits(text);
  // A tag search needs enough hex digits to mean a tag ('0010' and up), and only hex input.
  return digits.length >= 4 && /^[\s(),0-9a-f]+$/.test(text) && tagDigits(row.tag).includes(digits);
}

/** The rows matching a search, plus the sequences and items they sit in, in their original order. */
export function filterRows(rows, query) {
  if (!query.trim()) {
    return rows;
  }
  const byId = new Map(rows.map(row => [row.id, row]));
  const keep = new Set();
  for (const row of rows) {
    if (rowMatches(row, query)) {
      for (let r = row; r && !keep.has(r.id); r = byId.get(r.parentId)) {
        keep.add(r.id);
      }
    }
  }
  return rows.filter(row => keep.has(row.id));
}

/** Curated patient and study details, in reading order, with dates and names made readable. */
export const PATIENT_INFO_FIELDS = [
  { group: 'Patient', keyword: 'PatientName', label: 'Name' },
  { group: 'Patient', keyword: 'PatientID', label: 'Patient ID' },
  { group: 'Patient', keyword: 'PatientBirthDate', label: 'Birth date' },
  { group: 'Patient', keyword: 'PatientSex', label: 'Sex' },
  { group: 'Patient', keyword: 'PatientAge', label: 'Age' },
  { group: 'Patient', keyword: 'PatientWeight', label: 'Weight (kg)' },
  { group: 'Study', keyword: 'AccessionNumber', label: 'Accession no.' },
  { group: 'Study', keyword: 'StudyDate', label: 'Study date' },
  { group: 'Study', keyword: 'StudyTime', label: 'Study time' },
  { group: 'Study', keyword: 'StudyDescription', label: 'Description' },
  { group: 'Study', keyword: 'ReferringPhysicianName', label: 'Referring physician' },
  { group: 'Study', keyword: 'InstitutionName', label: 'Institution' },
  { group: 'Series', keyword: 'Modality', label: 'Modality' },
  { group: 'Series', keyword: 'SeriesNumber', label: 'Series no.' },
  { group: 'Series', keyword: 'SeriesDescription', label: 'Description' },
  { group: 'Series', keyword: 'BodyPartExamined', label: 'Body part' },
  { group: 'Series', keyword: 'ProtocolName', label: 'Protocol' },
  { group: 'Image', keyword: 'InstanceNumber', label: 'Instance no.' },
  { group: 'Image', keyword: 'SliceThickness', label: 'Slice thickness (mm)' },
  { group: 'Image', keyword: 'PixelSpacing', label: 'Pixel spacing (mm)' },
  { group: 'Image', keyword: 'Rows', label: 'Rows' },
  { group: 'Image', keyword: 'Columns', label: 'Columns' },
  { group: 'Equipment', keyword: 'Manufacturer', label: 'Manufacturer' },
  { group: 'Equipment', keyword: 'ManufacturerModelName', label: 'Model' },
  { group: 'Equipment', keyword: 'StationName', label: 'Station' },
];

const DATE_KEYWORDS = new Set(['PatientBirthDate', 'StudyDate']);
const TIME_KEYWORDS = new Set(['StudyTime']);
const NAME_KEYWORDS = new Set(['PatientName', 'ReferringPhysicianName']);

function readable(keyword, raw) {
  const value = formatValue(raw);
  if (DATE_KEYWORDS.has(keyword) && /^\d{8}$/.test(value)) {
    return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
  }
  if (TIME_KEYWORDS.has(keyword) && /^\d{4}/.test(value)) {
    const seconds = /^\d{6}/.test(value) ? `:${value.slice(4, 6)}` : '';
    return `${value.slice(0, 2)}:${value.slice(2, 4)}${seconds}`;
  }
  if (NAME_KEYWORDS.has(keyword)) {
    return value
      .split('^')
      .map(part => part.trim())
      .filter(Boolean)
      .join(', ');
  }
  return value;
}

/** The curated fields present in the instance: [{ group, label, keyword, tag, value }]. */
export function patientInfoRows(instance, nameMap) {
  return PATIENT_INFO_FIELDS.map(field => ({
    ...field,
    tag: nameMap[field.keyword]?.tag ?? '',
    value: instance ? readable(field.keyword, instance[field.keyword]) : '',
  })).filter(row => row.value !== '');
}
