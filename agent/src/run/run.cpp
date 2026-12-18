#include "run.hpp"

#include "api/http.hpp"
#include "health/health.hpp"
#include "lan/lan.hpp"
#include "platform/process.hpp"
#include "server/server.hpp"
#include <nlohmann/json.hpp>

#include <chrono>
#include <exception>
#include <fstream>
#include <iostream>
#include <thread>
#include <cstdlib>
#include <memory>
#include <utility>

namespace {
// Matches the backend's online window, which allows a few missed beats.
constexpr auto heartbeatInterval = std::chrono::seconds(10);
}

int runAgent(const std::filesystem::path& agentDir) {
    // Read where the backend is and how to authenticate, as saved by registration.
    std::string backendUrl;
    std::string deviceToken;
    std::string deviceId;
    try {
        const auto* stateLocation = std::getenv("FILETRANSFER_STATE_DIR");
        const auto stateDir = stateLocation && *stateLocation
            ? std::filesystem::u8path(stateLocation) : agentDir;
        std::ifstream file(stateDir / "registration.json");
        if (!file) {
            std::cerr << "Not registered yet: run FileTransfer register first.\n";
            return 1;
        }
        const auto registration = nlohmann::json::parse(file);
        backendUrl = registration.at("backendUrl").get<std::string>();
        deviceToken = registration.at("deviceToken").get<std::string>();
        deviceId = registration.value("deviceId", "");
    } catch (const std::exception& error) {
        std::cerr << "Could not read registration.json (devices registered before backendUrl was saved need "
                     "\"backendUrl\": \"http://<backend-host>:8080\" added by hand): "
                  << error.what() << '\n';
        return 1;
    }

    std::unique_ptr<lan::Service> sharing;
    const auto* lanHost = std::getenv("FILETRANSFER_LAN_HOST");
    if (lanHost && *lanHost) {
        try {
            if (deviceId.empty()) throw std::runtime_error("The saved registration is missing its device ID.");
            const auto* stateLocation = std::getenv("FILETRANSFER_STATE_DIR");
            sharing = std::make_unique<lan::Service>(
                stateLocation && *stateLocation ? std::filesystem::u8path(stateLocation) : agentDir,
                backendUrl, deviceToken, deviceId);
        } catch (const std::exception& error) {
            std::cerr << "Could not start LAN sharing: " << error.what() << '\n';
            return 1;
        }
    }

    const std::string endpoint = backendUrl + "/devices/heartbeat";
    health::CpuSampler cpuSampler;
    const auto heartbeatBody = [&cpuSampler]() {
        const auto snapshot = health::collect();
        const auto cpu = cpuSampler.sample();
        nlohmann::json disks = nlohmann::json::array();
        for (const auto& disk : snapshot.disks) {
            disks.push_back({{"mount", disk.mount}, {"totalBytes", disk.totalBytes},
                             {"availableBytes", disk.availableBytes}});
        }
        return nlohmann::json{
            {"hostname", snapshot.hostname},
            {"os", snapshot.os},
            {"uptimeSeconds", snapshot.uptimeSeconds},
            {"cpu", {{"cores", snapshot.cpuCores},
                     {"usagePercent", cpu ? nlohmann::json(*cpu) : nlohmann::json(nullptr)},
                     {"loadAverage1m", snapshot.loadAverage1m >= 0
                         ? nlohmann::json(snapshot.loadAverage1m) : nlohmann::json(nullptr)}}},
            {"memory", {{"totalBytes", snapshot.memoryTotalBytes},
                        {"availableBytes", snapshot.memoryAvailableBytes}}},
            {"disks", std::move(disks)}
        };
    };
    std::cout << "Agent " << FILETRANSFER_VERSION << " reporting to " << backendUrl << std::endl;

    AgentServer server(ServerConfig::fromEnvironment(FILETRANSFER_VERSION));
    server.start(); // a busy port must not stop heartbeats

    while (true) {
        // Keep running through network or backend errors; the next beat may succeed.
        try {
            const std::string body = nlohmann::json{
                {"agentVersion", FILETRANSFER_VERSION},
                {"health", heartbeatBody()}
            }.dump();
            const auto response = api::postJson(endpoint, body, deviceToken);
            if (response.status != 200) {
                std::cerr << "Heartbeat rejected with HTTP " << response.status << '\n';
            } else if (nlohmann::json::parse(response.body).value("updateRequested", false)) {
                // Replace this process with the update script so the binary isn't running while it's rebuilt.
                // The script starts the rebuilt agent when it finishes.
                const auto script = agentDir / "scripts" / "update.sh";
                std::cout << "Update requested; running " << script << std::endl;
                server.stop(); // otherwise the exec'd process inherits the socket and can't bind the port
                platform::restartWithUpdate(script);
                std::cerr << "Could not start the update script.\n";
                server.start();
            }
        } catch (const std::exception& error) {
            std::cerr << "Heartbeat failed: " << error.what() << '\n';
        }
        if (sharing) {
            try {
                sharing->announce();
            } catch (const std::exception& error) {
                std::cerr << "LAN announcement failed: " << error.what() << '\n';
            }
        }
        std::this_thread::sleep_for(heartbeatInterval);
    }
}
