package mnh.mri.admin;

import java.util.Collection;
import java.util.List;
import mnh.mri.admin.dto.FeaturePermissionDto;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class FeaturePermissionService {

    private final FeaturePermissionRepository repo;

    public FeaturePermissionService(FeaturePermissionRepository repo) {
        this.repo = repo;
    }

    public List<FeaturePermissionDto> getAll() {
        return repo.findAll().stream().map(FeaturePermissionService::toDto).toList();
    }

    /** Only the rows of these roles: a user learns what their own menu shows, not what others may open. */
    public List<FeaturePermissionDto> getForRoles(Collection<String> roles) {
        if (roles.isEmpty()) return List.of();
        return repo.findByRoleIn(roles).stream().map(FeaturePermissionService::toDto).toList();
    }

    private static FeaturePermissionDto toDto(FeaturePermission fp) {
        return new FeaturePermissionDto(fp.getFeatureKey(), fp.getRole(), fp.isAllowed());
    }

    @Transactional
    public List<FeaturePermissionDto> updateAll(List<FeaturePermissionDto> updates) {
        for (FeaturePermissionDto dto : updates) {
            FeaturePermission fp = repo.findByFeatureKeyAndRole(dto.featureKey(), dto.role())
                    .orElseGet(() -> {
                        FeaturePermission n = new FeaturePermission();
                        n.setFeatureKey(dto.featureKey());
                        n.setRole(dto.role());
                        return n;
                    });
            fp.setAllowed(dto.allowed());
            repo.save(fp);
        }
        return getAll();
    }
}
