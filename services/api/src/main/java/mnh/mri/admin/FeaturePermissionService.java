package mnh.mri.admin;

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
        return repo.findAll().stream()
                .map(fp -> new FeaturePermissionDto(fp.getFeatureKey(), fp.getRole(), fp.isAllowed()))
                .toList();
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
