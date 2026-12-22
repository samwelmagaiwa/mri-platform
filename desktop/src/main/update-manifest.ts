import * as crypto from 'node:crypto';
import type { UpdateErrorCode } from '../shared/update-types';

/**
 * The signed description of a release, `latest.json`, and the checks a client makes before trusting it.
 *
 * Updates travel over the hospital network, often plain HTTP, and the installer carries no Windows code-signing
 * certificate, so neither TLS nor Authenticode can vouch for them. Instead the publisher signs `latest.json` with an
 * Ed25519 key whose public half is built into the application. `latest.json` names the installer and its SHA-512, so
 * one signature covers the installer as well: a server, a proxy or anyone on the wire can withhold an update but
 * cannot make a computer run software the publisher did not sign.
 */

export const MANIFEST_SCHEMA = 1;
export const PRODUCT = 'mnh-pacs';
export const MAX_MANIFEST_BYTES = 8 * 1024;
export const MAX_INSTALLER_BYTES = 500 * 1024 * 1024;
const MAX_NOTES = 500;

export class UpdateError extends Error {
  constructor(readonly code: UpdateErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'UpdateError';
  }
}

export interface UpdateManifest {
  schema: number;
  product: string;
  version: string;
  file: string;
  size: number;
  sha512: string;
  publishedAt: string;
  notes?: string;
}

const VERSION_RE = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;
const SHA512_RE = /^[0-9a-f]{128}$/;
const SIGNATURE_RE = /^[A-Za-z0-9+/]{86}==$/; // 64 bytes, base64
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

/** `1.2.3` as numbers, or null for anything else (no pre-release tags: a release is always three numbers). */
export function parseVersion(v: unknown): [number, number, number] | null {
  if (typeof v !== 'string') return null;
  const m = VERSION_RE.exec(v);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** Negative when `a` is older than `b`, positive when newer, 0 when equal. Unparseable versions throw. */
export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) throw new UpdateError('invalid', 'Not a version.');
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/** The installer's file name for a version: fixed shape, so it can never carry a path or a query. */
export function installerFileName(version: string): string {
  if (!parseVersion(version)) throw new UpdateError('invalid', 'Not a version.');
  return `MNH-Mloganzila PACS-Setup-${version}.exe`;
}

function publicKey(pem: string): crypto.KeyObject {
  try {
    const key = crypto.createPublicKey(pem);
    if (key.asymmetricKeyType !== 'ed25519') throw new Error('wrong key type');
    return key;
  } catch {
    throw new UpdateError('signature', 'The built-in update key is not usable.');
  }
}

/** Signs a manifest's exact bytes; the result is the base64 text stored next to it as `latest.json.sig`. */
export function signManifest(manifest: Uint8Array, privateKeyPem: string): string {
  const key = crypto.createPrivateKey(privateKeyPem);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('The signing key must be an Ed25519 key.');
  return crypto.sign(null, Buffer.from(manifest), key).toString('base64');
}

/** The text of a manifest for a release. Key order and layout are fixed, so the same input signs to the same bytes. */
export function createManifest(info: { version: string; size: number; sha512: string; publishedAt: Date; notes?: string }): string {
  const m: UpdateManifest = {
    schema: MANIFEST_SCHEMA,
    product: PRODUCT,
    version: info.version,
    file: installerFileName(info.version),
    size: info.size,
    sha512: info.sha512,
    publishedAt: info.publishedAt.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    ...(info.notes ? { notes: info.notes } : {}),
  };
  validateManifest({ ...m });
  return `${JSON.stringify(m, null, 2)}\n`;
}

function validateManifest(m: Record<string, unknown>): UpdateManifest {
  const bad = (why: string): never => { throw new UpdateError('invalid', why); };
  if (m['schema'] !== MANIFEST_SCHEMA) bad('schema');
  if (m['product'] !== PRODUCT) bad('product');
  const version = m['version'];
  if (typeof version !== 'string' || !parseVersion(version)) return bad('version');
  if (m['file'] !== installerFileName(version)) bad('file');
  const size = m['size'];
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 1 || size > MAX_INSTALLER_BYTES) return bad('size');
  const sha = m['sha512'];
  if (typeof sha !== 'string' || !SHA512_RE.test(sha)) return bad('sha512');
  const at = m['publishedAt'];
  if (typeof at !== 'string' || !ISO_RE.test(at) || !Number.isFinite(Date.parse(at))) return bad('publishedAt');
  let notes: string | undefined;
  if (m['notes'] !== undefined) {
    if (typeof m['notes'] !== 'string') return bad('notes');
    notes = m['notes'].replace(CONTROL_CHARS, '').trim().slice(0, MAX_NOTES);
  }
  return { schema: MANIFEST_SCHEMA, product: PRODUCT, version, file: m['file'] as string, size, sha512: sha, publishedAt: at, ...(notes ? { notes } : {}) };
}

/**
 * Checks the signature over the manifest's exact bytes, and only then reads it. Anything unsigned, signed by another
 * key, oversized or malformed is refused; the values that come out are all strictly validated.
 */
export function verifyManifest(manifest: Uint8Array, signatureBase64: string, publicKeyPem: string): UpdateManifest {
  if (manifest.length === 0 || manifest.length > MAX_MANIFEST_BYTES) throw new UpdateError('invalid', 'size');
  const sig = signatureBase64.trim();
  if (!SIGNATURE_RE.test(sig)) throw new UpdateError('signature', 'format');
  let ok = false;
  try {
    ok = crypto.verify(null, Buffer.from(manifest), publicKey(publicKeyPem), Buffer.from(sig, 'base64'));
  } catch (e) {
    if (e instanceof UpdateError) throw e;
  }
  if (!ok) throw new UpdateError('signature', 'mismatch');
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(manifest).toString('utf8'));
  } catch {
    throw new UpdateError('invalid', 'json');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new UpdateError('invalid', 'shape');
  return validateManifest(parsed as Record<string, unknown>);
}
