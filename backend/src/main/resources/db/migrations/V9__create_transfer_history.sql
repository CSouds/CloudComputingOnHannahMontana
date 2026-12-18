-- Share finished transfer records and clear tombstones across devices in the same group.
CREATE TABLE transfer_history (
    group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    sync_id VARCHAR(160) NOT NULL,
    name VARCHAR(256) NOT NULL,
    saved_as VARCHAR(256),
    folder BOOLEAN NOT NULL DEFAULT FALSE,
    source_name VARCHAR(256) NOT NULL,
    destination_name VARCHAR(256) NOT NULL,
    source_device UUID NOT NULL,
    source_share VARCHAR(128) NOT NULL,
    source_path VARCHAR(4096) NOT NULL,
    destination_device UUID NOT NULL,
    destination_share VARCHAR(128) NOT NULL,
    destination_path VARCHAR(4096) NOT NULL,
    state VARCHAR(32) NOT NULL CHECK (state IN ('completed', 'failed', 'canceled')),
    received BIGINT NOT NULL DEFAULT 0,
    total BIGINT NOT NULL DEFAULT 0,
    error TEXT,
    completed_at BIGINT,
    recorded_at BIGINT NOT NULL,
    cleared BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (group_id, sync_id)
);

CREATE INDEX transfer_history_group_idx
    ON transfer_history(group_id, cleared, recorded_at DESC);
