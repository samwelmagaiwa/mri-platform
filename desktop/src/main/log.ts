import { app } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';

const MAX_BYTES = 1024 * 1024;
let file: string | null = null;

function target(): string {
  if (!file) {
    const dir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(dir, { recursive: true });
    file = path.join(dir, 'main.log');
  }
  return file;
}

/**
 * Small append-only log with one rotated generation. It records what the app did (file exports,
 * session ends, blocked requests), never patient data, tokens or file contents.
 */
export function log(level: 'info' | 'warn' | 'error', message: string): void {
  const line = `${new Date().toISOString()} ${level.toUpperCase()} ${message.replace(/[\r\n]+/g, ' ').slice(0, 500)}\n`;
  try {
    const f = target();
    if (fs.existsSync(f) && fs.statSync(f).size > MAX_BYTES) fs.renameSync(f, `${f}.1`);
    fs.appendFileSync(f, line, { mode: 0o600 });
  } catch {
    /* logging must never break the app */
  }
  if (!app.isPackaged) console.log(line.trimEnd());
}
