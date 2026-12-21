import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { utilities as metadataUtils } from '@cornerstonejs/metadata';
import { StudyService } from '@mri/core/services/study.service';
import { I18nError } from '../core/i18n/i18n.service';
import { DicomWebService } from '../core/dicomweb.service';
import { DicomJson, Tag, formatPersonName, isValidUid, num, nums, str, withNumericValues } from '../core/dicom-json';
import { CdPatient, CdStudy } from '../core/dicomdir';
import { sliceNormal, signedDistance } from './sync';
import { ViewExam, ViewImage, ViewSeries } from './exam.model';
import { NON_IMAGE_MODALITIES } from './reading-docs';

const REGISTER_BATCH = 64;

/** `2026-12-19` / `2026-12-19T20:01:37Z` / `20261219` → `20261219`; empty when unparsable. */
export function toDicomDate(v: string | null | undefined): string {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(v ?? '');
  return m ? `${m[1]}${m[2]}${m[3]}` : '';
}

/** Builds the viewer's exam model from the platform (DICOMweb) or from a DICOM CD read in the desktop app. */
@Injectable()
export class ExamLoader {
  private readonly studies = inject(StudyService);
  private readonly dicomweb = inject(DicomWebService);

  /** Loads one platform exam: series list, per-image metadata, and registers it with Cornerstone. */
  async loadStudy(studyId: string): Promise<ViewExam> {
    const detail = await firstValueFrom(this.studies.getStudy(studyId));
    const uid = detail.studyInstanceUid ?? '';
    if (!isValidUid(uid)) throw new I18nError('err.noStudyUid');
    // Reports, key-object and presentation documents (including the viewer's own saved annotations) carry no pixels.
    const allSeries = await firstValueFrom(this.dicomweb.listSeries(uid));
    const seriesList = allSeries.filter((s) => !NON_IMAGE_MODALITIES.has(s.modality));
    const key = `s${studyId}`;
    const exam: ViewExam = {
      key, studyId, studyUid: uid, patientId: detail.patientId ?? '', patientName: formatPersonName(detail.patientName),
      sex: '', birthDate: '', studyDate: toDicomDate(detail.studyDate), studyTime: '', description: detail.description ?? '',
      accession: detail.accessionNumber ?? '', institution: '', modality: detail.modality ?? '', series: [], local: false,
      segSeries: allSeries.filter((s) => s.modality === 'SEG').slice(0, 8).map((s) => ({ seriesUid: s.seriesUid, description: s.description })),
    };

    const built = await Promise.all(seriesList.map(async (s) => {
      const meta = await firstValueFrom(this.dicomweb.getSeriesMetadata(uid, s.seriesUid));
      return { s, meta };
    }));
    for (const { s, meta } of built) {
      if (!meta.length) continue;
      if (!exam.sex) {
        const m0 = meta[0];
        exam.sex = str(m0, Tag.PatientSex);
        exam.birthDate = str(m0, Tag.PatientBirthDate);
        exam.institution = str(m0, Tag.InstitutionName);
        exam.studyTime = str(m0, Tag.StudyTime);
        if (!exam.studyDate) exam.studyDate = str(m0, Tag.StudyDate);
      }
      const images: ViewImage[] = [];
      const pending: Promise<unknown>[] = [];
      for (const raw of meta) {
        const inst = withNumericValues(raw);
        const sop = str(inst, Tag.SopInstanceUid);
        if (!isValidUid(sop)) continue;
        const frames = Math.max(1, num(inst, Tag.NumberOfFrames) ?? 1);
        const pos = nums(inst, Tag.ImagePositionPatient);
        for (let f = 1; f <= frames; f++) {
          const imageId = `wadors:${this.dicomweb.frameUrl(uid, s.seriesUid, sop, f)}`;
          pending.push(metadataUtils.addDicomWebInstance(imageId, inst as unknown as Record<string, unknown>));
          images.push({
            imageId, sopUid: sop, instanceNumber: (num(inst, Tag.InstanceNumber) ?? 0) * 1000 + f,
            position: pos.length === 3 ? pos : null, sliceLocation: num(inst, Tag.SliceLocation),
            sliceThickness: num(inst, Tag.SliceThickness), frames, meta: inst,
          });
        }
        if (pending.length >= REGISTER_BATCH) { await Promise.all(pending.splice(0)); }
      }
      await Promise.all(pending);
      if (!images.length) continue;
      exam.series.push(this.makeSeries(key, s.seriesUid, s.seriesNumber, s.modality, s.description, images, meta[0]));
    }
    if (!exam.series.length) throw new I18nError('err.noImages');
    return exam;
  }

  /** One exam of a DICOMDIR read from a CD / USB folder (images load through the local file protocol). */
  loadLocalStudy(handleId: string, patient: CdPatient, study: CdStudy): ViewExam {
    const key = `l${study.uid}`;
    const enc = (rel: string) => rel.split('/').map(encodeURIComponent).join('/');
    const series: ViewSeries[] = study.series.map((se) => {
      const images: ViewImage[] = [...se.images].sort((a, b) => a.instanceNumber - b.instanceNumber).map((im) => ({
        imageId: `wadouri:app://pacsplus/local/${encodeURIComponent(handleId)}/${enc(im.relPath)}`,
        sopUid: im.sopUid, instanceNumber: im.instanceNumber, position: null, sliceLocation: null, sliceThickness: null, frames: 1,
      }));
      return this.makeSeries(key, se.uid, se.number, se.modality, se.description, images, undefined);
    }).filter((s) => s.images.length > 0);
    return {
      key, studyId: null, studyUid: study.uid, patientId: patient.id, patientName: formatPersonName(patient.name), sex: patient.sex,
      birthDate: patient.birthDate, studyDate: study.date, studyTime: study.time, description: study.description, accession: study.accession,
      institution: '', modality: series[0]?.modality ?? '', series, local: true,
    };
  }

  private makeSeries(examKey: string, seriesUid: string, number: number, modality: string, description: string,
                     images: ViewImage[], m0: DicomJson | undefined): ViewSeries {
    const iop = m0 ? nums(m0, Tag.ImageOrientationPatient) : [];
    const orientation = iop.length === 6 ? iop : null;
    const normal = orientation ? sliceNormal(orientation) : null;
    if (normal && images.every((i) => i.position)) {
      images.sort((a, b) => signedDistance(a.position as number[], normal) - signedDistance(b.position as number[], normal));
    } else {
      images.sort((a, b) => a.instanceNumber - b.instanceNumber);
    }
    const ps = m0 ? nums(m0, Tag.PixelSpacing) : [];
    return {
      key: `${examKey}/${seriesUid}`, examKey, seriesUid, number, modality, description, images,
      frameOfReferenceUid: m0 ? str(m0, Tag.FrameOfReferenceUid) : '', orientation,
      rows: m0 ? num(m0, Tag.Rows) ?? 0 : 0, columns: m0 ? num(m0, Tag.Columns) ?? 0 : 0,
      pixelSpacing: ps.length === 2 ? [ps[0], ps[1]] : null,
    };
  }
}
