#include "run.hpp"

#include "api/http.hpp"
#include <nlohmann/json.hpp>

#include <chrono>
#include <exception>
#include <fstream>
#include <iostream>
#include <thread>
#include <unistd.h>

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

    while (true) {
        // Keep running through network or backend errors; the next beat may succeed.
        try {
            const auto response = api::postJson(endpoint, body, deviceToken);
            if (response.status != 200) {
                std::cerr << "Heartbeat rejected with HTTP " << response.status << '\n';
            } else if (nlohmann::json::parse(response.body).value("updateRequested", false)) {
                // Replace this process with the update script so the binary isn't running while it's rebuilt.
                // When the script exits, systemd restarts the agent from the new binary.
                const auto script = (agentDir / "scripts" / "update.sh").string();
                std::cout << "Update requested; running " << script << std::endl;
                ::execl("/bin/sh", "sh", script.c_str(), static_cast<char*>(nullptr));
                std::cerr << "Could not start the update script.\n";
            }
        } catch (const std::exception& error) {
            std::cerr << "Heartbeat failed: " << error.what() << '\n';
        }
        std::this_thread::sleep_for(heartbeatInterval);
    }
}
