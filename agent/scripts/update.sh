#!/bin/sh
# Pull the latest main, rebuild the agent, and start it again. The agent runs this on an
# update request, so the agent keeps running whether it was started by hand or at boot.
# The braces make the shell read the whole script before git pull can rewrite this file.
{
    agent_dir=$(cd "$(dirname "$0")/.." && pwd)
    echo "Updating from origin/main in $agent_dir"

    # Chain with && so any failed step stops the update (set -e does not apply inside ||/if).
    if git -C "$agent_dir" pull --ff-only origin main &&
        cmake -S "$agent_dir" -B "$agent_dir/build" &&
        cmake --build "$agent_dir/build"; then
        echo "Update finished"
    else
        # A failed pull or build leaves the old binary in place, so restart that one instead of stopping.
        echo "Update failed; restarting the current version"
    fi
    exec "$agent_dir/build/FileTransfer" run
}
