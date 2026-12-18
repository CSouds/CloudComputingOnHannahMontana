#include "http_server.hpp"

#include <algorithm>
#include <cctype>
#include <sstream>

#ifdef _WIN32
#include <winsock2.h>
#include <ws2tcpip.h>
using Socket = SOCKET;
const Socket invalidSocket = INVALID_SOCKET;
int closeSocket(Socket s) { return ::closesocket(s); }
#else
#include <arpa/inet.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <sys/select.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>
using Socket = int;
const Socket invalidSocket = -1;
int closeSocket(Socket s) { return ::close(s); }
#endif

namespace {

constexpr std::size_t maxHeadBytes = 8192;
constexpr std::size_t workerCount = 8;
constexpr std::size_t maxPending = 16;
constexpr int ioTimeoutSeconds = 5;

#ifdef MSG_NOSIGNAL
constexpr int sendFlags = MSG_NOSIGNAL; // a closed client must not kill the agent with SIGPIPE
#else
constexpr int sendFlags = 0;
#endif

#ifdef _WIN32
struct WinsockSession {
    WinsockSession() { WSADATA data; WSAStartup(MAKEWORD(2, 2), &data); }
    ~WinsockSession() { WSACleanup(); }
};
#endif

std::string lowercase(std::string text) {
    std::transform(text.begin(), text.end(), text.begin(), [](unsigned char c) { return std::tolower(c); });
    return text;
}

const char* reasonPhrase(int status) {
    switch (status) {
        case 200: return "OK";
        case 204: return "No Content";
        case 400: return "Bad Request";
        case 404: return "Not Found";
        case 405: return "Method Not Allowed";
        case 503: return "Service Unavailable";
        default: return "Internal Server Error";
    }
}

void configureClient(Socket client) {
#ifdef _WIN32
    const DWORD timeout = ioTimeoutSeconds * 1000;
    ::setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&timeout), sizeof timeout);
    ::setsockopt(client, SOL_SOCKET, SO_SNDTIMEO, reinterpret_cast<const char*>(&timeout), sizeof timeout);
#else
    const timeval timeout{ioTimeoutSeconds, 0};
    ::setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, &timeout, sizeof timeout);
    ::setsockopt(client, SOL_SOCKET, SO_SNDTIMEO, &timeout, sizeof timeout);
#endif
#ifdef SO_NOSIGPIPE
    const int on = 1;
    ::setsockopt(client, SOL_SOCKET, SO_NOSIGPIPE, &on, sizeof on); // macOS has no MSG_NOSIGNAL
#endif
}

// Read until the blank line that ends the request headers. Request bodies are not supported.
bool readHead(Socket client, std::string& head) {
    char buffer[1024];
    while (head.find("\r\n\r\n") == std::string::npos) {
        if (head.size() > maxHeadBytes) return false;
        const auto received = ::recv(client, buffer, static_cast<int>(sizeof buffer), 0);
        if (received <= 0) return false;
        head.append(buffer, static_cast<std::size_t>(received));
    }
    return true;
}

bool parseRequest(const std::string& head, HttpRequest& request) {
    std::istringstream lines(head);
    std::string line;
    std::getline(lines, line);
    std::istringstream requestLine(line);
    std::string target, version;
    if (!(requestLine >> request.method >> target >> version) || version.rfind("HTTP/1.", 0) != 0) return false;
    request.path = target.substr(0, target.find('?'));

    while (std::getline(lines, line) && line != "\r" && !line.empty()) {
        const auto colon = line.find(':');
        if (colon == std::string::npos) return false;
        std::string value = line.substr(colon + 1);
        const auto first = value.find_first_not_of(" \t");
        const auto last = value.find_last_not_of(" \t\r");
        request.headers[lowercase(line.substr(0, colon))] =
            first == std::string::npos ? "" : value.substr(first, last - first + 1);
    }
    return true;
}

void sendAll(Socket client, const std::string& data) {
    std::size_t sent = 0;
    while (sent < data.size()) {
        const auto n = ::send(client, data.data() + sent, static_cast<int>(data.size() - sent), sendFlags);
        if (n <= 0) return;
        sent = static_cast<std::size_t>(n);
    }
}

std::string serialize(const HttpResponse& response) {
    std::ostringstream out;
    out << "HTTP/1.1 " << response.status << ' ' << reasonPhrase(response.status) << "\r\n"
        << "Content-Type: " << response.contentType << "\r\n"
        << "Content-Length: " << response.body.size() << "\r\n"
        << "Connection: close\r\n";
    for (const auto& header : response.headers) out << header.first << ": " << header.second << "\r\n";
    out << "\r\n" << response.body;
    return out.str();
}

} // namespace

std::string HttpRequest::header(const std::string& lowercaseName) const {
    const auto found = headers.find(lowercaseName);
    return found == headers.end() ? std::string() : found->second;
}

HttpServer::~HttpServer() { stop(); }

void HttpServer::get(const std::string& path, Handler handler) { routes_[path] = std::move(handler); }

void HttpServer::decorate(Decorator decorator) { decorator_ = std::move(decorator); }

bool HttpServer::start(const std::string& address, int port, std::string& error) {
    if (running_) return true;
#ifdef _WIN32
    static const WinsockSession winsock;
#endif

    sockaddr_in local{};
    local.sin_family = AF_INET;
    local.sin_port = htons(static_cast<std::uint16_t>(port));
    if (::inet_pton(AF_INET, address.c_str(), &local.sin_addr) != 1) {
        error = "\"" + address + "\" is not an IPv4 address";
        return false;
    }

    const Socket listener = ::socket(AF_INET, SOCK_STREAM, 0);
    if (listener == invalidSocket) {
        error = "could not create a socket";
        return false;
    }
    const int on = 1;
#ifdef _WIN32
    // SO_REUSEADDR on Windows would let another program share the port.
    ::setsockopt(listener, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, reinterpret_cast<const char*>(&on), sizeof on);
#else
    ::setsockopt(listener, SOL_SOCKET, SO_REUSEADDR, &on, sizeof on);
    ::fcntl(listener, F_SETFD, FD_CLOEXEC); // an exec'd update script must not inherit the port
#endif
    if (::bind(listener, reinterpret_cast<const sockaddr*>(&local), sizeof local) != 0 || ::listen(listener, 16) != 0) {
        closeSocket(listener);
        error = "port " + std::to_string(port) + " is unavailable";
        return false;
    }

    listener_ = static_cast<std::intptr_t>(listener);
    running_ = true;
    acceptor_ = std::thread([this] { acceptLoop(); });
    for (std::size_t i = 0; i < workerCount; ++i) workers_.emplace_back([this] { workerLoop(); });
    return true;
}

void HttpServer::stop() {
    {
        std::lock_guard<std::mutex> lock(mutex_);
        if (!running_) return;
        running_ = false;
    }
    ready_.notify_all();
    if (acceptor_.joinable()) acceptor_.join();
    for (auto& worker : workers_) worker.join();
    workers_.clear();

    closeSocket(static_cast<Socket>(listener_));
    listener_ = -1;
    for (const auto client : pending_) closeSocket(static_cast<Socket>(client));
    pending_.clear();
}

void HttpServer::acceptLoop() {
    const Socket listener = static_cast<Socket>(listener_);
    while (running_) {
        // Poll with a timeout rather than blocking in accept(), because closing a socket
        // from another thread does not reliably wake accept() on every OS.
        fd_set readable;
        FD_ZERO(&readable);
        FD_SET(listener, &readable);
        timeval timeout{0, 200000};
        if (::select(static_cast<int>(listener) + 1, &readable, nullptr, nullptr, &timeout) <= 0) continue;

        const Socket client = ::accept(listener, nullptr, nullptr);
        if (client == invalidSocket) continue;
        {
            std::lock_guard<std::mutex> lock(mutex_);
            if (pending_.size() < maxPending) {
                pending_.push_back(static_cast<std::intptr_t>(client));
                ready_.notify_one();
                continue;
            }
        }
        // Overloaded: say so instead of leaving the client hanging.
        configureClient(client);
        HttpResponse busy;
        busy.status = 503;
        busy.body = "Busy\n";
        sendAll(client, serialize(busy));
        closeSocket(client);
    }
}

void HttpServer::workerLoop() {
    for (;;) {
        std::intptr_t client;
        {
            std::unique_lock<std::mutex> lock(mutex_);
            ready_.wait(lock, [this] { return !running_ || !pending_.empty(); });
            if (!running_) return;
            client = pending_.front();
            pending_.pop_front();
        }
        serve(client);
        closeSocket(static_cast<Socket>(client));
    }
}

void HttpServer::serve(std::intptr_t handle) {
    const Socket client = static_cast<Socket>(handle);
    configureClient(client);

    std::string head;
    HttpRequest request;
    HttpResponse response;
    if (readHead(client, head) && parseRequest(head, request)) {
        response = dispatch(request);
    } else if (head.empty()) {
        return; // the client connected and sent nothing, or the read timed out
    } else {
        response.status = 400;
        response.body = "Bad request\n";
    }
    sendAll(client, serialize(response));
}

HttpResponse HttpServer::dispatch(const HttpRequest& request) {
    HttpResponse response;
    const auto route = routes_.find(request.path);
    if (route == routes_.end()) {
        response.status = 404;
        response.body = "Not found\n";
    } else if (request.method == "OPTIONS") {
        response.status = 204;
    } else if (request.method != "GET") {
        response.status = 405;
        response.body = "Method not allowed\n";
        response.headers.push_back({"Allow", "GET, OPTIONS"});
    } else {
        try {
            response = route->second(request);
        } catch (...) {
            response = HttpResponse{};
            response.status = 500;
            response.body = "Internal error\n";
        }
    }
    if (decorator_) decorator_(request, response);
    return response;
}