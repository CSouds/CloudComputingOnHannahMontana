#pragma once

#include <filesystem>

// Heartbeat to the backend until asked to update, then hand over to the update script.
// Returns only on startup errors; the update path replaces this process.
int runAgent(const std::filesystem::path& agentDir);
