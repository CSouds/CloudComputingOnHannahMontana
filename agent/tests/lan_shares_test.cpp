#include "lan/shares.hpp"
#include "lan/folders.hpp"

#include <fstream>
#include <future>
#include <iostream>
#include <random>
#include <set>

namespace fs = std::filesystem;

namespace {

void write(const fs::path& path, const std::string& content) {
    std::ofstream stream(path, std::ios::binary);
    stream << content;
    if (!stream) throw std::runtime_error("Could not write the test input.");
}

std::string read(const fs::path& path) {
    std::ifstream stream(path, std::ios::binary);
    return {std::istreambuf_iterator<char>(stream), std::istreambuf_iterator<char>()};
}

struct TestDirectory {
    fs::path path = fs::temp_directory_path() / ("lan-shares-test-" + std::to_string(std::random_device{}()));
    TestDirectory() {
        if (!fs::create_directory(path)) throw std::runtime_error("Could not create a test folder.");
    }
    ~TestDirectory() {
        std::error_code error;
        fs::remove_all(path, error);
    }
};

} // namespace

void testFolders() {
    TestDirectory state, source, target;
    lan::Shares shares(state.path);
    auto saved = shares.add({{"name", "Project.v2"}, {"directory", source.path.u8string()}});
    const auto id = saved.at(0).at("id").get<std::string>();
    auto change = [&](bool enabled) {
        return shares.change({{"remove", lan::Json::array()}, {"add", lan::Json::array()},
            {"update", lan::Json::array({{{"id", id}, {"writable", enabled}}})}});
    };
    if (change(true)[0].at("id") != id || shares.resolve(id, "", true) != fs::canonical(source.path))
        throw std::runtime_error("Permission changes must keep the same share.");
    if (change(false) != saved) throw std::runtime_error("Could not revoke write access.");
    try {
        shares.resolve(id, "", true);
        throw std::runtime_error("The read-only share still allowed writes.");
    } catch (const lan::Failure& failure) {
        if (failure.status != 403) throw;
    }
    try {
        shares.change({{"remove", lan::Json::array({id})}, {"update", lan::Json::array()},
            {"add", lan::Json::array({{{"name", "bad"}, {"directory", "relative/path"}}})}});
        throw std::runtime_error("Accepted an invalid share change.");
    } catch (const lan::Failure&) {
        if (shares.list(true) != saved) throw std::runtime_error("Failed save removed an existing share.");
    }
    fs::create_directories(source.path / "nested" / "empty");
    const std::string data = std::string(140000, '\0') + "\n{}\nend";
    write(source.path / "nested" / "test.bin", data);
    write(source.path / "blank.txt", "");
    fs::create_directory(target.path / "Project.v2");
    lan::IncomingFile incoming(target.path);
    lan::FolderWriter writer(incoming.stagingPath());
    lan::streamFolder(shares, {{"sourceShare", id}, {"sourcePath", "."}}, [&](std::string_view chunk) {
        while (!chunk.empty()) {
            const auto part = chunk.substr(0, 7);
            writer.consume(part);
            chunk.remove_prefix(part.size());
        }
    });
    const auto name = incoming.publish(writer.finish());
    if (name != "Project.v2 (1)" || !fs::is_empty(target.path / "Project.v2")
            || !fs::is_directory(target.path / name / "nested" / "empty")
            || fs::file_size(target.path / name / "blank.txt") != 0
            || read(target.path / name / "nested" / "test.bin") != data
            || writer.bytes() != static_cast<long long>(data.size()))
        throw std::runtime_error("The copied folder did not match its source.");

    for (const auto* bad : {"{\"path\":\"../escape\"}\n", "{\"path\":\"/absolute\"}\n",
            "{\"path\":\"x\",\"size\":30}\npartial", "{\"path\":\"x\"}\n{\"path\":\"x\"}\n"}) {
        lan::IncomingFile attempt(target.path);
        lan::FolderWriter rejected(attempt.stagingPath());
        try {
            rejected.consume("{\"name\":\"test\"}\n");
            rejected.consume(bad);
            rejected.finish();
            throw std::runtime_error("Accepted an invalid or truncated tree.");
        } catch (const lan::Failure&) {}
    }
}

int main() {
    try {
        testFolders();
        TestDirectory folder;
        write(folder.path / "notes.txt", "existing");
        const auto publish = [&](const std::string& data) {
            lan::IncomingFile incoming(folder.path);
            write(incoming.stagingPath(), data);
            return incoming.publish("notes.txt");
        };

        auto first = std::async(std::launch::async, publish, "first");
        auto second = std::async(std::launch::async, publish, "second");
        const auto firstName = first.get();
        const auto secondName = second.get();
        if (std::set{firstName, secondName} != std::set<std::string>{"notes (1).txt", "notes (2).txt"}
                || read(folder.path / "notes.txt") != "existing"
                || read(folder.path / firstName) != "first"
                || read(folder.path / secondName) != "second") {
            throw std::runtime_error("Concurrent copies did not preserve all three files.");
        }

        fs::path abandoned;
        {
            lan::IncomingFile incoming(folder.path);
            abandoned = incoming.stagingPath();
            write(abandoned, "partial");
        }
        if (fs::exists(abandoned.parent_path()))
            throw std::runtime_error("An unfinished copy left its staging folder.");
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
