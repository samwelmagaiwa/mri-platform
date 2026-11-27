import { Injectable, inject } from '@angular/core';
import { Observable, firstValueFrom } from 'rxjs';
import { TokenService } from '../auth/token.service';
import { AuthService } from '../auth/auth.service';

/** One server-sent event from /api/v1/worklist/events. */
export interface WorklistEvent {
  type: string;
  data: string;
}

/**
 * Live worklist updates (server-sent events) with the JWT in the Authorization header.
 *
 * The browser's EventSource cannot send headers, so it was rejected with 401 and retried
 * every 15 s forever. This reads the same text/event-stream with fetch(), refreshes the
 * token once on 401, and reconnects with back-off when the server closes the stream
 * (it does so every 5 minutes by design).
 */
@Injectable({ providedIn: 'root' })
export class WorklistEventsService {
  private readonly tokens = inject(TokenService);
  private readonly auth = inject(AuthService);

  /** Emits each event until unsubscribed; reconnects automatically. */
  events(): Observable<WorklistEvent> {
    return new Observable<WorklistEvent>((subscriber) => {
      const controller = new AbortController();
      let retryDelay = 2_000;
      let stopped = false;

      const run = async (): Promise<void> => {
        while (!stopped) {
          try {
            const res = await this.open(controller.signal);
            if (res.status === 401) {
              // Access token expired: refresh once, then reconnect immediately.
              await firstValueFrom(this.auth.refresh());
              continue;
            }
            if (!res.ok || !res.body) {
              throw new Error(`HTTP ${res.status}`);
            }
            retryDelay = 2_000;
            await readStream(res.body, (event) => subscriber.next(event));
          } catch {
            if (stopped || controller.signal.aborted) return;
          }
          if (stopped) return;
          await sleep(retryDelay);
          retryDelay = Math.min(retryDelay * 2, 60_000);
        }
      };
      void run();

      return () => {
        stopped = true;
        controller.abort();
      };
    });
  }

  private open(signal: AbortSignal): Promise<Response> {
    const token = this.tokens.getAccessToken();
    return fetch('/api/v1/worklist/events', {
      headers: { Accept: 'text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      cache: 'no-store',
      signal,
    });
  }
}

/** Parses text/event-stream: blocks separated by a blank line, "event:" and "data:" fields. */
async function readStream(body: ReadableStream<Uint8Array>, emit: (e: WorklistEvent) => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n?/g, '\n');
    let sep: number;
    while ((sep = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      let type = 'message';
      const data: string[] = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) type = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
        // lines starting with ':' are heartbeats/comments
      }
      if (data.length) emit({ type, data: data.join('\n') });
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
