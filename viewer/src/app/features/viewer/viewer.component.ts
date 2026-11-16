import {
  Component,
  OnInit,
  OnDestroy,
  inject,
  signal,
  computed,
  NgZone,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HttpClient } from '@angular/common/http';
import { interval, Subscription, switchMap, of, catchError, map } from 'rxjs';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { MatCardModule } from '@angular/material/card';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSnackBar } from '@angular/material/snack-bar';
import { StudyService } from '../../core/services/study.service';
import { AnalysisService } from '../../core/services/analysis.service';
import { AuthService } from '../../core/auth/auth.service';
import { StudyDetail } from '../../core/models/study.model';
import { AnalysisJob, SuggestedRegion } from '../../core/models/analysis.model';
import { StatusBadgeComponent } from '../../shared/components/status-badge/status-badge.component';

const POLL_INTERVAL_MS = 2_000;
const IN_FLIGHT_STATUSES = new Set(['QUEUED', 'RUNNING']);
import { AiPlan, fallbackPlan } from '../../core/ai/ai-functions';

@Component({
  selector: 'app-viewer',
  standalone: true,
  imports: [
    CommonModule,
    StatusBadgeComponent,
    MatCardModule,
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
    MatTooltipModule,
    RouterLink,
  ],
  templateUrl: './viewer.component.html',
  styleUrl: './viewer.component.scss',
})
export class ViewerComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly studyService = inject(StudyService);
  private readonly analysisService = inject(AnalysisService);
  private readonly auth = inject(AuthService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly snackBar = inject(MatSnackBar);
  private readonly http = inject(HttpClient);
  private readonly ngZone = inject(NgZone);

  readonly studyId = signal<string>('');
  readonly study = signal<StudyDetail | null>(null);
  readonly job = signal<AnalysisJob | null>(null);
  readonly regions = signal<SuggestedRegion[]>([]);

  // ── Study info panel ─────────────────────────────────────────────────────
  readonly drawerTab = signal<'series' | 'info'>('series');
  readonly dicomMeta = signal<Record<string, { vr: string; Value?: unknown[] }> | null>(null);

  // ── Right panel tabs ──────────────────────────────────────────────────────
  readonly rightPanelTab = signal<'dicom-tags' | 'ai'>('dicom-tags');
  readonly dicomTagSearch = signal<string>('');

  readonly allDicomTags = computed(() => {
    const meta = this.dicomMeta();
    if (!meta) return [];
    const search = this.dicomTagSearch().toLowerCase();
    return Object.entries(meta)
      .map(([tag, entry]) => ({
        tag: `(${tag.slice(0, 4)},${tag.slice(4)})`,
        vr: entry.vr,
        value: this.dicomStr(tag),
        raw: tag,
      }))
      .filter(t =>
        !search ||
        t.tag.includes(search) ||
        t.value.toLowerCase().includes(search) ||
        t.vr.toLowerCase().includes(search)
      );
  });

  readonly loading = signal(true);
  readonly triggeringAnalysis = signal(false);

  // ── "Run AI" model picker ────────────────────────────────────────────────
  readonly aiMenuOpen = signal(false);
  readonly aiPlan = signal<AiPlan | null>(null);
  readonly aiPlanLoading = signal(false);
  readonly aiSelected = signal<Set<string>>(new Set());
  /** Models that can run on this study: fit it, installed, and switched on by an administrator. */
  readonly runnableFunctions = computed(() =>
    (this.aiPlan()?.functions ?? []).filter(f => f.applicable && f.installed && f.enabled !== false));

  // ── OHIF loading state ────────────────────────────────────────────────────
  readonly ohifLoading = signal(true);
  readonly ohifLoadingText = signal('Connecting to DICOM server…');
  private ohifLoadTimer?: ReturnType<typeof setTimeout>;
  /** Listener ref kept so we can removeEventListener on destroy */
  private ohifMessageListener?: (e: MessageEvent) => void;

  // ── Series UIDs from QIDO-RS (seriesInstanceUid → used in OHIF URL) ───────
  readonly seriesUidMap = signal<Record<string, string>>({});
  readonly selectedSeriesUid = signal<string | null>(null);

  // ── 3D & OHIF Toolbar State ──────────────────────────────────────────────
  readonly activeTool = signal<string>('window-level');
  readonly isMeasurementMenuOpen = signal(false);
  readonly isMoreToolsMenuOpen = signal(false);
  readonly is3dPresetMenuOpen = signal(false);
  readonly layoutMode = signal<'1-up' | '2-up' | '4-up' | '3D-MPR'>('1-up');
  readonly is3dRendering = signal(false);
  readonly activePreset = signal<string>('Brain Soft Tissue');

  // Interactive Viewport controls
  readonly currentSlice = signal(18);
  readonly totalSlices = signal(36);
  readonly zoomLevel = signal(100);
  readonly windowWidth = signal(350);
  readonly windowLevel = signal(50);
  readonly rotationDeg = signal(0);
  readonly isInverted = signal(false);
  readonly isFlippedH = signal(false);
  readonly showSegmentationOverlay = signal(true);
  readonly isCinePlaying = signal(false);
  private cineIntervalId?: any;

  // Tools list for Measurement Dropdown
  readonly measurementTools = [
    { id: 'length', name: 'Length', icon: 'ruler-outline', shortcut: 'L' },
    { id: 'bidirectional', name: 'Bidirectional', icon: 'swap-outline', shortcut: 'B' },
    { id: 'annotation', name: 'Annotation', icon: 'edit-2-outline', shortcut: 'A' },
    { id: 'ellipse', name: 'Ellipse ROI', icon: 'radio-button-off-outline', shortcut: 'E' },
    { id: 'rectangle', name: 'Rectangle ROI', icon: 'square-outline', shortcut: 'R' },
    { id: 'circle', name: 'Circle ROI', icon: 'globe-outline', shortcut: 'C' },
    { id: 'freehand', name: 'Freehand ROI', icon: 'brush-outline', shortcut: 'F' },
    { id: 'spline', name: 'Spline ROI', icon: 'trending-up-outline', shortcut: 'S' },
    { id: 'livewire', name: 'Livewire Tool', icon: 'flash-outline', shortcut: 'W' },
  ];

  // Tools list for More Tools (C-arrow) Dropdown
  readonly moreTools = [
    { id: 'reset-view', name: 'Reset View', icon: 'refresh-outline' },
    { id: 'rotate-right', name: 'Rotate Right (90°)', icon: 'corner-down-right-outline' },
    { id: 'flip-horizontal', name: 'Flip Horizontal', icon: 'flip-outline' },
    { id: 'slice-sync', name: 'Image Slice Sync', icon: 'link-2-outline' },
    { id: 'reference-lines', name: 'Reference Lines', icon: 'grid-outline' },
    { id: 'image-overlay', name: 'Image Overlay (AI)', icon: 'layers-outline' },
    { id: 'stack-scroll', name: 'Stack Scroll', icon: 'arrow-ios-downward-outline' },
    { id: 'invert', name: 'Invert Color', icon: 'color-palette-outline' },
    { id: 'probe', name: 'Probe (HU Value)', icon: 'radio-button-on-outline' },
    { id: 'cine', name: 'Cine Loop Player', icon: 'play-circle-outline' },
    { id: 'angle', name: 'Angle Measurement', icon: 'compass-outline' },
    { id: 'cobb-angle', name: 'Cobb Angle', icon: 'pie-chart-outline' },
    { id: 'zoom-in', name: 'Zoom-in Magnifier', icon: 'search-outline' },
    { id: 'calibration', name: 'Calibration', icon: 'options-2-outline' },
    { id: 'dicom-tags', name: 'DICOM Tag Browser', icon: 'file-text-outline' },
    { id: '3d-mpr', name: '3D MPR Multi-Planar', icon: 'cube-outline' },
    { id: '3d-volume', name: '3D Volume Rendering', icon: 'video-outline' },
  ];

  // 3D Volume Rendering Presets (Exact OHIF / Medical standards)
  readonly presets3D = [
    'Brain Soft Tissue',
    'Brain Angio / Vessels',
    'Bone & Cranium',
    'MIP (Max Intensity Projection)',
    'MinIP (Min Intensity)',
    'VR Muscle & Soft Tissue',
  ];

  readonly ohifUrl = computed<SafeResourceUrl | null>(() => {
    const s = this.study();
    if (!s || !s.studyInstanceUid) return null;

    const explicitSeries = this.selectedSeriesUid();

    const port = window.location.port;
    const devMode = port !== '' && port !== '80' && port !== '443';
    const base = devMode
      ? `${window.location.protocol}//${window.location.hostname}/ohif/viewer`
      : '/ohif/viewer';

    // Do NOT pass 'SeriesInstanceUIDs' in the query params. In OHIF v3, SeriesInstanceUIDs
    // acts as an exclusive filter, causing OHIF to retrieve ONLY that single series and
    // hiding all other series of the study from the left thumbnail panel.
    // By passing only StudyInstanceUIDs, OHIF retrieves ALL series of the study (all 7 series, 2379 images).
    // If a specific series is explicitly selected, pass 'initialSeriesInstanceUID' to guide hanging protocol.
    const params = new URLSearchParams({
      StudyInstanceUIDs: s.studyInstanceUid,
    });
    if (explicitSeries) {
      params.set('initialSeriesInstanceUID', explicitSeries);
    }
    return this.sanitizer.bypassSecurityTrustResourceUrl(`${base}?${params.toString()}`);
  });

  readonly isAnalysisInFlight = computed(() => {
    const j = this.job();
    return j != null && IN_FLIGHT_STATUSES.has(j.status);
  });

  readonly canTriggerAnalysis = computed(() => {
    const s = this.study();
    const j = this.job();
    // PENDING_REVIEW = earlier AI results exist; re-running (e.g. other models) is allowed.
    const triggerableStatuses = new Set(['RECEIVED', 'ASSIGNED', 'IN_REVIEW', 'PENDING_REVIEW']);
    return s != null && triggerableStatuses.has(s.status) && (j == null || (!IN_FLIGHT_STATUSES.has(j.status)));
  });

  readonly pendingRegionCount = computed(() =>
    this.regions().filter(r => r.reviewStatus === 'PENDING').length
  );

  private pollSub?: Subscription;

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('studyId') ?? '';
    this.studyId.set(id);
    this.auth.storeTokenForViewer(); // write JWT to localStorage before OHIF iframe loads
    this.loadStudy(id);
    this.loadJob(id);
    this.registerOhifMessageListener();
  }

  ngOnDestroy(): void {
    this.pollSub?.unsubscribe();
    this.stopCine();
    this.auth.clearViewerToken();
    clearTimeout(this.ohifLoadTimer);
    if (this.ohifMessageListener) {
      window.removeEventListener('message', this.ohifMessageListener);
    }
  }

  onIframeLoad(): void {
    // OHIF fires 'load' once the HTML is parsed; actual image rendering starts later.
    // Use a heuristic timeout: 10s base + 15ms per image in the selected series,
    // capped at 90s. The postMessage listener (registerOhifMessageListener) will
    // clear the overlay earlier if OHIF signals that a frame has rendered.
    this.ohifLoadingText.set('Retrieving DICOM images…');
    clearTimeout(this.ohifLoadTimer);

    // Find the instance count of the currently selected series from study data.
    const selectedUid = this.selectedSeriesUid();
    const study = this.study();
    const selectedSeries = study?.series?.find(s => {
      const map = this.seriesUidMap();
      return Object.values(map).includes(selectedUid ?? '') &&
             map[String(s.seriesNumber)] === selectedUid;
    });
    const instanceCount = selectedSeries?.imageCount ?? study?.imageCount ?? 100;

    // OHIF v3 does not post "image rendered" messages to the parent window, so the
    // old heuristic (10 s + 15 ms per image, up to 90 s) kept this overlay on top of a
    // viewer that was already working. OHIF shows its own per-viewport progress, so
    // hand over to it shortly after its page has loaded.
    void instanceCount;
    this.ohifLoadTimer = setTimeout(() => this.ohifLoading.set(false), 2_500);
  }

  /**
   * Listens for postMessage events broadcast by OHIF / Cornerstone3D.
   * OHIF v3 emits events on the parent window for certain viewer lifecycle hooks.
   * We use these to dismiss the loading overlay as soon as the first frame renders,
   * rather than waiting for the full heuristic timeout.
   */
  private registerOhifMessageListener(): void {
    this.ohifMessageListener = (event: MessageEvent) => {
      // Trust messages from same origin or Nginx dev port (http://localhost)
      const allowedOrigins = new Set([
        window.location.origin,
        `${window.location.protocol}//${window.location.hostname}`,
        `${window.location.protocol}//${window.location.hostname}:80`,
      ]);
      if (!allowedOrigins.has(event.origin)) return;
      const data = event.data;
      if (!data || typeof data !== 'object') return;

      // OHIF v3 / Cornerstone3D fires these event types on the parent window
      // when the viewport has rendered its first image successfully.
      const readyTypes = new Set([
        'VIEWER_STATUS_CHANGED',
        'CORNERSTONE_TOOLS_MOUSE_MOVE',
        'CORNERSTONE_STACK_VIEWPORT_NEW_IMAGE',
        'MEASUREMENT_ADDED',
        'ohif-viewer-ready',
      ]);

      if (readyTypes.has(data.type) || data.eventName?.includes('IMAGE_RENDERED')) {
        this.ngZone.run(() => {
          clearTimeout(this.ohifLoadTimer);
          this.ohifLoading.set(false);
        });
      }
    };
    window.addEventListener('message', this.ohifMessageListener);
  }

  selectSeries(seriesUid: string): void {
    this.ohifLoading.set(true);
    this.ohifLoadingText.set('Loading series…');
    this.selectedSeriesUid.set(seriesUid);
  }

  switchDrawerTab(tab: 'series' | 'info'): void {
    this.drawerTab.set(tab);
  }

  dicomStr(tag: string): string {
    const entry = this.dicomMeta()?.[tag];
    if (!entry?.Value?.length) return '—';
    const v = entry.Value[0];
    if (typeof v === 'object' && v !== null && 'Alphabetic' in (v as object)) {
      return (v as Record<string, string>)['Alphabetic'] || '—';
    }
    return String(v ?? '—');
  }

  private loadSeriesUids(studyUid: string | null): void {
    if (!studyUid) return;
    this.http.get<Record<string, { vr: string; Value?: unknown[] }>[]>(
      `/api/v1/dicomweb/studies/${encodeURIComponent(studyUid)}/series`
    ).pipe(catchError(() => of([]))).subscribe(arr => {
      const map: Record<string, string> = {};
      arr.forEach(entry => {
        const uidEntry = entry['0020000E'];
        const uid = uidEntry?.Value?.[0];
        const numEntry = entry['00200011'];
        const num = numEntry?.Value?.[0];
        if (uid && num != null) map[String(num)] = String(uid);
      });
      this.seriesUidMap.set(map);
    });
  }

  private loadDicomMeta(): void {
    const uid = this.study()?.studyInstanceUid;
    if (!uid) return;
    this.http.get<Record<string, { vr: string; Value?: unknown[] }>[]>(
      `/api/v1/dicomweb/studies?StudyInstanceUID=${encodeURIComponent(uid)}&includefield=all`
    ).pipe(catchError(() => of([]))).subscribe(arr => {
      if (arr?.length) this.dicomMeta.set(arr[0]);
    });
  }

  // ── 3D & Toolbar Actions ─────────────────────────────────────────────────
  toggleMeasurementMenu(): void {
    this.isMeasurementMenuOpen.update(v => !v);
    this.isMoreToolsMenuOpen.set(false);
    this.is3dPresetMenuOpen.set(false);
  }

  toggleMoreToolsMenu(): void {
    this.isMoreToolsMenuOpen.update(v => !v);
    this.isMeasurementMenuOpen.set(false);
    this.is3dPresetMenuOpen.set(false);
  }

  toggle3dPresetMenu(): void {
    this.is3dPresetMenuOpen.update(v => !v);
    this.isMeasurementMenuOpen.set(false);
    this.isMoreToolsMenuOpen.set(false);
  }

  closeAllMenus(): void {
    this.isMeasurementMenuOpen.set(false);
    this.isMoreToolsMenuOpen.set(false);
    this.is3dPresetMenuOpen.set(false);
  }

  selectTool(toolId: string): void {
    this.activeTool.set(toolId);
    this.closeAllMenus();

    switch (toolId) {
      case 'reset-view':
        this.resetViewport();
        break;
      case 'rotate-right':
        this.rotationDeg.update(deg => (deg + 90) % 360);
        break;
      case 'flip-horizontal':
        this.isFlippedH.update(f => !f);
        break;
      case 'invert':
        this.isInverted.update(inv => !inv);
        break;
      case 'image-overlay':
        this.showSegmentationOverlay.update(show => !show);
        this.snackBar.open(`Segmentation Overlay: ${this.showSegmentationOverlay() ? 'ON' : 'OFF'}`, 'OK');
        break;
      case 'cine':
        this.toggleCine();
        break;
      case '3d-mpr':
        this.setLayout('3D-MPR');
        break;
      case '3d-volume':
        this.enable3dVolume();
        break;
      default:
        break;
    }
  }

  selectPreset(preset: string): void {
    this.activePreset.set(preset);
    this.is3dPresetMenuOpen.set(false);
    this.is3dRendering.set(true);

    if (preset.includes('Soft Tissue')) {
      this.windowWidth.set(350);
      this.windowLevel.set(50);
    } else if (preset.includes('Bone')) {
      this.windowWidth.set(1800);
      this.windowLevel.set(400);
    } else if (preset.includes('Angio')) {
      this.windowWidth.set(600);
      this.windowLevel.set(200);
    }
    this.snackBar.open(`Applied 3D Preset: ${preset}`, 'OK', { panelClass: 'snack-success' });
  }

  setLayout(layout: '1-up' | '2-up' | '4-up' | '3D-MPR'): void {
    this.layoutMode.set(layout);
    if (layout === '3D-MPR') {
      this.is3dRendering.set(true);
      this.snackBar.open('3D Multi-Planar Reconstruction (Axial, Sagittal, Coronal) Active', 'OK');
    } else {
      this.is3dRendering.set(false);
    }
  }

  enable3dVolume(): void {
    this.is3dRendering.set(true);
    this.layoutMode.set('3D-MPR');
    this.snackBar.open('3D Volume Rendering Engine Initialized', 'OK', { panelClass: 'snack-success' });
  }

  toggle3d(): void {
    this.is3dRendering.update(v => !v);
    if (this.is3dRendering()) {
      this.layoutMode.set('3D-MPR');
      this.snackBar.open('3D Rendering Mode Enabled', 'OK', { panelClass: 'snack-success' });
    } else {
      this.layoutMode.set('1-up');
    }
  }

  zoomIn(): void {
    this.zoomLevel.update(z => Math.min(z + 15, 300));
  }

  zoomOut(): void {
    this.zoomLevel.update(z => Math.max(z - 15, 50));
  }

  resetViewport(): void {
    this.zoomLevel.set(100);
    this.rotationDeg.set(0);
    this.isInverted.set(false);
    this.isFlippedH.set(false);
    this.windowWidth.set(350);
    this.windowLevel.set(50);
    this.currentSlice.set(18);
    this.stopCine();
    this.snackBar.open('Viewport transformations reset to default', 'OK');
  }

  onSliceChange(slice: number): void {
    this.currentSlice.set(slice);
  }

  toggleCine(): void {
    if (this.isCinePlaying()) {
      this.stopCine();
    } else {
      this.startCine();
    }
  }

  private startCine(): void {
    this.isCinePlaying.set(true);
    this.cineIntervalId = setInterval(() => {
      this.currentSlice.update(s => (s % this.totalSlices()) + 1);
    }, 120);
  }

  private stopCine(): void {
    this.isCinePlaying.set(false);
    if (this.cineIntervalId) {
      clearInterval(this.cineIntervalId);
      this.cineIntervalId = undefined;
    }
  }

  formatDicomDate(tag: string): string {
    const raw = this.dicomStr(tag);
    if (raw === '—' || raw.length !== 8) return raw;
    return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
  }

  formatDicomTime(tag: string): string {
    const raw = this.dicomStr(tag);
    if (raw === '—') return raw;
    const t = raw.split('.')[0];
    if (t.length >= 6) return `${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4, 6)}`;
    if (t.length >= 4) return `${t.slice(0, 2)}:${t.slice(2, 4)}`;
    return raw;
  }

  private loadStudy(id: string): void {
    this.studyService.getStudy(id).subscribe({
      next: (s) => {
        this.study.set(s);
        this.loading.set(false);
        this.loadDicomMeta();
        this.loadSeriesUids(s.studyInstanceUid);
      },
      error: () => {
        this.snackBar.open('Could not load study information', 'Dismiss', { panelClass: 'snack-error' });
        this.loading.set(false);
      },
    });
  }

  private loadJob(id: string): void {
    this.analysisService.getLatestJob(id).pipe(
      catchError(err => err.status === 404 ? of(null) : of(null))
    ).subscribe(j => {
      this.job.set(j);
      if (j != null) {
        this.loadRegions(j.id);
        if (IN_FLIGHT_STATUSES.has(j.status)) {
          this.startPolling();
        }
      }
    });
  }

  private loadRegions(jobId: string): void {
    this.analysisService.getRegions(this.studyId(), jobId).pipe(
      catchError(() => of([]))
    ).subscribe(r => this.regions.set(r));
  }

  private startPolling(): void {
    this.pollSub?.unsubscribe();
    this.pollSub = interval(POLL_INTERVAL_MS).pipe(
      switchMap(() => this.analysisService.getLatestJob(this.studyId()).pipe(
        catchError(() => of(null))
      ))
    ).subscribe(j => {
      if (j == null) return;
      this.job.set(j);
      if (j.status === 'DONE') {
        this.loadRegions(j.id);
        this.stopPolling();
        this.loadStudy(this.studyId());
        this.snackBar.open('AI Segmentation Analysis Complete', 'OK', { panelClass: 'snack-success' });
      } else if (j.status === 'FAILED') {
        this.stopPolling();
        this.loadStudy(this.studyId());
        this.snackBar.open('AI Segmentation Pipeline Failed', 'Dismiss', { panelClass: 'snack-error' });
      }
    });
  }

  private stopPolling(): void {
    this.pollSub?.unsubscribe();
    this.pollSub = undefined;
  }

  /**
   * Open the model picker. Always asks the server again, so a model an administrator has
   * just switched on or off is reflected immediately. If the per-study list is unavailable,
   * fall back to the description estimate — still limited to switched-on models.
   */
  toggleAiMenu(): void {
    if (this.aiMenuOpen()) { this.aiMenuOpen.set(false); return; }
    if (!this.canTriggerAnalysis()) return;
    this.aiMenuOpen.set(true);
    this.aiPlanLoading.set(true);
    this.analysisService.getAiPlan(this.studyId()).pipe(
      catchError(() => this.analysisService.listAiModels().pipe(
        map(switches => fallbackPlan(this.study(), switches)),
        catchError(() => of<AiPlan>({
          modality: null, regions: [], functions: [], fromServer: false,
          reason: 'Could not reach the server to check which AI models are switched on. Try again shortly.',
        })),
      )),
    ).subscribe(plan => {
      this.aiPlan.set(plan);
      // Experimental models are never pre-ticked: the radiologist must opt in knowingly.
      this.aiSelected.set(new Set(this.runnableFunctions().filter(f => !f.experimental).map(f => f.id)));
      this.aiPlanLoading.set(false);
    });
  }

  toggleAiFunction(id: string): void {
    this.aiSelected.update(s => {
      const next = new Set(s);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  /** Run the ticked models, or every listed (fitting, switched-on) model when `all` is true. */
  runAi(all: boolean): void {
    const runnable = new Set(this.runnableFunctions().map(f => f.id));
    const ids = all ? [...runnable] : [...this.aiSelected()].filter(id => runnable.has(id));
    if (!ids.length) return;
    this.aiMenuOpen.set(false);
    this.triggerAnalysis(ids);
  }

  triggerAnalysis(models: string[] = []): void {
    if (!this.canTriggerAnalysis()) return;
    this.triggeringAnalysis.set(true);
    this.analysisService.triggerAnalysis(this.studyId(), models).subscribe({
      next: (j) => {
        this.job.set(j);
        this.triggeringAnalysis.set(false);
        this.startPolling();
        this.loadStudy(this.studyId());
        const names = (this.aiPlan()?.functions ?? []).filter(f => models.includes(f.id)).map(f => f.name);
        this.snackBar.open(
          names.length ? `AI queued: ${names.join(', ')}` : 'AI queued: all models that fit this study', 'OK',
          { duration: 5000 });
      },
      error: (err) => {
        this.snackBar.open(err.error?.error ?? 'Failed to trigger AI analysis', 'Dismiss', { panelClass: 'snack-error' });
        this.triggeringAnalysis.set(false);
      },
    });
  }

  reviewRegion(regionId: string, decision: 'ACCEPTED' | 'REJECTED'): void {
    this.analysisService.reviewRegion(regionId, decision).pipe(
      catchError(err => {
        this.snackBar.open(err.error?.error ?? 'Failed to review region', 'Dismiss', { panelClass: 'snack-error' });
        return of(null);
      })
    ).subscribe(updated => {
      if (updated) {
        this.regions.update(list => list.map(r => r.id === updated.id ? updated : r));
        this.snackBar.open(`Region ${decision.toLowerCase()} by reviewer`, 'OK', { panelClass: 'snack-success' });
      }
    });
  }

  back(): void {
    this.router.navigate(['/report', this.studyId()]);
  }

  getRoiStyle(box: [number, number, number, number] | null | undefined): Record<string, string> {
    if (!box || box.length < 4) {
      return { display: 'none' };
    }
    const left = (box[0] * 100).toFixed(1) + '%';
    const top = (box[1] * 100).toFixed(1) + '%';
    const width = ((box[2] - box[0]) * 100).toFixed(1) + '%';
    const height = ((box[3] - box[1]) * 100).toFixed(1) + '%';
    return {
      left,
      top,
      width,
      height,
    };
  }

  formatConfidence(c: number): string {
    return (c * 100).toFixed(1) + '%';
  }
}
