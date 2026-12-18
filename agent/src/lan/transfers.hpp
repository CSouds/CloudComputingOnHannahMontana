#pragma once

#include "shares.hpp"

#include <atomic>
#include <condition_variable>
#include <deque>
#include <functional>
#include <map>
#include <set>
#include <thread>

namespace lan {

using Request = std::function<Json(const std::string&, const Json&, const std::string&)>;

// Accepts copies pushed to this device and keeps a persisted record of them so the receiving
// device's UI can show incoming transfers and their history, not just the controller's.
class Receiver {
public:
    Receiver(Shares& shares, const std::filesystem::path& stateDir,
             std::string deviceId = "", std::function<void()> onChanged = {});
    ~Receiver();

    // Suppresses incoming record creation for transfers initiated by this device's own Queue.
    void ignore(const std::string& token);
    void authorizeSourceRecord(const std::string& token, const std::string& syncId, const Json& operation);
    bool hasAuthorizedSourceRecord(const std::string& token, const std::string& syncId, Json& operationOut);
    void savePeerRecord(const Json& record);

    // `details` is display-only metadata from the controller (name, device names, size).
    Json start(const std::string& token, const Json& grant, const Json& details = Json::object());
    Json status(const std::string& token, bool cancel);
    // Incoming/peer records shaped like queue jobs, newest last, with live progress for the active one.
    Json history();
    Json exportFinished();
    std::vector<std::string> collectSyncIdsForClear(const Json& request);
    void applyClearedSyncIds(const std::set<std::string>& clearedIds);
    // Returns true when `id` belonged to this receiver (ids are prefixed with "in-" or "peer-").
    bool command(const Json& request);

private:
    struct Job {
        std::string id;
        std::atomic<bool> cancel{false};
        std::atomic<long long> received{0};
        std::atomic<long long> total{0};
        std::mutex mutex;
        Json result = {{"state", "active"}};
    };

    struct AuthorizedRecord {
        std::string syncId;
        Json operation;
    };

    void receive(const std::shared_ptr<Job>& job, const std::string& token, const Json& grant);
    void record(const std::string& id, const Json& result, long long received, long long total);
    Json* findRecord(const std::string& id);
    Json* findBySyncId(const std::string& syncId);
    void save();

    Shares& shares;
    std::filesystem::path path;
    std::string deviceId;
    std::function<void()> onChanged;
    Json state;
    std::mutex mutex;
    std::thread worker;
    std::shared_ptr<Job> active;
    std::map<std::string, std::shared_ptr<Job>> jobs;
    std::vector<std::string> order;
    std::set<std::string> ignored;
    std::deque<std::string> ignoredOrder;
    std::map<std::string, AuthorizedRecord> authorizedSourceRecords;
    std::deque<std::string> authorizedOrder;
};

class Queue {
public:
    Queue(const std::filesystem::path& stateDir, Request request,
          std::string deviceId = "",
          std::function<void(const std::string&)> onLocalPull = {},
          std::function<void()> onChanged = {});
    ~Queue();

    void enable();
    Json snapshot();
    Json enqueue(const Json& job);
    Json command(const Json& request);
    Json exportFinished();
    std::vector<std::string> collectSyncIdsForClear(const Json& request);
    void applyClearedSyncIds(const std::set<std::string>& clearedIds);

private:
    void run();
    void transfer(const Json& job);
    void save();
    Json publicState() const;
    Json& find(const Json& id);

    std::filesystem::path path;
    Request request;
    std::string deviceId;
    std::function<void(const std::string&)> onLocalPull;
    std::function<void()> onChanged;
    Json state;
    std::mutex mutex;
    std::condition_variable changed;
    bool ready = false;
    bool stopping = false;
    std::thread worker;
};

// Synchronizes finished transfer history and clear tombstones with the backend when available.
class HistorySync {
public:
    HistorySync(const std::filesystem::path& stateDir, Request request,
                Queue& queue, Receiver& receiver);
    ~HistorySync();

    void trigger();
    void syncNow();
    Json records();
    void recordClear(const std::vector<std::string>& syncIds, const std::string& scope = "");

private:
    void run();
    void save();

    std::filesystem::path path;
    Request request;
    Queue& queue;
    Receiver& receiver;
    Json state;
    std::mutex mutex;
    std::condition_variable wake;
    bool pendingSync = false;
    bool stopping = false;
    std::thread worker;
};

}
