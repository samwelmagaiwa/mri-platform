package mnh.mri.admin;

import jakarta.persistence.*;
import java.util.UUID;

@Entity
@Table(name = "feature_permissions")
public class FeaturePermission {

    @Id
    @GeneratedValue(strategy = GenerationType.AUTO)
    private UUID id;

    @Column(name = "feature_key", nullable = false, length = 60)
    private String featureKey;

    @Column(nullable = false, length = 30)
    private String role;

    @Column(nullable = false)
    private boolean allowed;

    protected FeaturePermission() {}

    public UUID getId() { return id; }

    public String getFeatureKey() { return featureKey; }

    public void setFeatureKey(String featureKey) { this.featureKey = featureKey; }

    public String getRole() { return role; }

    public void setRole(String role) { this.role = role; }

    public boolean isAllowed() { return allowed; }

    public void setAllowed(boolean allowed) { this.allowed = allowed; }
}
