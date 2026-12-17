#include "shares.hpp"
#include "platform/files.hpp"

#include <algorithm>
#include <fstream>
#include <random>

namespace fs = std::filesystem;

namespace lan {

fs::path safeRelative(const std::string& value) {
    if (value.empty()) return {};
    fs::path path;
    std::size_t begin = 0;
    for (;;) {
        const auto separator = value.find('/', begin);
        const auto component = value.substr(begin, separator - begin);
        if (component.empty() || component == "." || component == ".." ||
                component.find_first_of("\\:") != std::string::npos ||
                component.find('\0') != std::string::npos ||
                component.back() == ' ' || component.back() == '.' ||
                component.rfind(stagingPrefix, 0) == 0) {
            throw Failure(400, "Invalid share-relative path.");
        }
        path /= fs::u8path(component);
        if (separator == std::string::npos) return path;
        begin = separator + 1;
    }
}

namespace {

std::string newId() {
    std::random_device random;
    return std::to_string(random()) + "-" + std::to_string(random());
}

} // namespace

Json loadJson(const fs::path& path, const Json& fallback) {
    if (!fs::exists(path)) return fallback;
    std::ifstream input(path);
    return Json::parse(input);
}

void saveJson(const fs::path& path, const Json& data) {
    auto temporary = path;
    temporary += ".tmp";
    {
        std::ofstream output(temporary, std::ios::trunc | std::ios::binary);
        output << data.dump(2);
        output.close();
        if (!output) throw Failure(500, "Could not save agent state.");
    }
    fs::rename(temporary, path);
}

std::string filename(const std::string& relative) {
    const auto name = safeRelative(relative).filename().u8string();
    if (name.empty()) throw Failure(400, "Select a file to copy.");
    return name;
}

Shares::Shares(const fs::path& stateDir) : settings(stateDir / "shares.json") {}

Json Shares::list(bool local) {
    std::lock_guard lock(mutex);
    auto shares = loadJson(settings, Json::array());
    if (!local) {
        for (auto& share : shares) share.erase("directory");
    }
    return shares;
}

static void addShare(Json& shares, const Json& request) {
    const auto name = request.at("name").get<std::string>();
    if (name.empty() || name.size() > 128 || safeRelative(name) != fs::u8path(name) ||
            name.find('/') != std::string::npos) {
        throw Failure(400, "Enter a valid share name.");
    }
    const auto supplied = fs::u8path(request.at("directory").get<std::string>());
    if (!supplied.is_absolute() || !fs::is_directory(supplied)) {
        throw Failure(400, "Enter the absolute path to an existing folder on this device.");
    }
    const auto directory = fs::canonical(supplied).u8string();
    for (const auto& share : shares) {
        if (share.at("name") == name || share.at("directory") == directory) {
            throw Failure(409, "That share name or folder is already in use.");
        }
    }
    shares.push_back({{"id", newId()}, {"name", name}, {"directory", directory},
        {"writable", request.value("writable", false)}});
}

Json Shares::add(const Json& request) {
    return change({{"add", Json::array({request})}, {"remove", Json::array()}, {"update", Json::array()}});
}

Json Shares::remove(const Json& request) {
    return change({{"add", Json::array()}, {"remove", Json::array({request.at("id")})}, {"update", Json::array()}});
}

// Apply one picker save atomically. Keep IDs and names stable for existing shares.
Json Shares::change(const Json& request) {
    std::lock_guard lock(mutex);
    auto shares = loadJson(settings, Json::array());
    const auto find = [&](const Json& id) {
        const auto entry = std::find_if(shares.begin(), shares.end(), [&](const Json& share) {
            return share.at("id") == id;
        });
        if (entry == shares.end()) throw Failure(404, "Share no longer exists. Reopen this device.");
        return entry;
    };
    for (const auto* key : {"add", "remove", "update"}) {
        if (!request.at(key).is_array()) throw Failure(400, "Expected a list of share changes.");
    }
    for (const auto& id : request.at("remove")) shares.erase(find(id));
    for (const auto& item : request.at("update")) {
        (*find(item.at("id")))["writable"] = item.at("writable").get<bool>();
    }
    for (const auto& item : request.at("add")) addShare(shares, item);
    saveJson(settings, shares);
    return shares;
}

fs::path Shares::resolve(const std::string& id, const std::string& relative, bool write) {
    std::lock_guard lock(mutex);
    const auto shares = loadJson(settings, Json::array());
    for (const auto& share : shares) {
        if (share.at("id") != id) continue;
        if (write && !share.at("writable").get<bool>()) throw Failure(403, "This share is read-only.");
        auto path = fs::u8path(share.at("directory").get<std::string>());
        if (fs::canonical(path) != path) throw Failure(403, "The shared folder has moved.");
        const auto root = path;
        for (const auto& component : safeRelative(relative)) {
            path /= component;
            if (fs::is_symlink(fs::symlink_status(path))) {
                throw Failure(403, "Symbolic links are outside the shared file view.");
            }
        }
        const auto canonical = fs::weakly_canonical(path);
        const auto withinRoot = std::mismatch(root.begin(), root.end(), canonical.begin(), canonical.end());
        if (withinRoot.first != root.end()) throw Failure(403, "The path is outside the shared folder.");
        return path;
    }
    throw Failure(404, "Share not found.");
}

Json Shares::browse(const Json& operation) {
    if (operation.at("sourceShare").is_null()) return {{"shares", list(false)}};
    const auto directory = resolve(operation.at("sourceShare"), operation.at("sourcePath"), false);
    if (!fs::is_directory(directory)) throw Failure(404, "Folder not found.");
    auto entries = Json::array();
    for (const auto& entry : fs::directory_iterator(directory)) {
        const auto status = entry.symlink_status();
        if (!fs::is_directory(status) && !fs::is_regular_file(status)) continue;
        const auto name = entry.path().filename().u8string();
        try {
            safeRelative(name);
        } catch (const Failure&) {
            continue;
        }
        const bool isDirectory = fs::is_directory(status);
        entries.push_back({{"name", name}, {"directory", isDirectory},
            {"size", isDirectory ? 0 : entry.file_size()}});
    }
    std::sort(entries.begin(), entries.end(), [](const Json& a, const Json& b) {
        if (a.at("directory") != b.at("directory")) return a.at("directory").get<bool>();
        return a.at("name") < b.at("name");
    });
    return {{"entries", entries}};
}

IncomingFile::IncomingFile(fs::path destination) : directory(std::move(destination)) {
    for (int attempt = 0; attempt < 10; ++attempt) {
        staging = directory / (stagingPrefix + newId());
        if (fs::create_directory(staging)) return;
    }
    throw Failure(500, "Could not reserve space for the incoming file.");
}

IncomingFile::~IncomingFile() {
    std::error_code error;
    fs::remove_all(staging, error);
}

fs::path IncomingFile::stagingPath() const {
    return staging / "content";
}

std::string IncomingFile::publish(const std::string& name) {
    const auto original = safeRelative(name);
    if (original.empty() || original.has_parent_path()) throw Failure(400, "Invalid copy name.");
    const bool folder = fs::is_directory(stagingPath());
    const auto stem = folder ? name : original.stem().u8string();
    const auto extension = folder ? std::string() : original.extension().u8string();
    for (int copy = 0; copy < 10000; ++copy) {
        const auto candidate = copy == 0 ? name : stem + " (" + std::to_string(copy) + ")" + extension;
        if (folder) {
            if (platform::moveNewDirectory(stagingPath(), directory / fs::u8path(candidate))) return candidate;
            continue;
        }
        std::error_code error;
        // Creating a hard link publishes the completed file atomically and never replaces an entry.
        fs::create_hard_link(stagingPath(), directory / fs::u8path(candidate), error);
        if (!error) return candidate;
        if (error != std::errc::file_exists) {
            throw Failure(500, "Could not finalize the copy. The destination must support hard links.");
        }
    }
    throw Failure(409, "Could not find an unused name for the copy.");
}

} // namespace lan
