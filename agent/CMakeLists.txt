cmake_minimum_required(VERSION 3.16)

project(FileTransfer LANGUAGES CXX)

# Build the CLI with standard C++17.
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# Send HTTP requests with libcurl and escape request fields with the JSON library.
find_package(CURL 7.85 REQUIRED)
include(FetchContent)
FetchContent_Declare(json
    GIT_REPOSITORY https://github.com/nlohmann/json.git
    GIT_TAG v3.12.0
    GIT_SHALLOW TRUE
)
set(HTTPLIB_USE_OPENSSL_IF_AVAILABLE OFF CACHE BOOL "" FORCE)
set(HTTPLIB_USE_ZLIB_IF_AVAILABLE OFF CACHE BOOL "" FORCE)
set(HTTPLIB_USE_BROTLI_IF_AVAILABLE OFF CACHE BOOL "" FORCE)
FetchContent_Declare(httplib
    GIT_REPOSITORY https://github.com/yhirose/cpp-httplib.git
    GIT_TAG v0.18.7
    GIT_SHALLOW TRUE
)
FetchContent_MakeAvailable(json httplib)
find_package(Threads REQUIRED)

add_executable(FileTransfer
    src/main.cpp
    src/register/register.cpp
    src/api/http.cpp
    src/run/run.cpp
    src/lan/lan.cpp
    src/lan/shares.cpp
    src/lan/folders.cpp
    src/lan/transfers.cpp
    src/platform/process.cpp
    src/platform/files.cpp
    src/health/health.cpp
    src/server/http_server.cpp
    src/server/server.cpp
)

add_executable(health_demo EXCLUDE_FROM_ALL tests/health_demo.cpp src/health/health.cpp)
target_include_directories(health_demo PRIVATE src)

# Report the commit this binary was built from; re-running cmake (as the update script does) refreshes it.
execute_process(
    COMMAND git rev-parse --short HEAD
    WORKING_DIRECTORY ${CMAKE_CURRENT_SOURCE_DIR}
    OUTPUT_VARIABLE FILETRANSFER_VERSION
    OUTPUT_STRIP_TRAILING_WHITESPACE
    ERROR_QUIET
)
if(NOT FILETRANSFER_VERSION)
    set(FILETRANSFER_VERSION unknown)
endif()

# Let feature folders include shared helpers relative to the source directory.
target_include_directories(FileTransfer PRIVATE src)

# Save this installation's credentials in agent/ regardless of the shell's working directory.
target_compile_definitions(FileTransfer PRIVATE
    FILETRANSFER_AGENT_DIR="${CMAKE_CURRENT_SOURCE_DIR}"
    FILETRANSFER_VERSION="${FILETRANSFER_VERSION}"
)
target_link_libraries(FileTransfer PRIVATE CURL::libcurl nlohmann_json::nlohmann_json httplib::httplib Threads::Threads)

if(WIN32)
    target_link_libraries(FileTransfer PRIVATE advapi32)
endif()

include(CTest)
if(BUILD_TESTING)
    add_executable(lan_shares_test tests/lan_shares_test.cpp src/lan/shares.cpp src/lan/folders.cpp src/lan/transfers.cpp src/api/http.cpp src/platform/files.cpp)
    target_include_directories(lan_shares_test PRIVATE src)
    target_link_libraries(lan_shares_test PRIVATE CURL::libcurl nlohmann_json::nlohmann_json Threads::Threads)
    if(WIN32)
        target_link_libraries(lan_shares_test PRIVATE advapi32)
    endif()
    add_test(NAME lan_shares_and_copies COMMAND lan_shares_test)
endif()
