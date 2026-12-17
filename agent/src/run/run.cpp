#include "run.hpp"

#include "api/http.hpp"
#include "server/server.hpp"
#include <nlohmann/json.hpp>

#include <chrono>
#include <exception>
#include <fstream>
#include <iostream>
#include <thread>

#ifndef _WIN32
#include <unistd.h>
#endif

namespace {
// Matches the backend's online window, which allows a few missed beats.
constexpr auto heartbeatInterval = std::chrono::seconds(10);
}

int runAgent(const std::filesystem::path& agentDir) {
    // Read where the backend is and how to authenticate, as saved by registration.
    std::string backendUrl;
    std::string deviceToken;
    try {
        std::ifstream file(agentDir / "registration.json");
        if (!file) {
            std::cerr << "Not registered yet: run FileTransfer register first.\n";
            return 1;
        }
        const auto registration = nlohmann::json::parse(file);
        backendUrl = registration.at("backendUrl").get<std::string>();
        deviceToken = registration.at("deviceToken").get<std::string>();
    } catch (const std::exception& error) {
        std::cerr << "Could not read registration.json (devices registered before backendUrl was saved need "
                     "\"backendUrl\": \"http://<backend-host>:8080\" added by hand): "
                  << error.what() << '\n';
        return 1;
    }

    const std::string endpoint = backendUrl + "/devices/heartbeat";
    const std::string body = nlohmann::json{{"agentVersion", FILETRANSFER_VERSION}}.dump();
    std::cout << "Agent " << FILETRANSFER_VERSION << " reporting to " << backendUrl << std::endl;

    AgentServer server(ServerConfig::fromEnvironment(FILETRANSFER_VERSION));
    server.start(); // a busy port must not stop heartbeats

    while (true) {
        // Keep running through network or backend errors; the next beat may succeed.
        try {
            const auto response = api::postJson(endpoint, body, deviceToken);
            if (response.status != 200) {
                std::cerr << "Heartbeat rejected with HTTP " << response.status << '\n';
            } else if (nlohmann::json::parse(response.body).value("updateRequested", false)) {
#ifdef _WIN32
                std::cerr << "Self-update is not supported on Windows yet.\n";
#else
                // Replace this process with the update script so the binary isn't running while it's rebuilt.
                // The script starts the rebuilt agent when it finishes.
                const auto script = (agentDir / "scripts" / "update.sh").string();
                std::cout << "Update requested; running " << script << std::endl;
                server.stop(); // otherwise the exec'd process inherits the socket and can't bind the port
                ::execl("/bin/sh", "sh", script.c_str(), static_cast<char*>(nullptr));
                std::cerr << "Could not start the update script.\n";
                server.start();
#endif
            }
        } catch (const std::exception& error) {
            std::cerr << "Heartbeat failed: " << error.what() << '\n';
        }
        std::this_thread::sleep_for(heartbeatInterval);
    }
}
