#pragma once

#include <condition_variable>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <vector>

namespace httplib { class Server; }

struct ServerConfig {
    std::string bindAddress = "127.0.0.1";
    int port = 8787;
    // Pages allowed to read responses (CORS): the UI container on its default port and the Vite dev server.
    std::vector<std::string> uiOrigins = {"http://localhost:3000", "http://localhost:5173"};
    std::string agentVersion;

    // Overrides: FILETRANSFER_BIND, FILETRANSFER_PORT, and FILETRANSFER_UI_ORIGINS (comma-separated).
    static ServerConfig fromEnvironment(const std::string& agentVersion);
};

// Local REST API for the UI: GET /ping and GET /status.
class AgentServer {
public:
    explicit AgentServer(ServerConfig config);
    ~AgentServer();

    // Logs and returns false if the port can't be bound. Can be called again after stop().
    bool start();
    void stop();

private:
    void sampleCpuLoop();

    ServerConfig config_;
    std::unique_ptr<httplib::Server> server_;
    std::thread listener_;
    std::thread sampler_;

    std::mutex mutex_;
    std::condition_variable wake_;
    bool stopping_ = false;
    std::optional<double> cpuPercent_;
};
