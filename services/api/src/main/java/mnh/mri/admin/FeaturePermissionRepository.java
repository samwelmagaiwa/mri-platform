package mnh.mri.admin;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface FeaturePermissionRepository extends JpaRepository<FeaturePermission, UUID> {
    Optional<FeaturePermission> findByFeatureKeyAndRole(String featureKey, String role);
    List<FeaturePermission> findByRoleIn(Collection<String> roles);
}
