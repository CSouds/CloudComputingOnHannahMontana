#!/bin/sh
# Start the agent at every boot, and again if it ever crashes, using a systemd service.
# Run once after building and registering: agent/scripts/install-service.sh
set -eu
agent_dir=$(cd "$(dirname "$0")/.." && pwd)
binary="$agent_dir/build/FileTransfer"

if [ ! -x "$binary" ]; then
    echo "Build the agent first: $binary not found." >&2
    exit 1
fi
if [ ! -f "$agent_dir/registration.json" ]; then
    echo "Register this device first: $agent_dir/registration.json not found." >&2
    exit 1
fi

# Run as the current user, who owns the clone that updates pull into.
sudo tee /etc/systemd/system/filetransfer-agent.service >/dev/null <<UNIT
[Unit]
Description=FileTransfer agent
After=network-online.target
Wants=network-online.target

[Service]
User=$(id -un)
ExecStart=$binary run
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT

sudo systemctl daemon-reload
sudo systemctl enable --now filetransfer-agent
echo "Installed. The agent starts at boot; follow it with: sudo journalctl -u filetransfer-agent -f"
