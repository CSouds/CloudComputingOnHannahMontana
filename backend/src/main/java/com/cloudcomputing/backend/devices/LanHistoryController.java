package com.cloudcomputing.backend.devices;

import static org.springframework.http.HttpStatus.BAD_REQUEST;

import java.time.Clock;
import java.util.List;
import java.util.Set;

import com.cloudcomputing.backend.devices.LanHistoryRepository.TransferHistoryEntry;
import org.springframework.http.HttpHeaders;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/lan/history")
public class LanHistoryController {
    private static final int MAX_RECORDS = 200;
    private static final int MAX_CLEARED_IDS = 1000;
    private static final Set<String> TERMINAL_STATES = Set.of("completed", "failed", "canceled");
    private static final Set<String> CLEAR_SCOPES = Set.of("completed", "unsuccessful", "all");

    private final DeviceService devices;
    private final LanHistoryRepository history;
    private final Clock clock;

    public LanHistoryController(DeviceService devices, LanHistoryRepository history, Clock clock) {
        this.devices = devices;
        this.history = history;
        this.clock = clock;
    }

    @PostMapping("/sync")
    @Transactional
    public SyncResponse sync(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String auth,
            @RequestBody SyncRequest request) {
        Device caller = devices.authenticate(auth);
        long now = clock.instant().toEpochMilli();
        if (request != null && request.records() != null) {
            if (request.records().size() > MAX_RECORDS) {
                throw new ResponseStatusException(BAD_REQUEST, "Too many history records in one sync.");
            }
            for (TransferHistoryEntry entry : request.records()) {
                validateEntry(entry);
                long recordedAt = entry.completedAt() != null ? entry.completedAt() : now;
                history.upsert(caller.groupId(), entry, recordedAt);
            }
        }
        return snapshot(caller);
    }

    @PostMapping("/clear")
    @Transactional
    public SyncResponse clear(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String auth,
            @RequestBody ClearRequest request) {
        Device caller = devices.authenticate(auth);
        if (request == null) {
            throw new ResponseStatusException(BAD_REQUEST, "Clear request is required.");
        }
        if (request.syncIds() != null) {
            if (request.syncIds().size() > MAX_CLEARED_IDS) {
                throw new ResponseStatusException(BAD_REQUEST, "Too many cleared ids.");
            }
            for (String syncId : request.syncIds()) {
                if (syncId == null || syncId.isBlank() || syncId.length() > 160) {
                    throw new ResponseStatusException(BAD_REQUEST, "Invalid syncId.");
                }
            }
        }
        if (request.scope() != null && !request.scope().isBlank() && !CLEAR_SCOPES.contains(request.scope())) {
            throw new ResponseStatusException(BAD_REQUEST, "Invalid clear scope.");
        }
        history.markCleared(caller.groupId(), request.syncIds(), request.scope(), clock.instant().toEpochMilli());
        return snapshot(caller);
    }

    private SyncResponse snapshot(Device caller) {
        return new SyncResponse(
                history.findActive(caller.groupId(), MAX_RECORDS),
                history.findClearedSyncIds(caller.groupId(), MAX_CLEARED_IDS));
    }

    private static void validateEntry(TransferHistoryEntry entry) {
        if (entry == null || blankOrLong(entry.syncId(), 160) || blankOrLong(entry.name(), 256)
                || blankOrLong(entry.source(), 256) || blankOrLong(entry.destination(), 256)
                || (entry.savedAs() != null && entry.savedAs().length() > 256)
                || entry.state() == null || !TERMINAL_STATES.contains(entry.state())
                || entry.received() < 0 || entry.total() < 0
                || entry.sourceLocation() == null || entry.destinationLocation() == null
                || entry.sourceLocation().device() == null || entry.destinationLocation().device() == null
                || entry.sourceLocation().share() == null || entry.sourceLocation().share().length() > 128
                || entry.sourceLocation().path() == null || entry.sourceLocation().path().length() > 4096
                || entry.destinationLocation().share() == null || entry.destinationLocation().share().length() > 128
                || entry.destinationLocation().path() == null || entry.destinationLocation().path().length() > 4096) {
            throw new ResponseStatusException(BAD_REQUEST, "Invalid transfer history entry.");
        }
    }

    private static boolean blankOrLong(String value, int limit) {
        return value == null || value.isBlank() || value.length() > limit;
    }

    public record SyncRequest(List<TransferHistoryEntry> records) {}
    public record ClearRequest(List<String> syncIds, String scope) {}
    public record SyncResponse(List<TransferHistoryEntry> records, List<String> clearedSyncIds) {}
}
