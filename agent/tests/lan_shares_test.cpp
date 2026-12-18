#include "lan/shares.hpp"
#include "lan/folders.hpp"
#include "lan/transfers.hpp"

#include <fstream>
#include <future>
#include <iostream>
#include <random>
#include <set>

namespace fs = std::filesystem;

namespace {

void write(const fs::path& path, const std::string& content) {
    std::ofstream stream(path, std::ios::binary);
    stream << content;
    if (!stream) throw std::runtime_error("Could not write the test input.");
}

std::string read(const fs::path& path) {
    std::ifstream stream(path, std::ios::binary);
    return {std::istreambuf_iterator<char>(stream), std::istreambuf_iterator<char>()};
}

struct TestDirectory {
    fs::path path = fs::temp_directory_path() / ("lan-shares-test-" + std::to_string(std::random_device{}()));
    TestDirectory() {
        if (!fs::create_directory(path)) throw std::runtime_error("Could not create a test folder.");
    }
    ~TestDirectory() {
        std::error_code error;
        fs::remove_all(path, error);
    }
};

} // namespace

void testFolders() {
    TestDirectory state, source, target;
    lan::Shares shares(state.path);
    auto saved = shares.add({{"name", "Project.v2"}, {"directory", source.path.u8string()}});
    const auto id = saved.at(0).at("id").get<std::string>();
    auto change = [&](bool enabled) {
        return shares.change({{"remove", lan::Json::array()}, {"add", lan::Json::array()},
            {"update", lan::Json::array({{{"id", id}, {"writable", enabled}}})}});
    };
    if (change(true)[0].at("id") != id || shares.resolve(id, "", true) != fs::canonical(source.path))
        throw std::runtime_error("Permission changes must keep the same share.");
    if (change(false) != saved) throw std::runtime_error("Could not revoke write access.");
    try {
        shares.resolve(id, "", true);
        throw std::runtime_error("The read-only share still allowed writes.");
    } catch (const lan::Failure& failure) {
        if (failure.status != 403) throw;
    }
    try {
        shares.change({{"remove", lan::Json::array({id})}, {"update", lan::Json::array()},
            {"add", lan::Json::array({{{"name", "bad"}, {"directory", "relative/path"}}})}});
        throw std::runtime_error("Accepted an invalid share change.");
    } catch (const lan::Failure&) {
        if (shares.list(true) != saved) throw std::runtime_error("Failed save removed an existing share.");
    }
    fs::create_directories(source.path / "nested" / "empty");
    const std::string data = std::string(140000, '\0') + "\n{}\nend";
    write(source.path / "nested" / "test.bin", data);
    write(source.path / "blank.txt", "");
    fs::create_directory(target.path / "Project.v2");
    lan::IncomingFile incoming(target.path);
    lan::FolderWriter writer(incoming.stagingPath());
    lan::streamFolder(shares, {{"sourceShare", id}, {"sourcePath", "."}}, [&](std::string_view chunk) {
        while (!chunk.empty()) {
            const auto part = chunk.substr(0, 7);
            writer.consume(part);
            chunk.remove_prefix(part.size());
        }
    });
    const auto name = incoming.publish(writer.finish());
    if (name != "Project.v2 (1)" || !fs::is_empty(target.path / "Project.v2")
            || !fs::is_directory(target.path / name / "nested" / "empty")
            || fs::file_size(target.path / name / "blank.txt") != 0
            || read(target.path / name / "nested" / "test.bin") != data
            || writer.bytes() != static_cast<long long>(data.size()))
        throw std::runtime_error("The copied folder did not match its source.");

    for (const auto* bad : {"{\"path\":\"../escape\"}\n", "{\"path\":\"/absolute\"}\n",
            "{\"path\":\"x\",\"size\":30}\npartial", "{\"path\":\"x\"}\n{\"path\":\"x\"}\n"}) {
        lan::IncomingFile attempt(target.path);
        lan::FolderWriter rejected(attempt.stagingPath());
        try {
            rejected.consume("{\"name\":\"test\"}\n");
            rejected.consume(bad);
            rejected.finish();
            throw std::runtime_error("Accepted an invalid or truncated tree.");
        } catch (const lan::Failure&) {}
    }
}

void testQueueClear() {
    TestDirectory state;
    const auto op = [](const std::string& path) {
        return lan::Json{
            {"kind", "copy"}, {"source", "dev-a"}, {"sourceShare", "s1"}, {"sourcePath", path},
            {"destination", "dev-b"}, {"destinationShare", "s2"}, {"destinationPath", ""},
        };
    };
    lan::saveJson(state.path / "queue.json", {
        {"paused", true},
        {"nextId", 6},
        {"jobs", lan::Json::array({
            {{"id", "1"}, {"name", "done-1.txt"}, {"source", "A"}, {"destination", "B"}, {"operation", op("done-1.txt")}, {"state", "completed"}, {"received", 10}, {"total", 10}, {"completedAt", 100}},
            {{"id", "2"}, {"name", "done-2.txt"}, {"source", "A"}, {"destination", "B"}, {"operation", op("done-2.txt")}, {"state", "completed"}, {"received", 20}, {"total", 20}, {"completedAt", 200}},
            {{"id", "3"}, {"name", "fail.txt"}, {"source", "A"}, {"destination", "B"}, {"operation", op("fail.txt")}, {"state", "failed"}, {"received", 0}, {"total", 30}, {"error", "Offline"}},
            {{"id", "4"}, {"name", "canceled.txt"}, {"source", "A"}, {"destination", "B"}, {"operation", op("canceled.txt")}, {"state", "canceled"}, {"received", 5}, {"total", 40}},
            {{"id", "5"}, {"name", "waiting.txt"}, {"source", "A"}, {"destination", "B"}, {"operation", op("waiting.txt")}, {"state", "queued"}, {"received", 0}, {"total", 50}},
        })},
    });

    lan::Queue queue(state.path, [](const std::string&, const lan::Json&, const std::string&) {
        return lan::Json::object();
    });

    try {
        queue.command({{"action", "clear"}, {"id", "5"}});
        throw std::runtime_error("Cleared a queued transfer.");
    } catch (const lan::Failure& failure) {
        if (failure.status != 409) throw;
    }

    auto afterSingle = queue.command({{"action", "clear"}, {"id", "1"}});
    if (afterSingle.at("jobs").size() != 4 || afterSingle.at("jobs")[0].at("id") != "2")
        throw std::runtime_error("Single clear did not remove only job 1.");

    auto afterCompleted = queue.command({{"action", "clear"}, {"scope", "completed"}});
    if (afterCompleted.at("jobs").size() != 3)
        throw std::runtime_error("Completed scope clear did not remove completed jobs.");

    auto afterUnsuccessful = queue.command({{"action", "clear"}, {"scope", "unsuccessful"}});
    if (afterUnsuccessful.at("jobs").size() != 1 || afterUnsuccessful.at("jobs")[0].at("id") != "5")
        throw std::runtime_error("Unsuccessful scope clear did not preserve only queued job 5.");

    queue.command({{"action", "cancel"}, {"id", "5"}});
    auto afterAll = queue.command({{"action", "clear"}});
    if (!afterAll.at("jobs").empty())
        throw std::runtime_error("Default clear all did not clear all finished jobs.");

    const auto persisted = lan::loadJson(state.path / "queue.json", {});
    if (persisted.at("nextId") != 6 || !persisted.at("jobs").empty())
        throw std::runtime_error("Queue state did not persist cleared jobs and nextId.");
}

void testIncomingHistory() {
    TestDirectory state, shareDir;
    lan::saveJson(state.path / "incoming.json", {
        {"nextId", 4},
        {"jobs", lan::Json::array({
            {{"id", "in-1"}, {"direction", "incoming"}, {"name", "a.txt"}, {"state", "completed"}, {"received", 1}, {"total", 1}, {"completedAt", 1}},
            {{"id", "in-2"}, {"direction", "incoming"}, {"name", "b.txt"}, {"state", "failed"}, {"received", 0}, {"total", 2}, {"error", "Offline"}},
            {{"id", "in-3"}, {"direction", "incoming"}, {"name", "c.txt"}, {"state", "active"}, {"received", 1}, {"total", 3}},
        })},
    });
    lan::Shares shares(shareDir.path);
    lan::Receiver receiver(shares, state.path);

    auto history = receiver.history();
    if (history.size() != 3 || history[2].at("state") != "failed")
        throw std::runtime_error("A receive interrupted by a restart must be reported as failed.");

    if (receiver.command({{"action", "clear"}, {"id", "7"}}))
        throw std::runtime_error("The receiver claimed an outgoing queue id.");
    try {
        receiver.command({{"action", "retry"}, {"id", "in-2"}});
        throw std::runtime_error("Retried an incoming transfer from the destination.");
    } catch (const lan::Failure& failure) {
        if (failure.status != 409) throw;
    }

    if (!receiver.command({{"action", "clear"}, {"id", "in-1"}}) || receiver.history().size() != 2)
        throw std::runtime_error("Could not clear one incoming record.");
    if (receiver.command({{"action", "clear"}, {"scope", "unsuccessful"}}) || !receiver.history().empty())
        throw std::runtime_error("Scope clear must clear incoming records and defer to the queue.");

    const auto persisted = lan::loadJson(state.path / "incoming.json", {});
    if (persisted.at("nextId") != 4 || !persisted.at("jobs").empty())
        throw std::runtime_error("Incoming history did not persist.");
}

void testPullIgnoreAndSync() {
    TestDirectory state, shareDir;
    lan::Shares shares(shareDir.path);
    const std::string devA = "11111111-1111-1111-1111-111111111111";
    const std::string devB = "22222222-2222-2222-2222-222222222222";
    const auto op = [&](const std::string& src, const std::string& dst, const std::string& path) {
        return lan::Json{
            {"kind", "copy"}, {"source", src}, {"sourceShare", "s1"}, {"sourcePath", path},
            {"destination", dst}, {"destinationShare", "s2"}, {"destinationPath", ""},
        };
    };

    lan::saveJson(state.path / "queue.json", {
        {"paused", true},
        {"nextId", 2},
        {"jobs", lan::Json::array({
            {{"id", "1"}, {"syncId", "sync-local-1"}, {"name", "pull.bin"}, {"folder", false},
             {"source", "Carson"}, {"destination", "Connor"},
             {"operation", op(devB, devA, "pull.bin")},
             {"state", "completed"}, {"received", 42}, {"total", 42}, {"completedAt", 1000}},
        })},
    });

    lan::Receiver receiver(shares, state.path, devA);
    receiver.ignore("local-pull-token");
    receiver.start("local-pull-token", {
        {"sourceUrl", "http://127.0.0.1:1"},
        {"operation", op(devB, devA, "pull.bin")},
    }, {{"name", "pull.bin"}, {"source", "Carson"}, {"destination", "Connor"}, {"total", 42}});
    if (!receiver.history().empty())
        throw std::runtime_error("Ignored local pull created a duplicate incoming record.");

    receiver.savePeerRecord({
        {"syncId", "sync-peer-1"},
        {"name", "shared.txt"},
        {"folder", false},
        {"source", "Connor"},
        {"destination", "Carson"},
        {"sourceLocation", {{"device", devA}, {"share", "s1"}, {"path", "shared.txt"}}},
        {"destinationLocation", {{"device", devB}, {"share", "s2"}, {"path", ""}}},
        {"state", "completed"},
        {"received", 10},
        {"total", 10},
        {"completedAt", 2000},
    });
    if (receiver.history().size() != 1 || receiver.history()[0].at("direction") != "outgoing"
            || receiver.history()[0].at("id") != "peer-1")
        throw std::runtime_error("Peer record was not saved as outgoing peer-1.");

    lan::Queue queue(state.path, [](const std::string&, const lan::Json&, const std::string&) {
        return lan::Json::object();
    }, devA);

    lan::Json syncedPayload;
    lan::HistorySync sync(state.path, [&](const std::string& endpoint, const lan::Json& body, const std::string&) {
        if (endpoint == "/lan/history/sync") {
            syncedPayload = body;
            return lan::Json{
                {"records", lan::Json::array({
                    {{"syncId", "sync-remote-only"}, {"name", "from-carson.txt"}, {"folder", false},
                     {"source", "Carson"}, {"destination", "Connor"},
                     {"sourceLocation", {{"device", devB}, {"share", "s2"}, {"path", "from-carson.txt"}}},
                     {"destinationLocation", {{"device", devA}, {"share", "s1"}, {"path", ""}}},
                     {"state", "completed"}, {"received", 5}, {"total", 5}, {"completedAt", 3000}},
                })},
                {"clearedSyncIds", lan::Json::array({"sync-peer-1"})},
            };
        }
        return lan::Json::object();
    }, queue, receiver);

    sync.syncNow();
    if (syncedPayload.at("records").size() != 2)
        throw std::runtime_error("HistorySync did not export both queue and peer records.");
    if (!receiver.history().empty())
        throw std::runtime_error("HistorySync did not apply clearedSyncIds to receiver.");
    if (sync.records().size() != 1 || sync.records()[0].at("syncId") != "sync-remote-only")
        throw std::runtime_error("HistorySync did not retain remote synced record.");
}

int main() {
    try {
        testFolders();
        testQueueClear();
        testIncomingHistory();
        testPullIgnoreAndSync();
        TestDirectory folder;
        write(folder.path / "notes.txt", "existing");
        const auto publish = [&](const std::string& data) {
            lan::IncomingFile incoming(folder.path);
            write(incoming.stagingPath(), data);
            return incoming.publish("notes.txt");
        };

        auto first = std::async(std::launch::async, publish, "first");
        auto second = std::async(std::launch::async, publish, "second");
        const auto firstName = first.get();
        const auto secondName = second.get();
        if (std::set{firstName, secondName} != std::set<std::string>{"notes (1).txt", "notes (2).txt"}
                || read(folder.path / "notes.txt") != "existing"
                || read(folder.path / firstName) != "first"
                || read(folder.path / secondName) != "second") {
            throw std::runtime_error("Concurrent copies did not preserve all three files.");
        }

        fs::path abandoned;
        {
            lan::IncomingFile incoming(folder.path);
            abandoned = incoming.stagingPath();
            write(abandoned, "partial");
        }
        if (fs::exists(abandoned.parent_path()))
            throw std::runtime_error("An unfinished copy left its staging folder.");
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
