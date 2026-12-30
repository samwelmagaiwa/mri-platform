// Prepares a release for the update server: copies the installer, writes latest.json (version, size, SHA-512, notes)
// and signs it with the update signing key.
//
//   npm run dist                       # builds release/MNH-Mloganzila PACS Setup <version>.exe
//   node scripts/publish-update.mjs [--notes "What changed"] [--key path] [--out dir]
//
// The key defaults to $MNH_UPDATE_KEY or ~/.mnh-pacs/update-signing.pem (create it once with update-keygen.mjs).
// The output folder (default release/updates) is what goes to the server's /updates/ folder; the script verifies its own
// output against the public key built into the application before it finishes. Nothing is uploaded by this script.
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = (f) => path.join(root, 'dist', 'main', f);
if (!fs.existsSync(dist('update-manifest.js'))) {
  console.error('The desktop code is not built. Run "npm run build" first.');
  process.exit(2);
}
const { createManifest, signManifest, verifyManifest, installerFileName } = require(dist('update-manifest.js'));
const { UPDATE_PUBLIC_KEY } = require(dist('update-key.js'));

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}
const fail = (m) => { console.error(m); process.exit(2); };

const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const source = path.join(root, 'release', `MNH-Mloganzila PACS Setup ${version}.exe`);
if (!fs.existsSync(source)) fail(`Installer not found: ${source}\nRun "npm run dist" first (the version comes from package.json: ${version}).`);

const keyPath = path.resolve(arg('key') ?? process.env.MNH_UPDATE_KEY ?? path.join(os.homedir(), '.mnh-pacs', 'update-signing.pem'));
if (!fs.existsSync(keyPath)) fail(`Signing key not found: ${keyPath}\nCreate it once with: node scripts/update-keygen.mjs`);

const notes = arg('notes');
if (notes !== undefined && notes.length > 500) fail('Notes are limited to 500 characters.');
const out = path.resolve(arg('out') ?? path.join(root, 'release', 'updates'));

const installer = fs.readFileSync(source);
const sha512 = crypto.createHash('sha512').update(installer).digest('hex');
const manifest = createManifest({ version, size: installer.length, sha512, publishedAt: new Date(), notes });
const signature = signManifest(Buffer.from(manifest), fs.readFileSync(keyPath, 'utf8'));

// The signature must verify with the key that is built into the application, or no installed copy would accept it.
try {
  verifyManifest(Buffer.from(manifest), signature, UPDATE_PUBLIC_KEY);
} catch {
  fail('The signing key does not match the public key built into the application (src/main/update-key.ts). Nothing was written.');
}

fs.mkdirSync(out, { recursive: true });
const name = installerFileName(version);
fs.copyFileSync(source, path.join(out, name));
// Publish the manifest last: clients only see a release once everything it names is already there.
fs.writeFileSync(path.join(out, 'latest.json.sig'), signature);
fs.writeFileSync(path.join(out, 'latest.json'), manifest);

console.log(`Release ${version} prepared in ${out}`);
console.log(`  ${name}  ${(installer.length / 1048576).toFixed(1)} MB  sha512 ${sha512.slice(0, 16)}…`);
console.log('  latest.json, latest.json.sig (signature verified)');
console.log(`  notes users will see: ${notes ?? '(none)'}`);
console.log('Copy these three files to the server\'s updates folder (see docs/desktop-updates.md).');
