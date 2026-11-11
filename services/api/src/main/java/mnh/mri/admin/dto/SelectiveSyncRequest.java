package mnh.mri.admin.dto;

import java.util.List;

public record SelectiveSyncRequest(List<String> orthancIds) {}
