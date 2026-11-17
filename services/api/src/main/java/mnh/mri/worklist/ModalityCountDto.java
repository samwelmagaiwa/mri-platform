package mnh.mri.worklist;

import java.util.List;

public record ModalityCountDto(
    String group,
    String label,
    String icon,
    List<String> dicomCodes,
    long count
) {}
