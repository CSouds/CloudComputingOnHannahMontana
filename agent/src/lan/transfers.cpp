#include "transfers.hpp"
#include "folders.hpp"

#include "api/http.hpp"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <iostream>

using namespace std::chrono_literals;

namespace lan {
namespace {

bool finished(const Json& job) {
    return job.at("state") != "queued" && job.at("state") != "active";
}

long long nowMs() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::system_clock::now().time_since_epoch()).count();
}

// Controller-supplied labels are display-only; keep them short strings.
std::string label(const Json& details, const char* key, const std::string& fallback) {
    const auto found = details.find(key);
    if (found == details.end() || !found->is_string() || found->get_ref<const std::string&>().empty()) return fallback;
    return found->get<std::string>().substr(0, 256);
}

bool inScope(const Json& job, const std::string& scope) {
    const auto& jobState = job.at("state");
    if (scope == "completed") return jobState == "completed";
    if (scope == "unsuccessful") return jobState == "failed" || jobState == "canceled";
    return finished(job);
}

bool isUuid(const std::string& value) {
    if (value.size() != 36) return false;
    for (std::size_t i = 0; i < value.size(); ++i) {
        const char ch = value[i];
        if (i == 8 || i == 13 || i == 18 || i == 23) {
            if (ch != '-') return false;
        } else if (!((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F'))) {
            return false;
        }
    }
    return true;
}

Json toSyncRecord(const Json& job) {
    if (!finished(job) || !job.contains("syncId") || !job.at("syncId").is_string()) return Json();
    if (!job.contains("sourceLocation") || !job.contains("destinationLocation")) return Json();
    const auto& src = job.at("sourceLocation");
    const auto& dst = job.at("destinationLocation");
    const auto srcDev = src.value("device", std::string());
    const auto dstDev = dst.value("device", std::string());
    if (!isUuid(srcDev) || !isUuid(dstDev)) return Json();

    Json record = {
        {"syncId", job.at("syncId")},
        {"name", job.at("name")},
        {"folder", job.value("folder", false)},
        {"source", job.at("source")},
        {"destination", job.at("destination")},
        {"sourceLocation", src},
        {"destinationLocation", dst},
        {"state", job.at("state")},
        {"received", job.value("received", 0LL)},
        {"total", job.value("total", 0LL)},
    };
    if (job.contains("savedAs") && job.at("savedAs").is_string()) record["savedAs"] = job.at("savedAs");
    if (job.contains("error") && job.at("error").is_string()) record["error"] = job.at("error");
    if (job.contains("completedAt") && job.at("completedAt").is_number()) record["completedAt"] = job.at("completedAt");
    return record;
}

Json buildQueuePublicJob(const Json& job) {
    auto view = job;
    const auto& operation = view.at("operation");
    view["sourceLocation"] = {{"device", operation.at("source")},
        {"share", operation.at("sourceShare")}, {"path", operation.at("sourcePath")}};
    view["destinationLocation"] = {{"device", operation.at("destination")},
        {"share", operation.at("destinationShare")}, {"path", operation.at("destinationPath")}};
    view.erase("operation");
    view.erase("cancel");
    return view;
}

constexpr std::size_t maxIncomingRecords = 200;
constexpr std::size_t maxCachedTokens = 128;

} // namespace

Receiver::Receiver(Shares& shares, const std::filesystem::path& stateDir,
                   std::string deviceId, std::function<void()> onChanged)
    : shares(shares), path(stateDir / "incoming.json"), deviceId(std::move(deviceId)),
      onChanged(std::move(onChanged)),
      state(loadJson(path, {{"nextId", 1}, {"jobs", Json::array()}})) {
    const std::string prefix = this->deviceId.empty() ? "local" : this->deviceId;
    for (auto& job : state.at("jobs")) {
        if (!job.contains("syncId") || !job.at("syncId").is_string() || job.at("syncId").get_ref<const std::string&>().empty()) {
            job["syncId"] = prefix + ":in:" + job.at("id").get<std::string>();
        }
        if (job.at("state") != "active") continue;
        job["state"] = "failed";
        job["error"] = "This device restarted while receiving. Check the destination folder.";
    }
    save();
}

void Receiver::save() {
    saveJson(path, state);
}

void Receiver::ignore(const std::string& token) {
    std::lock_guard lock(mutex);
    if (ignored.insert(token).second) {
        ignoredOrder.push_back(token);
        while (ignoredOrder.size() > maxCachedTokens) {
            ignored.erase(ignoredOrder.front());
            ignoredOrder.pop_front();
        }
    }
}

void Receiver::authorizeSourceRecord(const std::string& token, const std::string& syncId, const Json& operation) {
    std::lock_guard lock(mutex);
    if (authorizedSourceRecords.count(token)) return;
    authorizedSourceRecords.emplace(token, AuthorizedRecord{syncId, operation});
    authorizedOrder.push_back(token);
    while (authorizedOrder.size() > maxCachedTokens) {
        authorizedSourceRecords.erase(authorizedOrder.front());
        authorizedOrder.pop_front();
    }
}

bool Receiver::hasAuthorizedSourceRecord(const std::string& token, const std::string& syncId, Json& operationOut) {
    std::lock_guard lock(mutex);
    const auto found = authorizedSourceRecords.find(token);
    if (found == authorizedSourceRecords.end() || found->second.syncId != syncId) return false;
    operationOut = found->second.operation;
    return true;
}

void Receiver::savePeerRecord(const Json& record) {
    {
        std::lock_guard lock(mutex);
        const auto syncId = record.at("syncId").get<std::string>();
        Json entry = {
            {"syncId", syncId},
            {"direction", "outgoing"},
            {"name", record.at("name")},
            {"folder", record.value("folder", false)},
            {"source", record.at("source")},
            {"destination", record.at("destination")},
            {"sourceLocation", record.at("sourceLocation")},
            {"destinationLocation", record.at("destinationLocation")},
            {"state", record.at("state")},
            {"received", record.value("received", 0LL)},
            {"total", record.value("total", 0LL)},
        };
        if (record.contains("savedAs") && record.at("savedAs").is_string()) entry["savedAs"] = record.at("savedAs");
        if (record.contains("error") && record.at("error").is_string()) entry["error"] = record.at("error");
        if (record.contains("completedAt") && record.at("completedAt").is_number()) entry["completedAt"] = record.at("completedAt");

        if (auto* existing = findBySyncId(syncId)) {
            entry["id"] = existing->at("id");
            *existing = std::move(entry);
        } else {
            const auto id = "peer-" + std::to_string(state.at("nextId").get<long long>());
            state["nextId"] = state.at("nextId").get<long long>() + 1;
            entry["id"] = id;
            state["jobs"].push_back(std::move(entry));
        }

        auto& records = state.at("jobs").get_ref<Json::array_t&>();
        while (records.size() > maxIncomingRecords) {
            const auto oldest = std::find_if(records.begin(), records.end(), [](const Json& job) { return finished(job); });
            if (oldest == records.end()) break;
            records.erase(oldest);
        }
        save();
    }
    if (onChanged) onChanged();
}

Json* Receiver::findRecord(const std::string& id) {
    for (auto& job : state.at("jobs")) {
        if (job.at("id") == id) return &job;
    }
    return nullptr;
}

Json* Receiver::findBySyncId(const std::string& syncId) {
    for (auto& job : state.at("jobs")) {
        if (job.contains("syncId") && job.at("syncId") == syncId) return &job;
    }
    return nullptr;
}

void Receiver::record(const std::string& id, const Json& result, long long received, long long total) {
    if (id.empty()) return;
    {
        std::lock_guard lock(mutex);
        auto* job = findRecord(id);
        if (!job) return;  // Cleared while running.
        job->update(result);
        (*job)["received"] = received;
        if (total > 0) (*job)["total"] = total;
        if (result.at("state") == "completed") (*job)["completedAt"] = nowMs();
        save();
    }
    if (onChanged) onChanged();
}

Json Receiver::history() {
    std::lock_guard lock(mutex);
    auto jobs = state.at("jobs");
    if (active && !active->id.empty()) {
        for (auto& job : jobs) {
            if (job.at("id") != active->id || job.at("state") != "active") continue;
            job["received"] = active->received.load();
            if (active->total > 0) job["total"] = active->total.load();
        }
    }
    return jobs;
}

Json Receiver::exportFinished() {
    std::lock_guard lock(mutex);
    Json out = Json::array();
    for (const auto& job : state.at("jobs")) {
        auto rec = toSyncRecord(job);
        if (!rec.is_null()) out.push_back(std::move(rec));
    }
    return out;
}

std::vector<std::string> Receiver::collectSyncIdsForClear(const Json& request) {
    std::lock_guard lock(mutex);
    std::vector<std::string> ids;
    if (request.at("action") != "clear") return ids;
    if (!request.contains("id")) {
        const auto scope = request.value("scope", std::string("all"));
        for (const auto& job : state.at("jobs")) {
            if (inScope(job, scope) && job.contains("syncId") && job.at("syncId").is_string()) {
                ids.push_back(job.at("syncId").get<std::string>());
            }
        }
    } else {
        const auto id = request.at("id").get<std::string>();
        if (auto* job = findRecord(id)) {
            if (finished(*job) && job->contains("syncId") && job->at("syncId").is_string()) {
                ids.push_back(job->at("syncId").get<std::string>());
            }
        }
    }
    return ids;
}

void Receiver::applyClearedSyncIds(const std::set<std::string>& clearedIds) {
    if (clearedIds.empty()) return;
    std::lock_guard lock(mutex);
    auto& jobs = state.at("jobs").get_ref<Json::array_t&>();
    const auto originalSize = jobs.size();
    jobs.erase(std::remove_if(jobs.begin(), jobs.end(), [&](const Json& job) {
        return finished(job) && job.contains("syncId") && job.at("syncId").is_string()
            && clearedIds.count(job.at("syncId").get<std::string>()) > 0;
    }), jobs.end());
    if (jobs.size() != originalSize) save();
}

bool Receiver::command(const Json& request) {
    const auto action = request.at("action").get<std::string>();
    std::lock_guard lock(mutex);
    auto& jobs = state.at("jobs").get_ref<Json::array_t&>();
    if (!request.contains("id")) {
        if (action != "clear") return false;
        const auto scope = request.value("scope", std::string("all"));
        if (scope != "all" && scope != "completed" && scope != "unsuccessful")
            throw Failure(400, "Invalid clear scope.");
        jobs.erase(std::remove_if(jobs.begin(), jobs.end(), [&](const Json& job) {
            return inScope(job, scope);
        }), jobs.end());
        save();
        return false;  // The controller queue clears the same scope.
    }
    const auto id = request.at("id").get<std::string>();
    if (id.rfind("in-", 0) != 0 && id.rfind("peer-", 0) != 0) return false;
    auto* job = findRecord(id);
    if (!job) throw Failure(404, "Transfer not found.");
    if (action == "cancel" && job->at("state") == "active" && active && active->id == id) {
        active->cancel = true;
    } else if (action == "clear" && finished(*job)) {
        jobs.erase(jobs.begin() + (job - jobs.data()));
        save();
    } else if (action == "retry") {
        throw Failure(409, "Retry this transfer from the sending device.");
    } else {
        throw Failure(409, "That action is unavailable for this transfer.");
    }
    return true;
}

Receiver::~Receiver() {
    if (active) active->cancel = true;
    if (worker.joinable()) worker.join();
}

Json Receiver::start(const std::string& token, const Json& grant, const Json& details) {
    std::lock_guard lock(mutex);
    if (jobs.count(token)) return {{"accepted", true}};
    if (active) {
        std::lock_guard jobLock(active->mutex);
        if (active->result.at("state") == "active") throw Failure(409, "The destination is receiving another file.");
    }
    if (worker.joinable()) worker.join();

    const bool localPull = ignored.count(token) > 0;
    active = std::make_shared<Job>();
    if (!localPull) {
        // Build the record before launching the thread so a malformed grant cannot wedge the receiver.
        const auto& operation = grant.at("operation");
        const bool folder = grant.value("folder", false);
        const auto sourcePath = operation.at("sourcePath").get<std::string>();
        const auto id = "in-" + std::to_string(state.at("nextId").get<long long>());
        const std::string prefix = deviceId.empty() ? "local" : deviceId;
        const auto syncId = label(details, "syncId", prefix + ":in:" + id);
        const auto total = details.contains("total") && details.at("total").is_number_unsigned()
            ? details.at("total").get<long long>() : 0LL;
        Json entry = {
            {"id", id}, {"syncId", syncId}, {"direction", "incoming"},
            {"name", label(details, "name", sourcePath == "." ? "Shared folder" : filename(sourcePath))},
            {"folder", folder},
            {"source", label(details, "source", "Another device")},
            {"destination", label(details, "destination", "This device")},
            {"sourceLocation", {{"device", operation.at("source")}, {"share", operation.at("sourceShare")},
                {"path", sourcePath}}},
            {"destinationLocation", {{"device", operation.at("destination")},
                {"share", operation.at("destinationShare")}, {"path", operation.at("destinationPath")}}},
            {"state", "active"}, {"received", 0}, {"total", total}, {"startedAt", nowMs()},
        };
        state["nextId"] = state.at("nextId").get<long long>() + 1;
        state["jobs"].push_back(std::move(entry));
        active->id = id;
        auto& records = state["jobs"].get_ref<Json::array_t&>();
        while (records.size() > maxIncomingRecords) {
            const auto oldest = std::find_if(records.begin(), records.end(), [](const Json& job) { return finished(job); });
            if (oldest == records.end()) break;
            records.erase(oldest);
        }
        save();
    }

    jobs.emplace(token, active);
    order.push_back(token);
    if (order.size() > maxCachedTokens) {
        jobs.erase(order.front());
        order.erase(order.begin());
    }
    worker = std::thread(&Receiver::receive, this, active, token, grant);
    return {{"accepted", true}};
}

Json Receiver::status(const std::string& token, bool cancel) {
    std::lock_guard lock(mutex);
    const auto found = jobs.find(token);
    if (found == jobs.end()) throw Failure(404, "The destination no longer recognizes this transfer.");
    std::lock_guard jobLock(found->second->mutex);
    auto result = found->second->result;
    if (cancel && result.at("state") == "active") found->second->cancel = true;
    result["received"] = found->second->received.load();
    result["total"] = found->second->total.load();
    return result;
}

void Receiver::receive(const std::shared_ptr<Job>& job, const std::string& token, const Json& grant) {
    try {
        const auto& operation = grant.at("operation");
        const auto destination = shares.resolve(operation.at("destinationShare"),
            operation.at("destinationPath"), true);
        if (!std::filesystem::is_directory(destination)) throw Failure(404, "Destination folder not found.");
        IncomingFile incoming(destination);
        const auto source = grant.at("sourceUrl").get<std::string>() + "/peer/";
        std::string name;
        if (grant.value("folder", false)) {
            FolderWriter folder(incoming.stagingPath());
            api::download(source + "folder", token, [&](std::string_view chunk) {
                folder.consume(chunk);
                job->received = folder.bytes();
            }, [&](long long, long long) { return !job->cancel; });
            name = folder.finish();
            job->total = folder.bytes();
        } else {
            name = filename(operation.at("sourcePath"));
            std::ofstream output(incoming.stagingPath(), std::ios::binary);
            if (!output) throw Failure(500, "Could not open the destination for writing.");
            api::download(source + "read", token, [&](std::string_view chunk) {
                if (!output.write(chunk.data(), chunk.size())) throw Failure(500, "Could not write the file. Check disk space.");
            }, [&](long long received, long long total) {
                job->received = received;
                job->total = total;
                return !job->cancel;
            });
            output.close();
            if (!output) throw Failure(500, "Could not finish saving the file.");
        }

        std::lock_guard lock(job->mutex);
        if (job->cancel) {
            job->result = {{"state", "canceled"}};
        } else {
            if (shares.resolve(operation.at("destinationShare"), operation.at("destinationPath"), true) != destination)
                throw Failure(409, "The destination changed during the copy.");
            name = incoming.publish(name);
            job->result = {{"state", "completed"}, {"savedAs", name}};
        }
    } catch (const std::filesystem::filesystem_error& error) {
        std::cerr << "Incoming LAN file: " << error.what() << '\n';
        std::lock_guard lock(job->mutex);
        job->result = {{"state", "failed"}, {"error", "Could not access the destination folder."}};
    } catch (const std::exception& error) {
        std::lock_guard lock(job->mutex);
        job->result = job->cancel ? Json{{"state", "canceled"}}
            : Json{{"state", "failed"}, {"error", error.what()}};
    }
    Json result;
    {
        std::lock_guard lock(job->mutex);
        result = job->result;
    }
    record(job->id, result, job->received.load(), job->total.load());
}

Queue::Queue(const std::filesystem::path& stateDir, Request send,
             std::string deviceId,
             std::function<void(const std::string&)> onLocalPull,
             std::function<void()> onChanged)
    : path(stateDir / "queue.json"), request(std::move(send)),
      deviceId(std::move(deviceId)),
      onLocalPull(std::move(onLocalPull)),
      onChanged(std::move(onChanged)),
      state(loadJson(path, {{"paused", false}, {"nextId", 1}, {"jobs", Json::array()}})) {
    const std::string prefix = this->deviceId.empty() ? "local" : this->deviceId;
    for (auto& job : state.at("jobs")) {
        if (!job.contains("syncId") || !job.at("syncId").is_string() || job.at("syncId").get_ref<const std::string&>().empty()) {
            job["syncId"] = prefix + ":q:" + job.at("id").get<std::string>();
        }
        if (job.at("state") != "active") continue;
        job["state"] = "failed";
        job["error"] = "The controller restarted during the transfer. Check the destination before retrying.";
    }
    save();
    worker = std::thread(&Queue::run, this);
}

Queue::~Queue() {
    {
        std::lock_guard lock(mutex);
        stopping = true;
    }
    changed.notify_one();
    if (worker.joinable()) worker.join();
}

void Queue::save() {
    saveJson(path, state);
}

Json Queue::publicState() const {
    auto view = state;
    view.erase("nextId");
    for (auto& job : view.at("jobs")) {
        job = buildQueuePublicJob(job);
    }
    return view;
}

void Queue::enable() {
    std::lock_guard lock(mutex);
    if (!ready) {
        ready = true;
        changed.notify_one();
    }
}

Json Queue::snapshot() {
    std::lock_guard lock(mutex);
    return publicState();
}

Json Queue::exportFinished() {
    std::lock_guard lock(mutex);
    Json out = Json::array();
    for (const auto& job : state.at("jobs")) {
        if (!finished(job)) continue;
        auto rec = toSyncRecord(buildQueuePublicJob(job));
        if (!rec.is_null()) out.push_back(std::move(rec));
    }
    return out;
}

std::vector<std::string> Queue::collectSyncIdsForClear(const Json& request) {
    std::lock_guard lock(mutex);
    std::vector<std::string> ids;
    if (request.at("action") != "clear") return ids;
    if (!request.contains("id")) {
        const auto scope = request.value("scope", std::string("all"));
        for (const auto& job : state.at("jobs")) {
            if (inScope(job, scope) && job.contains("syncId") && job.at("syncId").is_string()) {
                ids.push_back(job.at("syncId").get<std::string>());
            }
        }
    } else {
        for (const auto& job : state.at("jobs")) {
            if (job.at("id") == request.at("id") && finished(job) && job.contains("syncId") && job.at("syncId").is_string()) {
                ids.push_back(job.at("syncId").get<std::string>());
                break;
            }
        }
    }
    return ids;
}

void Queue::applyClearedSyncIds(const std::set<std::string>& clearedIds) {
    if (clearedIds.empty()) return;
    std::lock_guard lock(mutex);
    auto& jobs = state.at("jobs").get_ref<Json::array_t&>();
    const auto originalSize = jobs.size();
    jobs.erase(std::remove_if(jobs.begin(), jobs.end(), [&](const Json& job) {
        return finished(job) && job.contains("syncId") && job.at("syncId").is_string()
            && clearedIds.count(job.at("syncId").get<std::string>()) > 0;
    }), jobs.end());
    if (jobs.size() != originalSize) save();
}

Json Queue::enqueue(const Json& job) {
    std::lock_guard lock(mutex);
    auto operation = job.at("operation");
    const bool folder = job.value("folder", false);
    const auto name = folder && operation.at("sourcePath") == "."
        ? filename(job.at("name")) : filename(operation.at("sourcePath"));
    operation["kind"] = "copy";
    if (operation.at("source") == operation.at("destination"))
        throw Failure(400, "Choose a different destination device.");

    auto id = state.at("nextId").get<long long>();
    state["nextId"] = id + 1;
    const std::string prefix = deviceId.empty() ? "local" : deviceId;
    const std::string syncId = prefix + ":" + std::to_string(id) + ":" + std::to_string(nowMs());
    state["jobs"].push_back({{"id", std::to_string(id)}, {"syncId", syncId}, {"name", name}, {"folder", folder},
        {"operation", operation}, {"source", job.at("source")}, {"destination", job.at("destination")},
        {"state", "queued"}, {"received", 0}, {"total", job.at("size").get<unsigned long long>()}});
    save();
    changed.notify_one();
    return publicState();
}

Json& Queue::find(const Json& id) {
    for (auto& job : state.at("jobs")) {
        if (job.at("id") == id) return job;
    }
    throw Failure(404, "Transfer not found.");
}

Json Queue::command(const Json& command) {
    std::lock_guard lock(mutex);
    const auto action = command.at("action").get<std::string>();
    if (action == "pause") {
        state["paused"] = command.at("paused").get<bool>();
    } else if (action == "clear") {
        auto& jobs = state.at("jobs").get_ref<Json::array_t&>();
        if (command.contains("id")) {
            auto& job = find(command.at("id"));
            if (!finished(job)) throw Failure(409, "That action is unavailable for this transfer.");
            const auto index = static_cast<std::size_t>(&job - jobs.data());
            jobs.erase(jobs.begin() + index);
        } else {
            const auto scope = command.value("scope", std::string("all"));
            if (scope != "all" && scope != "completed" && scope != "unsuccessful")
                throw Failure(400, "Invalid clear scope.");
            jobs.erase(std::remove_if(jobs.begin(), jobs.end(), [&](const Json& job) {
                return inScope(job, scope);
            }), jobs.end());
        }
    } else {
        auto& job = find(command.at("id"));
        if (action == "cancel" && job.at("state") == "active") {
            job["cancel"] = true;
        } else if (action == "cancel" && job.at("state") == "queued") {
            job["state"] = "canceled";
        } else if (action == "retry" && job.at("state") == "failed") {
            const std::string prefix = deviceId.empty() ? "local" : deviceId;
            job["syncId"] = prefix + ":" + job.at("id").get<std::string>() + ":" + std::to_string(nowMs());
            job["state"] = "queued";
            job.erase("error");
            job.erase("cancel");
            job["received"] = 0;
        } else if ((action == "reorder" || action == "start") && job.at("state") == "queued") {
            auto& jobs = state.at("jobs").get_ref<Json::array_t&>();
            const auto index = static_cast<std::size_t>(&job - jobs.data());
            std::size_t target = 0;
            if (action == "reorder") {
                auto& targetJob = find(command.at("target"));
                if (targetJob.at("state") != "queued") throw Failure(409, "The target is no longer queued.");
                target = static_cast<std::size_t>(&targetJob - jobs.data());
            } else {
                state["paused"] = false;
            }
            if (index < target) {
                std::rotate(jobs.begin() + index, jobs.begin() + index + 1, jobs.begin() + target + 1);
            } else if (target < index) {
                std::rotate(jobs.begin() + target, jobs.begin() + index, jobs.begin() + index + 1);
            }
        } else {
            throw Failure(409, "That action is unavailable for this transfer.");
        }
    }
    save();
    changed.notify_one();
    return publicState();
}

void Queue::run() {
    try {
        std::unique_lock lock(mutex);
        while (!stopping) {
            auto& jobs = state.at("jobs");
            const auto next = std::find_if(jobs.begin(), jobs.end(), [](const Json& job) {
                return job.at("state") == "queued";
            });
            if (!ready || next == jobs.end() || state.at("paused").get<bool>()) {
                changed.wait(lock);
                continue;
            }
            (*next)["state"] = "active";
            save();
            const Json job = *next;
            lock.unlock();
            transfer(job);
            lock.lock();
        }
    } catch (const std::exception& error) {
        std::cerr << "LAN transfer queue stopped: " << error.what() << '\n';
    }
}

void Queue::transfer(const Json& job) {
    const auto id = job.at("id");
    const auto& operation = job.at("operation");
    const bool isLocalPull = !deviceId.empty() && operation.at("destination") == deviceId;
    const bool isRemoteSource = !deviceId.empty() && operation.at("source") != deviceId;
    std::string sourceEndpoint;
    std::string token;

    auto notifyPeerAndSync = [&](const Json& currentJob) {
        if (isRemoteSource && !sourceEndpoint.empty() && !token.empty()) {
            try {
                auto payload = buildQueuePublicJob(currentJob);
                payload["register"] = false;
                request(sourceEndpoint + "record", payload, token);
            } catch (const std::exception&) {
                // Best-effort peer record notification; backend HistorySync also replicates it.
            }
        }
        if (onChanged) onChanged();
    };

    try {
        const auto grant = request("/lan/grants", operation, "");
        sourceEndpoint = grant.at("sourceUrl").get<std::string>() + "/peer/";
        const auto endpoint = grant.at("destinationUrl").get<std::string>() + "/peer/";
        token = grant.at("token").get<std::string>();

        if (isLocalPull && onLocalPull) {
            onLocalPull(token);
        }
        if (isRemoteSource) {
            try {
                request(sourceEndpoint + "record", {{"register", true}, {"syncId", job.at("syncId")}}, token);
            } catch (const std::exception&) {
                // Older peers without /peer/record still serve the transfer normally.
            }
        }

        const auto copyUrl = endpoint + (job.value("folder", false) ? "copy-folder" : "copy");
        // Lets the destination show "incoming from <source>" and share a canonical syncId.
        const Json details = {{"syncId", job.at("syncId")}, {"name", job.at("name")},
            {"source", job.at("source")}, {"destination", job.at("destination")}, {"total", job.at("total")}};
        try {
            request(copyUrl, details, token);
        } catch (const Failure&) {
            throw;
        } catch (const std::exception&) {
            // A lost response can be retried with the same grant without creating a second copy.
            request(copyUrl, details, token);
        }

        int missed = 0;
        while (true) {
            bool cancel;
            {
                std::lock_guard lock(mutex);
                cancel = stopping || find(id).value("cancel", false);
            }
            Json result;
            try {
                result = request(endpoint + (cancel ? "cancel" : "status"), Json::object(), token);
                missed = 0;
            } catch (const std::exception&) {
                if (++missed == 3) throw;
                std::this_thread::sleep_for(1s);
                continue;
            }
            Json snapshotCopy;
            bool done = false;
            {
                std::lock_guard lock(mutex);
                auto& current = find(id);
                current.update(result);
                if (finished(current)) {
                    if (current.at("state") == "completed") {
                        current["completedAt"] = nowMs();
                    }
                    save();
                    snapshotCopy = current;
                    done = true;
                }
            }
            if (done) {
                notifyPeerAndSync(snapshotCopy);
                return;
            }
            std::this_thread::sleep_for(500ms);
        }
    } catch (const std::exception& error) {
        Json snapshotCopy;
        {
            std::lock_guard lock(mutex);
            auto& current = find(id);
            current["state"] = "failed";
            current["error"] = error.what();
            save();
            snapshotCopy = current;
        }
        notifyPeerAndSync(snapshotCopy);
    }
}

HistorySync::HistorySync(const std::filesystem::path& stateDir, Request send,
                         Queue& queue, Receiver& receiver)
    : path(stateDir / "synced.json"), request(std::move(send)), queue(queue), receiver(receiver),
      state(loadJson(path, {{"records", Json::array()}, {"pendingClears", Json::array()}, {"pendingScopes", Json::array()}})) {
    if (!state.contains("records") || !state.at("records").is_array()) state["records"] = Json::array();
    if (!state.contains("pendingClears") || !state.at("pendingClears").is_array()) state["pendingClears"] = Json::array();
    if (!state.contains("pendingScopes") || !state.at("pendingScopes").is_array()) state["pendingScopes"] = Json::array();
    save();
    worker = std::thread(&HistorySync::run, this);
}

HistorySync::~HistorySync() {
    {
        std::lock_guard lock(mutex);
        stopping = true;
    }
    wake.notify_one();
    if (worker.joinable()) worker.join();
}

void HistorySync::save() {
    saveJson(path, state);
}

void HistorySync::trigger() {
    {
        std::lock_guard lock(mutex);
        pendingSync = true;
    }
    wake.notify_one();
}

Json HistorySync::records() {
    std::lock_guard lock(mutex);
    return state.at("records");
}

void HistorySync::recordClear(const std::vector<std::string>& syncIds, const std::string& scope) {
    {
        std::lock_guard lock(mutex);
        std::set<std::string> clearedSet(syncIds.begin(), syncIds.end());
        auto& pending = state.at("pendingClears");
        std::set<std::string> existing;
        for (const auto& item : pending) {
            if (item.is_string()) existing.insert(item.get<std::string>());
        }
        for (const auto& id : syncIds) {
            if (!id.empty() && existing.insert(id).second) pending.push_back(id);
        }
        if (!scope.empty()) {
            auto& scopes = state.at("pendingScopes");
            if (std::find(scopes.begin(), scopes.end(), scope) == scopes.end()) scopes.push_back(scope);
        }

        auto& cached = state.at("records").get_ref<Json::array_t&>();
        cached.erase(std::remove_if(cached.begin(), cached.end(), [&](const Json& rec) {
            if (rec.contains("syncId") && rec.at("syncId").is_string()
                    && clearedSet.count(rec.at("syncId").get<std::string>()) > 0) {
                return true;
            }
            return !scope.empty() && inScope(rec, scope);
        }), cached.end());
        save();
        pendingSync = true;
    }
    wake.notify_one();
}

void HistorySync::syncNow() {
    std::vector<std::string> clearsCopy;
    std::vector<std::string> scopesCopy;
    {
        std::lock_guard lock(mutex);
        for (const auto& item : state.at("pendingClears")) {
            if (item.is_string()) clearsCopy.push_back(item.get<std::string>());
        }
        for (const auto& item : state.at("pendingScopes")) {
            if (item.is_string()) scopesCopy.push_back(item.get<std::string>());
        }
    }

    if (!clearsCopy.empty() || !scopesCopy.empty()) {
        try {
            if (scopesCopy.empty()) {
                request("/lan/history/clear", {{"syncIds", clearsCopy}}, "");
            } else {
                for (std::size_t i = 0; i < scopesCopy.size(); ++i) {
                    Json body = {{"scope", scopesCopy[i]}};
                    if (i == 0 && !clearsCopy.empty()) body["syncIds"] = clearsCopy;
                    request("/lan/history/clear", body, "");
                }
            }
            std::lock_guard lock(mutex);
            auto& pending = state.at("pendingClears").get_ref<Json::array_t&>();
            std::set<std::string> sentIds(clearsCopy.begin(), clearsCopy.end());
            pending.erase(std::remove_if(pending.begin(), pending.end(), [&](const Json& item) {
                return item.is_string() && sentIds.count(item.get<std::string>()) > 0;
            }), pending.end());
            auto& scopes = state.at("pendingScopes").get_ref<Json::array_t&>();
            std::set<std::string> sentScopes(scopesCopy.begin(), scopesCopy.end());
            scopes.erase(std::remove_if(scopes.begin(), scopes.end(), [&](const Json& item) {
                return item.is_string() && sentScopes.count(item.get<std::string>()) > 0;
            }), scopes.end());
            save();
        } catch (const Failure& err) {
            if (err.status == 404 || err.status == 405) return;
            throw;
        }
    }

    std::set<std::string> pendingClearSet;
    {
        std::lock_guard lock(mutex);
        for (const auto& item : state.at("pendingClears")) {
            if (item.is_string()) pendingClearSet.insert(item.get<std::string>());
        }
    }

    std::vector<Json> merged;
    std::set<std::string> seen;
    auto collect = [&](const Json& list) {
        for (const auto& rec : list) {
            const auto sid = rec.at("syncId").get<std::string>();
            if (pendingClearSet.count(sid) || !seen.insert(sid).second) continue;
            merged.push_back(rec);
        }
    };
    collect(queue.exportFinished());
    collect(receiver.exportFinished());
    std::sort(merged.begin(), merged.end(), [](const Json& a, const Json& b) {
        return a.value("completedAt", 0LL) > b.value("completedAt", 0LL);
    });
    if (merged.size() > maxIncomingRecords) merged.resize(maxIncomingRecords);

    Json response;
    try {
        response = request("/lan/history/sync", {{"records", merged}}, "");
    } catch (const Failure& err) {
        if (err.status == 404 || err.status == 405) return;
        throw;
    }

    std::set<std::string> clearedSet = pendingClearSet;
    if (response.contains("clearedSyncIds") && response.at("clearedSyncIds").is_array()) {
        for (const auto& item : response.at("clearedSyncIds")) {
            if (item.is_string()) clearedSet.insert(item.get<std::string>());
        }
    }
    queue.applyClearedSyncIds(clearedSet);
    receiver.applyClearedSyncIds(clearedSet);

    if (response.contains("records") && response.at("records").is_array()) {
        std::lock_guard lock(mutex);
        Json next = Json::array();
        for (const auto& item : response.at("records")) {
            if (!item.contains("syncId") || !item.at("syncId").is_string()) continue;
            if (clearedSet.count(item.at("syncId").get<std::string>())) continue;
            next.push_back(item);
        }
        state["records"] = std::move(next);
        save();
    }
}

void HistorySync::run() {
    while (true) {
        {
            std::unique_lock lock(mutex);
            wake.wait(lock, [this] { return stopping || pendingSync; });
            if (stopping) return;
            pendingSync = false;
        }
        try {
            syncNow();
        } catch (const std::exception&) {
            // Backend may be momentarily unreachable; next heartbeat or event will retry.
        }
    }
}

} // namespace lan
