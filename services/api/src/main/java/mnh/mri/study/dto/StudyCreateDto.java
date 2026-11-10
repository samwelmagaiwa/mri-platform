package mnh.mri.study.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.time.LocalDate;

public record StudyCreateDto(
    @NotBlank @Size(max = 64) String orthancId,
    @Size(max = 100) String patientId,
    @Size(max = 255) String patientName,
    LocalDate studyDate,
    @Size(max = 255) String description,
    @Size(max = 100) String accessionNumber,
    @Size(max = 20) String modality) {}
