package mnh.mri.dicomnode.dto;

/**
 * A study retrieval from a remote server: a C-MOVE running in Orthanc, or ({@code streamed}) a fetch over the server's
 * image streaming service.
 */
public record RetrieveJobDto(String jobId, String state, int progress, String error, boolean streamed) {}
