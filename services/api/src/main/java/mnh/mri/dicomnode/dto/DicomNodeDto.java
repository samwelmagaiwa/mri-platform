package mnh.mri.dicomnode.dto;

import mnh.mri.dicomnode.DicomNodePermissions;

public record DicomNodeDto(
    String name,
    String aet,
    String host,
    int port,
    String manufacturer,
    String nodeType,  // "SCANNER" | "REMOTE_PACS" | "PRINTER" | "WORKSTATION"
    DicomNodePermissions permissions,
    String location,
    boolean autoSearch,
    Integer streamPort
) {}
