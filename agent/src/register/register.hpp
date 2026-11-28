#pragma once

#include <string>

class Register {
public:
    // Reject malformed invitations before they are sent to the backend.
    bool validateToken(const std::string& token) const;

    // Read the invitation interactively so it does not need to be a CLI argument.
    std::string promptForToken() const;

    // Return the backend's registration JSON, including the device credential, or throw on failure.
    // An empty deviceType registers the device without a type.
    std::string registerDevice(
        const std::string& backendUrl,
        const std::string& displayName,
        const std::string& deviceType,
        const std::string& invitationToken
    ) const;

    // Remove trailing slashes so saved and requested URLs share one form.
    std::string normalizeBackendUrl(const std::string& backendUrl) const;

    // Keep the returned device identity, and the backend that issued it, available after the agent exits.
    void saveRegistration(
        const std::string& response,
        const std::string& backendUrl,
        const std::string& filePath
    ) const;
};
