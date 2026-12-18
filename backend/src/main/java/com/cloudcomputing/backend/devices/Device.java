package com.cloudcomputing.backend.devices;

import java.time.Instant;
import java.util.UUID;

import com.fasterxml.jackson.databind.JsonNode;

// Keep a device's stored identity independent of its current network address.
// deviceType is laptop, desktop, or server, or null when the device did not report one.
// agentVersion and lastSeenAt stay null until the device's agent sends its first heartbeat.
public record Device(UUID id, UUID groupId, String displayName, String deviceType,
        Instant registeredAt, Instant revokedAt, String agentVersion, Instant lastSeenAt,
        Instant updateRequestedAt, JsonNode healthSnapshot) {}
