import { Component, OnInit, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { DatePipe } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatSlideToggleChange, MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatDialogRef } from '@angular/material/dialog';
import { AnalysisService } from '../../core/services/analysis.service';
import { AuthService } from '../../core/auth/auth.service';
import { AiModelSwitch } from '../../core/ai/ai-functions';

/**
 * Administrator on/off switches for each AI model.
 *
 * The API is the enforcement point: a switched-off model is refused when an analysis is
 * requested and is never offered in the viewer's "Run AI" list. This panel only reflects
 * and changes that state; non-administrators see it read-only.
 */
@Component({
    selector: 'app-ai-model-switches',
    imports: [DatePipe, MatIconModule, MatButtonModule, MatSlideToggleModule, MatProgressBarModule,
        MatTooltipModule],
    templateUrl: './ai-model-switches.component.html',
    styleUrl: './ai-model-switches.component.scss',
    changeDetection: ChangeDetectionStrategy.Eager,
    host: { '[class.in-dialog]': 'inDialog' }
})
export class AiModelSwitchesComponent implements OnInit {
  /** Present when opened as a pop-up from the AI Model Registry ("AI models on / off"). */
  private readonly dialogRef = inject(MatDialogRef<AiModelSwitchesComponent>, { optional: true });
  readonly inDialog = this.dialogRef !== null;

  private readonly service = inject(AnalysisService);
  private readonly auth = inject(AuthService);
  private readonly snackBar = inject(MatSnackBar);

  readonly models = signal<AiModelSwitch[]>([]);
  readonly loading = signal(false);
  readonly loadError = signal<string | null>(null);
  readonly busyId = signal<string | null>(null);
  readonly isAdmin = this.auth.isAdmin;
  readonly enabledCount = computed(() => this.models().filter(m => m.enabled).length);

  ngOnInit(): void {
    this.load();
  }

  close(): void {
    this.dialogRef?.close();
  }

  load(): void {
    this.loading.set(true);
    this.loadError.set(null);
    this.service.listAiModels().subscribe({
      next: list => {
        this.models.set(list);
        this.loading.set(false);
      },
      error: err => {
        this.loadError.set(err.error?.error ?? 'Could not load the AI model switches.');
        this.loading.set(false);
      },
    });
  }

  toggle(model: AiModelSwitch, change: MatSlideToggleChange): void {
    const wanted = change.checked;
    // Keep the toggle showing the server's state until the server confirms the change.
    change.source.checked = model.enabled;
    if (!this.isAdmin() || this.busyId()) return;

    this.busyId.set(model.id);
    this.service.setAiModelEnabled(model.id, wanted).subscribe({
      next: updated => {
        this.models.update(list => list.map(m => (m.id === updated.id ? updated : m)));
        this.busyId.set(null);
        this.snackBar.open(
          `${updated.name} switched ${updated.enabled ? 'ON — it can now be run' : 'OFF — it can no longer be run'}`,
          'OK', { duration: 4000 });
      },
      error: err => {
        this.busyId.set(null);
        this.snackBar.open(err.error?.error ?? `Could not switch ${model.name}`, 'Dismiss',
          { panelClass: 'snack-error' });
      },
    });
  }
}
