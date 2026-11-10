package mnh.mri.series.entity;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import mnh.mri.study.entity.Study;
import org.hibernate.annotations.UuidGenerator;

@Entity
@Table(name = "series")
@Getter
@Setter
@NoArgsConstructor
public class Series {

  @Id
  @UuidGenerator
  @Column(updatable = false, nullable = false)
  private UUID id;

  @ManyToOne(fetch = FetchType.LAZY, optional = false)
  @JoinColumn(name = "study_id", nullable = false, updatable = false)
  private Study study;

  @Column(name = "orthanc_id", nullable = false, unique = true, length = 64)
  private String orthancId;

  @Column(name = "series_number")
  private Short seriesNumber;

  @Column(length = 255)
  private String description;

  @Column(length = 20)
  private String modality;

  @Column(name = "image_count", nullable = false)
  private short imageCount = 0;

  @Column(name = "created_at", nullable = false, updatable = false)
  private Instant createdAt = Instant.now();
}
