#include "health.hpp"

#include <algorithm>
#include <cstring>
#include <fstream>
#include <set>
#include <sstream>
#include <thread>

#ifdef _WIN32
#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#else
#include <stdlib.h>
#include <sys/statvfs.h>
#include <sys/utsname.h>
#include <unistd.h>
#endif

#ifdef __APPLE__
#include <mach/mach.h>
#include <sys/mount.h>
#include <sys/sysctl.h>
#include <sys/time.h>
#endif

namespace health {

namespace {

#ifndef _WIN32

bool statMount(const std::string& mount, DiskInfo& out) {
    struct statvfs fs{};
    if (::statvfs(mount.c_str(), &fs) != 0 || fs.f_blocks == 0) return false;
    out.mount = mount;
    out.totalBytes = static_cast<std::uint64_t>(fs.f_blocks) * fs.f_frsize;
    out.availableBytes = static_cast<std::uint64_t>(fs.f_bavail) * fs.f_frsize;
    return true;
}

void readIdentity(Snapshot& s) {
    char name[256] = {};
    if (::gethostname(name, sizeof name - 1) == 0) s.hostname = name;

    struct utsname info{};
    s.os = ::uname(&info) == 0 ? std::string(info.sysname) + ' ' + info.release : "unknown";

    double load[1];
    s.loadAverage1m = ::getloadavg(load, 1) == 1 ? load[0] : -1.0;
}

#endif // !_WIN32

#ifdef __linux__

std::uint64_t meminfoBytes(const std::string& line) {
    std::istringstream in(line.substr(line.find(':') + 1));
    std::uint64_t kib = 0;
    in >> kib;
    return kib * 1024;
}

void readMemory(Snapshot& s) {
    std::ifstream file("/proc/meminfo");
    for (std::string line; std::getline(file, line);) {
        if (line.rfind("MemTotal:", 0) == 0) s.memoryTotalBytes = meminfoBytes(line);
        else if (line.rfind("MemAvailable:", 0) == 0) s.memoryAvailableBytes = meminfoBytes(line);
    }
}

void readUptime(Snapshot& s) {
    std::ifstream file("/proc/uptime");
    double seconds = 0;
    if (file >> seconds) s.uptimeSeconds = static_cast<std::uint64_t>(seconds);
}

void readDisks(Snapshot& s) {
    static const std::set<std::string> storageTypes = {
        "ext4", "ext3", "ext2", "xfs", "btrfs", "zfs", "f2fs", "vfat", "exfat", "ntfs", "ntfs3", "fuseblk"};
    std::ifstream file("/proc/self/mounts");
    for (std::string line; std::getline(file, line);) {
        std::istringstream fields(line);
        std::string device, mount, type;
        DiskInfo disk;
        if (fields >> device >> mount >> type && storageTypes.count(type) && statMount(mount, disk))
            s.disks.push_back(disk);
    }
    // Containers mount "/" as overlayfs, which the filter above skips.
    DiskInfo root;
    if (s.disks.empty() && statMount("/", root)) s.disks.push_back(root);
}

bool readCpuTicks(std::uint64_t& busy, std::uint64_t& total) {
    std::ifstream file("/proc/stat");
    std::string label;
    std::uint64_t user, nice, system, idle, iowait, irq, softirq, steal;
    if (!(file >> label >> user >> nice >> system >> idle >> iowait >> irq >> softirq >> steal)) return false;
    const std::uint64_t idleTicks = idle + iowait;
    total = user + nice + system + idleTicks + irq + softirq + steal;
    busy = total - idleTicks;
    return true;
}

#endif

#ifdef __APPLE__

void readMemory(Snapshot& s) {
    std::uint64_t memsize = 0;
    std::size_t length = sizeof memsize;
    if (::sysctlbyname("hw.memsize", &memsize, &length, nullptr, 0) == 0) s.memoryTotalBytes = memsize;

    vm_statistics64_data_t stats{};
    mach_msg_type_number_t count = HOST_VM_INFO64_COUNT;
    vm_size_t pageSize = 0;
    if (::host_page_size(mach_host_self(), &pageSize) == KERN_SUCCESS &&
        ::host_statistics64(mach_host_self(), HOST_VM_INFO64, reinterpret_cast<host_info64_t>(&stats), &count) == KERN_SUCCESS)
        s.memoryAvailableBytes = (static_cast<std::uint64_t>(stats.free_count) + stats.inactive_count) * pageSize;
}

void readUptime(Snapshot& s) {
    struct timeval boot{}, now{};
    std::size_t length = sizeof boot;
    int name[2] = {CTL_KERN, KERN_BOOTTIME};
    if (::sysctl(name, 2, &boot, &length, nullptr, 0) == 0 && ::gettimeofday(&now, nullptr) == 0)
        s.uptimeSeconds = static_cast<std::uint64_t>(now.tv_sec - boot.tv_sec);
}

void readDisks(Snapshot& s) {
    struct statfs* mounts = nullptr;
    const int count = ::getmntinfo(&mounts, MNT_NOWAIT);
    for (int i = 0; i < count; ++i) {
        const std::string mount = mounts[i].f_mntonname;
        DiskInfo disk;
        if ((mount == "/" || mount.rfind("/Volumes/", 0) == 0) && statMount(mount, disk)) s.disks.push_back(disk);
    }
}

bool readCpuTicks(std::uint64_t& busy, std::uint64_t& total) {
    host_cpu_load_info_data_t load{};
    mach_msg_type_number_t count = HOST_CPU_LOAD_INFO_COUNT;
    if (::host_statistics(mach_host_self(), HOST_CPU_LOAD_INFO, reinterpret_cast<host_info_t>(&load), &count) != KERN_SUCCESS)
        return false;
    busy = static_cast<std::uint64_t>(load.cpu_ticks[CPU_STATE_USER]) + load.cpu_ticks[CPU_STATE_SYSTEM] + load.cpu_ticks[CPU_STATE_NICE];
    total = busy + load.cpu_ticks[CPU_STATE_IDLE];
    return true;
}

#endif

#ifdef _WIN32

std::uint64_t ticks(const FILETIME& t) {
    return (static_cast<std::uint64_t>(t.dwHighDateTime) << 32) | t.dwLowDateTime;
}

void readIdentity(Snapshot& s) {
    char name[MAX_COMPUTERNAME_LENGTH + 1];
    DWORD size = sizeof name;
    if (::GetComputerNameA(name, &size)) s.hostname.assign(name, size);

    // GetVersionEx reports a fake version unless the app is manifested, so ask ntdll directly.
    using RtlGetVersion = LONG(WINAPI*)(OSVERSIONINFOW*);
    const HMODULE ntdll = ::GetModuleHandleW(L"ntdll.dll");
    const auto getVersion = ntdll ? reinterpret_cast<RtlGetVersion>(::GetProcAddress(ntdll, "RtlGetVersion")) : nullptr;
    OSVERSIONINFOW version{};
    version.dwOSVersionInfoSize = sizeof version;
    s.os = getVersion && getVersion(&version) == 0
        ? "Windows " + std::to_string(version.dwMajorVersion) + '.' + std::to_string(version.dwMinorVersion) +
              '.' + std::to_string(version.dwBuildNumber)
        : "Windows";

    s.loadAverage1m = -1.0; // Windows has no load average.
}

void readMemory(Snapshot& s) {
    MEMORYSTATUSEX memory{};
    memory.dwLength = sizeof memory;
    if (::GlobalMemoryStatusEx(&memory)) {
        s.memoryTotalBytes = memory.ullTotalPhys;
        s.memoryAvailableBytes = memory.ullAvailPhys;
    }
}

void readUptime(Snapshot& s) { s.uptimeSeconds = ::GetTickCount64() / 1000; }

void readDisks(Snapshot& s) {
    char drives[512];
    const DWORD length = ::GetLogicalDriveStringsA(sizeof drives, drives);
    if (length == 0 || length > sizeof drives) return;
    for (const char* drive = drives; *drive; drive += std::strlen(drive) + 1) {
        const UINT type = ::GetDriveTypeA(drive);
        ULARGE_INTEGER available, total;
        if ((type == DRIVE_FIXED || type == DRIVE_REMOVABLE) && ::GetDiskFreeSpaceExA(drive, &available, &total, nullptr))
            s.disks.push_back({drive, total.QuadPart, available.QuadPart});
    }
}

bool readCpuTicks(std::uint64_t& busy, std::uint64_t& total) {
    FILETIME idle, kernel, user;
    if (!::GetSystemTimes(&idle, &kernel, &user)) return false;
    total = ticks(kernel) + ticks(user); // kernel time already includes idle time
    busy = total - ticks(idle);
    return true;
}

#endif

} // namespace

Snapshot collect() {
    Snapshot s{};
    s.cpuCores = std::max(1u, std::thread::hardware_concurrency());
    readIdentity(s);
    readMemory(s);
    readUptime(s);
    readDisks(s);
    return s;
}

std::optional<double> CpuSampler::sample() {
    std::uint64_t busy = 0, total = 0;
    if (!readCpuTicks(busy, total)) return std::nullopt;

    std::optional<double> percent;
    if (primed_ && total > previousTotal_ && busy >= previousBusy_)
        percent = std::clamp(100.0 * (busy - previousBusy_) / (total - previousTotal_), 0.0, 100.0);
    previousBusy_ = busy;
    previousTotal_ = total;
    primed_ = true;
    return percent;
}

} // namespace health
