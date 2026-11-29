#!/bin/sh
# Pull the latest main and rebuild the agent. The agent runs this on an update request;
# when it exits, systemd restarts the agent from the rebuilt binary.
# Everything is inside main() so the shell reads the whole script before git pull can rewrite it.
main() {
    set -eu
    agent_dir=$(cd "$(dirname "$0")/.." && pwd)
    echo "Updating from origin/main in $agent_dir"
    git -C "$agent_dir" pull --ff-only origin main
    cmake -S "$agent_dir" -B "$agent_dir/build"
    cmake --build "$agent_dir/build"
    echo "Update finished"
}
main "$@"
exit
