package com.cloudcomputing.backend.devices;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;

import com.cloudcomputing.backend.credentials.DeviceCredential;
import com.cloudcomputing.backend.credentials.DeviceCredentialRepository;
import com.cloudcomputing.backend.errors.exceptions.InvalidDeviceTokenException;
import com.cloudcomputing.backend.invitations.InvitationService;
import com.cloudcomputing.backend.security.TokenService;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

@Service
public class DeviceService {
    // Agents heartbeat every 10 seconds; allow a few missed beats before showing offline.
    private static final Duration ONLINE_WINDOW = Duration.ofSeconds(30);

    // Matches the admin command's default invitation lifetime.
    private static final int INVITATION_MINUTES = 10;

    private final DeviceRepository devices;
    private final DeviceCredentialRepository credentials;
    private final InvitationService invitations;
    private final TokenService tokens;
    private final Clock clock;
    private final TransactionTemplate transactions;

    // Share dependencies and one explicit transaction for the registration operation.
    public DeviceService(DeviceRepository devices, DeviceCredentialRepository credentials,
            InvitationService invitations, TokenService tokens, Clock clock,
            PlatformTransactionManager transactionManager) {
        this.devices = devices;
        this.credentials = credentials;
        this.invitations = invitations;
        this.tokens = tokens;
        this.clock = clock;
        this.transactions = new TransactionTemplate(transactionManager);
    }

    // Save the device, credential, and invitation consumption together or roll everything back.
    public RegisterDeviceResponse registerDevice(RegisterDeviceRequest request) {
        return transactions.execute(status -> {
            UUID groupId = invitations.consumeInvitation(request.invitationToken());
            var registeredAt = clock.instant();
            // Assign identity during enrollment so a new agent only needs its invitation and name.
            var device = new Device(UUID.randomUUID(), groupId, request.displayName().strip(),
                    request.deviceType(), registeredAt, null, null, null, null, null);
            devices.insert(device);

            String deviceToken = tokens.generateToken();
            credentials.insert(new DeviceCredential(UUID.randomUUID(), device.id(),
                    tokens.hashToken(deviceToken), registeredAt, null));
            return new RegisterDeviceResponse(device.id(), groupId, deviceToken);
        });
    }

    // Authenticate the caller by device token and list only the members of its own group.
    public GroupDevicesResponse listGroupDevices(String authorization) {
        Device caller = authenticate(authorization);
        Instant onlineSince = clock.instant().minus(ONLINE_WINDOW);
        var members = devices.findActiveByGroupId(caller.groupId()).stream()
                .map(device -> new DeviceSummary(device.id(), device.displayName(),
                        device.deviceType(), device.registeredAt(), device.agentVersion(),
                        device.lastSeenAt() != null && device.lastSeenAt().isAfter(onlineSince),
                        device.updateRequestedAt() != null, device.healthSnapshot()))
                .toList();
        return new GroupDevicesResponse(caller.id(), members);
    }

    // Record that the calling agent is running, and tell it whether to update.
    public HeartbeatResponse heartbeat(String authorization, HeartbeatRequest request) {
        Device caller = authenticate(authorization);
        return new HeartbeatResponse(
                devices.recordHeartbeat(caller.id(), request.agentVersion(), request.health(), clock.instant()));
    }

    // Ask a device in the caller's own group to update on its next heartbeat.
    public void requestUpdate(String authorization, UUID deviceId) {
        Device caller = authenticate(authorization);
        if (!devices.requestUpdate(deviceId, caller.groupId(), clock.instant())) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "No such device in your group.");
        }
    }

    // Let a registered device invite another device into its own group, valid for 10 minutes.
    public InvitationResponse createInvitation(String authorization) {
        Device caller = authenticate(authorization);
        var invitation = invitations.createInvitation(caller.groupId(), INVITATION_MINUTES);
        return new InvitationResponse(invitation.token(), invitation.expiresAt());
    }

    // Resolve a Bearer device token to its active device, or reject it with one generic error.
    Device authenticate(String authorization) {
        String prefix = "Bearer ";
        if (authorization == null || !authorization.startsWith(prefix)) {
            throw new InvalidDeviceTokenException();
        }
        String token = authorization.substring(prefix.length());
        if (!token.matches("[A-Za-z0-9_-]{43}")) {
            throw new InvalidDeviceTokenException();
        }

        return devices.findActiveByTokenHash(tokens.hashToken(token))
                .orElseThrow(InvalidDeviceTokenException::new);
    }
}
