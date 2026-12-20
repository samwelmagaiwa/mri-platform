import { app } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { normalizeServerUrl } from './security';

interface StoredConfig {
  serverUrl?: string;
}

function configPath(): string {
  return path.join(app.getPath('userData'), 'config.json');
}

/** Persistent, non-secret settings (the PACS server address). Validated again on every read. */
export class Config {
  private serverUrl: string | null = null;

  load(): void {
    let candidate: string | undefined;
    try {
      candidate = (JSON.parse(fs.readFileSync(configPath(), 'utf8')) as StoredConfig).serverUrl;
    } catch {
      /* first run or unreadable file */
    }
    candidate ??= process.env['MNH_PACS_SERVER'];
    const n = candidate ? normalizeServerUrl(candidate) : null;
    this.serverUrl = n && n.ok ? n.url : null;
  }

  get server(): string | null {
    return this.serverUrl;
  }

  get secure(): boolean {
    return this.serverUrl?.startsWith('https:') ?? false;
  }

  setServer(url: string): { ok: true; serverUrl: string; secureTransport: boolean } | { ok: false; error: string } {
    const n = normalizeServerUrl(url);
    if (!n.ok) return n;
    this.serverUrl = n.url;
    try {
      fs.mkdirSync(path.dirname(configPath()), { recursive: true });
      fs.writeFileSync(configPath(), JSON.stringify({ serverUrl: n.url } satisfies StoredConfig), { mode: 0o600 });
    } catch {
      return { ok: false, error: 'The address could not be saved.' };
    }
    return { ok: true, serverUrl: n.url, secureTransport: n.secure };
  }
}
