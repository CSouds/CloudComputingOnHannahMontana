#pragma once

#include <atomic>
#include <condition_variable>
#include <cstdint>
#include <deque>
#include <functional>
#include <map>
#include <mutex>
#include <string>
#include <thread>
#include <utility>
#include <vector>

struct HttpRequest {
    std::string method;
    std::string path; // without the query string
    std::map<std::string, std::string> headers; // names lowercased

    std::string header(const std::string& lowercaseName) const;
};

struct HttpResponse {
    int status = 200;
    std::string contentType = "text/plain";
    std::string body;
    std::vector<std::pair<std::string, std::string>> headers;
};

// Minimal blocking HTTP/1.1 server: GET routes only, one request per connection,
// IPv4, served by a fixed pool of worker threads.
class HttpServer {
public:
    using Handler = std::function<HttpResponse(const HttpRequest&)>;
    using Decorator = std::function<void(const HttpRequest&, HttpResponse&)>;

    HttpServer() = default;
    ~HttpServer();

    // Register routes and the decorator before start().
    void get(const std::string& path, Handler handler);
    void decorate(Decorator decorator); // runs on every response, including errors

    // Fills `error` and returns false if the address or port can't be used.
    bool start(const std::string& address, int port, std::string& error);
    void stop(); // waits for requests in progress; safe to call twice

private:
    void acceptLoop();
    void workerLoop();
    void serve(std::intptr_t client);
    HttpResponse dispatch(const HttpRequest& request);

    std::map<std::string, Handler> routes_;
    Decorator decorator_;

    std::intptr_t listener_ = -1;
    std::thread acceptor_;
    std::vector<std::thread> workers_;

    std::mutex mutex_;
    std::condition_variable ready_;
    std::deque<std::intptr_t> pending_; // accepted connections waiting for a worker
    std::atomic<bool> running_{false};
};