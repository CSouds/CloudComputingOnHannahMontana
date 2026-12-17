#pragma once

#include <filesystem>
#include <mutex>
#include <string>
#include <nlohmann/json.hpp>

namespace lan {

using Json = nlohmann::json;
inline constexpr auto stagingPrefix = ".cross-device-copy-";

struct Failure : std::runtime_error {
    Failure(int status, const std::string& message) : std::runtime_error(message), status(status) {}
    int status;
};

void saveJson(const std::filesystem::path& path, const Json& data);
Json loadJson(const std::filesystem::path& path, const Json& fallback);
std::filesystem::path safeRelative(const std::string& value);
std::string filename(const std::string& relative);

class Shares {
public:
    explicit Shares(const std::filesystem::path& stateDir);
    Json list(bool local);
    Json browse(const Json& operation);
    Json add(const Json& request);
    Json change(const Json& request);
    Json remove(const Json& request);
    std::filesystem::path resolve(const std::string& share, const std::string& relative, bool write);

private:
    std::filesystem::path settings;
    std::mutex mutex;
};

class IncomingFile {
public:
    explicit IncomingFile(std::filesystem::path directory);
    ~IncomingFile();
    IncomingFile(const IncomingFile&) = delete;
    IncomingFile& operator=(const IncomingFile&) = delete;

    std::filesystem::path stagingPath() const;
    std::string publish(const std::string& name);

private:
    std::filesystem::path directory;
    std::filesystem::path staging;
};

}
