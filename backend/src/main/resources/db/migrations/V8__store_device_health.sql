-- Keep only the most recently reported health snapshot for each device.
ALTER TABLE devices ADD COLUMN health_snapshot JSONB;
