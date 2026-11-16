import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { ResearchExportRequest } from '../../core/models/study.model';
import { ResearchExportService } from '../../core/services/study.service';
import { AuthService } from '../../core/auth/auth.service';

@Component({
  selector: 'app-research-export',
  standalone: true,
  imports: [
    CommonModule, ReactiveFormsModule,
    MatButtonModule, MatCardModule, MatFormFieldModule,
    MatIconModule, MatInputModule, MatProgressBarModule,
    MatToolbarModule, MatButtonToggleModule,
  ],
  templateUrl: './research-export.component.html',
  styleUrl: './research-export.component.scss',
})
export class ResearchExportComponent implements OnInit {
  private readonly svc = inject(ResearchExportService);
  private readonly snack = inject(MatSnackBar);
  private readonly fb = inject(FormBuilder);
  readonly auth = inject(AuthService);

  readonly requests = signal<ResearchExportRequest[]>([]);
  readonly loading = signal(false);
  readonly submitting = signal(false);
  readonly viewMode = signal<'mine' | 'pending'>('mine');

  readonly form = this.fb.nonNullable.group({
    title:       ['', [Validators.required, Validators.maxLength(160)]],
    description: ['', Validators.required],
    criteria:    [''],
  });

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    const obs = this.viewMode() === 'pending' ? this.svc.listPending() : this.svc.listMine();
    obs.subscribe({
      next: (r) => { this.requests.set(r); this.loading.set(false); },
      error: () => this.loading.set(false),
    });
  }

  onModeChange(mode: 'mine' | 'pending'): void {
    this.viewMode.set(mode);
    this.load();
  }

  submit(): void {
    if (this.form.invalid) { this.form.markAllAsTouched(); return; }
    this.submitting.set(true);
    this.svc.submit(this.form.getRawValue()).subscribe({
      next: () => {
        this.snack.open('Export request submitted', undefined, { duration: 2000 });
        this.form.reset();
        this.submitting.set(false);
        this.load();
      },
      error: () => { this.snack.open('Submit failed', 'Dismiss', { duration: 3000 }); this.submitting.set(false); },
    });
  }

  review(id: string, decision: 'APPROVED' | 'REJECTED'): void {
    const comment = decision === 'REJECTED' ? prompt('Rejection reason (optional):') ?? '' : '';
    this.svc.review(id, decision, comment).subscribe({
      next: () => { this.snack.open(`Request ${decision.toLowerCase()}`, undefined, { duration: 2000 }); this.load(); },
      error: () => this.snack.open('Review failed', 'Dismiss', { duration: 3000 }),
    });
  }

  statusClass(s: string): string {
    return ({ PENDING: 're-status--pending', APPROVED: 're-status--approved',
              REJECTED: 're-status--rejected', EXPORTED: 're-status--exported' })[s] ?? '';
  }

  formatDate(d: string): string {
    return new Date(d).toLocaleDateString('en-GB', { dateStyle: 'medium' });
  }
}
