package mnh.mri.his.dto;

import java.time.LocalDate;

public record HisOrderDto(
    String externalOrderId,
    String patientId,
    String patientName,
    String orderedModality,
    LocalDate scheduledDate,
    String accessionNumber,
    boolean cancelled
) {}
