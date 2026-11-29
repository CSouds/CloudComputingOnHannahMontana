#!/bin/sh
# Pull the latest main, rebuild the agent, and start it again. The agent runs this on an
# update request, so the agent keeps running whether it was started by hand or by systemd.
# The braces make the shell read the whole script before git pull can rewrite this file.
{
    main() {
        set -eu
        echo "Updating from origin/main in $agent_dir"
        git -C "$agent_dir" pull --ff-only origin main
        cmake -S "$agent_dir" -B "$agent_dir/build"
        cmake --build "$agent_dir/build"
        echo "Update finished"
    }

    agent_dir=$(cd "$(dirname "$0")/.." && pwd)
    # A failed pull or build leaves the old binary in place, so restart that one instead of stopping.
    ( main ) || echo "Update failed; restarting the current version"
    exec "$agent_dir/build/FileTransfer" run
}
