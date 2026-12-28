import { Component, OnInit, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { StudyService } from '../../core/services/study.service';

/** Why a share link could not be opened, as the person who clicked it should read it. */
export function shareLinkProblem(err: unknown): string {
  switch ((err as HttpErrorResponse | undefined)?.status) {
    case 400:
    case 404:
      return 'This link is not valid. Check that the whole address was copied, or ask for a new link.';
    case 410:
      return 'This link has expired or was withdrawn. Ask the sender for a new one.';
    case 403:
      return 'Your account is not allowed to open studies. Ask an administrator for access.';
    case 429:
      return 'Too many attempts. Wait a minute and try again.';
    case 0:
      return 'Cannot reach the server. Check your network connection and try again.';
    default:
      return 'The link could not be opened. Please try again.';
  }
}

/**
 * Opened from a shared study link (`/share/<token>`). The route is behind the sign-in guard, so the user is signed in
 * by now. The token only says which study was shared: the study itself is read through the normal, authorised API.
 */
@Component({
    selector: 'app-share-link-open',
    imports: [MatButtonModule, MatIconModule, MatProgressSpinnerModule],
    template: `
    <div class="wrap">
      <div class="card">
        @if (problem(); as text) {
          <mat-icon class="icon bad">link_off</mat-icon>
          <h1>Cannot open this link</h1>
          <p role="alert">{{ text }}</p>
          <button mat-flat-button color="primary" (click)="toWorklist()">Go to Worklist</button>
        } @else {
          <mat-progress-spinner mode="indeterminate" diameter="40" />
          <h1>Opening the shared study…</h1>
        }
      </div>
    </div>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
    .wrap { display: flex; align-items: center; justify-content: center; min-height: 100vh; background: #f5f7fa; }
    .card { background: #fff; border-radius: 12px; padding: 48px 56px; text-align: center; max-width: 420px;
            width: 100%; box-shadow: 0 4px 24px rgba(0,0,0,.10); }
    h1 { margin: 16px 0 12px; font-size: 1.4rem; color: #263238; font-weight: 700; }
    p { color: #546e7a; margin: 0 0 24px; line-height: 1.5; }
    .icon { font-size: 56px; width: 56px; height: 56px; }
    .bad { color: #ef5350; }
  `]
})
export class ShareLinkOpenComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly studies = inject(StudyService);

  readonly problem = signal('');

  ngOnInit(): void {
    const token = this.route.snapshot.paramMap.get('token') ?? '';
    this.studies.resolveShareLink(token).subscribe({
      // replaceUrl: the token must not stay in the browser history once it has been used.
      next: ({ studyId }) => void this.router.navigate(['/study', studyId], { replaceUrl: true }),
      error: (err) => this.problem.set(shareLinkProblem(err)),
    });
  }

  toWorklist(): void {
    void this.router.navigate(['/worklist'], { replaceUrl: true });
  }
}
