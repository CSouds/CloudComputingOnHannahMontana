#include "transfers.hpp"
#include "folders.hpp"

#include "api/http.hpp"

#include <algorithm>
#include <chrono>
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

constexpr std::size_t maxIncomingRecords = 200;

} // namespace

Receiver::Receiver(Shares& shares, const std::filesystem::path& stateDir)
    : shares(shares), path(stateDir / "incoming.json"),
      state(loadJson(path, {{"nextId", 1}, {"jobs", Json::array()}})) {
    for (auto& job : state.at("jobs")) {
        if (job.at("state") != "active") continue;
        job["state"] = "failed";
        job["error"] = "This device restarted while receiving. Check the destination folder.";
    }
    save();
}

void Receiver::save() {
    saveJson(path, state);
}

Json* Receiver::findRecord(const std::string& id) {
    for (auto& job : state.at("jobs")) {
        if (job.at("id") == id) return &job;
    }
    return nullptr;
}

void Receiver::record(const std::string& id, const Json& result, long long received, long long total) {
    std::lock_guard lock(mutex);
    auto* job = findRecord(id);
    if (!job) return;  // Cleared while running.
    job->update(result);
    (*job)["received"] = received;
    if (total > 0) (*job)["total"] = total;
    if (result.at("state") == "completed") (*job)["completedAt"] = nowMs();
    save();
}

Json Receiver::history() {
    std::lock_guard lock(mutex);
    auto jobs = state.at("jobs");
    if (active) {
        for (auto& job : jobs) {
            if (job.at("id") != active->id || job.at("state") != "active") continue;
            job["received"] = active->received.load();
            if (active->total > 0) job["total"] = active->total.load();
        }
    }
    return jobs;
}

bool Receiver::command(const Json& request) {
    const auto action = request.at("action").get<std::string>();
    std::lock_guard lock(mutex);
    auto& jobs = state.at("jobs").get_ref<Json::array_t&>();
    if (!request.contains("id")) {
        if (action != "clear") return false;
        const auto scope = request.value("scope", std::string("all"));
        jobs.erase(std::remove_if(jobs.begin(), jobs.end(), [&](const Json& job) {
            return inScope(job, scope);
        }), jobs.end());
        save();
        return false;  // The controller queue clears the same scope.
    }
    const auto id = request.at("id").get<std::string>();
    if (id.rfind("in-", 0) != 0) return false;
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
    // Build the record before touching `active` so a malformed grant cannot wedge the receiver.
    const auto& operation = grant.at("operation");
    const bool folder = grant.value("folder", false);
    const auto sourcePath = operation.at("sourcePath").get<std::string>();
    const auto id = "in-" + std::to_string(state.at("nextId").get<long long>());
    const auto total = details.contains("total") && details.at("total").is_number_unsigned()
        ? details.at("total").get<long long>() : 0LL;
    Json entry = {
        {"id", id}, {"direction", "incoming"},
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
    active = std::make_shared<Job>();
    active->id = id;
    auto& records = state["jobs"].get_ref<Json::array_t&>();
    while (records.size() > maxIncomingRecords) {
        const auto oldest = std::find_if(records.begin(), records.end(), [](const Json& job) { return finished(job); });
        if (oldest == records.end()) break;
        records.erase(oldest);
    }
    save();
    jobs.emplace(token, active);
    order.push_back(token);
    if (order.size() > 128) {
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

Queue::Queue(const std::filesystem::path& stateDir, Request send)
    : path(stateDir / "queue.json"), request(std::move(send)),
      state(loadJson(path, {{"paused", false}, {"nextId", 1}, {"jobs", Json::array()}})) {
    for (auto& job : state.at("jobs")) {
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
        const auto& operation = job.at("operation");
        job["sourceLocation"] = {{"device", operation.at("source")},
            {"share", operation.at("sourceShare")}, {"path", operation.at("sourcePath")}};
        job["destinationLocation"] = {{"device", operation.at("destination")},
            {"share", operation.at("destinationShare")}, {"path", operation.at("destinationPath")}};
        job.erase("operation");
        job.erase("cancel");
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
    state["jobs"].push_back({{"id", std::to_string(id)}, {"name", name}, {"folder", folder}, {"operation", operation},
        {"source", job.at("source")}, {"destination", job.at("destination")},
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
                const auto& jobState = job.at("state");
                if (scope == "completed") return jobState == "completed";
                if (scope == "unsuccessful") return jobState == "failed" || jobState == "canceled";
                return finished(job);
            }), jobs.end());
        }
    } else {
        auto& job = find(command.at("id"));
        if (action == "cancel" && job.at("state") == "active") {
            job["cancel"] = true;
        } else if (action == "cancel" && job.at("state") == "queued") {
            job["state"] = "canceled";
        } else if (action == "retry" && job.at("state") == "failed") {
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
    try {
        const auto grant = request("/lan/grants", job.at("operation"), "");
        const auto endpoint = grant.at("destinationUrl").get<std::string>() + "/peer/";
        const auto token = grant.at("token").get<std::string>();
        const auto copyUrl = endpoint + (job.value("folder", false) ? "copy-folder" : "copy");
        // Lets the destination show "incoming from <source>" in its own transfers view.
        const Json details = {{"name", job.at("name")}, {"source", job.at("source")},
            {"destination", job.at("destination")}, {"total", job.at("total")}};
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
            {
                std::lock_guard lock(mutex);
                auto& current = find(id);
                current.update(result);
                if (finished(current)) {
                    if (current.at("state") == "completed") {
                        current["completedAt"] = std::chrono::duration_cast<std::chrono::milliseconds>(
                            std::chrono::system_clock::now().time_since_epoch()).count();
                    }
                    save();
                    return;
                }
            }
            std::this_thread::sleep_for(500ms);
        }
    } catch (const std::exception& error) {
        std::lock_guard lock(mutex);
        auto& current = find(id);
        current["state"] = "failed";
        current["error"] = error.what();
        save();
    }
}

} // namespace lan
