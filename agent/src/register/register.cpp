#include "register.hpp"

#include "api/http.hpp"
#include <nlohmann/json.hpp>

#include <iostream>
#include <stdexcept>
#include <cerrno>
#include <fcntl.h>

#ifdef _WIN32
#include <io.h>
#include <sys/stat.h>
#else
#include <unistd.h>
#endif

namespace {

// On Windows the mode is ignored; the file takes the ACL of the folder it is created in.
#ifdef _WIN32
int createPrivateFile(const std::string& path) { return ::_open(path.c_str(), _O_WRONLY | _O_CREAT | _O_EXCL | _O_BINARY, _S_IREAD | _S_IWRITE); }
long long writeBytes(int file, const char* data, std::size_t size) { return ::_write(file, data, static_cast<unsigned>(size)); }
int syncFile(int file) { return ::_commit(file); }
int closeFile(int file) { return ::_close(file); }
void removeFile(const std::string& path) { ::_unlink(path.c_str()); }
#else
int createPrivateFile(const std::string& path) { return ::open(path.c_str(), O_WRONLY | O_CREAT | O_EXCL, 0600); }
long long writeBytes(int file, const char* data, std::size_t size) { return ::write(file, data, size); }
int syncFile(int file) { return ::fsync(file); }
int closeFile(int file) { return ::close(file); }
void removeFile(const std::string& path) { ::unlink(path.c_str()); }
#endif

} // namespace

// Accept only the 43 URL-safe characters required by the backend's invitation format.
bool Register::validateToken(const std::string& token) const {
    return token.size() == 43 &&
        token.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-") == std::string::npos;
}

// Return the entered invitation, or an empty string if input ends before a token is provided.
std::string Register::promptForToken() const {
    std::cout << "Invitation token: " << std::flush;
    std::string token;
    std::getline(std::cin, token);
    return token;
}

// Remove trailing slashes so saved and requested URLs share one form.
std::string Register::normalizeBackendUrl(const std::string& backendUrl) const {
    std::string url = backendUrl;
    while (!url.empty() && url.back() == '/') url.pop_back();
    return url;
}

// Submit enrollment to the backend, which checks and consumes the admin-created invitation.
std::string Register::registerDevice(
    const std::string& backendUrl,
    const std::string& displayName,
    const std::string& deviceType,
    const std::string& invitationToken
) const {
    const std::string endpoint = normalizeBackendUrl(backendUrl) + "/devices/register";

    // create the request in json format, sending a type only when one was given
    nlohmann::json body{
        {"displayName", displayName},
        {"invitationToken", invitationToken}
    };
    if (!deviceType.empty()) body["deviceType"] = deviceType;
    const std::string request = body.dump();

    // send the request and capture the response
    const auto response = api::postJson(endpoint, request);

    // Only a created response means the backend accepted this invitation.
    if (response.status == 403)
        throw std::runtime_error("The invitation was rejected, expired, or already used.");
    if (response.status != 201)
        throw std::runtime_error("Registration failed with HTTP " + std::to_string(response.status) + ".");
    return response.body;
}

// Save only a complete device identity, without overwriting credentials from an earlier enrollment.
void Register::saveRegistration(
    const std::string& response,
    const std::string& backendUrl,
    const std::string& filePath
) const {
    auto registration = nlohmann::json::parse(response);
    if (registration.at("deviceId").get<std::string>().empty() ||
        registration.at("groupId").get<std::string>().empty() ||
        !validateToken(registration.at("deviceToken").get<std::string>())) {
        throw std::runtime_error("The backend returned incomplete registration details.");
    }
    // Later agent commands contact the same backend without asking for its address again.
    registration["backendUrl"] = normalizeBackendUrl(backendUrl);
    const std::string data = registration.dump(2) + '\n';

    // Create an owner-only file from the outset so other users cannot read the device token.
    const int file = createPrivateFile(filePath);
    if (file < 0)
        throw std::runtime_error("Device registered, but could not create " + filePath + ".");

    // Finish and flush every byte before claiming the credential was saved.
    std::size_t offset = 0;
    while (offset < data.size()) {
        const auto written = writeBytes(file, data.data() + offset, data.size() - offset);
        if (written < 0 && errno == EINTR) continue;
        if (written <= 0) break;
        offset += static_cast<std::size_t>(written);
    }
    const bool flushed = offset == data.size() && syncFile(file) == 0;
    const bool closed = closeFile(file) == 0;
    if (!flushed || !closed) {
        removeFile(filePath);
        throw std::runtime_error("Device registered, but could not save all details to " + filePath + ".");
    }
}
