import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

const { scripts } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')) as {
  scripts: Record<string, string>;
};

/**
 * `npm run publish-update -- --notes "…"` must hand the notes over unchanged. On Windows npm escapes the added
 * arguments to suit the first command of a script, but appends them to the last one. A script starting with a batch
 * file (npm, tsc) and ending in node therefore gave users release notes with a ^ before every space. The build runs
 * from the pre-script instead, which npm gives no arguments.
 */
test('publishing runs a single node command, so release notes arrive as typed', () => {
  assert.match(scripts['publish-update'] ?? '', /^node [^&|;]+$/);
  assert.equal(scripts['prepublish-update'], 'npm run build');
});
