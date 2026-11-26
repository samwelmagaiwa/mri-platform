package mnh.mri.dicomnode.pacs;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface PacsConnectionSettingsRepository extends JpaRepository<PacsConnectionSettings, Short> {}
