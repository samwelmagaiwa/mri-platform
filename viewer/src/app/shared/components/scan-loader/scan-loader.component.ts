import {
  ChangeDetectionStrategy, Component, DestroyRef, OnInit, effect, inject, input, signal,
} from '@angular/core';

/** Time constant of the estimate: ~40 % after 3 s, ~75 % after 10 s, ~88 % after 20 s. */
const TAU_MS = 6_000;
/** The estimate never passes this until the caller reports the work as done. */
const CEILING = 92;

/**
 * Branded loader: the MNH crest inside a stylised MRI gantry (orbiting gradient
 * coils, a laser line sweeping the bore, signal pulses), with one status line and
 * a percentage.
 *
 * The viewer (OHIF in an iframe) reports no loading progress, so the percentage is
 * an eased estimate that slows down towards {@link CEILING} and jumps to 100 % when
 * `done` turns true. Motion stops for users who ask for reduced motion.
 */
@Component({
  selector: 'app-scan-loader',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './scan-loader.component.html',
  styleUrl: './scan-loader.component.scss',
})
export class ScanLoaderComponent implements OnInit {
  /** Status line, e.g. "Retrieving DICOM images…". */
  readonly message = input('');
  /** True once the work has finished: the percentage completes to 100 %. */
  readonly done = input(false);

  readonly percent = signal(0);

  private readonly destroyRef = inject(DestroyRef);
  private started = 0;

  constructor() {
    effect(() => {
      if (this.done()) this.percent.set(100);
    });
  }

  ngOnInit(): void {
    this.started = performance.now();
    const timer = setInterval(() => {
      if (this.done()) return;
      const elapsed = performance.now() - this.started;
      this.percent.set(Math.floor(CEILING * (1 - Math.exp(-elapsed / TAU_MS))));
    }, 120);
    this.destroyRef.onDestroy(() => clearInterval(timer));
  }
}
