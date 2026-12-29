import { Component, DestroyRef, effect, inject, computed, signal, ViewChild, ChangeDetectionStrategy } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { BreakpointObserver } from '@angular/cdk/layout';
import { NavigationEnd, Router, RouterOutlet, RouterLink, RouterLinkActive } from '@angular/router';
import { filter, interval } from 'rxjs';
import { HttpClient } from '@angular/common/http';
import { CommonModule } from '@angular/common';
import { StudyService } from '../../../core/services/study.service';
import { HisWorklistStateService } from '../../../core/services/his-worklist-state.service';
import { ModalityCount } from '../../../core/models/study.model';
import { MatSidenavModule, MatSidenav } from '@angular/material/sidenav';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatMenuModule } from '@angular/material/menu';
import { MatDividerModule } from '@angular/material/divider';
import { MatTooltipModule } from '@angular/material/tooltip';
import { AuthService } from '../../../core/auth/auth.service';
import { PermissionsService } from '../../../core/services/permissions.service';
import { ToolbarSlotService } from '../../../core/services/toolbar-slot.service';

interface NavItem {
  label: string;
  icon: string;
  route: string;
  /** Section heading shown above this item (expanded sidebar only). */
  section?: string;
  /** Count shown on the item (e.g. open critical results); hidden when 0. */
  badge?: number;
  /** Red badge when something is overdue. */
  badgeAlert?: boolean;
}

/** Below this width the sidebar collapses to the icon-only rail. */
const COMPACT_QUERY = '(max-width: 960px)';

/** Administration pages: only administrators may open them (roleGuard('ADMIN') in app.routes.ts), so the menu
 *  offers them to nobody else, whatever the access matrix says. */
const ADMIN_ONLY_ROUTES: ReadonlySet<string> = new Set([
  '/dashboard', '/monitoring', '/ai-analytics', '/admin', '/departments', '/dicom-nodes', '/audit', '/system-settings',
]);

/** Routes that map 1-to-1 to a permission feature key.
 *  When a user is already on one of these pages and the permission is revoked,
 *  the shell redirects them away immediately. */
const GUARDED_ROUTES: { prefix: string; feature: string }[] = [
  { prefix: '/dashboard',        feature: 'statistics_dashboard' },
  { prefix: '/monitoring',       feature: 'platform_monitoring'  },
  { prefix: '/critical-results', feature: 'critical_results'     },
  { prefix: '/scanner-worklist', feature: 'scanner_worklist'     },
  { prefix: '/intake',           feature: 'intake'               },
  { prefix: '/report-templates', feature: 'report_templates'     },
  { prefix: '/fhir-orders',      feature: 'fhir_orders'          },
  { prefix: '/research-exports', feature: 'research_export'      },
  { prefix: '/models',           feature: 'ai_models'            },
  { prefix: '/ai-analytics',     feature: 'ai_analytics'         },
  { prefix: '/upload',           feature: 'upload_studies'       },
  { prefix: '/admin',            feature: 'user_management'      },
  { prefix: '/departments',      feature: 'departments'          },
  { prefix: '/dicom-nodes',      feature: 'dicom_nodes'          },
  { prefix: '/audit',            feature: 'audit_log'            },
  { prefix: '/clinician-portal', feature: 'clinician_portal'    },
  { prefix: '/peer-reviews',     feature: 'peer_review'         },
];

@Component({
    selector: 'app-shell',
    imports: [
        CommonModule,
        NgTemplateOutlet,
        RouterOutlet,
        RouterLink,
        RouterLinkActive,
        MatSidenavModule,
        MatToolbarModule,
        MatIconModule,
        MatButtonModule,
        MatMenuModule,
        MatDividerModule,
        MatTooltipModule,
    ],
    templateUrl: './shell.component.html',
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './shell.component.scss'
})
export class ShellComponent {
  private readonly auth = inject(AuthService);
  private readonly permSvc = inject(PermissionsService);
  readonly toolbarSlot = inject(ToolbarSlotService);
  private readonly breakpoints = inject(BreakpointObserver);
  private readonly destroyRef = inject(DestroyRef);
  private readonly router = inject(Router);
  private readonly studyService = inject(StudyService);
  private readonly hisState = inject(HisWorklistStateService);
  private readonly http = inject(HttpClient);

  /** Open / overdue critical results, for the sidebar badge (radiologists and admins). */
  readonly criticalSummary = signal<{ open: number; overdue: number }>({ open: 0, overdue: 0 });

  /** Pages that take over the whole window (the OHIF viewer) — hide the sidebar there. */
  readonly fullscreen = signal(isFullscreenUrl(this.router.url));

  readonly isOnWorklist = signal(this.router.url.startsWith('/worklist'));
  readonly worklistExpanded = signal(false);
  readonly modalityCounts = signal<ModalityCount[]>([]);
  readonly currentModality = signal('ALL');

  /** Map: modality group name → count of pending/accepted HIS orders for that group. */
  readonly hisCountsByGroup = computed(() => {
    const byCode = this.hisState.pendingByCode();
    const counts = new Map<string, number>();
    for (const m of this.modalityCounts()) {
      if (!m.dicomCodes?.length) continue;
      const n = m.dicomCodes.reduce((s, c) => s + (byCode.get(c) ?? 0), 0);
      if (n > 0) counts.set(m.group, n);
    }
    return counts;
  });

  @ViewChild('sidenav') sidenav!: MatSidenav;

  readonly username = computed<string>(() => this.auth.currentUser()?.username ?? 'User');
  readonly userInitial = computed<string>(() => (this.auth.currentUser()?.username?.[0] ?? 'U').toUpperCase());
  readonly userRoles = computed<string[]>(() => this.auth.currentUser()?.roles ?? []);
  readonly canUseSlicer = this.auth.canUseSlicer;

  /** true = full 250px sidebar, false = 80px icon-only rail (cdk-admin drawer). */
  readonly sidenavOpen = signal(!this.breakpoints.isMatched(COMPACT_QUERY));

  /** Main role shown under the avatar. */
  readonly primaryRole = computed<string>(() => {
    const roles = this.userRoles();
    const order = ['ADMIN', 'RADIOLOGY_HOD', 'RADIOLOGIST', 'TECHNICIAN', 'CLINICIAN'];
    return order.find(r => roles.includes(r)) ?? roles[0] ?? '';
  });

  constructor() {
    // Collapse to the icon rail automatically on small screens.
    this.breakpoints
      .observe(COMPACT_QUERY)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(state => this.sidenavOpen.set(!state.matches));

    this.router.events
      .pipe(
        filter((e): e is NavigationEnd => e instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(e => {
        this.fullscreen.set(isFullscreenUrl(e.urlAfterRedirects));
        const onWorklist = e.urlAfterRedirects.startsWith('/worklist');
        this.isOnWorklist.set(onWorklist);
        if (onWorklist) {
          this.worklistExpanded.set(true);
          this.loadModalityCounts();
        }
      });

    if (this.router.url.startsWith('/worklist')) {
      this.worklistExpanded.set(true);
      this.loadModalityCounts();
    }

    interval(30000).pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (this.worklistExpanded()) this.loadModalityCounts();
        this.loadCriticalSummary();
      });
    this.loadCriticalSummary();
    // Load stored permissions so sidebar reacts to admin-configured access
    this.permSvc.load().pipe(takeUntilDestroyed(this.destroyRef)).subscribe();

    // Redirect away from the current page if its permission is revoked after a save.
    // Runs every time _permissions updates (tracked through the canAccess closure).
    effect(() => {
      const can = this.permSvc.canAccess();
      if (!this.permSvc.loaded()) return;
      const url = this.router.url;
      const match = GUARDED_ROUTES.find(r => url.startsWith(r.prefix));
      if (match && !can(match.feature)) {
        // Fall back to the first accessible nav item, or /worklist as a safe default.
        const fallback = this.navItems()[0]?.route ?? '/worklist';
        this.router.navigate([fallback]);
      }
    });
  }

  private loadCriticalSummary(): void {
    const roles = this.userRoles();
    if (!roles.includes('ADMIN') && !roles.includes('RADIOLOGIST')) return;
    this.http.get<{ open: number; overdue: number }>('/api/v1/critical-results/summary')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: s => this.criticalSummary.set(s), error: () => { /* badge keeps last value */ } });
  }

  private loadModalityCounts(): void {
    this.studyService.getModalityCounts()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: (counts) => this.modalityCounts.set(counts) });
  }

  toggleWorklistExpand(): void {
    this.worklistExpanded.update(v => !v);
  }

  navigateWorklist(): void {
    if (!this.sidenavOpen()) {
      // Rail mode: expand the sidebar so the sub-menu becomes visible
      this.sidenavOpen.set(true);
      this.worklistExpanded.set(true);
      return;
    }
    this.currentModality.set('ALL');
    this.router.navigate(['/worklist']);
  }

  selectModality(m: ModalityCount): void {
    this.currentModality.set(m.group);
    const codes = m.dicomCodes?.join(',') ?? '';
    if (codes) {
      this.router.navigate(['/worklist'], { queryParams: { modality: codes } });
    } else {
      this.router.navigate(['/worklist']);
    }
  }

  toggleSidenav(): void {
    this.sidenavOpen.update(v => !v);
  }

  roleLabel(role: string): string {
    return role.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
  }

  logout(): void {
    this.auth.logout();
  }

  readonly navItems = computed<NavItem[]>(() => {
    const can = this.permSvc.canAccess();
    const c = this.criticalSummary();
    const isAdmin = this.userRoles().includes('ADMIN');
    const items: NavItem[] = [];

    if (can('statistics_dashboard'))
      items.push({ label: 'Statistics', icon: 'insights',      route: '/dashboard',  section: 'Overview' });
    if (can('platform_monitoring'))
      items.push({ label: 'Monitoring', icon: 'monitor_heart', route: '/monitoring' });

    if (can('worklist'))
      items.push({ label: 'Worklist', icon: 'list', route: '/worklist',
                   section: isAdmin ? undefined : 'Clinical' });

    if (can('critical_results'))
      items.push({ label: 'Critical Results', icon: 'priority_high', route: '/critical-results',
                   section: isAdmin ? undefined : 'Clinical',
                   badge: c.open, badgeAlert: c.overdue > 0 });

    if (can('scanner_worklist'))
      items.push({ label: 'Scanner Worklist', icon: 'event_note', route: '/scanner-worklist' });

    if (can('intake'))
      items.push({ label: 'Intake', icon: 'inbox', route: '/intake' });

    if (can('report_templates'))
      items.push({ label: 'Report Templates', icon: 'description', route: '/report-templates',
                   section: isAdmin ? undefined : 'Clinical' });

    if (can('fhir_orders'))
      items.push({ label: 'FHIR Orders', icon: 'medication', route: '/fhir-orders' });

    if (can('research_export'))
      items.push({ label: 'Research Export', icon: 'science', route: '/research-exports' });

    if (can('ai_models'))
      items.push({ label: 'AI Models',    icon: 'memory',    route: '/models',       section: 'AI' });
    if (can('ai_analytics'))
      items.push({ label: 'AI Analytics', icon: 'analytics', route: '/ai-analytics' });

    if (can('upload_studies'))
      items.push({ label: 'Upload', icon: 'cloud_upload', route: '/upload' });

    if (can('clinician_portal'))
      items.push({ label: 'My Patients', icon: 'people_outline', route: '/clinician-portal',
                   section: isAdmin ? undefined : 'Clinical' });

    if (can('peer_review'))
      items.push({ label: 'Peer Reviews', icon: 'rate_review', route: '/peer-reviews',
                   section: isAdmin ? undefined : 'Clinical' });

    if (can('user_management'))
      items.push({ label: 'User Admin',  icon: 'people',     route: '/admin',        section: 'Administration' });
    if (can('departments'))
      items.push({ label: 'Departments', icon: 'business',   route: '/departments' });
    if (can('dicom_nodes'))
      items.push({ label: 'DICOM Nodes', icon: 'wifi',       route: '/dicom-nodes' });
    if (can('audit_log'))
      items.push({ label: 'Audit Log',   icon: 'assignment', route: '/audit' });
    items.push({ label: 'System Settings', icon: 'tune', route: '/system-settings' });

    return isAdmin ? items : items.filter((item) => !ADMIN_ONLY_ROUTES.has(item.route));
  });
}

function isFullscreenUrl(url: string): boolean {
  return url.startsWith('/viewer/');
}
