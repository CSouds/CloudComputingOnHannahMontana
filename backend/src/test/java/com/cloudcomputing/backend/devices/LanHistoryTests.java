package com.cloudcomputing.backend.devices;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.HexFormat;
import java.util.UUID;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;

import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
class LanHistoryTests {
    private static final Instant REGISTERED = Instant.parse("2026-11-23T12:00:00Z");

    @Autowired private JdbcTemplate jdbc;
    @Autowired private MockMvc mvc;
    private UUID groupId;
    private UUID otherGroupId;

    @BeforeEach
    void prepareGroups() {
        groupId = insertGroup("History sync test");
        otherGroupId = insertGroup("Other history sync test");
    }

    @AfterEach
    void removeTestRecords() {
        for (UUID id : new UUID[] {groupId, otherGroupId}) {
            jdbc.update("DELETE FROM transfer_history WHERE group_id = ?", id);
            jdbc.update("DELETE FROM device_credentials WHERE device_id IN (SELECT id FROM devices WHERE group_id = ?)", id);
            jdbc.update("DELETE FROM devices WHERE group_id = ?", id);
            jdbc.update("DELETE FROM groups WHERE id = ?", id);
        }
    }

    @Test
    void syncsHistoryAcrossDevicesInSameGroupAndRespectsClears() throws Exception {
        var connor = insertDevice(groupId, "Connors Macbook");
        var carson = insertDevice(groupId, "Carsons Macbook");
        var stranger = insertDevice(otherGroupId, "Stranger");

        long now = System.currentTimeMillis();
        String body = """
                {
                  "records": [
                    {
                      "syncId": "sync-1",
                      "name": "video.mp4",
                      "savedAs": "video (1).mp4",
                      "folder": false,
                      "source": "Connors Macbook",
                      "destination": "Carsons Macbook",
                      "sourceLocation": {"device": "%s", "share": "s1", "path": "video.mp4"},
                      "destinationLocation": {"device": "%s", "share": "s2", "path": ""},
                      "state": "completed",
                      "received": 1000,
                      "total": 1000,
                      "completedAt": %d
                    },
                    {
                      "syncId": "sync-2",
                      "name": "broken.zip",
                      "folder": false,
                      "source": "Carsons Macbook",
                      "destination": "Connors Macbook",
                      "sourceLocation": {"device": "%s", "share": "s2", "path": "broken.zip"},
                      "destinationLocation": {"device": "%s", "share": "s1", "path": ""},
                      "state": "failed",
                      "received": 0,
                      "total": 500,
                      "error": "Offline"
                    }
                  ]
                }
                """.formatted(connor.id(), carson.id(), now + 1000, carson.id(), connor.id());

        mvc.perform(post("/lan/history/sync")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + connor.token())
                .contentType(MediaType.APPLICATION_JSON)
                .content(body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.records", hasSize(2)));

        // Second device in same group sees both synced items; other group sees none.
        mvc.perform(post("/lan/history/sync")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + carson.token())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"records\":[]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.records", hasSize(2)))
                .andExpect(jsonPath("$.records[0].syncId").value("sync-1"))
                .andExpect(jsonPath("$.records[1].syncId").value("sync-2"));

        mvc.perform(post("/lan/history/sync")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + stranger.token())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"records\":[]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.records", hasSize(0)));

        // Clearing sync-1 removes it for both devices and prevents resurrection.
        mvc.perform(post("/lan/history/clear")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + carson.token())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"syncIds\":[\"sync-1\"]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.records", hasSize(1)))
                .andExpect(jsonPath("$.clearedSyncIds[0]").value("sync-1"));

        mvc.perform(post("/lan/history/sync")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + connor.token())
                .contentType(MediaType.APPLICATION_JSON)
                .content(body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.records", hasSize(1)))
                .andExpect(jsonPath("$.records[0].syncId").value("sync-2"))
                .andExpect(jsonPath("$.clearedSyncIds[0]").value("sync-1"));
    }

    private UUID insertGroup(String name) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO groups (id, name) VALUES (?, ?)", id, name);
        return id;
    }

    private TestDevice insertDevice(UUID group, String name) throws Exception {
        UUID id = UUID.randomUUID();
        String token = "testtoken_" + id.toString().replace("-", "") + "A";
        jdbc.update("""
                INSERT INTO devices (id, group_id, display_name, device_type, registered_at)
                VALUES (?, ?, ?, 'laptop', ?)
                """, id, group, name, Timestamp.from(REGISTERED));
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8));
        jdbc.update("""
                INSERT INTO device_credentials (id, device_id, token_hash, created_at)
                VALUES (?, ?, ?, ?)
                """, UUID.randomUUID(), id, HexFormat.of().formatHex(digest), Timestamp.from(REGISTERED));
        return new TestDevice(id, token);
    }

    private record TestDevice(UUID id, String token) {}
}
