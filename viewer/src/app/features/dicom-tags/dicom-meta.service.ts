import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, forkJoin, switchMap, map, of, catchError } from 'rxjs';

import { StudyService } from '../../core/services/study.service';
import { SeriesInfo } from '../../core/models/study.model';
import { DICOM_KEYWORDS, SECTION_ORDER } from './dicom-keyword.map';
import { DicomTag, DicomSection, DicomJsonValue, SeriesMeta } from './dicom-meta.model';

type DicomDataset = Record<string, DicomJsonValue>;

@Injectable({ providedIn: 'root' })
export class DicomMetaService {
  private readonly http = inject(HttpClient);
  private readonly studyService = inject(StudyService);
  private readonly base = '/api/v1/dicomweb';

  // ── Public API ─────────────────────────────────────────────────────────────

  /** Fetches series list for the given platform study ID.
   *  Tries QIDO-RS first; falls back to platform API series if UIDs are absent or QIDO-RS fails. */
  getSeries(platformStudyId: string): Observable<SeriesMeta[]> {
    return this.studyService.getStudy(platformStudyId).pipe(
      switchMap((study) => {
        const platformFallback = (study.series ?? []).map(s => this.platformSeriesToMeta(s));

        if (!study.studyInstanceUid) return of(platformFallback);

        return this.fetchSeries(study.studyInstanceUid).pipe(
          map(list => list.length ? list : platformFallback),
          catchError(() => of(platformFallback)),
        );
      }),
    );
  }

  /** Fetches and parses DICOM tags for one instance. Returns sections sorted by SECTION_ORDER. */
  getInstanceTags(
    studyInstanceUid: string,
    seriesInstanceUid: string,
    sopInstanceUid: string,
  ): Observable<DicomSection[]> {
    const url = `${this.base}/studies/${studyInstanceUid}/series/${seriesInstanceUid}/instances/${sopInstanceUid}/metadata`;
    return this.http.get<DicomDataset[]>(url).pipe(
      map((datasets) => this.parseSections(datasets?.[0] ?? {})),
    );
  }

  // ── Internal ───────────────────────────────────────────────────────────────

  private fetchSeries(studyInstanceUid: string): Observable<SeriesMeta[]> {
    const seriesUrl = `${this.base}/studies/${studyInstanceUid}/series`;
    return this.http.get<DicomDataset[]>(seriesUrl).pipe(
      switchMap((seriesList) => {
        if (!seriesList?.length) return of([]);

        const instanceRequests = seriesList.map((s) => {
          const seriesUid = this.str(s, '0020000e');
          return this.http
            .get<DicomDataset[]>(`${this.base}/studies/${studyInstanceUid}/series/${seriesUid}/instances?limit=1`)
            .pipe(
              map((instances) => ({ series: s, instances: instances ?? [] })),
              catchError(() => of({ series: s, instances: [] as DicomDataset[] })),
            );
        });

        return forkJoin(instanceRequests).pipe(
          map((results) =>
            results
              .filter((r) => r.instances.length > 0)
              .map((r) => this.toSeriesMeta(r.series, r.instances, studyInstanceUid))
              .sort((a, b) => (a.seriesNumber ?? 999) - (b.seriesNumber ?? 999)),
          ),
        );
      }),
    );
  }

  private toSeriesMeta(
    s: DicomDataset,
    instances: DicomDataset[],
    studyUid: string,
  ): SeriesMeta {
    const seriesUid = this.str(s, '0020000e');
    const firstSopUid = instances.length ? this.str(instances[0], '00080018') : '';
    const instanceCount = this.num(s, '00201209') || instances.length;

    return {
      seriesInstanceUid: seriesUid,
      seriesNumber: this.num(s, '00200011'),
      description: this.str(s, '0008103e') || this.str(s, '00081030') || 'No description',
      modality: this.str(s, '00080060') || 'MR',
      instanceCount,
      firstSopInstanceUid: firstSopUid,
      thumbnailUrl: firstSopUid
        ? `${this.base}/studies/${studyUid}/series/${seriesUid}/instances/${firstSopUid}/frames/1/rendered`
        : '',
      hasMetadata: true,
    };
  }

  private platformSeriesToMeta(s: SeriesInfo): SeriesMeta {
    return {
      seriesInstanceUid: '',
      seriesNumber: s.seriesNumber,
      description: s.description ?? 'No description',
      modality: s.modality ?? 'MR',
      instanceCount: s.imageCount,
      firstSopInstanceUid: '',
      thumbnailUrl: '',
      hasMetadata: false,
    };
  }

  // ── Tag parsing ────────────────────────────────────────────────────────────

  private parseSections(dataset: DicomDataset): DicomSection[] {
    const tagMap = new Map<string, DicomTag>();

    for (const [rawTag, json] of Object.entries(dataset)) {
      const tag = rawTag.toLowerCase().replace(/,/g, '');
      if (tag.length !== 8) continue;

      const meta = DICOM_KEYWORDS[tag];
      const keyword = meta?.keyword ?? '(unknown)';
      const section = meta?.section ?? 'Other';

      tagMap.set(tag, {
        tag,
        display: `(${tag.slice(0, 4)},${tag.slice(4)})`,
        keyword,
        vr: json.vr,
        value: this.decodeValue(json),
        section,
        raw: json.Value ?? [],
      });
    }

    // Build section map, respecting SECTION_ORDER
    const sectionMap = new Map<string, DicomTag[]>();
    for (const tag of tagMap.values()) {
      if (!sectionMap.has(tag.section)) sectionMap.set(tag.section, []);
      sectionMap.get(tag.section)!.push(tag);
    }

    // Sort tags within each section by tag number
    for (const tags of sectionMap.values()) {
      tags.sort((a, b) => a.tag.localeCompare(b.tag));
    }

    // Order sections
    const ordered: DicomSection[] = [];
    for (const name of SECTION_ORDER) {
      if (sectionMap.has(name)) {
        ordered.push({ name, tags: sectionMap.get(name)!, collapsed: false });
        sectionMap.delete(name);
      }
    }
    // Remaining unknown sections at the end
    for (const [name, tags] of sectionMap) {
      ordered.push({ name, tags, collapsed: true });
    }

    return ordered;
  }

  // ── VR value decoder ───────────────────────────────────────────────────────

  private decodeValue(json: DicomJsonValue): string {
    if (json.InlineBinary) return '(binary)';
    if (json.BulkDataURI) return '(bulk data)';
    if (!json.Value?.length) return '';

    switch (json.vr) {
      case 'PN': return json.Value.map((v: unknown) => this.decodePn(v)).join(' / ');
      case 'SQ': return `(sequence, ${json.Value.length} item${json.Value.length !== 1 ? 's' : ''})`;
      case 'DA': return json.Value.map((v) => this.formatDa(String(v))).join(', ');
      case 'TM': return json.Value.map((v) => this.formatTm(String(v))).join(', ');
      case 'OB': case 'OW': case 'OD': case 'OF': case 'OL': case 'OV':
        return '(binary data)';
      case 'AT': return json.Value.map((v) => `(${String(v)})`).join(', ');
      case 'UI': return json.Value.map((v) => String(v)).join('\n');
      default:
        return json.Value.map((v) => (v === null ? '' : String(v))).filter(Boolean).join(', ');
    }
  }

  private decodePn(v: unknown): string {
    if (typeof v === 'object' && v !== null) {
      const pn = v as Record<string, string>;
      return pn['Alphabetic'] ?? pn['Ideographic'] ?? pn['Phonetic'] ?? '';
    }
    return String(v ?? '');
  }

  private formatDa(da: string): string {
    if (da.length !== 8) return da;
    return `${da.slice(0, 4)}-${da.slice(4, 6)}-${da.slice(6, 8)}`;
  }

  private formatTm(tm: string): string {
    if (tm.length < 6) return tm;
    return `${tm.slice(0, 2)}:${tm.slice(2, 4)}:${tm.slice(4, 6)}`;
  }

  // ── Dataset field helpers ──────────────────────────────────────────────────

  private str(ds: DicomDataset, tag: string): string {
    const key = Object.keys(ds).find(k => k.toLowerCase() === tag.toLowerCase());
    const v = key ? ds[key]?.Value : undefined;
    if (!v?.length) return '';
    const first = v[0];
    if (typeof first === 'object' && first !== null && 'Alphabetic' in (first as object)) {
      return (first as Record<string, string>)['Alphabetic'] ?? '';
    }
    return String(first ?? '');
  }

  private num(ds: DicomDataset, tag: string): number | null {
    const key = Object.keys(ds).find(k => k.toLowerCase() === tag.toLowerCase());
    const v = key ? ds[key]?.Value?.[0] : undefined;
    const n = Number(v);
    return isNaN(n) ? null : n;
  }
}
