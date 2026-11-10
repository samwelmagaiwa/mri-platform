package mnh.mri.upload.dto;

import java.util.List;

public record UploadResultDto(
    int uploaded,
    int duplicates,
    int invalid,
    List<String> errors
) {}
