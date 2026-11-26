import { Component, Input, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Clipboard } from '@angular/cdk/clipboard';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { ConfirmDialogComponent } from '../../shared/components/confirm-dialog/confirm-dialog.component';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatChipsModule } from '@angular/material/chips';
import { ShareLink } from '../../core/models/study.model';
import { StudyService } from '../../core/services/study.service';

@Component({
  selector: 'app-share-links',
  standalone: true,
  imports: [
    CommonModule,
    MatButtonModule, MatCardModule, MatIconModule,
    MatProgressBarModule, MatTooltipModule, MatChipsModule, MatDialogModule,
  ],
  templateUrl: './share-links.component.html',
  styleUrl: './share-links.component.scss',
})
export class ShareLinksComponent implements OnInit {
  @Input() studyId!: string;

  private readonly svc = inject(StudyService);
  private readonly snack = inject(MatSnackBar);
  // CDK Clipboard also works over plain HTTP (navigator.clipboard needs HTTPS or localhost).
  private readonly clipboard = inject(Clipboard);
  private readonly dialog = inject(MatDialog);

  readonly links = signal<ShareLink[]>([]);
  readonly loading = signal(false);
  readonly creating = signal(false);
  readonly newToken = signal<string | null>(null);

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.svc.listShareLinks(this.studyId).subscribe({
      next: (l) => { this.links.set(l); this.loading.set(false); },
      error: () => this.loading.set(false),
    });
  }

  create(): void {
    this.creating.set(true);
    this.svc.createShareLink(this.studyId).subscribe({
      next: (l: any) => {
        this.newToken.set((l as any).rawToken ?? null);
        this.creating.set(false);
        this.load();
      },
      error: () => { this.snack.open('Failed to create link', 'Dismiss', { duration: 3000 }); this.creating.set(false); },
    });
  }

  revoke(linkId: string): void {
    this.dialog.open(ConfirmDialogComponent, {
      data: { message: 'Revoke this share link?', danger: true },
      width: '400px',
    }).afterClosed().subscribe(ok => {
      if (!ok) return;
      this.svc.revokeShareLink(this.studyId, linkId).subscribe({
        next: () => { this.snack.open('Link revoked', undefined, { duration: 2000 }); this.load(); },
        error: () => this.snack.open('Failed to revoke', 'Dismiss', { duration: 3000 }),
      });
    });
  }

  copyLink(token: string): void {
    const url = `${window.location.origin}/share/${token}`;
    this.snack.open(this.clipboard.copy(url) ? 'Link copied to clipboard' : `Copy failed. Link: ${url}`,
      undefined, { duration: 4000 });
  }

  formatDate(d: string): string {
    return new Date(d).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  }

  isExpired(expiresAt: string): boolean {
    return new Date(expiresAt) < new Date();
  }
}
