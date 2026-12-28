# Desktop client updates

The MNH PACS desktop client checks the PACS server for a newer version, downloads it in the background and installs it
when the user agrees (or when the application is closed). This page is for whoever publishes releases.

## How it works

1. About 30 s to 10 min after start-up (spread randomly so many PCs do not hit the server together), and then every 6 to
   6.5 hours, the client fetches `http://<server>/updates/latest.json` and `latest.json.sig`.
2. It checks the **Ed25519 signature** over `latest.json` with the public key built into the application
   (`desktop/src/main/update-key.ts`). Anything unsigned, signed by another key or malformed is refused.
3. If the signed version is newer than the running one, it downloads `MNH-Mloganzila PACS-Setup-<version>.exe`, counting bytes
   against the signed size and SHA-512. A mismatch deletes the file.
4. The worklist status bar shows "Update x.y.z is ready - click to install". Clicking (or Options > Update Check in the
   viewer) asks, then closes the application, installs silently and starts the new version. If the user does nothing,
   the update is installed when the application is closed.

Why a custom signature: the installer has no Windows code-signing certificate and the network may be plain HTTP, so
neither TLS nor Authenticode can vouch for it. `latest.json` names the installer's SHA-512, so one signature covers both.
Anyone who controls the server or the network can withhold an update; nobody without the private key can make a PC run
software that was not published by you. A genuinely signed older release is ignored (the client only moves forward).

## One-time setup (publisher's machine)

```powershell
cd desktop
node scripts/update-keygen.mjs
```

* The **private** key is written to `~/.mnh-pacs/update-signing.pem` (outside the repository; the script refuses a path
  inside it and never overwrites a key). **Back it up somewhere private and safe. Never commit, e-mail or paste it.**
  Whoever holds it can push software to every PC.
* The **public** key is printed and already committed in `src/main/update-key.ts`. If you ever generate a new pair you
  must put the new public key there and install that build **by hand** on every PC (old clients only trust the old key).
  If the private key is lost or leaked, that is the recovery path.

## Publishing a release

1. Raise `version` in `desktop/package.json` (three numbers, e.g. `1.1.0`; the client orders versions numerically).
2. Build the web renderer and the installer (as for any release): `npm run dist` in `desktop/`.
3. Prepare the update files:

   ```powershell
   cd desktop
   npm run publish-update -- --notes "What changed, in one or two lines."
   ```

   This writes `desktop/release/updates/` with the installer, `latest.json` and `latest.json.sig`, and verifies the
   signature against the key built into the app before it finishes. Notes are plain text, 500 characters at most.
4. Copy those three files to the server's `updates/` folder (the repository root's `updates/`, mounted read-only into nginx at
   `/srv/updates`). **Copy the installer first and `latest.json` last**: clients act on `latest.json`.
5. Check: `http://<server>/updates/latest.json` shows the new version.

To withdraw a release, delete `latest.json` (clients then see "no update"). To roll back, publish the older installer
under a **higher** version number: clients never install a lower or equal version.

## Server side (one-time)

The CI deploy (Watchtower) only refreshes Docker images; it does not change `nginx.conf` or `docker-compose.yml` on the
server. Once, copy them from a developer's computer with `./scripts/deploy.sh sync` (Git Bash). Never run `git` in the
server's project folder: see [why](server-security-checklist.md#2-update-the-servers-files). Then, on the server:

```bash
mkdir -p updates
docker compose up -d --force-recreate nginx
```

nginx then serves `/updates/` read-only: `GET`/`HEAD` only, no directory listing, no caching.

## What is not covered

* The **first** build that contains the updater must be installed by hand on each PC; it cannot update itself into
  existence. Later releases arrive automatically.
* A PC that cannot reach the server simply stays on its version.
* Updates are installed for the Windows user who runs the app (the installer is per-user; no administrator rights).
* The silent install step itself (`MNH-Mloganzila PACS Setup <version>.exe /S`) relies on electron-builder's NSIS installer; test a real
  update on a spare PC before relying on it for all of them.
* Set `MNH_PACS_NO_UPDATE=1` in the environment to switch the check off on a PC.
