package com.cloudcomputing.backend.devices;

import static org.springframework.http.HttpStatus.BAD_REQUEST;
import static org.springframework.http.HttpStatus.FORBIDDEN;
import static org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import com.cloudcomputing.backend.security.TokenService;
import org.springframework.http.HttpHeaders;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/lan")
public class LanController {
    private static final Duration PRESENCE = Duration.ofSeconds(30);
    private static final Duration GRANT_LIFETIME = Duration.ofMinutes(2);
    private final Map<UUID, Announcement> addresses = new ConcurrentHashMap<>();
    private final Map<String, Grant> grants = new ConcurrentHashMap<>();
    private final DeviceService devices;
    private final TokenService tokens;
    private final Clock clock;

    public LanController(DeviceService devices, TokenService tokens, Clock clock) {
        this.devices = devices;
        this.tokens = tokens;
        this.clock = clock;
    }

    @PostMapping("/announce")
    public void announce(@RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String auth,
            @RequestBody Address address) {
        Device caller = devices.authenticate(auth);
        if (!privateIpv4(address.host()) || address.port() < 1 || address.port() > 65535) {
            throw new ResponseStatusException(BAD_REQUEST, "Expected a private IPv4 address and a valid port.");
        }
        Instant now = clock.instant();
        addresses.entrySet().removeIf(entry -> !entry.getValue().until().isAfter(now));
        addresses.put(caller.id(), new Announcement("http://" + address.host() + ":" + address.port(),
                now.plus(PRESENCE)));
    }

    @PostMapping("/grants")
    public synchronized IssuedGrant issue(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String auth,
            @RequestBody Operation operation) {
        Device caller = devices.authenticate(auth);
        Instant now = clock.instant();
        validate(operation);
        var group = devices.listGroupDevices(auth).devices();
        if (group.stream().noneMatch(device -> device.id().equals(operation.source()))
                || (operation.destination() != null
                    && group.stream().noneMatch(device -> device.id().equals(operation.destination())))) {
            throw new ResponseStatusException(FORBIDDEN, "The requested devices must belong to your group.");
        }

        String sourceUrl = endpoint(operation.source(), now);
        String destinationUrl = operation.destination() == null ? null : endpoint(operation.destination(), now);
        grants.entrySet().removeIf(entry -> !entry.getValue().until().isAfter(now));
        if (grants.size() >= 10000) {
            throw new ResponseStatusException(SERVICE_UNAVAILABLE, "Too many outstanding LAN requests.");
        }
        String token = tokens.generateToken();
        var grant = new AuthorizedOperation(operation, sourceUrl, destinationUrl);
        grants.put(tokens.hashToken(token), new Grant(caller.groupId(), grant, now.plus(GRANT_LIFETIME)));
        return new IssuedGrant(token, sourceUrl, destinationUrl);
    }

    @PostMapping("/verify")
    public AuthorizedOperation verify(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String auth,
            @RequestBody Verification request) {
        Device caller = devices.authenticate(auth);
        if (request.token() == null || !request.token().matches("[A-Za-z0-9_-]{43}")) {
            throw new ResponseStatusException(FORBIDDEN, "Invalid LAN grant.");
        }
        Grant entry = grants.get(tokens.hashToken(request.token()));
        if (entry == null || !entry.until().isAfter(clock.instant()) || !caller.groupId().equals(entry.group())) {
            throw new ResponseStatusException(FORBIDDEN, "Invalid or expired LAN grant.");
        }
        Operation operation = entry.details().operation();
        if (!caller.id().equals(operation.source()) && !caller.id().equals(operation.destination())) {
            throw new ResponseStatusException(FORBIDDEN, "This device is outside the LAN grant.");
        }
        return entry.details();
    }

    private String endpoint(UUID deviceId, Instant now) {
        Announcement entry = addresses.get(deviceId);
        if (entry == null || !entry.until().isAfter(now)) {
            throw new ResponseStatusException(SERVICE_UNAVAILABLE, "A device is offline or LAN sharing is disabled.");
        }
        return entry.url();
    }

    private static void validate(Operation op) {
        if (op.source() == null || !bounded(op.sourcePath(), 4096) || !bounded(op.sourceShare(), 128)) {
            throw new ResponseStatusException(BAD_REQUEST, "Invalid source.");
        }
        if ("browse".equals(op.kind()) && op.destination() == null && op.sourcePath() != null) {
            return;
        }
        if ("mkdir".equals(op.kind()) && op.destination() == null
                && op.sourceShare() != null && !op.sourceShare().isBlank()
                && op.sourcePath() != null && !op.sourcePath().isBlank()) {
            return;
        }
        if (!"copy".equals(op.kind()) || op.destination() == null || op.destination().equals(op.source())
                || op.sourcePath() == null || op.sourcePath().isBlank() || op.sourceShare() == null
                || !bounded(op.destinationPath(), 4096) || !bounded(op.destinationShare(), 128)
                || op.destinationPath() == null || op.destinationShare() == null) {
            throw new ResponseStatusException(BAD_REQUEST, "A copy requires a source file and a different destination device.");
        }
    }

    private static boolean bounded(String value, int limit) {
        return value == null || value.length() <= limit;
    }

    private static boolean privateIpv4(String address) {
        if (address == null || !address.matches("(0|[1-9][0-9]{0,2})(\\.(0|[1-9][0-9]{0,2})){3}")) {
            return false;
        }
        String[] parts = address.split("\\.");
        int a = Integer.parseInt(parts[0]);
        int b = Integer.parseInt(parts[1]);
        return b <= 255 && Integer.parseInt(parts[2]) <= 255 && Integer.parseInt(parts[3]) <= 255
                && (a == 10 || (a == 127 && address.equals("127.0.0.1"))
                        || (a == 192 && b == 168) || (a == 172 && b >= 16 && b <= 31));
    }

    public record Address(String host, int port) {}
    public record Operation(String kind, UUID source, String sourceShare, String sourcePath,
            UUID destination, String destinationShare, String destinationPath) {}
    public record Verification(String token) {}
    public record AuthorizedOperation(Operation operation, String sourceUrl, String destinationUrl) {}
    public record IssuedGrant(String token, String sourceUrl, String destinationUrl) {}
    private record Announcement(String url, Instant until) {}
    private record Grant(UUID group, AuthorizedOperation details, Instant until) {}
}
