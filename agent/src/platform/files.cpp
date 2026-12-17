#include "files.hpp"

#ifdef _WIN32
#include <windows.h>
#include <sddl.h>
#else
#include <cerrno>
#include <fcntl.h>
#include <unistd.h>
#endif

platform::SaveResult platform::writeNewPrivateFile(const std::filesystem::path& path,
                                                    std::string_view contents) {
#ifdef _WIN32
    PSECURITY_DESCRIPTOR descriptor = nullptr;
    if (!::ConvertStringSecurityDescriptorToSecurityDescriptorW(
            L"D:P(A;;GA;;;OW)(A;;GA;;;SY)(A;;GA;;;BA)", SDDL_REVISION_1, &descriptor, nullptr)) {
        return SaveResult::couldNotCreate;
    }
    SECURITY_ATTRIBUTES security{sizeof(SECURITY_ATTRIBUTES), descriptor, FALSE};
    const HANDLE file = ::CreateFileW(path.c_str(), GENERIC_WRITE, 0, &security, CREATE_NEW,
        FILE_ATTRIBUTE_NORMAL, nullptr);
    ::LocalFree(descriptor);
    if (file == INVALID_HANDLE_VALUE) return SaveResult::couldNotCreate;
    DWORD written = 0;
    const bool saved = contents.size() <= MAXDWORD
        && ::WriteFile(file, contents.data(), static_cast<DWORD>(contents.size()), &written, nullptr)
        && written == contents.size() && ::FlushFileBuffers(file);
    const bool closed = ::CloseHandle(file);
#else
    const int file = ::open(path.c_str(), O_WRONLY | O_CREAT | O_EXCL, 0600);
    if (file < 0) return SaveResult::couldNotCreate;
    std::size_t offset = 0;
    while (offset < contents.size()) {
        const auto written = ::write(file, contents.data() + offset, contents.size() - offset);
        if (written < 0 && errno == EINTR) continue;
        if (written <= 0) break;
        offset += static_cast<std::size_t>(written);
    }
    const bool saved = offset == contents.size() && ::fsync(file) == 0;
    const bool closed = ::close(file) == 0;
#endif
    if (saved && closed) return SaveResult::success;
    std::error_code error;
    std::filesystem::remove(path, error);
    return SaveResult::couldNotWrite;
}
