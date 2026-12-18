package com.cloudcomputing.backend.devices;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.UUID;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class LanHistoryRepository {
    private static final UUID TOMBSTONE_DEVICE = UUID.fromString("00000000-0000-0000-0000-000000000000");

    private final JdbcTemplate jdbc;

    public LanHistoryRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public void upsert(UUID groupId, TransferHistoryEntry entry, long recordedAt) {
        jdbc.update("""
                INSERT INTO transfer_history (
                    group_id, sync_id, name, saved_as, folder, source_name, destination_name,
                    source_device, source_share, source_path, destination_device, destination_share, destination_path,
                    state, received, total, error, completed_at, recorded_at, cleared
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, FALSE)
                ON CONFLICT (group_id, sync_id) DO UPDATE SET
                    saved_as = COALESCE(EXCLUDED.saved_as, transfer_history.saved_as),
                    state = EXCLUDED.state,
                    received = GREATEST(transfer_history.received, EXCLUDED.received),
                    total = GREATEST(transfer_history.total, EXCLUDED.total),
                    error = EXCLUDED.error,
                    completed_at = COALESCE(EXCLUDED.completed_at, transfer_history.completed_at),
                    recorded_at = GREATEST(transfer_history.recorded_at, EXCLUDED.recorded_at)
                WHERE transfer_history.cleared = FALSE
                """,
                groupId, entry.syncId(), entry.name(), entry.savedAs(), entry.folder(),
                entry.source(), entry.destination(),
                entry.sourceLocation().device(), entry.sourceLocation().share(), entry.sourceLocation().path(),
                entry.destinationLocation().device(), entry.destinationLocation().share(), entry.destinationLocation().path(),
                entry.state(), entry.received(), entry.total(), entry.error(), entry.completedAt(), recordedAt);
    }

    public void markCleared(UUID groupId, List<String> syncIds, String scope, long recordedAt) {
        if (syncIds != null) {
            for (String syncId : syncIds) {
                jdbc.update("""
                        INSERT INTO transfer_history (
                            group_id, sync_id, name, folder, source_name, destination_name,
                            source_device, source_share, source_path, destination_device, destination_share, destination_path,
                            state, received, total, recorded_at, cleared
                        ) VALUES (?, ?, '', FALSE, '', '', ?, '', '', ?, '', '', 'completed', 0, 0, ?, TRUE)
                        ON CONFLICT (group_id, sync_id) DO UPDATE SET cleared = TRUE
                        """, groupId, syncId, TOMBSTONE_DEVICE, TOMBSTONE_DEVICE, recordedAt);
            }
        }
        if (scope != null && !scope.isBlank()) {
            jdbc.update("""
                    UPDATE transfer_history SET cleared = TRUE
                    WHERE group_id = ? AND cleared = FALSE AND (
                        ? = 'all'
                        OR (? = 'completed' AND state = 'completed')
                        OR (? = 'unsuccessful' AND state IN ('failed', 'canceled'))
                    )
                    """, groupId, scope, scope, scope);
        }
    }

    public List<TransferHistoryEntry> findActive(UUID groupId, int limit) {
        return jdbc.query("""
                SELECT sync_id, name, saved_as, folder, source_name, destination_name,
                       source_device, source_share, source_path, destination_device, destination_share, destination_path,
                       state, received, total, error, completed_at
                FROM transfer_history
                WHERE group_id = ? AND cleared = FALSE
                ORDER BY COALESCE(completed_at, recorded_at) DESC, sync_id DESC
                LIMIT ?
                """, this::mapEntry, groupId, limit);
    }

    public List<String> findClearedSyncIds(UUID groupId, int limit) {
        return jdbc.queryForList("""
                SELECT sync_id
                FROM transfer_history
                WHERE group_id = ? AND cleared = TRUE
                ORDER BY recorded_at DESC
                LIMIT ?
                """, String.class, groupId, limit);
    }

    private TransferHistoryEntry mapEntry(ResultSet row, int index) throws SQLException {
        long completedValue = row.getLong("completed_at");
        Long completedAt = row.wasNull() ? null : completedValue;
        return new TransferHistoryEntry(
                row.getString("sync_id"),
                row.getString("name"),
                row.getString("saved_as"),
                row.getBoolean("folder"),
                row.getString("source_name"),
                row.getString("destination_name"),
                new TransferLocation(
                        row.getObject("source_device", UUID.class),
                        row.getString("source_share"),
                        row.getString("source_path")),
                new TransferLocation(
                        row.getObject("destination_device", UUID.class),
                        row.getString("destination_share"),
                        row.getString("destination_path")),
                row.getString("state"),
                row.getLong("received"),
                row.getLong("total"),
                row.getString("error"),
                completedAt);
    }

    public record TransferLocation(UUID device, String share, String path) {}

    public record TransferHistoryEntry(
            String syncId,
            String name,
            String savedAs,
            boolean folder,
            String source,
            String destination,
            TransferLocation sourceLocation,
            TransferLocation destinationLocation,
            String state,
            long received,
            long total,
            String error,
            Long completedAt) {}
}
