#include "server.hpp"

#include "health/health.hpp"

#include <httplib.h>
#include <nlohmann/json.hpp>

#include <algorithm>
#include <chrono>
#include <cstdlib>
#include <iostream>
#include <sstream>

using nlohmann::json;

ServerConfig ServerConfig::fromEnvironment(const std::string& agentVersion) {
    ServerConfig config;
    config.agentVersion = agentVersion;
    if (const char* bind = std::getenv("FILETRANSFER_BIND")) config.bindAddress = bind;
    if (const char* origins = std::getenv("FILETRANSFER_UI_ORIGINS")) {
        config.uiOrigins.clear();
        std::istringstream list(origins);
        for (std::string origin; std::getline(list, origin, ',');)
            if (!origin.empty()) config.uiOrigins.push_back(origin);
    }
    if (const char* port = std::getenv("FILETRANSFER_PORT")) {
        char* end = nullptr;
        const long value = std::strtol(port, &end, 10);
        if (*end == '\0' && value >= 1 && value <= 65535) config.port = static_cast<int>(value);
        else std::cerr << "Ignoring invalid FILETRANSFER_PORT \"" << port << "\"\n";
    }
    return config;
}

AgentServer::AgentServer(ServerConfig config) : config_(std::move(config)) {}

AgentServer::~AgentServer() { stop(); }

bool AgentServer::start() {
    server_ = std::make_unique<httplib::Server>();
    // Echo the caller's origin only if it is on the list, so other websites can't read this device's status.
    server_->set_post_routing_handler([this](const httplib::Request& req, httplib::Response& res) {
        const std::string origin = req.get_header_value("Origin");
        if (std::find(config_.uiOrigins.begin(), config_.uiOrigins.end(), origin) == config_.uiOrigins.end()) return;
        res.set_header("Access-Control-Allow-Origin", origin);
        res.set_header("Vary", "Origin");
    });

    server_->Get("/ping", [](const httplib::Request&, httplib::Response& res) {
        res.set_content(json{{"status", "ok"}}.dump(), "application/json");
    });

    server_->Get("/status", [this](const httplib::Request&, httplib::Response& res) {
        const health::Snapshot s = health::collect();
        std::optional<double> cpu;
        {
            std::lock_guard<std::mutex> lock(mutex_);
            cpu = cpuPercent_;
        }

        json disks = json::array();
        for (const auto& d : s.disks)
            disks.push_back({{"mount", d.mount}, {"totalBytes", d.totalBytes}, {"availableBytes", d.availableBytes}});

        res.set_content(json{
            {"hostname", s.hostname},
            {"os", s.os},
            {"agentVersion", config_.agentVersion},
            {"uptimeSeconds", s.uptimeSeconds},
            {"cpu", {
                {"cores", s.cpuCores},
                {"usagePercent", cpu ? json(*cpu) : json(nullptr)}, // null until two samples exist
                {"loadAverage1m", s.loadAverage1m >= 0 ? json(s.loadAverage1m) : json(nullptr)},
            }},
            {"memory", {{"totalBytes", s.memoryTotalBytes}, {"availableBytes", s.memoryAvailableBytes}}},
            {"disks", disks},
        }.dump(), "application/json");
    });

    if (!server_->bind_to_port(config_.bindAddress, config_.port)) {
        std::cerr << "Local API not started: cannot listen on " << config_.bindAddress << ':' << config_.port << '\n';
        return false;
    }
    {
        std::lock_guard<std::mutex> lock(mutex_);
        stopping_ = false;
        cpuPercent_.reset();
    }
    listener_ = std::thread([this] { server_->listen_after_bind(); });
    sampler_ = std::thread([this] { sampleCpuLoop(); });
    std::cout << "Local API on http://" << config_.bindAddress << ':' << config_.port << std::endl;
    return true;
}

void AgentServer::stop() {
    {
        std::lock_guard<std::mutex> lock(mutex_);
        stopping_ = true;
    }
    wake_.notify_all();
    if (server_) server_->stop();
    if (listener_.joinable()) listener_.join();
    if (sampler_.joinable()) sampler_.join();
}

void AgentServer::sampleCpuLoop() {
    health::CpuSampler sampler;
    sampler.sample(); // baseline
    std::unique_lock<std::mutex> lock(mutex_);
    while (!wake_.wait_for(lock, std::chrono::seconds(2), [this] { return stopping_; })) {
        lock.unlock();
        const auto percent = sampler.sample();
        lock.lock();
        cpuPercent_ = percent;
    }
}
