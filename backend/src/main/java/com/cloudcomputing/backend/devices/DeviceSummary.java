package com.cloudcomputing.backend.devices;

import java.time.Instant;
import java.util.UUID;

// Share a group member's public identity without credentials or revocation details.
// deviceType is laptop, desktop, or server, or null when unknown.
// agentVersion is null until the device's agent has checked in; online means it checked in recently.
public record DeviceSummary(UUID id, String displayName, String deviceType, Instant registeredAt,
        String agentVersion, boolean online, boolean updatePending) {}
