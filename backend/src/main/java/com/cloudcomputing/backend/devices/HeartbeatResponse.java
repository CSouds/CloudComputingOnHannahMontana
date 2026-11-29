package com.cloudcomputing.backend.devices;

// Tell the agent whether someone asked it to update since its last heartbeat.
public record HeartbeatResponse(boolean updateRequested) {}
