import { Component, OnInit, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatChipsModule } from '@angular/material/chips';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { FhirOrder } from '../../core/models/study.model';
import { FhirOrderService } from '../../core/services/study.service';
import { AuthService } from '../../core/auth/auth.service';
import { hasAccess } from '../../core/auth/feature-access';

@Component({
    selector: 'app-fhir-orders',
    imports: [
        CommonModule, ReactiveFormsModule,
        MatButtonModule, MatCardModule, MatChipsModule, MatFormFieldModule,
        MatIconModule, MatInputModule, MatProgressBarModule,
        MatToolbarModule, MatTooltipModule, MatButtonToggleModule,
    ],
    templateUrl: './fhir-orders.component.html',
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './fhir-orders.component.scss'
})
export class FhirOrdersComponent implements OnInit {
  private readonly svc = inject(FhirOrderService);
  private readonly snack = inject(MatSnackBar);
  private readonly auth = inject(AuthService);

  /** Matching an order to a study (API: FhirOrderController). */
  readonly canMatch = computed(() => hasAccess(this.auth.currentUser()?.roles, 'fhir_order_management'));

  readonly orders = signal<FhirOrder[]>([]);
  readonly loading = signal(false);
  readonly viewMode = signal<'all' | 'pending'>('all');
  readonly matchStudyId = new FormControl('');
  readonly matchingOrderId = signal<string | null>(null);

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    const obs = this.viewMode() === 'pending' ? this.svc.listPending() : this.svc.listAll();
    obs.subscribe({
      next: (o) => { this.orders.set(o); this.loading.set(false); },
      error: () => this.loading.set(false),
    });
  }

  onModeChange(mode: 'all' | 'pending'): void {
    this.viewMode.set(mode);
    this.load();
  }

  match(orderId: string): void {
    const studyId = this.matchStudyId.value?.trim();
    if (!studyId) { this.snack.open('Enter a Study ID', 'Dismiss', { duration: 3000 }); return; }
    this.matchingOrderId.set(orderId);
    this.svc.match(orderId, studyId).subscribe({
      next: () => {
        this.snack.open('Order matched', undefined, { duration: 2000 });
        this.matchStudyId.reset();
        this.matchingOrderId.set(null);
        this.load();
      },
      error: (e) => {
        this.snack.open(e?.error?.message || 'Match failed', 'Dismiss', { duration: 4000 });
        this.matchingOrderId.set(null);
      },
    });
  }

  statusClass(status: string): string {
    return { PENDING: 'fhir-status--pending', MATCHED: 'fhir-status--matched', CANCELLED: 'fhir-status--cancelled' }[status] ?? '';
  }

  formatDate(d: string): string {
    return new Date(d).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' });
  }
}
