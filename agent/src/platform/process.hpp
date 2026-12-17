#pragma once

#include <filesystem>

namespace platform {

// Replace the running agent with the update process when supported.
bool restartWithUpdate(const std::filesystem::path& script);

}
