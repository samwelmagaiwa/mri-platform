package mnh.mri.dicomnode;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/** Role and manufacturer label of a DICOM node (connection details live in Orthanc). */
@Entity
@Table(name = "dicom_nodes")
@Getter
@Setter
@NoArgsConstructor
public class DicomNodeMetadata {

  @Id
  @Column(length = 64)
  private String name;

  @Enumerated(EnumType.STRING)
  @Column(name = "node_type", nullable = false, length = 16)
  private DicomNodeType nodeType;

  @Column(name = "manufacturer_label", length = 64)
  private String manufacturerLabel;

  @Column(length = 64)
  private String location;

  /** Whether a "retrieve from another server" search includes this node by default. */
  @Column(name = "auto_search", nullable = false)
  private boolean autoSearch = true;

  /** Port of the node's image streaming service; null when studies are retrieved with C-MOVE. */
  @Column(name = "stream_port")
  private Integer streamPort;
  @Column(name = "updated_at", nullable = false)
  private Instant updatedAt = Instant.now();

  @Column(name = "updated_by")
  private UUID updatedBy;
}
