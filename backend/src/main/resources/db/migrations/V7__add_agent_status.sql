-- Track what each running agent reports so the UI can show presence and request updates.
-- agent_version is the git commit the agent was built from; NULL until its first heartbeat.
ALTER TABLE devices
    ADD COLUMN agent_version VARCHAR(64),
    ADD COLUMN last_seen_at TIMESTAMPTZ,
    -- Set when someone asks the device to update; cleared once the agent receives the request.
    ADD COLUMN update_requested_at TIMESTAMPTZ;
