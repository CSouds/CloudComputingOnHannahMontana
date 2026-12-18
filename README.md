# CloudComputingOnHannahMontana

A cloud computing class project for transferring files between devices on the same network.

Devices register with a shared backend, check in so the UI can show which are online,
and can be updated from the UI's Devices tab. Enrolled devices can also share
folders and copy files directly between agents.

## Why a backend?

The Spring Boot backend registers devices, assigns them to groups, validates
invitations, and tracks which devices are online. PostgreSQL saves those records across
restarts. Each device receives an ID and token for authentication.
The C++ agents transfer files directly over the LAN. The backend
authorizes transfers and stores transfer history. File contents stay between the agents.

## Two-device setup

Choose one computer as the **host** and the other as the **peer**. Run one backend
on the host. Each computer runs its own agent and local UI so its owner can choose
which folders to share. Both devices must be on the same trusted LAN.

| Setting | Host example | Peer example |
| --- | --- | --- |
| Agent LAN address | `192.168.1.20` | `192.168.1.21` |
| Backend URL for registration and UI | `http://192.168.1.20:8080` | `http://192.168.1.20:8080` |
| UI in each computer's own browser | `http://localhost:3000` | `http://localhost:3000` |

Find each computer's LAN IPv4 address with `ipconfig getifaddr en0` on macOS or
`hostname -I` on Linux. Use the address of the interface connected to the shared
network. Replace the example addresses below with your own.

## Requirements

On **both computers**, install Docker with Docker Compose, a C++17 compiler,
CMake 3.16+, Make, Git, and libcurl 7.85+ headers. Java runs inside Docker.

- Ubuntu/Debian: `sudo apt install -y build-essential cmake git libcurl4-openssl-dev`.
- Fedora: `sudo dnf install -y gcc-c++ make cmake git libcurl-devel`.
- macOS: Install Xcode Command Line Tools and run `brew install cmake`.

The first builds need internet access to download dependencies. Ubuntu 22.04 ships
libcurl 7.81, which is too old. Use Ubuntu 24.04 or Debian 12 or newer.

Clone the repository once on each computer. Each step below starts at the
repository root unless it names another directory.

```sh
git clone https://github.com/CSouds/CloudComputingOnHannahMontana.git
cd CloudComputingOnHannahMontana
```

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

Once the backend starts, run `curl http://192.168.1.20:8080/health` on the peer.
Expect `{"status":"ok"}`. If it fails, check the host address and firewall access
to TCP port 8080 before registering.

From `backend/`, use `docker compose stop` to stop both services; stopping keeps your data.
After Java changes, add `--build`: `BACKEND_BIND=0.0.0.0 docker compose up -d --build`.

## 2. Create a group and two invitations (host)

Stay in `backend/` on the host. Create a group once:

```sh
docker compose exec backend java -jar /app/backend.jar admin create-group --name="My devices"
```

Keep the printed group ID; every device joins this group. If you've lost it, read
`groupId` from any registered device's `agent/registration.json`.

Run this command twice with the same group ID to get one invitation per computer:

```sh
docker compose exec backend java -jar /app/backend.jar admin create-invitation --group-id="GROUP_ID"
```

Save each token privately for step 3. Each appears once, works once, and expires
after 10 minutes. Add `--expires-in-minutes=30` if you need more time for the first build.

## 3. Register a device (each device)

Build the agent in each clone:

```sh
cd agent
mkdir -p build && cd build
cmake .. && make
```

From `agent/build`, register both agents against the host. Use a different
display name on each computer, such as "Host laptop" and "Peer laptop".

```sh
./FileTransfer register http://192.168.1.20:8080 "Host laptop" --type laptop
```

Paste the invitation token when prompted. `--type` is optional and accepts `laptop`,
`desktop`, or `server`; the UI uses it to pick the device's artwork, and it can't be
changed later.

On success, the agent saves the backend URL, device ID, group ID, and token in
`agent/registration.json`. This file is ignored by Git. An existing file prevents
registering again accidentally; delete it and use a new invitation to re-register.

## 4. Start both agents with LAN sharing enabled

From `agent/build`, run the command for that computer. **Use each computer's own
LAN address** for `FILETRANSFER_LAN_HOST` every time you start the agent.

On the host:

```sh
FILETRANSFER_LAN_HOST=192.168.1.20 ./FileTransfer run
```

On the peer:

```sh
FILETRANSFER_LAN_HOST=192.168.1.21 ./FileTransfer run
```

Keep both terminals open. Each agent checks in every 10 seconds. Without
`FILETRANSFER_LAN_HOST`, a device can appear online while sharing is disabled.
If that happens, stop the agent with Ctrl+C and restart it as shown above.

Allow the two computers to reach each other on TCP port 9000 for file transfers.
The browser controls its own agent over `127.0.0.1:9001`. Keep that port local.

While running, the agent also serves a local API on `127.0.0.1:8787`, reachable only from
that device. Check it with `curl http://127.0.0.1:8787/status`, which returns the device's
CPU, memory, disk, and uptime readings. Set `FILETRANSFER_PORT` to change the port, or
`FILETRANSFER_UI_ORIGINS` (comma-separated) to allow UIs other than `http://localhost:3000`
and `http://localhost:5173`. The first build downloads cpp-httplib, so it needs internet access.

Devices registered before the backend URL was saved need
`"backendUrl": "http://192.168.1.20:8080"` added to `agent/registration.json`.

## 5. Start a local UI on each computer

Open a new terminal at the repository root on **each computer**. For first-time setup:

```sh
cd ui
cp .env.example .env.local
```

Edit `ui/.env.local` on each computer. Use the same host URL on both, and replace
`THIS_DEVICE_TOKEN` with the `deviceToken` from **that computer's**
`agent/registration.json`. Keep the token private. The UI build embeds it in the
browser bundle, so keep the UI bound to loopback.

```dotenv
VITE_BACKEND_URL=http://192.168.1.20:8080
VITE_DEVICE_TOKEN=THIS_DEVICE_TOKEN
VITE_LAN_AGENT_URL=http://127.0.0.1:9001
```

From `ui/` on each computer, run `docker compose up -d --build`. Repeat after
changing `.env.local`. Open [the local UI](http://localhost:3000) in each
computer's browser. Under **Devices**, both computers should be online and
**This device** should identify the computer you're using. If both browsers
identify the same device, check their tokens and rebuild the affected UI.
To stop a UI, run `docker compose stop` from its `ui/` directory.

## 6. Copy a file to the peer and back

1. On each computer, create an empty test folder in your home directory. Put a
   small text file in the host's folder.
2. In each local UI, open **Devices**, select **This device**, select the test
   folder, and click **Share folders**. Only the local UI can change its shares.
3. New shares are read-only. Turn off **Read only** for both test folders so
   each can receive files from other group members.
4. In the host UI, open **Files**. Open the host's shared folder in one pane
   and the peer's shared folder in the other. Select the text file, click
   **Copy selected**, then click **Paste here** in the peer pane.
5. Check **Transfers** for completion and open the file on the peer. Copy it
   back using the opposite panes. The host keeps the original and adds a
   numbered copy such as `notes (1).txt`. Compare the contents.
6. Stop sharing the test folders or restore **Read only** when finished.

## Updating devices

When `main` on GitHub has new commits, the Devices tab shows **Update** next to each
online device that's behind, and **Up to date** for the rest. Pressing **Update** makes
that device's agent pull `main`, rebuild, and start again on the new version, usually
within 20 seconds. The device's clone must be on `main` with no local changes. If the pull
or build fails, the agent starts again on its current version; check its terminal or
`agent.log` for the error.

Devices running the agent from before updates restarted themselves stop after their first
update; run `./FileTransfer run` once by hand.


## Folder sharing details

In **Devices**, Shift-click or Command/Ctrl-click to select multiple folders.
Double-click a folder to open it, or type a path in the bar at the top.
In **Files**, you can copy several items or an entire shared folder.
The clipboard survives page navigation until you replace it, clear it, or reload.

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
