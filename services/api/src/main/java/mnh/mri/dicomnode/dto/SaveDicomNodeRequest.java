package mnh.mri.dicomnode.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import mnh.mri.dicomnode.DicomNodeType;

/**
 * Register or update a DICOM node. Permissions default from {@code nodeType}
 * (least privilege); any {@code allow*} value given overrides that default.
 */
public record SaveDicomNodeRequest(
    @NotBlank @Size(max = 64)
    @Pattern(regexp = "^[A-Za-z0-9_-]+$", message = "Name may only contain letters, digits, hyphens and underscores")
    String name,
    @NotBlank
    @Pattern(regexp = "^[\\x21-\\x5B\\x5D-\\x7E]([\\x20-\\x5B\\x5D-\\x7E]{0,14}[\\x21-\\x5B\\x5D-\\x7E])?$",
        message = "AE title: 1–16 printable characters, no backslash or leading/trailing space")
    String aet,
    @NotBlank @Size(max = 253)
    @Pattern(regexp = "^[A-Za-z0-9.:-]+$", message = "Host must be an IP address or host name")
    String host,
    @Min(1) @Max(65535)
    int port,
    @Size(max = 64) String manufacturer,
    @NotNull @Schema(description = "SCANNER, REMOTE_PACS, WORKSTATION or PRINTER")
    DicomNodeType nodeType,
    @Schema(description = "Override: may send images (C-STORE)") Boolean allowStore,
    @Schema(description = "Override: may read the Modality Worklist") Boolean allowWorklist,
    @Schema(description = "Override: may search the archive (C-FIND)") Boolean allowFind,
    @Schema(description = "Override: may ask for studies to be sent (C-MOVE)") Boolean allowMove,
    @Schema(description = "Override: may pull studies (C-GET)") Boolean allowGet,
    @Schema(description = "Override: may request Storage Commitment") Boolean allowStorageCommitment,
    @Size(max = 64) @Schema(description = "Where the node is, e.g. MLG (null = keep, blank = clear)") String location,
    @Schema(description = "Include in retrieve searches by default (null = keep)") Boolean autoSearch,
    @Min(0) @Max(65535)
    @Schema(description = "Image streaming port, e.g. 1000 on ClearCanvas (null = keep, 0 = use C-MOVE)") Integer streamPort
) {}
