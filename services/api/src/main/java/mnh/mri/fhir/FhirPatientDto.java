package mnh.mri.fhir;

public record FhirPatientDto(
    String id,
    String name,
    String birthDate,
    String gender) {}
