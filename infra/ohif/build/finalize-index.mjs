// Finalises OHIF's built index.html for MNH, at image build time:
//   - our page title
//   - a cache-buster on app-config.js (it is mounted at runtime and changes without a rebuild)
//   - the MNH customisations (index-head-extra.html) just before </head>
// Fails the build loudly if OHIF's markup no longer has what we expect, instead of shipping a
// silently broken viewer.
//
// Usage: node finalize-index.mjs <dist/index.html> <index-head-extra.html> <app-config version>
import { readFileSync, writeFileSync } from 'node:fs';

const [indexPath, extraPath, configVersion] = process.argv.slice(2);
if (!indexPath || !extraPath || !configVersion) {
  console.error('usage: finalize-index.mjs <index.html> <extra.html> <app-config version>');
  process.exit(2);
}

let html = readFileSync(indexPath, 'utf8');
const extra = readFileSync(extraPath, 'utf8');

function replaceOnce(pattern, replacement, what) {
  const matches = html.match(new RegExp(pattern.source, pattern.flags.replace('g', '') + 'g'));
  if (!matches || matches.length !== 1) {
    console.error(`finalize-index: expected exactly one ${what}, found ${matches ? matches.length : 0}`);
    process.exit(1);
  }
  html = html.replace(pattern, replacement);
}

replaceOnce(/<title>[^<]*<\/title>/, '<title>MNH 3D PACS - Muhimbili National Hospital</title>', '<title>');
replaceOnce(/src="\/app-config\.js(\?v=[^"]*)?"/, `src="/app-config.js?v=${configVersion}"`, 'app-config.js script');
replaceOnce(/<\/head>/, `${extra}</head>`, '</head>');

writeFileSync(indexPath, html);
console.log(`finalize-index: ${indexPath} finalised (app-config v=${configVersion}, +${extra.length} chars)`);
