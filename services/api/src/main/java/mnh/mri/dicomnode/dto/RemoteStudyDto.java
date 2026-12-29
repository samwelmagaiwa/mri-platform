package mnh.mri.dicomnode.dto;

import java.util.UUID;
import mnh.mri.study.entity.StudyPriority;
import mnh.mri.study.entity.StudyStatus;

/**
 * One study found on a remote PACS. {@code studyId}, {@code status} and {@code priority} are ours, present only when we
 * already hold the study. The remote node may leave any of the optional attributes out.
 */
public record RemoteStudyDto(
    String studyInstanceUid,
    String patientId,
    String patientName,
    String studyDate,
    String studyDescription,
    String accessionNumber,
    String modalitiesInStudy,
    boolean alreadyInPacs,
    String studyTime,
    String patientSex,
    String patientBirthDate,
    Integer seriesCount,
    Integer imageCount,
    UUID studyId,
    StudyStatus status,
    StudyPriority priority) {}
