#pragma once

#include "shares.hpp"

#include <atomic>
#include <condition_variable>
#include <functional>
#include <map>
#include <thread>

namespace lan {

using Request = std::function<Json(const std::string&, const Json&, const std::string&)>;

class Receiver {
public:
    explicit Receiver(Shares& shares) : shares(shares) {}
    ~Receiver();

    Json start(const std::string& token, const Json& grant);
    Json status(const std::string& token, bool cancel);

private:
    struct Job {
        std::atomic<bool> cancel{false};
        std::atomic<long long> received{0};
        std::atomic<long long> total{0};
        std::mutex mutex;
        Json result = {{"state", "active"}};
    };

    void receive(const std::shared_ptr<Job>& job, const std::string& token, const Json& grant);

    Shares& shares;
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
