#include "register/register.hpp"
#include "run/run.hpp"

#include <cstdlib>
#include <exception>
#include <filesystem>
#include <iostream>
#include <string_view>

// Enroll this device using the backend address, display name, and optional type supplied on the command line.
// "run" instead keeps the agent checking in with the backend until it is asked to update.
int main(int argc, char** argv) {
    if (argc == 2 && std::string_view(argv[1]) == "run") return runAgent(FILETRANSFER_AGENT_DIR);

    const bool hasType = argc == 6 && std::string_view(argv[4]) == "--type";
    if ((argc != 4 && !hasType) || std::string_view(argv[1]) != "register") {
        std::cerr << "Usage: FileTransfer register <backend-url> <display-name> [--type laptop|desktop|server]\n"
                  << "       FileTransfer run\n";
        return 1;
    }

    const std::string_view backendUrl = argv[2];
    const std::string_view displayName = argv[3];
    const std::string deviceType = hasType ? argv[5] : "";

    // Match the backend's allowed types so a typo fails before an invitation is consumed.
    if (hasType && deviceType != "laptop" && deviceType != "desktop" && deviceType != "server") {
        std::cerr << "Device type must be laptop, desktop, or server.\n";
        return 1;
    }

    // Reject missing values before reporting that the registration input is ready.
    if (backendUrl.find_first_not_of(" \t\r\n") == std::string_view::npos ||
        displayName.find_first_not_of(" \t\r\n") == std::string_view::npos) {
        std::cerr << "Backend URL and display name cannot be blank.\n";
        return 1;
    }

    // Reject malformed invitations before sending the registration request.
    const Register registration;
    const std::string token = registration.promptForToken();
    if (!registration.validateToken(token)) {
        std::cerr << "Token must contain exactly 43 letters, digits, underscores, or hyphens.\n";
        return 1;
    }

    // Preserve an existing identity and confirm success only after the new credentials are saved.
    try {
        const auto* stateLocation = std::getenv("FILETRANSFER_STATE_DIR");
        const auto stateDir = stateLocation && *stateLocation
            ? std::filesystem::u8path(stateLocation) : std::filesystem::path(FILETRANSFER_AGENT_DIR);
        std::filesystem::create_directories(stateDir);
        const auto filePath = stateDir / "registration.json";
        if (std::filesystem::exists(filePath)) {
            std::cerr << "Registration details already exist in " << filePath.u8string() << ".\n";
            return 1;
        }
        const std::string response = registration.registerDevice(argv[2], argv[3], deviceType, token);
        registration.saveRegistration(response, argv[2], filePath.u8string());
        std::cout << displayName << " has been registered successfully!\n"
                  << "Registration details saved to " << std::filesystem::absolute(filePath).string() << ".\n";
    } catch (const std::exception& error) {
        std::cerr << "Error: " << error.what() << '\n';
        return 1;
    }
    return 0;
}
