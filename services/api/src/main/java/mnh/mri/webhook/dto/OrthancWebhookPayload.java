package mnh.mri.webhook.dto;

import com.fasterxml.jackson.annotation.JsonProperty;

public record OrthancWebhookPayload(
    @JsonProperty("ID") String orthancId,
    @JsonProperty("Path") String path,
    @JsonProperty("ResourceType") String resourceType) {}
