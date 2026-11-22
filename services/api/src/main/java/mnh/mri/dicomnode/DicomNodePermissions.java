package mnh.mri.dicomnode;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * What a remote DICOM node may do on our PACS. C-ECHO is always allowed (connectivity
 * tests). Mapped to Orthanc's per-modality {@code Allow*} flags.
 */
@Schema(description = "DICOM services this node may use on our PACS")
public record DicomNodePermissions(
    @Schema(description = "C-STORE: send images to us") boolean store,
    @Schema(description = "Modality Worklist C-FIND: read scheduled patients") boolean worklist,
    @Schema(description = "C-FIND: search our archive") boolean find,
    @Schema(description = "C-MOVE: ask us to send studies") boolean move,
    @Schema(description = "C-GET: pull studies from us") boolean get,
    @Schema(description = "Storage Commitment: confirm we safely hold their images") boolean storageCommitment) {

  /** The given overrides applied on top of these values (null = keep). */
  public DicomNodePermissions with(Boolean store, Boolean worklist, Boolean find, Boolean move,
      Boolean get, Boolean storageCommitment) {
    return new DicomNodePermissions(
        store != null ? store : this.store,
        worklist != null ? worklist : this.worklist,
        find != null ? find : this.find,
        move != null ? move : this.move,
        get != null ? get : this.get,
        storageCommitment != null ? storageCommitment : this.storageCommitment);
  }

  /** Orthanc modality flags. N-ACTION is the storage-commitment request from the node. */
  public Map<String, Object> toOrthancFlags() {
    Map<String, Object> m = new LinkedHashMap<>();
    m.put("AllowEcho", true);
    m.put("AllowStore", store);
    m.put("AllowFindWorklist", worklist);
    m.put("AllowFind", find);
    m.put("AllowMove", move);
    m.put("AllowGet", get);
    m.put("AllowNAction", storageCommitment);
    m.put("AllowEventReport", storageCommitment);
    return m;
  }

  /** Reads Orthanc's flags back; a missing flag counts as Orthanc's default (allowed). */
  public static DicomNodePermissions fromOrthanc(Map<String, Object> cfg) {
    return new DicomNodePermissions(
        flag(cfg, "AllowStore"), flag(cfg, "AllowFindWorklist"), flag(cfg, "AllowFind"),
        flag(cfg, "AllowMove"), flag(cfg, "AllowGet"), flag(cfg, "AllowNAction"));
  }

  private static boolean flag(Map<String, Object> cfg, String key) {
    Object v = cfg.get(key);
    return v == null || Boolean.TRUE.equals(v) || "true".equalsIgnoreCase(String.valueOf(v));
  }
}
