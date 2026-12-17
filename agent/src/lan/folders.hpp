#pragma once

#include "shares.hpp"

#include <fstream>
#include <functional>
#include <string_view>

namespace lan {

// The first line names the root. Each following JSON line describes a directory
// or a file followed by exactly size raw bytes. An empty object ends the tree.
void streamFolder(Shares& shares, const Json& operation, const std::function<void(std::string_view)>& write);

class FolderWriter {
public:
    explicit FolderWriter(const std::filesystem::path& root);
    void consume(std::string_view data);
    std::string finish() const;
    long long bytes() const { return received; }

private:
    void startEntry(const Json& entry);
    std::filesystem::path root;
    std::string name;
    std::string line;
    std::ofstream file;
    unsigned long long remaining = 0;
    long long received = 0;
    bool done = false;
};

}
