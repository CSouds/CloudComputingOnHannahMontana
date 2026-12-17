#include "http.hpp"

#include <curl/curl.h>

#include <exception>
#include <memory>
#include <stdexcept>

namespace api {
namespace {

void initializeCurl() {
    struct CurlRuntime {
        CurlRuntime() {
            if (curl_global_init(CURL_GLOBAL_DEFAULT) != CURLE_OK)
                throw std::runtime_error("Could not initialize libcurl.");
        }
        ~CurlRuntime() { curl_global_cleanup(); }
    };
    static const CurlRuntime runtime;
}

}

// Share HTTP setup, response collection, and timeouts across backend operations.
HttpResponse postJson(const std::string& url, const std::string& body, const std::string& bearerToken, bool direct) {
    HttpResponse response{};

    // Release HTTP resources on every failure path before reporting the error to the caller.
    initializeCurl();
    CURL* curl = curl_easy_init();
    curl_slist* headers = curl_slist_append(nullptr, "Content-Type: application/json");
    if (headers && !bearerToken.empty()) {
        curl_slist* withAuth = curl_slist_append(headers, ("Authorization: Bearer " + bearerToken).c_str());
        if (!withAuth) curl_slist_free_all(headers);
        headers = withAuth;
    }
    if (!curl || !headers) {
        curl_slist_free_all(headers);
        if (curl) curl_easy_cleanup(curl);
        throw std::runtime_error("Could not create the HTTP request.");
    }

    // Collect the reply without allowing a large response or a C++ exception into libcurl.
    constexpr std::size_t maxResponseSize = 4 * 1024 * 1024;
    const auto receiveResponse = +[](char* data, std::size_t size, std::size_t count, void* context) -> std::size_t {
        auto& responseBody = *static_cast<std::string*>(context);
        if (size != 0 && count > (maxResponseSize - responseBody.size()) / size) return 0;
        const auto length = size * count;
        try { responseBody.append(data, length); } catch (...) { return 0; }
        return length;
    };

    // Bound waiting time and avoid redirects or retries that could forward or consume credentials.
    curl_easy_setopt(curl, CURLOPT_URL, url.c_str());
    curl_easy_setopt(curl, CURLOPT_PROTOCOLS_STR, "http,https");
    curl_easy_setopt(curl, CURLOPT_HTTPHEADER, headers);
    curl_easy_setopt(curl, CURLOPT_POSTFIELDS, body.c_str());
    curl_easy_setopt(curl, CURLOPT_POSTFIELDSIZE, static_cast<long>(body.size()));
    curl_easy_setopt(curl, CURLOPT_CONNECTTIMEOUT, 5L);
    curl_easy_setopt(curl, CURLOPT_TIMEOUT, 15L);
    curl_easy_setopt(curl, CURLOPT_FOLLOWLOCATION, 0L);
    curl_easy_setopt(curl, CURLOPT_NOSIGNAL, 1L);
    if (direct) curl_easy_setopt(curl, CURLOPT_PROXY, "");
    curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, receiveResponse);
    curl_easy_setopt(curl, CURLOPT_WRITEDATA, &response.body);
    const CURLcode result = curl_easy_perform(curl);
    curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &response.status);
    curl_slist_free_all(headers);
    curl_easy_cleanup(curl);

    // Preserve uncertainty after a network failure so callers do not assume a retry is safe.
    if (result != CURLE_OK)
        throw std::runtime_error(std::string("HTTP request failed: ") + curl_easy_strerror(result)
            + ". The backend may have received it; check before retrying.");
    return response;
}

void download(const std::string& url, const std::string& token,
              const std::function<void(std::string_view)>& consume,
              const std::function<bool(long long, long long)>& progress) {
    initializeCurl();
    std::unique_ptr<CURL, decltype(&curl_easy_cleanup)> curl(curl_easy_init(), curl_easy_cleanup);
    const auto header = "Authorization: Bearer " + token;
    std::unique_ptr<curl_slist, decltype(&curl_slist_free_all)> headers(
        curl_slist_append(nullptr, header.c_str()), curl_slist_free_all);
    if (!curl || !headers) throw std::runtime_error("Could not create the download request.");

    // Preserve errors from the file or folder writer without unwinding through libcurl.
    struct Writer {
        const std::function<void(std::string_view)>& consume;
        std::exception_ptr error;
    } writer{consume, nullptr};
    const auto write = +[](char* data, std::size_t size, std::size_t count, void* context) -> std::size_t {
        auto& writer = *static_cast<Writer*>(context);
        try {
            writer.consume({data, size * count});
            return size * count;
        } catch (...) {
            writer.error = std::current_exception();
            return 0;
        }
    };
    const auto report = +[](void* context, curl_off_t total, curl_off_t received, curl_off_t, curl_off_t) -> int {
        const auto& callback = *static_cast<const std::function<bool(long long, long long)>*>(context);
        try {
            return callback(received, total) ? 0 : 1;
        } catch (...) {
            return 1;
        }
    };
    curl_easy_setopt(curl.get(), CURLOPT_URL, url.c_str());
    curl_easy_setopt(curl.get(), CURLOPT_PROTOCOLS_STR, "http,https");
    curl_easy_setopt(curl.get(), CURLOPT_HTTPHEADER, headers.get());
    curl_easy_setopt(curl.get(), CURLOPT_PROXY, "");
    curl_easy_setopt(curl.get(), CURLOPT_CONNECTTIMEOUT, 5L);
    curl_easy_setopt(curl.get(), CURLOPT_LOW_SPEED_LIMIT, 1L);
    curl_easy_setopt(curl.get(), CURLOPT_LOW_SPEED_TIME, 30L);
    curl_easy_setopt(curl.get(), CURLOPT_NOSIGNAL, 1L);
    curl_easy_setopt(curl.get(), CURLOPT_FAILONERROR, 1L);
    curl_easy_setopt(curl.get(), CURLOPT_WRITEFUNCTION, write);
    curl_easy_setopt(curl.get(), CURLOPT_WRITEDATA, &writer);
    curl_easy_setopt(curl.get(), CURLOPT_NOPROGRESS, 0L);
    curl_easy_setopt(curl.get(), CURLOPT_XFERINFOFUNCTION, report);
    curl_easy_setopt(curl.get(), CURLOPT_XFERINFODATA, &progress);
    const auto result = curl_easy_perform(curl.get());
    long status = 0;
    curl_easy_getinfo(curl.get(), CURLINFO_RESPONSE_CODE, &status);
    if (writer.error) std::rethrow_exception(writer.error);
    if (status >= 400) throw std::runtime_error("The source refused the file (HTTP " + std::to_string(status) + ").");
    if (result != CURLE_OK) throw std::runtime_error(curl_easy_strerror(result));
    if (status != 200) throw std::runtime_error("The source returned an unexpected response.");
}

} // namespace api
