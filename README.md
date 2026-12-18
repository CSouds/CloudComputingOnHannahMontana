# CloudComputingOnHannahMontana

A cloud computing class project for transferring files between devices on the same network.

Devices register with a shared backend, check in so the UI can show which are online,
and can be updated from the UI's Devices tab. Enrolled devices can also share
folders and copy files directly between agents.

## Why a backend?

The Spring Boot backend registers devices, assigns them to groups, validates
invitations, and tracks which devices are online. PostgreSQL saves those records across
restarts. Each device receives an ID and token for authentication. File transfers will be
**peer to peer, directly between C++ agents**; file contents will not pass through the
Spring Boot backend.

## How the pieces fit

One computer, the **host**, runs the backend and the UI in Docker. Every device, including
the host if you like, runs the C++ agent. Agents reach the backend at the host's LAN IP
address, so all devices must be on the same network.

```
Device (agent) ──heartbeat every 10s──▶ Host: backend :8080 ◀── UI :3000 (browser on host)
```

## Requirements

- **Host:** Docker with Docker Compose. Java runs inside Docker.
- **Each device:** a C++17 compiler, CMake 3.16+, Make, Git, and libcurl 7.85+ headers.
  On Ubuntu/Debian: `sudo apt install -y build-essential cmake git libcurl4-openssl-dev`.
  On Fedora: `sudo dnf install -y gcc-c++ make cmake git libcurl-devel`.
  On macOS, install Xcode Command Line Tools and `brew install cmake`.

The first builds need internet access to download dependencies. Ubuntu 22.04 ships
libcurl 7.81, which is too old; use 24.04 or Debian 12 or newer.

## 1. Start the backend (host)

From the project root:

```sh
cd backend
BACKEND_BIND=0.0.0.0 docker compose up -d
```

This starts Spring Boot and PostgreSQL. `BACKEND_BIND=0.0.0.0` lets other devices on your
network reach the API; without it, the backend only accepts connections from the host
itself. Pass it every time you run `docker compose up`. Because the API uses plain HTTP and
development passwords, only do this on a network you trust.

Find the host's LAN IP address (on macOS, `ipconfig getifaddr en0`; on Linux,
`hostname -I`). From another device, `curl http://HOST_IP:8080/health` should return
`{"status":"ok"}`. The IP can change; reserve it in your router's settings to keep it fixed.

From `backend/`, use `docker compose stop` to stop both services; stopping keeps your data.
After Java changes, add `--build`: `BACKEND_BIND=0.0.0.0 docker compose up -d --build`.

## 2. Create a group and an invitation (host)

Create a group once:

```sh
docker compose exec backend java -jar /app/backend.jar admin create-group --name="My devices"
```

Keep the printed group ID; every device joins this group. If you've lost it, read
`groupId` from any registered device's `agent/registration.json`.

For each device you register, create an invitation:

```sh
docker compose exec backend java -jar /app/backend.jar admin create-invitation --group-id="GROUP_ID"
```

Copy the invitation token. It is shown only once, works once, and expires after 10
minutes (add `--expires-in-minutes=30` for longer). To paste it on another machine, SSH
into that machine from the host, or send it to yourself.

## 3. Register a device (each device)

Clone the repository on the device, then build the agent:

```sh
git clone https://github.com/CSouds/CloudComputingOnHannahMontana.git
cd CloudComputingOnHannahMontana/agent
mkdir -p build && cd build
cmake .. && make
```

Register it, using the host's IP address (`localhost` on the host itself):

```sh
./FileTransfer register http://HOST_IP:8080 "My laptop" --type laptop
```

Paste the invitation token when prompted. `--type` is optional and accepts `laptop`,
`desktop`, or `server`; the UI uses it to pick the device's artwork, and it can't be
changed later.

On success, the agent saves the backend URL, device ID, group ID, and token in
`agent/registration.json`. This file is ignored by Git. An existing file prevents
registering again accidentally; delete it and use a new invitation to re-register.

## 4. Run the agent (each device)

From `agent/build`:

```sh
./FileTransfer run
```

It prints `Agent <commit> reporting to <backend URL>` and checks in every 10 seconds, so
the UI shows the device as online with its version. It stops when its terminal closes; to
keep it running in the background, use `nohup ./FileTransfer run > agent.log 2>&1 &`.
Start it again after each reboot.

While running, the agent also serves a local API on `127.0.0.1:8787`, reachable only from
that device. Check it with `curl http://127.0.0.1:8787/status`, which returns the device's
CPU, memory, disk, and uptime readings. Set `FILETRANSFER_PORT` to change the port, or
`FILETRANSFER_UI_ORIGINS` (comma-separated) to allow UIs other than `http://localhost:3000`
and `http://localhost:5173`. The first build downloads cpp-httplib, so it needs internet access.

Devices registered before the backend URL was saved need
`"backendUrl": "http://HOST_IP:8080"` added to `agent/registration.json`.

## 5. Start the UI (host)

The UI acts as one registered device, so register the host first (step 3), then:

```sh
cd ui
cp .env.example .env.local
```

Set `VITE_DEVICE_TOKEN` in `.env.local` to the `deviceToken` from the host's
`agent/registration.json`, then run `docker compose up -d --build`. Open
`http://localhost:3000`: Home shows the group's devices with live online status, and the
Devices tab lists each device's version. Rebuild after changing `.env.local`; use
`docker compose stop` from `ui/` to stop the UI.

## Updating devices

When `main` on GitHub has new commits, the Devices tab shows **Update** next to each
online device that's behind, and **Up to date** for the rest. Pressing **Update** makes
that device's agent pull `main`, rebuild, and start again on the new version, usually
within 20 seconds. The device's clone must be on `main` with no local changes. If the pull
or build fails, the agent starts again on its current version; check its terminal or
`agent.log` for the error.

Devices running the agent from before updates restarted themselves stop after their first
update; run `./FileTransfer run` once by hand.


## LAN folder sharing

Start at least two agents from this branch, registered in the same group. On each
device, set its own LAN IPv4 address before running the agent:

```sh
FILETRANSFER_LAN_HOST=192.168.1.20 ./FileTransfer run
```

The peer listener binds to that address on TCP port 9000. The browser controller
uses the local loopback API at `127.0.0.1:9001`. The backend records live peer
addresses and issues short-lived grants for operations within each device group.
Use this HTTP setup on a trusted LAN. The transfer stays between the source and
destination agents.

Rebuild both agents and the UI for folder copies and permission editing. In
**Devices**, select **This device**, click a folder (Shift-click or
Command/Ctrl-click to pick several), and choose **Share folders**. Double-click
a folder to open it, or type a path in the bar at the top. New shares are
**Read only**: other group members can read them. Turn **Read only** off to let
them add files and subfolders. Everything you share is listed under **Shared
from this device**, where you can jump to it, change Read only, or stop sharing.

In **Files**, select files, subfolders, or a whole share. Use Command-click
or Ctrl-click to select multiple items. Choose **Copy**, open a writable folder
on a different device, and choose **Paste here**. The clipboard survives page
navigation until you replace it, clear it, or reload the app. **Transfers**
shows progress, failures, and history. **Open folder** opens the destination.

Folders stream directly between agents in a single transfer. Empty directories
are preserved. Symbolic links, special files, and agent staging directories are
skipped. The receiver publishes the staged folder only after the stream finishes.
A name collision keeps both copies, for example `notes (1).txt` or `Project (1)`.
Single-file copies require a destination filesystem that supports hard links.
Folder copies require exclusive directory renames (macOS, Linux, or Windows).

The queue is saved locally under `agent/lan-state/`. Failed or interrupted
transfers can be retried from Transfers. Queued jobs resume when the controller
returns. A job active when the controller stopped is marked interrupted, so check
the destination before retrying it.

Set `FILETRANSFER_UI_ORIGIN=http://localhost:5173` on the agent when using Vite's
dev server. If you override `FILETRANSFER_LOCAL_PORT`, set the UI's
`VITE_LAN_AGENT_URL` to the new loopback URL. For local development with two agent
processes, use separate `FILETRANSFER_STATE_DIR`, `FILETRANSFER_LAN_PORT`, and
`FILETRANSFER_LOCAL_PORT` values.
