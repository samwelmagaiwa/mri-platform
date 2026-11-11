package mnh.mri.admin.dto;

import java.util.List;

public record SyncResultDto(
    int registered,
    int skipped,
    int failed,
    List<String> errors) {}
