package com.cloudcomputing.backend.devices;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class DeviceRepository {
    private final JdbcTemplate jdbc;
    private final ObjectMapper objectMapper;

    // Keep registration SQL explicit instead of relying on generated persistence methods.
    public DeviceRepository(JdbcTemplate jdbc, ObjectMapper objectMapper) {
        this.jdbc = jdbc;
        this.objectMapper = objectMapper;
    }

    // Persist the backend-assigned identity; insertion failures roll back the entire enrollment.
    public void insert(Device device) {
        jdbc.update("""
                INSERT INTO devices (id, group_id, display_name, device_type, registered_at)
                VALUES (?, ?, ?, ?, ?)
                """, device.id(), device.groupId(), device.displayName(), device.deviceType(),
                Timestamp.from(device.registeredAt()));
    }

    // Authenticate through an active credential that belongs to a device that is still active.
    public Optional<Device> findActiveByTokenHash(String tokenHash) {
        return jdbc.query("""
                SELECT d.*
                FROM devices d
                JOIN device_credentials c ON c.device_id = d.id
                WHERE c.token_hash = ? AND c.revoked_at IS NULL AND d.revoked_at IS NULL
                """, this::mapDevice, tokenHash).stream().findFirst();
    }

    // List a group's active members in a stable order for display.
    public List<Device> findActiveByGroupId(UUID groupId) {
        return jdbc.query("""
                SELECT *
                FROM devices
                WHERE group_id = ? AND revoked_at IS NULL
                ORDER BY registered_at, id
                """, this::mapDevice, groupId);
    }

    // Record a heartbeat and hand over any pending update request exactly once.
    // Returns whether an update had been requested before this heartbeat.
    public boolean recordHeartbeat(UUID deviceId, String agentVersion, JsonNode health, Instant seenAt) {
        String healthJson = health == null ? null : health.toString();
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                UPDATE devices d
                SET agent_version = ?, last_seen_at = ?, update_requested_at = NULL,
                    health_snapshot = COALESCE(CAST(? AS jsonb), d.health_snapshot)
                FROM (SELECT id, update_requested_at FROM devices WHERE id = ? FOR UPDATE) previous
                WHERE d.id = previous.id
                RETURNING previous.update_requested_at IS NOT NULL
                """, Boolean.class, agentVersion, Timestamp.from(seenAt), healthJson, deviceId));
    }

    // Flag an active device in the given group for update; returns false if no such device exists.
    public boolean requestUpdate(UUID deviceId, UUID groupId, Instant requestedAt) {
        return jdbc.update("""
                UPDATE devices SET update_requested_at = ?
                WHERE id = ? AND group_id = ? AND revoked_at IS NULL
                """, Timestamp.from(requestedAt), deviceId, groupId) == 1;
    }

    // Convert one devices row into the shared record used by registration and listing.
    private Device mapDevice(ResultSet row, int index) throws SQLException {
        return new Device(row.getObject("id", UUID.class), row.getObject("group_id", UUID.class),
                row.getString("display_name"), row.getString("device_type"),
                row.getTimestamp("registered_at").toInstant(), instant(row, "revoked_at"),
                row.getString("agent_version"), instant(row, "last_seen_at"),
                instant(row, "update_requested_at"), readHealth(row));
    }

    // Parse the JSONB snapshot into structured JSON for the API response.
    private JsonNode readHealth(ResultSet row) throws SQLException {
        String json = row.getString("health_snapshot");
        if (json == null) return null;
        try {
            return objectMapper.readTree(json);
        } catch (JsonProcessingException error) {
            throw new SQLException("Stored device health snapshot is not valid JSON.", error);
        }
    }

    // Read an optional timestamp column.
    private static Instant instant(ResultSet row, String column) throws SQLException {
        var value = row.getTimestamp(column);
        return value == null ? null : value.toInstant();
    }
}
