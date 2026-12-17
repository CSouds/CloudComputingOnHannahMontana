#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <vector>

namespace health {

struct DiskInfo {
    std::string mount;
    std::uint64_t totalBytes;
    std::uint64_t availableBytes;
};

struct Snapshot {
    std::string hostname;
    std::string os;
    unsigned cpuCores;
    double loadAverage1m; // negative if unavailable
    std::uint64_t uptimeSeconds;
    std::uint64_t memoryTotalBytes;
    std::uint64_t memoryAvailableBytes;
    std::vector<DiskInfo> disks;
};

// Fields the OS won't report stay zero.
Snapshot collect();

// CPU usage is a rate, so each sample() reports usage since the previous call.
class CpuSampler {
public:
    // Empty on the first call or if the OS gives no reading.
    std::optional<double> sample();

private:
    std::uint64_t previousBusy_ = 0;
    std::uint64_t previousTotal_ = 0;
    bool primed_ = false;
};

} // namespace health
