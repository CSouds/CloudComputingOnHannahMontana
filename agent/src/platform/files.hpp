#pragma once

#include <filesystem>
#include <string_view>

namespace platform {

enum class SaveResult { success, couldNotCreate, couldNotWrite };

// Store a secret exclusively, with access restricted to the owner and OS administrators.
SaveResult writeNewPrivateFile(const std::filesystem::path& path, std::string_view contents);

}
