package mnh.mri.admin.dto;

import java.util.Set;

public record UpdateUserRequest(Boolean active, Set<String> roles) {}
