#pragma once

#include <filesystem>
#include <memory>
#include <string>

namespace lan {

class Service {
public:
    Service(std::filesystem::path agentDir, std::string backendUrl, std::string deviceToken,
            std::string deviceId);
    ~Service();

    Service(const Service&) = delete;
    Service& operator=(const Service&) = delete;

    void announce();

private:
    class State;
    std::unique_ptr<State> state;
};

}
