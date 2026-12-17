#include "folders.hpp"

#include <algorithm>

namespace fs = std::filesystem;

namespace lan {

void streamFolder(Shares& shares, const Json& operation, const std::function<void(std::string_view)>& write) {
    const auto id = operation.at("sourceShare").get<std::string>();
    const auto path = operation.at("sourcePath").get<std::string>();
    // Only the folder protocol treats "." as the root of the authorized share.
    const auto root = shares.resolve(id, path == "." ? "" : path, false);
    if (!fs::is_directory(root)) throw Failure(404, "Source folder not found.");
    std::string name;
    if (path == ".") {
        const auto available = shares.list(false);
        for (const auto& share : available) {
            if (share.at("id") == id) name = share.at("name");
        }
        if (name.empty()) throw Failure(404, "Share no longer exists.");
    } else {
        name = filename(path);
    }
    write(Json{{"name", name}}.dump() + "\n");
    char buffer[64 * 1024];
    for (fs::recursive_directory_iterator it(root), end; it != end; ++it) {
        const auto status = it->symlink_status();
        if (!fs::is_regular_file(status) && !fs::is_directory(status)) continue;
        if (it->path().filename().u8string().rfind(stagingPrefix, 0) == 0) {
            it.disable_recursion_pending();
            continue;
        }
        const auto relative = it->path().lexically_relative(root).generic_u8string();
        const auto source = shares.resolve(id, path == "." ? relative : path + "/" + relative, false);
        if (fs::is_directory(status)) {
            write(Json{{"path", relative}}.dump() + "\n");
            continue;
        }
        const auto size = fs::file_size(source);
        const auto modified = fs::last_write_time(source);
        std::ifstream input(source, std::ios::binary);
        if (!input) throw Failure(403, "Cannot read a file in this folder.");
        write(Json{{"path", relative}, {"size", size}}.dump() + "\n");
        for (auto remaining = size; remaining > 0;) {
            const auto n = std::min<std::uintmax_t>(remaining, sizeof(buffer));
            if (!input.read(buffer, n)) throw Failure(409, "Could not read the entire file.");
            write({buffer, static_cast<std::size_t>(n)});
            remaining -= n;
        }
        if (fs::file_size(source) != size || fs::last_write_time(source) != modified)
            throw Failure(409, "A file changed during the copy.");
    }
    write("{}\n");
}

FolderWriter::FolderWriter(const fs::path& root) : root(root) {
    if (!fs::create_directory(root)) throw Failure(409, "Could not stage the incoming folder.");
}

void FolderWriter::startEntry(const Json& entry) {
    if (!entry.is_object()) throw Failure(400, "Invalid folder entry.");
    if (name.empty()) {
        name = entry.at("name").get<std::string>();
        if (filename(name) != name) throw Failure(400, "Invalid folder name.");
        return;
    }
    if (entry.empty()) {
        done = true;
        return;
    }
    // Never extract links, absolute paths, parent traversals or colliding names.
    const auto relative = safeRelative(entry.at("path").get<std::string>());
    const auto target = root / relative;
    if (relative.empty() || relative.has_root_path() || fs::exists(fs::symlink_status(target)))
        throw Failure(409, "Invalid or duplicate folder entry.");
    if (!entry.contains("size")) {
        if (!fs::create_directory(target)) throw Failure(409, "Could not create a subfolder.");
        return;
    }
    if (!entry.at("size").is_number_unsigned()) throw Failure(400, "Invalid file size.");
    remaining = entry.at("size").get<unsigned long long>();
    file.open(target, std::ios::binary);
    if (remaining == 0) file.close();
    if (!file) throw Failure(500, "Could not create a file in the folder.");
}

void FolderWriter::consume(std::string_view data) {
    while (!data.empty()) {
        if (done) throw Failure(400, "Unexpected data after folder.");
        if (remaining) {
            const auto n = std::min<unsigned long long>(remaining, data.size());
            file.write(data.data(), n);
            remaining -= n;
            received += n;
            data.remove_prefix(n);
            if (remaining == 0) file.close();
            if (!file) throw Failure(500, "Could not save a file. Check available disk space.");
            continue;
        }
        const auto end = data.find('\n');
        line.append(data.substr(0, end));
        if (line.size() > 64 * 1024) throw Failure(400, "Folder entry is too long.");
        if (end == std::string_view::npos) return;
        startEntry(Json::parse(line));
        line.clear();
        data.remove_prefix(end + 1);
    }
}

std::string FolderWriter::finish() const {
    if (!done) throw Failure(400, "The folder transfer was incomplete.");
    return name;
}

} // namespace lan
