#pragma once

#include "shares.hpp"

#include <atomic>
#include <condition_variable>
#include <functional>
#include <map>
#include <thread>

namespace lan {

using Request = std::function<Json(const std::string&, const Json&, const std::string&)>;

// Accepts copies pushed to this device and keeps a persisted record of them so the receiving
// device's UI can show incoming transfers and their history, not just the controller's.
class Receiver {
public:
    Receiver(Shares& shares, const std::filesystem::path& stateDir);
    ~Receiver();

    // `details` is display-only metadata from the controller (name, device names, size).
    Json start(const std::string& token, const Json& grant, const Json& details = Json::object());
    Json status(const std::string& token, bool cancel);
    // Incoming records shaped like queue jobs, newest last, with live progress for the active one.
    Json history();
    // Returns true when `id` belonged to this receiver (ids are prefixed with "in-").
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

    void receive(const std::shared_ptr<Job>& job, const std::string& token, const Json& grant);
    void record(const std::string& id, const Json& result, long long received, long long total);
    Json* findRecord(const std::string& id);
    void save();

    Shares& shares;
    std::filesystem::path path;
    Json state;
    std::mutex mutex;
    std::thread worker;
    std::shared_ptr<Job> active;
    std::map<std::string, std::shared_ptr<Job>> jobs;
    std::vector<std::string> order;
};

class Queue {
public:
    Queue(const std::filesystem::path& stateDir, Request request);
    ~Queue();

    void enable();
    Json snapshot();
    Json enqueue(const Json& job);
    Json command(const Json& request);

private:
    void run();
    void transfer(const Json& job);
    void save();
    Json publicState() const;
    Json& find(const Json& id);

    std::filesystem::path path;
    Request request;
    Json state;
    std::mutex mutex;
    std::condition_variable changed;
    bool ready = false;
    bool stopping = false;
    std::thread worker;
};

}
