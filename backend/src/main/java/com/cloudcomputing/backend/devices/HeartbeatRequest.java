package com.cloudcomputing.backend.devices;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

// A running agent reports its version and its latest system-health snapshot.
public record HeartbeatRequest(@NotBlank @Size(max = 64) String agentVersion, JsonNode health) {}
