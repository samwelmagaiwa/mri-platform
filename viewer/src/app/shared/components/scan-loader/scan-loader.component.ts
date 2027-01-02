import {
  ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, signal,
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
 * Where the work reports its progress, that is the percentage shown. The viewer
 * (OHIF in an iframe) reports none, so there it is an eased estimate that slows down
 * towards {@link CEILING} and jumps to 100 % when `done` turns true. Motion stops for
 * users who ask for reduced motion.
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
  /** The real progress (0..100) when the caller knows it, else null. */
  readonly progress = input<number | null>(null);
  /** A small side-by-side version, for work that runs beside what the user is doing. */
  readonly compact = input(false);

  /** The eased estimate while the work runs. */
  private readonly estimate = signal(0);
  /** The percentage shown: the real progress or else the estimate, then 100 % once the work is done. */
  readonly percent = computed(() => (this.done() ? 100 : this.progress() ?? this.estimate()));

  private readonly destroyRef = inject(DestroyRef);
  private started = 0;

  ngOnInit(): void {
    this.started = performance.now();
    const timer = setInterval(() => {
      if (this.done()) return;
      const elapsed = performance.now() - this.started;
      this.estimate.set(Math.floor(CEILING * (1 - Math.exp(-elapsed / TAU_MS))));
    }, 120);
    this.destroyRef.onDestroy(() => clearInterval(timer));
  }
}
