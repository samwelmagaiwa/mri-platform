package mnh.mri.dicomnode.dto;

/** A study retrieval from a remote PACS (C-MOVE) running in Orthanc. */
public record RetrieveJobDto(String jobId, String state, int progress, String error) {}
