package com.cloudcomputing.backend.devices;

import java.time.Instant;

// Return a new invitation once so the UI can show it for registering another device.
public record InvitationResponse(String invitationToken, Instant expiresAt) {
    // Keep the enrollment secret out of incidental response logging.
    @Override
    public String toString() {
        return "InvitationResponse[invitationToken=[REDACTED], expiresAt=" + expiresAt + "]";
    }
}
