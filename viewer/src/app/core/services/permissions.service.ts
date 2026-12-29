import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, tap, catchError, of } from 'rxjs';
import { AuthService } from '../auth/auth.service';

export interface FeaturePermission {
  featureKey: string;
  role: string;
  allowed: boolean;
}

/** The page each feature of the access matrix puts in the menu. A feature not listed has no page there. */
export const FEATURE_PAGES: Readonly<Record<string, string>> = {
  statistics_dashboard: '/dashboard',
  platform_monitoring:  '/monitoring',
  worklist:             '/worklist',
  critical_results:     '/critical-results',
  scanner_worklist:     '/scanner-worklist',
  intake:               '/intake',
  report_templates:     '/report-templates',
  fhir_orders:          '/fhir-orders',
  research_export:      '/research-exports',
  ai_models:            '/models',
  ai_analytics:         '/ai-analytics',
  upload_studies:       '/upload',
  user_management:      '/admin',
  departments:          '/departments',
  dicom_nodes:          '/dicom-nodes',
  audit_log:            '/audit',
  clinician_portal:     '/clinician-portal',
  peer_review:          '/peer-reviews',
};

/** Static defaults used before the API responds (matches V26+V27 migration seed). */
const DEFAULTS: FeaturePermission[] = [
  { featureKey: 'statistics_dashboard', role: 'ADMIN',         allowed: true  },
  { featureKey: 'statistics_dashboard', role: 'RADIOLOGIST',   allowed: false },
  { featureKey: 'statistics_dashboard', role: 'RADIOLOGY_HOD', allowed: true  },
  { featureKey: 'statistics_dashboard', role: 'TECHNICIAN',    allowed: false },
  { featureKey: 'statistics_dashboard', role: 'CLINICIAN',     allowed: false },
  { featureKey: 'platform_monitoring',  role: 'ADMIN',         allowed: true  },
  { featureKey: 'platform_monitoring',  role: 'RADIOLOGIST',   allowed: false },
  { featureKey: 'platform_monitoring',  role: 'RADIOLOGY_HOD', allowed: true  },
  { featureKey: 'platform_monitoring',  role: 'TECHNICIAN',    allowed: false },
  { featureKey: 'platform_monitoring',  role: 'CLINICIAN',     allowed: false },
  { featureKey: 'worklist',             role: 'ADMIN',         allowed: true  },
  { featureKey: 'worklist',             role: 'RADIOLOGIST',   allowed: true  },
  { featureKey: 'worklist',             role: 'RADIOLOGY_HOD', allowed: true  },
  { featureKey: 'worklist',             role: 'TECHNICIAN',    allowed: true  },
  { featureKey: 'worklist',             role: 'CLINICIAN',     allowed: true  },
  { featureKey: 'study_viewer',         role: 'ADMIN',         allowed: true  },
  { featureKey: 'study_viewer',         role: 'RADIOLOGIST',   allowed: true  },
  { featureKey: 'study_viewer',         role: 'RADIOLOGY_HOD', allowed: true  },
  { featureKey: 'study_viewer',         role: 'TECHNICIAN',    allowed: true  },
  { featureKey: 'study_viewer',         role: 'CLINICIAN',     allowed: true  },
  { featureKey: 'report_editor',        role: 'ADMIN',         allowed: true  },
  { featureKey: 'report_editor',        role: 'RADIOLOGIST',   allowed: true  },
  { featureKey: 'report_editor',        role: 'RADIOLOGY_HOD', allowed: true  },
  { featureKey: 'report_editor',        role: 'TECHNICIAN',    allowed: false },
  { featureKey: 'report_editor',        role: 'CLINICIAN',     allowed: false },
  { featureKey: 'critical_results',     role: 'ADMIN',         allowed: true  },
  { featureKey: 'critical_results',     role: 'RADIOLOGIST',   allowed: true  },
  { featureKey: 'critical_results',     role: 'RADIOLOGY_HOD', allowed: true  },
  { featureKey: 'critical_results',     role: 'TECHNICIAN',    allowed: false },
  { featureKey: 'critical_results',     role: 'CLINICIAN',     allowed: false },
  { featureKey: 'scanner_worklist',     role: 'ADMIN',         allowed: true  },
  { featureKey: 'scanner_worklist',     role: 'RADIOLOGIST',   allowed: true  },
  { featureKey: 'scanner_worklist',     role: 'RADIOLOGY_HOD', allowed: true  },
  { featureKey: 'scanner_worklist',     role: 'TECHNICIAN',    allowed: true  },
  { featureKey: 'scanner_worklist',     role: 'CLINICIAN',     allowed: false },
  { featureKey: 'fhir_orders',          role: 'ADMIN',         allowed: true  },
  { featureKey: 'fhir_orders',          role: 'RADIOLOGIST',   allowed: true  },
  { featureKey: 'fhir_orders',          role: 'RADIOLOGY_HOD', allowed: true  },
  { featureKey: 'fhir_orders',          role: 'TECHNICIAN',    allowed: true  },
  { featureKey: 'fhir_orders',          role: 'CLINICIAN',     allowed: false },
  { featureKey: 'report_templates',     role: 'ADMIN',         allowed: true  },
  { featureKey: 'report_templates',     role: 'RADIOLOGIST',   allowed: true  },
  { featureKey: 'report_templates',     role: 'RADIOLOGY_HOD', allowed: true  },
  { featureKey: 'report_templates',     role: 'TECHNICIAN',    allowed: false },
  { featureKey: 'report_templates',     role: 'CLINICIAN',     allowed: false },
  { featureKey: 'upload_studies',       role: 'ADMIN',         allowed: true  },
  { featureKey: 'upload_studies',       role: 'RADIOLOGIST',   allowed: false },
  { featureKey: 'upload_studies',       role: 'RADIOLOGY_HOD', allowed: true  },
  { featureKey: 'upload_studies',       role: 'TECHNICIAN',    allowed: true  },
  { featureKey: 'upload_studies',       role: 'CLINICIAN',     allowed: false },
  { featureKey: 'disc_burn',            role: 'ADMIN',         allowed: true  },
  { featureKey: 'disc_burn',            role: 'RADIOLOGIST',   allowed: true  },
  { featureKey: 'disc_burn',            role: 'RADIOLOGY_HOD', allowed: true  },
  { featureKey: 'disc_burn',            role: 'TECHNICIAN',    allowed: true  },
  { featureKey: 'disc_burn',            role: 'CLINICIAN',     allowed: false },
  { featureKey: 'ai_findings',          role: 'ADMIN',         allowed: true  },
  { featureKey: 'ai_findings',          role: 'RADIOLOGIST',   allowed: true  },
  { featureKey: 'ai_findings',          role: 'RADIOLOGY_HOD', allowed: true  },
  { featureKey: 'ai_findings',          role: 'TECHNICIAN',    allowed: false },
  { featureKey: 'ai_findings',          role: 'CLINICIAN',     allowed: true  },
  { featureKey: 'ai_models',            role: 'ADMIN',         allowed: true  },
  { featureKey: 'ai_models',            role: 'RADIOLOGIST',   allowed: true  },
  { featureKey: 'ai_models',            role: 'RADIOLOGY_HOD', allowed: true  },
  { featureKey: 'ai_models',            role: 'TECHNICIAN',    allowed: false },
  { featureKey: 'ai_models',            role: 'CLINICIAN',     allowed: false },
  { featureKey: 'ai_analytics',         role: 'ADMIN',         allowed: true  },
  { featureKey: 'ai_analytics',         role: 'RADIOLOGIST',   allowed: false },
  { featureKey: 'ai_analytics',         role: 'RADIOLOGY_HOD', allowed: true  },
  { featureKey: 'ai_analytics',         role: 'TECHNICIAN',    allowed: false },
  { featureKey: 'ai_analytics',         role: 'CLINICIAN',     allowed: false },
  { featureKey: 'research_export',      role: 'ADMIN',         allowed: true  },
  { featureKey: 'research_export',      role: 'RADIOLOGIST',   allowed: true  },
  { featureKey: 'research_export',      role: 'RADIOLOGY_HOD', allowed: true  },
  { featureKey: 'research_export',      role: 'TECHNICIAN',    allowed: false },
  { featureKey: 'research_export',      role: 'CLINICIAN',     allowed: false },
  { featureKey: 'slicer_access',        role: 'ADMIN',         allowed: true  },
  { featureKey: 'slicer_access',        role: 'RADIOLOGIST',   allowed: true  },
  { featureKey: 'slicer_access',        role: 'RADIOLOGY_HOD', allowed: true  },
  { featureKey: 'slicer_access',        role: 'TECHNICIAN',    allowed: false },
  { featureKey: 'slicer_access',        role: 'CLINICIAN',     allowed: false },
  { featureKey: 'user_management',      role: 'ADMIN',         allowed: true  },
  { featureKey: 'user_management',      role: 'RADIOLOGIST',   allowed: false },
  { featureKey: 'user_management',      role: 'RADIOLOGY_HOD', allowed: false },
  { featureKey: 'user_management',      role: 'TECHNICIAN',    allowed: false },
  { featureKey: 'user_management',      role: 'CLINICIAN',     allowed: false },
  { featureKey: 'departments',          role: 'ADMIN',         allowed: true  },
  { featureKey: 'departments',          role: 'RADIOLOGIST',   allowed: false },
  { featureKey: 'departments',          role: 'RADIOLOGY_HOD', allowed: true  },
  { featureKey: 'departments',          role: 'TECHNICIAN',    allowed: false },
  { featureKey: 'departments',          role: 'CLINICIAN',     allowed: false },
  { featureKey: 'dicom_nodes',          role: 'ADMIN',         allowed: true  },
  { featureKey: 'dicom_nodes',          role: 'RADIOLOGIST',   allowed: false },
  { featureKey: 'dicom_nodes',          role: 'RADIOLOGY_HOD', allowed: false },
  { featureKey: 'dicom_nodes',          role: 'TECHNICIAN',    allowed: false },
  { featureKey: 'dicom_nodes',          role: 'CLINICIAN',     allowed: false },
  { featureKey: 'audit_log',            role: 'ADMIN',         allowed: true  },
  { featureKey: 'audit_log',            role: 'RADIOLOGIST',   allowed: false },
  { featureKey: 'audit_log',            role: 'RADIOLOGY_HOD', allowed: true  },
  { featureKey: 'audit_log',            role: 'TECHNICIAN',    allowed: false },
  { featureKey: 'audit_log',            role: 'CLINICIAN',     allowed: false },
  { featureKey: 'clinician_portal',     role: 'ADMIN',         allowed: false },
  { featureKey: 'clinician_portal',     role: 'RADIOLOGIST',   allowed: false },
  { featureKey: 'clinician_portal',     role: 'RADIOLOGY_HOD', allowed: false },
  { featureKey: 'clinician_portal',     role: 'TECHNICIAN',    allowed: false },
  { featureKey: 'clinician_portal',     role: 'CLINICIAN',     allowed: true  },
  { featureKey: 'peer_review',          role: 'ADMIN',         allowed: true  },
  { featureKey: 'peer_review',          role: 'RADIOLOGIST',   allowed: true  },
  { featureKey: 'peer_review',          role: 'RADIOLOGY_HOD', allowed: true  },
  { featureKey: 'peer_review',          role: 'TECHNICIAN',    allowed: false },
  { featureKey: 'peer_review',          role: 'CLINICIAN',     allowed: false },
  { featureKey: 'intake',               role: 'ADMIN',         allowed: true  },
  { featureKey: 'intake',               role: 'RADIOLOGIST',   allowed: false },
  { featureKey: 'intake',               role: 'RADIOLOGY_HOD', allowed: false },
  { featureKey: 'intake',               role: 'TECHNICIAN',    allowed: true  },
  { featureKey: 'intake',               role: 'CLINICIAN',     allowed: false },
];

@Injectable({ providedIn: 'root' })
export class PermissionsService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  private readonly _permissions = signal<FeaturePermission[]>(DEFAULTS);
  readonly loaded = signal(false);

  /** Whose rows are held: this service outlives a sign-out, and one user's rows say nothing about another's. */
  private heldFor: string | null = null;

  /** All stored permissions (reactive signal). */
  readonly permissions = this._permissions.asReadonly();

  /** Whether the current user can access a given feature (based on their roles). */
  readonly canAccess = computed(() => (featureKey: string): boolean => {
    const roles = this.auth.currentUser()?.roles ?? [];
    return this._permissions().some(
      (p) => p.featureKey === featureKey && roles.includes(p.role) && p.allowed,
    );
  });

  /** Administrators get the whole matrix (they edit it); everyone else the rows of their own roles. */
  load(): Observable<FeaturePermission[]> {
    const user = this.auth.currentUser();
    if ((user?.username ?? null) !== this.heldFor) {
      this.heldFor = user?.username ?? null;
      this._permissions.set(DEFAULTS);
      this.loaded.set(false);
    }
    const url = user?.roles.includes('ADMIN') ? '/api/v1/admin/feature-permissions' : '/api/v1/me/feature-permissions';
    return this.http.get<FeaturePermission[]>(url).pipe(
      tap((data) => {
        if (data?.length) this._permissions.set(data);
        this.loaded.set(true);
      }),
      catchError(() => {
        // On error keep what is held so the UI still works. This only shapes the menu; the API enforces access.
        this.loaded.set(true);
        return of(this._permissions());
      }),
    );
  }

  saveAll(updates: FeaturePermission[]): Observable<FeaturePermission[]> {
    return this.http.put<FeaturePermission[]>('/api/v1/admin/feature-permissions', updates).pipe(
      tap((data) => {
        if (data?.length) this._permissions.set(data);
      }),
    );
  }
}
