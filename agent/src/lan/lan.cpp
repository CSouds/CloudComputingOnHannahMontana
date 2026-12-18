#include "lan.hpp"

#include "api/http.hpp"
#include "shares.hpp"
#include "folders.hpp"
#include "transfers.hpp"

#include <httplib.h>

#include <algorithm>
#include <atomic>
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <limits>
#include <regex>
#include <set>
#include <system_error>
#include <vector>

namespace fs = std::filesystem;

namespace lan {
namespace {

std::string setting(const char* name, const std::string& fallback) {
    const auto* value = std::getenv(name);
    return value && *value ? value : fallback;
}

int portSetting(const char* name, const char* fallback) {
    const auto value = setting(name, fallback);
    std::size_t parsed = 0;
    const int port = std::stoi(value, &parsed);
    if (parsed != value.size() || port < 1 || port > 65535) throw std::runtime_error("Invalid LAN port.");
    return port;
}

void reply(httplib::Response& response, const Json& data) {
    response.set_content(data.dump(-1, ' ', false, Json::error_handler_t::replace), "application/json");
}

std::string requestToken(const httplib::Request& request) {
    const auto bearer = request.get_header_value("Authorization");
    static const std::regex format("Bearer [A-Za-z0-9_-]{43}");
    if (!std::regex_match(bearer, format)) throw Failure(401, "A valid LAN grant is required.");
    return bearer.substr(7);
}

Json parseBody(const httplib::Request& request) {
    const auto data = Json::parse(request.body);
    if (!data.is_object()) throw Failure(400, "Expected a JSON request object.");
    return data;
}

fs::path stateDirectory(const fs::path& agentDir) {
    const auto path = agentDir / "lan-state";
    fs::create_directories(path);
    return path;
}

fs::path homeDirectory() {
#ifdef _WIN32
    const char* home = std::getenv("USERPROFILE");
#else
    const char* home = std::getenv("HOME");
#endif
    if (!home || !*home) throw Failure(500, "Could not find this device's home folder.");
    return fs::u8path(home);
}

// List the subfolders of one folder on this device so the UI can pick folders to share.
// Hidden folders and ones the agent cannot read are left out.
Json listFolders(const Json& request) {
    const auto requested = request.value("path", std::string());
    std::error_code error;
    const auto directory = fs::canonical(requested.empty() ? homeDirectory() : fs::u8path(requested), error);
    if (error || !directory.is_absolute() || !fs::is_directory(directory, error))
        throw Failure(404, "That folder no longer exists.");

    std::vector<std::pair<std::string, std::string>> folders;
    fs::directory_iterator entries(directory, fs::directory_options::skip_permission_denied, error);
    if (error) throw Failure(403, "The agent cannot read that folder.");
    for (const auto& entry : entries) {
        const auto name = entry.path().filename().u8string();
        std::error_code entryError;
        if (name.empty() || name[0] == '.' || !entry.is_directory(entryError) || entryError) continue;
        folders.emplace_back(name, entry.path().u8string());
    }
    std::sort(folders.begin(), folders.end());

    Json list = Json::array();
    for (const auto& [name, path] : folders) list.push_back({{"name", name}, {"path", path}});
    const auto parent = directory.parent_path();
    return {
        {"path", directory.u8string()},
        {"parent", parent == directory ? Json(nullptr) : Json(parent.u8string())},
        {"folders", list},
    };
}

bool matchesLegacyQueueJob(const Json& incoming, const Json& queueJobs) {
    const auto syncId = incoming.value("syncId", std::string());
    if (syncId.find(":in:") == std::string::npos) return false;
    if (!incoming.contains("sourceLocation") || !incoming.contains("destinationLocation")) return false;
    for (const auto& q : queueJobs) {
        if (q.at("state") != incoming.at("state")) continue;
        if (q.value("received", 0LL) != incoming.value("received", 0LL)) continue;
        if (q.at("sourceLocation") != incoming.at("sourceLocation")) continue;
        if (q.at("destinationLocation") != incoming.at("destinationLocation")) continue;
        const long long qTime = q.value("completedAt", 0LL);
        const long long inTime = incoming.value("completedAt", 0LL);
        if ((qTime == 0 && inTime == 0) || std::llabs(qTime - inTime) <= 5000) return true;
    }
    return false;
}

} // namespace

class Service::State {
public:
    State(fs::path agentDir, std::string backend, std::string token, std::string id)
        : backendUrl(std::move(backend)), deviceToken(std::move(token)), deviceId(std::move(id)),
          host(setting("FILETRANSFER_LAN_HOST", "")), peerPort(portSetting("FILETRANSFER_LAN_PORT", "9000")),
          localPort(portSetting("FILETRANSFER_LOCAL_PORT", "9001")),
          origin(setting("FILETRANSFER_UI_ORIGIN", "http://localhost:3000")),
          directory(stateDirectory(agentDir)), shares(directory),
          receiver(shares, directory, deviceId, [this] {
              if (!shuttingDown) historySync.trigger();
          }),
          queue(directory, [this](const std::string& url, const Json& body, const std::string& bearer) {
              return send(url, body, bearer);
          }, deviceId, [this](const std::string& token) {
              receiver.ignore(token);
          }, [this] {
              if (!shuttingDown) historySync.trigger();
          }),
          historySync(directory, [this](const std::string& url, const Json& body, const std::string& bearer) {
              return send(url, body, bearer);
          }, queue, receiver) {
        // Drop pre-fix duplicate incoming records that already correspond to a local pull in queue.json.
        const auto qJobs = queue.snapshot().at("jobs");
        std::set<std::string> legacyDuplicateSyncIds;
        for (const auto& inc : receiver.history()) {
            if (matchesLegacyQueueJob(inc, qJobs) && inc.contains("syncId") && inc.at("syncId").is_string()) {
                legacyDuplicateSyncIds.insert(inc.at("syncId").get<std::string>());
            }
        }
        receiver.applyClearedSyncIds(legacyDuplicateSyncIds);

        static const std::regex address("[0-9]{1,3}(\\.[0-9]{1,3}){3}");
        if (!std::regex_match(host, address)) throw std::runtime_error("Set FILETRANSFER_LAN_HOST to this device's LAN IPv4 address.");

        configure();
        if (!peer.bind_to_port(host, peerPort) || !local.bind_to_port("127.0.0.1", localPort)) {
            throw std::runtime_error("Could not bind the LAN agent. Check its address and ports.");
        }
        try {
            peerThread = std::thread([this] { peer.listen_after_bind(); });
            while (!peer.is_running()) std::this_thread::yield();
            localThread = std::thread([this] { local.listen_after_bind(); });
            while (!local.is_running()) std::this_thread::yield();
        } catch (...) {
            stop();
            throw;
        }
        std::cout << "LAN peer API listening on " << host << ':' << peerPort
                  << ", local API on 127.0.0.1:" << localPort << '\n';
    }

    ~State() {
        shuttingDown = true;
        stop();
    }

    void announce() {
        send("/lan/announce", {{"host", host}, {"port", peerPort}}, "");
        queue.enable();
        historySync.trigger();
    }

private:
    void stop() {
        local.stop();
        peer.stop();
        if (localThread.joinable()) localThread.join();
        if (peerThread.joinable()) peerThread.join();
    }

    Json send(const std::string& endpoint, const Json& body, const std::string& bearer) {
        const bool backend = endpoint.front() == '/';
        const auto result = api::postJson(backend ? backendUrl + endpoint : endpoint,
            body.dump(), backend ? deviceToken : bearer, true);
        const auto data = result.body.empty() ? Json::object() : Json::parse(result.body, nullptr, false);
        if (result.status < 200 || result.status >= 300) {
            std::string reason;
            if (data.is_object()) reason = data.value("error", data.value("detail", ""));
            if (reason.empty()) {
                reason = result.status == 503 ? "A peer is offline or LAN sharing is disabled."
                    : "LAN request failed (HTTP " + std::to_string(result.status) + ").";
            }
            throw Failure(static_cast<int>(result.status), reason);
        }
        if (data.is_discarded()) throw Failure(502, "The LAN service returned an invalid response.");
        return data;
    }

    // Outgoing queue jobs plus incoming transfers and group-synced history without duplicates.
    Json withIncoming(Json view) {
        std::set<std::string> seenSyncIds;
        for (auto& job : view.at("jobs")) {
            job["direction"] = "outgoing";
            if (job.contains("syncId") && job.at("syncId").is_string()) {
                seenSyncIds.insert(job.at("syncId").get<std::string>());
            }
        }
        for (auto& job : receiver.history()) {
            const auto sid = job.value("syncId", std::string());
            if (!sid.empty() && !seenSyncIds.insert(sid).second) continue;
            view["jobs"].push_back(std::move(job));
        }
        for (auto& rec : historySync.records()) {
            const auto sid = rec.value("syncId", std::string());
            if (sid.empty() || !seenSyncIds.insert(sid).second) continue;
            rec["id"] = "sync-" + sid;
            rec["synced"] = true;
            rec["direction"] = "outgoing";
            view["jobs"].push_back(std::move(rec));
        }
        return view;
    }

    // Older controllers send an empty body; anything unparsable just loses the display labels.
    static Json copyDetails(const httplib::Request& request) {
        if (request.body.empty()) return Json::object();
        const auto data = Json::parse(request.body, nullptr, false);
        return data.is_object() ? data : Json::object();
    }

    Json proxyFileOperation(const Json& input, const std::string& kind) {
        const auto grant = send("/lan/grants", {{"kind", kind}, {"source", input.at("device")},
            {"sourceShare", input.at("share")}, {"sourcePath", input.at("path")}}, "");
        return send(grant.at("sourceUrl").get<std::string>() + "/peer/" + kind,
            Json::object(), grant.at("token"));
    }

    Json verify(const std::string& token, const std::string& kind, const std::string& role) {
        const auto grant = send("/lan/verify", {{"token", token}}, "");
        const auto& operation = grant.at("operation");
        if (operation.at("kind") != kind || operation.at(role) != deviceId)
            throw Failure(403, "This LAN grant does not allow the requested operation.");
        return grant;
    }

    void localAccess(const httplib::Request& request, httplib::Response& response) const {
        const auto hostHeader = request.get_header_value("Host");
        if (hostHeader != "127.0.0.1:" + std::to_string(localPort)) {
            throw Failure(403, "Use the loopback address for the local agent.");
        }
        const auto requestingOrigin = request.get_header_value("Origin");
        if (!requestingOrigin.empty() && requestingOrigin != origin &&
                !(origin == "http://localhost:3000" && requestingOrigin == "http://127.0.0.1:3000")) {
            throw Failure(403, "This browser origin is not authorized.");
        }
        if (!requestingOrigin.empty()) {
            response.set_header("Access-Control-Allow-Origin", requestingOrigin);
            response.set_header("Vary", "Origin");
        }
        if (request.method != "OPTIONS" && request.get_header_value("X-Cross-Device") != "1")
            throw Failure(403, "A local agent request header is required.");
    }

    template<class Handler>
    void route(httplib::Server& server, const std::string& path, Handler handler, bool get = false) {
        auto wrapped = [this, handler, isLocal = &server == &local](
                const httplib::Request& request, httplib::Response& response) {
            try {
                if (isLocal) localAccess(request, response);
                handler(request, response);
            } catch (const Failure& error) {
                response.status = error.status;
                reply(response, {{"error", error.what()}});
            } catch (const Json::exception&) {
                response.status = 400;
                reply(response, {{"error", "Invalid LAN request."}});
            } catch (const std::exception& error) {
                std::cerr << "LAN API: " << error.what() << '\n';
                response.status = 500;
                reply(response, {{"error", "LAN request failed. Check the agent log."}});
            }
        };
        if (get) server.Get(path, wrapped);
        else server.Post(path, wrapped);
    }

    void configure() {
        for (auto* server : {&local, &peer}) {
            server->set_payload_max_length(16384);
            server->set_read_timeout(5, 0);
            server->set_write_timeout(30, 0);
        }
        local.Options(R"(/local/.*)", [this](const auto& request, auto& response) {
            try {
                localAccess(request, response);
                response.set_header("Access-Control-Allow-Methods", "POST, OPTIONS");
                response.set_header("Access-Control-Allow-Headers", "Content-Type, X-Cross-Device");
                response.status = 204;
            } catch (const Failure& error) {
                response.status = error.status;
            }
        });

        route(local, "/local/shares", [this](const auto&, auto& out) { reply(out, shares.list(true)); });
        route(local, "/local/shares/change", [this](const auto& req, auto& out) {
            reply(out, shares.change(parseBody(req)));
        });
        route(local, "/local/share", [this](const auto& req, auto& out) {
            reply(out, shares.add(parseBody(req)));
        });
        route(local, "/local/unshare", [this](const auto& req, auto& out) {
            reply(out, shares.remove(parseBody(req)));
        });
        route(local, "/local/folders", [](const auto& req, auto& out) { reply(out, listFolders(parseBody(req))); });
        route(local, "/local/browse", [this](const auto& req, auto& out) {
            reply(out, proxyFileOperation(parseBody(req), "browse"));
        });
        route(local, "/local/mkdir", [this](const auto& req, auto& out) {
            reply(out, proxyFileOperation(parseBody(req), "mkdir"));
        });
        route(local, "/local/queue", [this](const auto&, auto& out) { reply(out, withIncoming(queue.snapshot())); });
        route(local, "/local/enqueue", [this](const auto& req, auto& out) {
            reply(out, withIncoming(queue.enqueue(parseBody(req))));
        });
        route(local, "/local/command", [this](const auto& req, auto& out) {
            const Json body = parseBody(req);
            const auto action = body.at("action").get<std::string>();
            if (action == "clear") {
                if (body.contains("id")) {
                    const auto id = body.at("id").get<std::string>();
                    if (id.rfind("sync-", 0) == 0) {
                        historySync.recordClear({id.substr(5)});
                        reply(out, withIncoming(queue.snapshot()));
                    } else if (id.rfind("in-", 0) == 0 || id.rfind("peer-", 0) == 0) {
                        const auto ids = receiver.collectSyncIdsForClear(body);
                        receiver.command(body);
                        historySync.recordClear(ids);
                        reply(out, withIncoming(queue.snapshot()));
                    } else {
                        const auto ids = queue.collectSyncIdsForClear(body);
                        auto snap = queue.command(body);
                        historySync.recordClear(ids);
                        reply(out, withIncoming(std::move(snap)));
                    }
                    return;
                }
                const auto scope = body.value("scope", std::string("all"));
                if (scope != "all" && scope != "completed" && scope != "unsuccessful")
                    throw Failure(400, "Invalid clear scope.");
                auto ids = queue.collectSyncIdsForClear(body);
                const auto recIds = receiver.collectSyncIdsForClear(body);
                ids.insert(ids.end(), recIds.begin(), recIds.end());
                for (const auto& rec : historySync.records()) {
                    if (!rec.contains("syncId") || !rec.at("syncId").is_string()) continue;
                    const auto& st = rec.at("state");
                    if (scope == "all" || (scope == "completed" && st == "completed")
                            || (scope == "unsuccessful" && (st == "failed" || st == "canceled"))) {
                        ids.push_back(rec.at("syncId").get<std::string>());
                    }
                }
                receiver.command(body);
                auto snap = queue.command(body);
                historySync.recordClear(ids, scope);
                reply(out, withIncoming(std::move(snap)));
                return;
            }
            if (body.contains("id") && body.at("id").is_string()
                    && body.at("id").get_ref<const std::string&>().rfind("sync-", 0) == 0) {
                throw Failure(409, "That action is unavailable for this transfer.");
            }
            // Incoming/peer ids belong to the receiver.
            reply(out, withIncoming(receiver.command(body) ? queue.snapshot() : queue.command(body)));
        });

        route(peer, "/peer/browse", [this](const auto& req, auto& out) {
            const auto grant = verify(requestToken(req), "browse", "source");
            reply(out, shares.browse(grant.at("operation")));
        });
        route(peer, "/peer/mkdir", [this](const auto& req, auto& out) {
            const auto grant = verify(requestToken(req), "mkdir", "source");
            const auto& op = grant.at("operation");
            const auto path = shares.resolve(op.at("sourceShare"), op.at("sourcePath"), true);
            if (!fs::create_directory(path)) throw Failure(409, "That folder already exists.");
            reply(out, Json::object());
        });
        route(peer, "/peer/copy", [this](const auto& req, auto& out) {
            const auto token = requestToken(req);
            reply(out, receiver.start(token, verify(token, "copy", "destination"), copyDetails(req)));
        });
        route(peer, "/peer/copy-folder", [this](const auto& req, auto& out) {
            const auto token = requestToken(req);
            auto grant = verify(token, "copy", "destination");
            grant["folder"] = true;
            reply(out, receiver.start(token, grant, copyDetails(req)));
        });
        route(peer, "/peer/record", [this](const auto& req, auto& out) {
            const auto token = requestToken(req);
            const Json body = parseBody(req);
            if (body.value("register", false)) {
                const auto grant = verify(token, "copy", "source");
                receiver.authorizeSourceRecord(token, body.at("syncId").get<std::string>(), grant.at("operation"));
                reply(out, {{"accepted", true}});
                return;
            }
            const auto syncId = body.at("syncId").get<std::string>();
            Json operation;
            if (!receiver.hasAuthorizedSourceRecord(token, syncId, operation)) {
                operation = verify(token, "copy", "source").at("operation");
            }
            const auto stateName = body.at("state").get<std::string>();
            if (stateName != "completed" && stateName != "failed" && stateName != "canceled")
                throw Failure(400, "Invalid transfer state.");
            Json record = body;
            record["sourceLocation"] = {{"device", operation.at("source")},
                {"share", operation.at("sourceShare")}, {"path", operation.at("sourcePath")}};
            record["destinationLocation"] = {{"device", operation.at("destination")},
                {"share", operation.at("destinationShare")}, {"path", operation.at("destinationPath")}};
            receiver.savePeerRecord(record);
            reply(out, {{"accepted", true}});
        });
        route(peer, "/peer/folder", [this](const auto& req, auto& out) {
            const auto grant = verify(requestToken(req), "copy", "source");
            out.set_chunked_content_provider("application/octet-stream",
                [this, op = grant.at("operation")](std::size_t, httplib::DataSink& sink) {
                    try {
                        streamFolder(shares, op, [&](std::string_view data) {
                            if (!sink.write(data.data(), data.size())) throw Failure(500, "Folder stream closed.");
                        });
                        sink.done();
                        return true;
                    } catch (const std::exception& error) {
                        std::cerr << "Folder transfer: " << error.what() << '\n';
                        return false;
                    }
                });
        }, true);
        route(peer, "/peer/status", [this](const auto& req, auto& out) {
            reply(out, receiver.status(requestToken(req), false));
        });
        route(peer, "/peer/cancel", [this](const auto& req, auto& out) {
            reply(out, receiver.status(requestToken(req), true));
        });
        route(peer, "/peer/read", [this](const auto& req, auto& out) { readFile(req, out); }, true);
    }

    void readFile(const httplib::Request& request, httplib::Response& response) {
        const auto grant = verify(requestToken(request), "copy", "source");
        const auto& operation = grant.at("operation");
        const auto path = shares.resolve(operation.at("sourceShare"), operation.at("sourcePath"), false);
        if (!fs::is_regular_file(path)) throw Failure(404, "Source file not found.");
        const auto length = fs::file_size(path);
        const auto lastWrite = fs::last_write_time(path);
        if (length > std::numeric_limits<std::size_t>::max()) throw Failure(413, "File is too large.");
        auto input = std::make_shared<std::ifstream>(path, std::ios::binary);
        if (!*input) throw Failure(403, "Could not read the source file.");
        response.set_content_provider(static_cast<std::size_t>(length), "application/octet-stream",
            [input, path, length, lastWrite](std::size_t offset, std::size_t remaining, httplib::DataSink& sink) {
                char buffer[64 * 1024];
                const auto amount = std::min(remaining, sizeof(buffer));
                input->seekg(static_cast<std::streamoff>(offset));
                input->read(buffer, static_cast<std::streamsize>(amount));
                if (static_cast<std::size_t>(input->gcount()) != amount) return false;
                if (amount == remaining) {
                    std::error_code error;
                    if (fs::last_write_time(path, error) != lastWrite || error
                            || fs::file_size(path, error) != length || error) return false;
                }
                return sink.write(buffer, amount);
            });
    }

    const std::string backendUrl;
    const std::string deviceToken;
    const std::string deviceId;
    const std::string host;
    const int peerPort;
    const int localPort;
    const std::string origin;
    const fs::path directory;
    std::atomic<bool> shuttingDown{false};
    Shares shares;
    Receiver receiver;
    Queue queue;
    HistorySync historySync;
    httplib::Server local;
    httplib::Server peer;
    std::thread localThread;
    std::thread peerThread;
};

Service::Service(fs::path agentDir, std::string backendUrl, std::string deviceToken, std::string deviceId)
    : state(std::make_unique<State>(std::move(agentDir), std::move(backendUrl),
        std::move(deviceToken), std::move(deviceId))) {}

Service::~Service() = default;

void Service::announce() {
    state->announce();
}

} // namespace lan
