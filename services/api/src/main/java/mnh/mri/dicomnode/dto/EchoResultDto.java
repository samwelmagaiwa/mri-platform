package mnh.mri.dicomnode.dto;

public record EchoResultDto(
    String name,
    boolean reachable,
    long latencyMs,  // -1 when not reachable
    String message
) {}
