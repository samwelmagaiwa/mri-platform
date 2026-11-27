// Registers the MNH extensions and modes (copied into the OHIF workspace by the Dockerfile) with
// the OHIF app, before `pnpm install`:
//   - platform/app/pluginConfig.json : so OHIF loads them
//   - platform/app/package.json      : as workspace dependencies, so the app can import them
// Fails loudly if a package is missing, so a broken registration never reaches the image.
//
// Usage: node register-plugins.mjs <OHIF repo root>
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: register-plugins.mjs <OHIF repo root>');
  process.exit(2);
}

const PLUGINS = [
  { kind: 'extensions', dir: 'extensions/mnh' },
  { kind: 'modes', dir: 'modes/mnh-reading' },
];

const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
const writeJson = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n');

const pluginConfigPath = join(root, 'platform/app/pluginConfig.json');
const appPackagePath = join(root, 'platform/app/package.json');
const pluginConfig = readJson(pluginConfigPath);
const appPackage = readJson(appPackagePath);
appPackage.dependencies = appPackage.dependencies || {};

for (const { kind, dir } of PLUGINS) {
  const manifest = join(root, dir, 'package.json');
  if (!existsSync(manifest)) {
    console.error(`register-plugins: ${dir}/package.json not found`);
    process.exit(1);
  }
  const { name } = readJson(manifest);
  if (!pluginConfig[kind].some(p => p.packageName === name)) {
    pluginConfig[kind].push({ packageName: name, version: '3.13.15' });
  }
  appPackage.dependencies[name] = 'workspace:*';
  console.log(`register-plugins: ${kind} ← ${name}`);
}

// MNH Reading serves /ohif/viewer, the address the MNH app opens, so OHIF's default mode (same
// route) is unregistered. MNH Reading still builds on its code; OHIF's plain viewer remains at
// /ohif/basic as the fallback.
const REPLACED_MODE = '@ohif/mode-longitudinal';
const before = pluginConfig.modes.length;
pluginConfig.modes = pluginConfig.modes.filter(p => p.packageName !== REPLACED_MODE);
if (pluginConfig.modes.length !== before - 1) {
  console.error(`register-plugins: expected to unregister ${REPLACED_MODE} once`);
  process.exit(1);
}
if (!pluginConfig.modes.some(p => p.packageName === '@ohif/mode-basic')) {
  console.error('register-plugins: @ohif/mode-basic (the fallback viewer) is not registered');
  process.exit(1);
}
console.log(`register-plugins: modes ✗ ${REPLACED_MODE} (MNH Reading serves /ohif/viewer)`);

writeJson(pluginConfigPath, pluginConfig);
writeJson(appPackagePath, appPackage);
