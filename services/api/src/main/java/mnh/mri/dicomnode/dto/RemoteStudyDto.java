package mnh.mri.dicomnode.dto;

/** One study found on a remote PACS, and whether we already hold it. */
public record RemoteStudyDto(
    String studyInstanceUid,
    String patientId,
    String patientName,
    String studyDate,
    String studyDescription,
    String accessionNumber,
    String modalitiesInStudy,
    boolean alreadyInPacs) {}
