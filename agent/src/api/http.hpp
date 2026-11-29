#pragma once

#include <string>

namespace api {

// Let callers interpret HTTP status codes without exposing libcurl details.
struct HttpResponse {
    long status;
    std::string body;
};

// Send JSON once and return the HTTP response, or throw when the network operation fails.
// A non-empty bearerToken is sent as the Authorization header.
HttpResponse postJson(const std::string& url, const std::string& body, const std::string& bearerToken = "");

} // namespace api
