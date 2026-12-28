package mnh.mri.dicomnode.dto;

/**
 * A server studies can be searched on and retrieved from. Deliberately carries no AE title, address
 * or port: those are for administrators only.
 */
public record RetrieveSourceDto(String name, String location, boolean autoSearch) {}
