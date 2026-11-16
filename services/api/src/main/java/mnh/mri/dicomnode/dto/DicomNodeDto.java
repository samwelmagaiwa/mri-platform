package mnh.mri.dicomnode.dto;

public record DicomNodeDto(
    String name,
    String aet,
    String host,
    int port,
    String manufacturer,
    String nodeType  // "SCANNER" | "REMOTE_PACS" | "PRINTER" | "WORKSTATION"
) {}
