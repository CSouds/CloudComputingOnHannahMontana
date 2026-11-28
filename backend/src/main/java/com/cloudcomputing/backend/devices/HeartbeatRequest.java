package com.cloudcomputing.backend.devices;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

// A running agent reports the git commit it was built from.
public record HeartbeatRequest(@NotBlank @Size(max = 64) String agentVersion) {}
