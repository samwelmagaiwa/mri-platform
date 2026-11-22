package mnh.mri.dicomnode;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface DicomNodeMetadataRepository extends JpaRepository<DicomNodeMetadata, String> {}
