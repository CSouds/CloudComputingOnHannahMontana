// Prints one health reading: cmake --build build --target health_demo && build/health_demo
#include "health/health.hpp"

#include <chrono>
#include <iostream>
#include <thread>

int main() {
    health::CpuSampler cpu;
    cpu.sample();
    std::this_thread::sleep_for(std::chrono::seconds(1));
    const auto usage = cpu.sample();
    const auto snapshot = health::collect();

    std::cout << snapshot.hostname << " (" << snapshot.os << "), " << snapshot.cpuCores << " cores\n";
    if (usage) std::cout << "CPU usage over 1s: " << *usage << "%\n"; else std::cout << "CPU usage: unavailable\n";
    std::cout << "Load average (1m): " << snapshot.loadAverage1m << "\n";
    std::cout << "Uptime: " << snapshot.uptimeSeconds << " s\n";
    std::cout << "Memory: " << snapshot.memoryAvailableBytes / (1024 * 1024) << " MiB available of "
              << snapshot.memoryTotalBytes / (1024 * 1024) << " MiB\n";
    for (const auto& disk : snapshot.disks)
        std::cout << "Disk " << disk.mount << ": " << disk.availableBytes / (1024 * 1024) << " MiB free of "
                  << disk.totalBytes / (1024 * 1024) << " MiB\n";
}
