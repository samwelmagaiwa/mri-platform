package mnh.mri.dicomnode.dto;

/**
 * A node a study can be sent to. Deliberately carries no AE title, address, port or permissions: those are for
 * administrators only.
 */
public record SendDestinationDto(String name, String location) {}
