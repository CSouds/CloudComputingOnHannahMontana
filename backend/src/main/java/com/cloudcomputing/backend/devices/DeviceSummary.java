package com.cloudcomputing.backend.devices;

import java.time.Instant;
import java.util.UUID;

import com.fasterxml.jackson.databind.JsonNode;

// Public group-device data; credentials and internal revocation details are never exposed.
public record DeviceSummary(UUID id, String displayName, String deviceType, Instant registeredAt,
        String agentVersion, boolean online, boolean updatePending, JsonNode health) {}
