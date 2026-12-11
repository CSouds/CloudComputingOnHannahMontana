#include "lan/shares.hpp"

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

int main() {
    try {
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
