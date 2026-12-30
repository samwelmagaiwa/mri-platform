# Desktop client updates

The MNH-MLG PACS desktop client checks the PACS server for a newer version, downloads it in the background and installs it
when the user agrees, or the next time the application is opened. This page is for whoever publishes releases.

## How it works

1. Within two minutes of start-up (spread randomly so many PCs do not hit the server together), and then every 30 to
   35 minutes, the client fetches `http://<server>/updates/latest.json` and `latest.json.sig`. **Check for updates** at
   the bottom left of the worklist does it at once.
2. It checks the **Ed25519 signature** over `latest.json` with the public key built into the application
   (`desktop/src/main/update-key.ts`). Anything unsigned, signed by another key or malformed is refused.
3. If the signed version is newer than the running one, it downloads `MNH-Mloganzila PACS-Setup-<version>.exe`, counting bytes
   against the signed size and SHA-512. A mismatch deletes the file.
4. While it downloads, a small notice names the new version; nobody is blocked. Once it is downloaded the worklist (or
   sign-in screen) asks **Update now** or **Later**, once per version, with Later preselected. The question waits while
   an image viewer is open, a report is not saved or another dialog is up. The status bar button and Options > Update
   Check in the viewer ask the same question.
5. **Update now** shows the loading screen with the hospital crest, closes the application, installs silently and
   starts the new version.
6. **Later** carries on. Closing the application installs nothing. At the next start the client asks the server again
   and installs what it still offers, behind the loading screen (with the real download percentage and **Continue
   working** if it has to download). Each release is tried this way once: if the install did not take, the application
   opens as usual and only asks. While the installer replaces the program (some seconds) nothing is on screen.

So a release can be withdrawn (below) from PCs that have downloaded it but not installed it, and a PC that cannot reach
the server at start-up installs nothing then. This behaviour is in the client from 1.0.11; older ones install at close.

**Nothing is offered until a release is published to that server** (below). Building an installer, or approving a Deploy,
publishes nothing. With an empty `updates/` folder, a manual check says that no update has been published.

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
2. Build the screens, then the installer: `npm run pacsplus:build -- --configuration production` in `viewer/`, then
   `npm run dist` in `desktop/`. `dist` copies the screens that are already built; it does not build them.
3. Prepare the update files:

   ```powershell
   cd desktop
   npm run publish-update -- --notes "What changed, in one or two lines."
   ```

   This writes `desktop/release/updates/` with the installer, `latest.json` and `latest.json.sig`, and verifies the
   signature against the key built into the app before it finishes. Notes are plain text, 500 characters at most.
4. Publish them to the server's `updates/` folder (mounted read-only into nginx at `/srv/updates`):

   * Hospital server (Git Bash, from the repository root): `./scripts/deploy.sh updates`
   * A server running on this computer: from `desktop/`, `npm run publish-update -- --out ../updates`

   By hand, copy the installer first and `latest.json` last: clients act on `latest.json`.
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
