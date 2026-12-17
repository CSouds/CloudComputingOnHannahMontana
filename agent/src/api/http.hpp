#pragma once

#include <string_view>
#include <functional>
#include <string>

namespace api {

// Let callers interpret HTTP status codes without exposing libcurl details.
struct HttpResponse {
    long status;
    std::string body;
};

// Send JSON once and return the HTTP response, or throw when the network operation fails.
// A non-empty bearerToken is sent as the Authorization header.
HttpResponse postJson(const std::string& url, const std::string& body, const std::string& bearerToken = "",
                      bool direct = false);

void download(const std::string& url, const std::string& token,
              const std::function<void(std::string_view)>& consume,
              const std::function<bool(long long, long long)>& progress);

} // namespace api
