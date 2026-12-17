#pragma once

#include <filesystem>
#include <string_view>

namespace platform {

// Atomically move a completed directory. Return false on a name collision.
bool moveNewDirectory(const std::filesystem::path& source, const std::filesystem::path& target);

enum class SaveResult { success, couldNotCreate, couldNotWrite };

// Store a secret exclusively, with access restricted to the owner and OS administrators.
SaveResult writeNewPrivateFile(const std::filesystem::path& path, std::string_view contents);

}
