import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ReportPhrase } from '@mri/core/models/study.model';
import { ReportPhraseService } from '@mri/core/services/study.service';
import { AnalysisService } from '@mri/core/services/analysis.service';
import { buildAiFindingsText } from '@mri/features/report-editor/ai-report-draft';
import { ReadingStore } from '../viewer/reading-store.service';
import { measurementsText, readMeasurements } from './measurement-text';
import type { ExamRow } from './exam.model';

/** Why a piece of text could not be produced; the worklist maps it to a message in the user's language. */
export type AuthoringGap = 'no-ai' | 'ai-failed' | 'no-measurements' | 'measurements-failed';

export interface AuthoringText {
  text: string;
  gap?: AuthoringGap;
}

/**
 * Report-authoring data beyond the plain editor: the shared phrase list (macros), and the two things a
 * radiologist produces in the viewer — the AI findings and the saved measurements — as text for the report.
 * Nothing here writes to the server; the radiologist reviews and edits what is inserted before signing.
 */
@Injectable({ providedIn: 'root' })
export class ReportAuthoring {
  private readonly phraseApi = inject(ReportPhraseService);
  private readonly analysis = inject(AnalysisService);
  private readonly store = inject(ReadingStore);

  readonly phrases = signal<ReportPhrase[]>([]);
  /** The phrases could not be read, which is not the same as having none. */
  readonly phrasesFailed = signal(false);

  async loadPhrases(): Promise<void> {
    try {
      this.phrases.set(await firstValueFrom(this.phraseApi.list()));
      this.phrasesFailed.set(false);
    } catch {
      this.phrases.set([]); // macros are a convenience: reporting works without them
      this.phrasesFailed.set(true);
    }
  }

  /** The study's latest completed AI analysis as report text. Rejected findings are left out. */
  async aiFindings(exam: ExamRow): Promise<AuthoringText> {
    try {
      const job = await firstValueFrom(this.analysis.getLatestJob(exam.id));
      if (!job || job.status !== 'DONE') return { text: '', gap: 'no-ai' };
      const regions = await firstValueFrom(this.analysis.getRegions(exam.id, job.id));
      return { text: buildAiFindingsText(regions) };
    } catch {
      return { text: '', gap: 'ai-failed' };
    }
  }

  /** The measurements this user saved in the viewer for the exam, as report text. */
  async measurements(exam: ExamRow, username: string): Promise<AuthoringText> {
    try {
      const uid = exam.studyInstanceUid;
      const doc = uid ? await this.store.latest(uid, 'sr', username) : null;
      const text = doc && uid ? measurementsText(readMeasurements(doc.bytes, uid)) : '';
      return text ? { text } : { text: '', gap: 'no-measurements' };
    } catch {
      return { text: '', gap: 'measurements-failed' };
    }
  }
}
