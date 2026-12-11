#include "process.hpp"

#ifdef _WIN32
#include <process.h>
#else
#include <unistd.h>
#endif

bool platform::restartWithUpdate(const std::filesystem::path& script) {
#ifdef _WIN32
    return ::_wexeclp(L"sh.exe", L"sh.exe", script.c_str(), static_cast<const wchar_t*>(nullptr)) != -1;
#else
    return ::execl("/bin/sh", "sh", script.c_str(), static_cast<char*>(nullptr)) != -1;
#endif
}
