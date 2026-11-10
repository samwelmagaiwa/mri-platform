package mnh.mri.integration.inference.dto;

import java.math.BigDecimal;
import java.util.Map;

public record InferRegion(
    String label,
    BigDecimal confidence,
    Map<String, Object> geometry
) {}
