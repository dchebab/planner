# Encrypted dashboard mirror

A static page that shows a read-only copy of a personal dashboard and offers a few remote-control buttons. It is meant for GitHub Pages. All data is encrypted before it is published, so the hosted files contain only ciphertext.

## How to publish

1. Create the repository (name set by `REPO` at the top of `publish.mjs`, default `planner`), enable Pages from the `docs/` folder, and add it as `origin`.
2. `node publish.mjs` writes a private GitHub issue (not in this repo). The data key is created on first run at `~/.config/dash-remote/data.key`.
3. `node publish.mjs --setup-link` writes a one-time setup URL to `~/.config/dash-remote/setup-link.txt` (mode 600). Open it once on each device, pick an 8-digit PIN, and optionally paste a fine-grained token for the buttons.
4. `publish.mjs` updates the issue body. `systemd/` holds a service and timer that run it every 10 minutes (not installed).
5. `node test.mjs` checks the encryption round trip and relay compatibility.

## Threat model

- The repository and the host see only ciphertext (AES-256-GCM); the page code contains no secrets.
- Keys travel in the URL fragment, which is not sent to any server and is removed from the address bar immediately.
- On a device the keys are stored wrapped under a PIN (PBKDF2-SHA256, 600k iterations). An 8-digit PIN can be brute-forced offline by someone who copies the browser storage, so treat the device as trusted; the 10-try wipe only limits on-screen guessing.
- Anyone holding the data key can read the data; anyone holding the relay key and a token can send the button actions. Rotate the keys if a device is lost.
- Data is a snapshot up to 10 minutes old and the page cannot change it; the file name and size are visible to the host.
