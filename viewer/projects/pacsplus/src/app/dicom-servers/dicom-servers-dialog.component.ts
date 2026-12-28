import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DialogRef } from '@angular/cdk/dialog';
import { firstValueFrom } from 'rxjs';
import { DialogFrameComponent } from '../ui/dialog-frame.component';
import { MessageService } from '../ui/messages.service';
import { apiError } from '../core/api-error';
import { I18nService } from '../core/i18n/i18n.service';
import { TPipe } from '../core/i18n/t.pipe';
import { DicomServersApi, OwnDicomAddress, ServerNode } from './dicom-servers.api';
import { ServerErrors, ServerForm, emptyServer, formOf, toSaveRequest, validateServer } from './server-form';

/** Administrator screen for the servers studies are retrieved from. The server checks the role on every call. */
@Component({
  selector: 'pp-dicom-servers-dialog',
  standalone: true,
  imports: [FormsModule, DialogFrameComponent, TPipe],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <pp-dialog-frame [title]="'ds.title' | t" (closed)="ref.close()">
      <div class="cols">
        <div class="list">
          @for (n of servers(); track n.name) {
            <button type="button" class="item" [class.on]="editing()?.name === n.name" (click)="select(n)">
              <strong>{{ n.name }}</strong><span>{{ n.location }} · {{ n.host }}:{{ n.port }}</span>
            </button>
          } @empty {
            @if (!loading()) { <div class="dim">{{ 'ds.none' | t }}</div> }
          }
          <button type="button" class="pp-btn" (click)="startNew()">{{ 'ds.add' | t }}</button>
        </div>

        <form class="form" (ngSubmit)="save()" autocomplete="off">
          <h2>{{ (editing() ? 'ds.editTitle' : 'ds.newTitle') | t }}</h2>
          <label>{{ 'ds.name' | t }}<input class="pp-input" name="name" [(ngModel)]="f.name" maxlength="64" /></label>
          @if (errors().name; as k) { <div class="err">{{ k | t }}</div> }
          <label>{{ 'ds.host' | t }}<input class="pp-input" name="host" [(ngModel)]="f.host" maxlength="253" placeholder="192.168.30.230" /></label>
          @if (errors().host; as k) { <div class="err">{{ k | t }}</div> }
          <label>{{ 'ds.location' | t }}<input class="pp-input" name="location" [(ngModel)]="f.location" maxlength="64" /></label>
          <label>{{ 'ds.aet' | t }}<input class="pp-input" name="aet" [(ngModel)]="f.aet" maxlength="16" /></label>
          @if (errors().aet; as k) { <div class="err">{{ k | t }}</div> }
          <label>{{ 'ds.port' | t }}<input class="pp-input" name="port" type="number" min="1" max="65535" [(ngModel)]="f.port" /></label>
          @if (errors().port; as k) { <div class="err">{{ k | t }}</div> }
          <label class="check"><input type="checkbox" name="auto" [(ngModel)]="f.autoSearch" /> {{ 'ds.autoSearch' | t }}</label>
          <div class="row">
            <button type="submit" class="pp-btn primary" [disabled]="busy()">{{ 'common.save' | t }}</button>
            @if (editing()) {
              <button type="button" class="pp-btn" [disabled]="busy()" (click)="test()">{{ 'ds.test' | t }}</button>
              <button type="button" class="pp-btn danger" [disabled]="busy()" (click)="remove()">{{ 'common.delete' | t }}</button>
            }
          </div>
          @if (message(); as m) { <div [class]="m.ok ? 'ok' : 'err'" role="status">{{ m.text }}</div> }
        </form>
      </div>

      @if (own(); as o) {
        <div class="own">
          <div>{{ 'ds.register' | t }}</div>
          <div><b>{{ 'ds.aet' | t }}</b> {{ o.aeTitle ?? ('ds.notSet' | t) }} · <b>{{ 'ds.ourHost' | t }}</b> {{ o.hostIp ?? o.hostName ?? ('ds.notSet' | t) }} · <b>{{ 'ds.port' | t }}</b> {{ o.port }}</div>
          @for (w of o.warnings; track w) { <div class="warn">{{ w }}</div> }
        </div>
      }
      <p class="dim note">{{ 'ds.streamingNote' | t }}</p>
      <ng-container footer>
        <button type="button" class="pp-btn" (click)="ref.close()">{{ 'common.close' | t }}</button>
      </ng-container>
    </pp-dialog-frame>`,
  styles: [`
    .cols { display: grid; grid-template-columns: 220px 340px; gap: 14px; }
    .list { display: flex; flex-direction: column; gap: 4px; max-height: 340px; overflow: auto; }
    .item { display: flex; flex-direction: column; text-align: left; padding: 5px 8px; background: #4b4c51; color: var(--pp-text); border: 1px solid #1e1e20; border-radius: 3px; cursor: default; }
    .item span { color: var(--pp-text-dim); font-size: 11px; }
    .item.on { background: var(--pp-accent); color: #fff; } .item.on span { color: #e8f2fb; }
    .form { display: flex; flex-direction: column; gap: 6px; } h2 { margin: 0; font-size: 13px; }
    label { display: grid; grid-template-columns: 110px 1fr; align-items: center; gap: 8px; }
    label.check { display: flex; }
    .row { display: flex; gap: 8px; margin-top: 4px; }
    .own { margin-top: 10px; padding: 8px 10px; background: #2f3033; border-radius: 3px; max-width: 574px; }
    .note { max-width: 574px; margin: 8px 0 0; }
    .dim { color: var(--pp-text-dim); } .err { color: #ff8e8a; } .ok { color: var(--pp-ok); } .warn { color: var(--pp-warn); }`],
})
export class DicomServersDialogComponent implements OnInit {
  readonly ref = inject<DialogRef<void>>(DialogRef);
  private readonly api = inject(DicomServersApi);
  private readonly i18n = inject(I18nService);
  private readonly messages = inject(MessageService);

  /** Every node, scanners included: a new server must not take a name one of them has. */
  private readonly nodes = signal<ServerNode[]>([]);
  readonly servers = computed(() => this.nodes().filter((n) => n.nodeType === 'REMOTE_PACS' || n.nodeType === 'WORKSTATION'));
  readonly editing = signal<ServerNode | null>(null);
  readonly errors = signal<ServerErrors>({});
  readonly message = signal<{ ok: boolean; text: string } | null>(null);
  readonly own = signal<OwnDicomAddress | null>(null);
  readonly loading = signal(true);
  readonly busy = signal(false);
  f: ServerForm = emptyServer();

  ngOnInit(): void {
    void this.load();
    // Help text only: without it the servers can still be managed.
    this.api.ownAddress().subscribe({ next: (o) => this.own.set(o), error: () => this.own.set(null) });
  }

  select(n: ServerNode): void {
    this.editing.set(n);
    this.f = formOf(n);
    this.errors.set({});
    this.message.set(null);
  }

  startNew(): void {
    this.editing.set(null);
    this.f = emptyServer();
    this.errors.set({});
    this.message.set(null);
  }

  async save(): Promise<void> {
    const existing = this.editing();
    const others = this.nodes().filter((n) => n.name !== existing?.name).map((n) => n.name);
    const errors = validateServer(this.f, others);
    this.errors.set(errors);
    if (Object.keys(errors).length) return;
    await this.run('ds.saveFail', async () => {
      const saved = await firstValueFrom(this.api.save(existing?.name ?? null, toSaveRequest(this.f, existing)));
      await this.load();
      this.select(this.nodes().find((n) => n.name === saved.name) ?? saved);
      this.message.set({ ok: true, text: this.i18n.t('ds.saved') });
    });
  }

  /** Tests the server as saved, which is what the PACS will use. */
  async test(): Promise<void> {
    const n = this.editing();
    if (!n) return;
    await this.run('ds.testFail', async () => {
      const res = await firstValueFrom(this.api.echo(n.name));
      this.message.set({ ok: res.reachable, text: res.reachable ? this.i18n.t('ds.testOk', { ms: res.latencyMs }) : this.i18n.t('ds.testFail') });
    });
  }

  async remove(): Promise<void> {
    const n = this.editing();
    if (!n || !(await this.messages.confirm(this.i18n.t('ds.deleteQ', { name: n.name }), this.i18n.t('common.delete'), this.i18n.t('common.delete'), true))) return;
    await this.run('ds.deleteFail', async () => {
      await firstValueFrom(this.api.delete(n.name));
      await this.load();
      this.startNew();
    });
  }

  private async load(): Promise<void> {
    try {
      this.nodes.set(await firstValueFrom(this.api.list()));
    } catch (e) {
      this.message.set({ ok: false, text: apiError(e, this.i18n, 'ds.loadFail') });
    } finally {
      this.loading.set(false);
    }
  }

  private async run(fallback: 'ds.saveFail' | 'ds.testFail' | 'ds.deleteFail', work: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.message.set(null);
    try {
      await work();
    } catch (e) {
      this.message.set({ ok: false, text: apiError(e, this.i18n, fallback) });
    } finally {
      this.busy.set(false);
    }
  }
}
