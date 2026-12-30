package mnh.mri.report.dto;

/** @param baseRevision the revision the signer was looking at; a newer stored report is not signed */
public record ReportSignRequest(Long baseRevision) {}
