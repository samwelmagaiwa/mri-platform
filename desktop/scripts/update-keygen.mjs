// Creates the Ed25519 key pair that signs application updates.
//
//   node scripts/update-keygen.mjs [path-to-private-key]
//
// The PRIVATE key is written to a file outside the repository (default: ~/.mnh-pacs/update-signing.pem) and is never
// printed. Whoever holds it can publish updates that every installed copy will accept: keep it on the publisher's
// machine only, back it up somewhere safe and private, and never commit, e-mail or paste it. The PUBLIC key is
// printed as PEM: paste it into src/main/update-key.ts and rebuild. Existing keys are never overwritten.
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const target = path.resolve(process.argv[2] ?? path.join(os.homedir(), '.mnh-pacs', 'update-signing.pem'));

const rel = path.relative(repoRoot, target);
if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
  console.error('Refusing to put the private key inside the repository. Choose a path outside it.');
  process.exit(2);
}
if (fs.existsSync(target)) {
  console.error(`A key already exists at ${target}. It is never overwritten: delete it yourself if you really mean to replace it\n(every installed copy would then need the new public key, i.e. a new installer by hand).`);
  process.exit(2);
}

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
fs.writeFileSync(target, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });

console.log(`Private key written to ${target} (not shown).`);
console.log('Public key — put this in src/main/update-key.ts:\n');
console.log(publicKey.export({ type: 'spki', format: 'pem' }));
