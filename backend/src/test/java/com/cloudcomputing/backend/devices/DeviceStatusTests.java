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
import org.springframework.test.web.servlet.ResultActions;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

// Verify heartbeats, presence, and update requests against committed PostgreSQL records.
@SpringBootTest
@AutoConfigureMockMvc
class DeviceStatusTests {
    private static final Instant REGISTERED = Instant.parse("2026-11-23T12:00:00Z");

    @Autowired private JdbcTemplate jdbc;
    @Autowired private MockMvc mvc;
    private UUID groupId;
    private UUID otherGroupId;

    // Give each test two committed groups so cross-group access would be visible.
    @BeforeEach
    void prepareGroups() {
        groupId = insertGroup("Device status test");
        otherGroupId = insertGroup("Other device status test");
    }

    // Remove only this test's records while leaving existing developer data untouched.
    @AfterEach
    void removeTestRecords() {
        for (UUID id : new UUID[] {groupId, otherGroupId}) {
            jdbc.update("DELETE FROM device_credentials WHERE device_id IN (SELECT id FROM devices WHERE group_id = ?)", id);
            jdbc.update("DELETE FROM devices WHERE group_id = ?", id);
            jdbc.update("DELETE FROM registration_invitations WHERE group_id = ?", id);
            jdbc.update("DELETE FROM groups WHERE id = ?", id);
        }
    }

    // A heartbeat records the agent's version and marks it online; silent devices stay offline.
    @Test
    void heartbeatMarksDeviceOnline() throws Exception {
        // Arrange
        var laptop = insertDevice(groupId, "Laptop");
        insertDevice(groupId, "Silent");

        // Act
        heartbeat(laptop.token(), "abc1234").andExpect(status().isOk());
        var response = list(laptop.token());

        // Assert
        response.andExpect(status().isOk())
                .andExpect(jsonPath("$.devices[0].agentVersion").value("abc1234"))
                .andExpect(jsonPath("$.devices[0].online").value(true))
                .andExpect(jsonPath("$.devices[1].agentVersion").doesNotExist())
                .andExpect(jsonPath("$.devices[1].online").value(false));
    }

    // Health JSON from the agent is retained and returned as structured device data.
    @Test
    void heartbeatStoresAndListsHealthSnapshot() throws Exception {
        var laptop = insertDevice(groupId, "Laptop");
        mvc.perform(post("/devices/heartbeat")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + laptop.token())
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"agentVersion":"abc1234","health":{"hostname":"lab-pc","os":"Linux","uptimeSeconds":3600,"cpu":{"cores":8,"usagePercent":25.5,"loadAverage1m":1.2},"memory":{"totalBytes":16000,"availableBytes":8000},"disks":[{"mount":"/","totalBytes":50000,"availableBytes":20000}]}}
                        """))
                .andExpect(status().isOk());

        list(laptop.token())
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.devices[0].health.hostname").value("lab-pc"))
                .andExpect(jsonPath("$.devices[0].health.cpu.usagePercent").value(25.5))
                .andExpect(jsonPath("$.devices[0].health.disks[0].mount").value("/"));
    }

    // A requested update shows as pending, reaches the agent on one heartbeat, and is then cleared.
    @Test
    void updateRequestIsDeliveredOnce() throws Exception {
        // Arrange
        var laptop = insertDevice(groupId, "Laptop");
        var server = insertDevice(groupId, "Server");

        // Act
        requestUpdate(laptop.token(), server.id()).andExpect(status().isAccepted());
        var pending = list(laptop.token());
        var first = heartbeat(server.token(), "abc1234");
        var second = heartbeat(server.token(), "abc1234");

        // Assert
        pending.andExpect(jsonPath("$.devices[1].updatePending").value(true));
        first.andExpect(jsonPath("$.updateRequested").value(true));
        second.andExpect(jsonPath("$.updateRequested").value(false));
        list(laptop.token()).andExpect(jsonPath("$.devices[1].updatePending").value(false));
    }

    // Devices cannot request updates for devices outside their own group.
    @Test
    void rejectsUpdateForOtherGroup() throws Exception {
        // Arrange
        var laptop = insertDevice(groupId, "Laptop");
        var stranger = insertDevice(otherGroupId, "Stranger");

        // Act
        var response = requestUpdate(laptop.token(), stranger.id());

        // Assert
        response.andExpect(status().isNotFound());
        heartbeat(stranger.token(), "abc1234").andExpect(jsonPath("$.updateRequested").value(false));
    }

    // Heartbeats and update requests both require a valid device token.
    @Test
    void rejectsUnauthenticatedCalls() throws Exception {
        // Arrange
        var laptop = insertDevice(groupId, "Laptop");

        // Act
        var beat = mvc.perform(post("/devices/heartbeat")
                .contentType(MediaType.APPLICATION_JSON).content("{\"agentVersion\":\"abc1234\"}"));
        var update = mvc.perform(post("/devices/" + laptop.id() + "/update"));

        // Assert
        beat.andExpect(status().isUnauthorized());
        update.andExpect(status().isUnauthorized());
    }

    // A device's invitation registers a new device into the inviting device's group.
    @Test
    void invitationJoinsCallersGroup() throws Exception {
        // Arrange
        var laptop = insertDevice(groupId, "Laptop");
        String body = mvc.perform(post("/devices/invitations")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + laptop.token()))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.expiresAt").exists())
                .andReturn().getResponse().getContentAsString();
        String invitation = body.replaceAll(".*\"invitationToken\":\"([^\"]+)\".*", "$1");

        // Act
        var registration = mvc.perform(post("/devices/register")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"displayName\":\"Desktop\",\"invitationToken\":\"" + invitation + "\"}"));

        // Assert
        registration.andExpect(status().isCreated())
                .andExpect(jsonPath("$.groupId").value(groupId.toString()));
        mvc.perform(post("/devices/invitations")).andExpect(status().isUnauthorized());
    }

    // The local UI must be allowed to send its token when pressing Update.
    @Test
    void allowsLocalUiUpdatePreflight() throws Exception {
        // Arrange
        String origin = "http://localhost:3000";

        // Act
        var response = mvc.perform(options("/devices/" + UUID.randomUUID() + "/update")
                .header(HttpHeaders.ORIGIN, origin)
                .header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "POST")
                .header(HttpHeaders.ACCESS_CONTROL_REQUEST_HEADERS, "Authorization"));

        // Assert
        response.andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN, origin));
    }

    private ResultActions heartbeat(String token, String version) throws Exception {
        return mvc.perform(post("/devices/heartbeat")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"agentVersion\":\"" + version + "\"}"));
    }

    private ResultActions requestUpdate(String token, UUID deviceId) throws Exception {
        return mvc.perform(post("/devices/" + deviceId + "/update")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token));
    }

    private ResultActions list(String token) throws Exception {
        return mvc.perform(get("/devices").header(HttpHeaders.AUTHORIZATION, "Bearer " + token));
    }

    private UUID insertGroup(String name) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO groups (id, name, created_at) VALUES (?, ?, ?)", id, name, Timestamp.from(REGISTERED));
        return id;
    }

    // Insert a device with an active credential; registration order follows insertion order.
    private DeviceFixture insertDevice(UUID group, String name) throws Exception {
        UUID id = UUID.randomUUID();
        String token = UUID.randomUUID().toString().replace("-", "") + "fixture0000";
        String hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest(token.getBytes(StandardCharsets.UTF_8)));
        Integer count = jdbc.queryForObject("SELECT count(*) FROM devices WHERE group_id = ?", Integer.class, group);
        Instant registeredAt = REGISTERED.plusSeconds(count);
        jdbc.update("INSERT INTO devices (id, group_id, display_name, registered_at) VALUES (?, ?, ?, ?)",
                id, group, name, Timestamp.from(registeredAt));
        jdbc.update("INSERT INTO device_credentials (id, device_id, token_hash, created_at) VALUES (?, ?, ?, ?)",
                UUID.randomUUID(), id, hash, Timestamp.from(registeredAt));
        return new DeviceFixture(id, token);
    }

    private record DeviceFixture(UUID id, String token) {}
}
