package mnh.mri.dicomnode.pacs;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/** The address scanners send to (single row, id = 1). See V34. */
@Entity
@Table(name = "pacs_connection_settings")
@Getter
@Setter
@NoArgsConstructor
public class PacsConnectionSettings {

  public static final short SINGLETON_ID = 1;

  @Id
  private Short id = SINGLETON_ID;

  @Column(name = "host_ip", length = 15)
  private String hostIp;

  @Column(name = "host_name", length = 253)
  private String hostName;

  @Column(length = 500)
  private String note;

  @Column(name = "updated_at", nullable = false)
  private Instant updatedAt = Instant.now();

  @Column(name = "updated_by")
  private UUID updatedBy;
}
