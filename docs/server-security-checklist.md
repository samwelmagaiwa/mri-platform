# Server security checklist

One-time steps on the PACS server after the security update of December 2026. Commands are PowerShell, run in the
project folder. Until they are done the server keeps its old settings: images update on their own, but
`docker-compose.yml`, `nginx.conf` and `.env` do not.

## 1. Now, before anything else

1. Back up the database (runbook, section 3).
2. In the application, change the `admin`, `radiologist` and `technician` passwords (12 characters or more) and
   deactivate `ml_engineer`. The passwords these accounts were seeded with are public.

The update switches off the other three if they still use a seeded password, and makes `admin` change theirs at the next
sign-in. Whoever signs in first with a seeded password can set the new one, so do not wait for the update to do this.

## 2. Bring the folder onto the cleaned history

The repository history was rewritten, so `git pull` no longer works and must not be used. Save any local edits first:
`git reset --hard` discards them. `.env`, `env/`, certificates and `updates/` are not tracked and are kept.

```powershell
git status
```

```powershell
git fetch origin
```

```powershell
git reset --hard origin/main
```

Never push from the old copy: that would publish the removed history again.

## 3. Settings

In `.env` (or `env/secrets.env`):

* set `SPRING_PROFILES_ACTIVE=prod`;
* `BURNER_MODE` must not be `simulated` (the API refuses to start);
* delete `WATCHTOWER_TOKEN`; nothing uses it now.

## 4. Apply

```powershell
docker compose up -d
```

```powershell
docker compose up -d --force-recreate nginx
```

With the production override, add `-f docker-compose.yml -f docker-compose.prod.yml` to both.

## 5. Replace credentials

* Docker Hub: revoke the access token, create a new one, put it in the GitHub secret `DOCKER_TOKEN` and run
  `docker login` on the server.
* GitHub repository secrets `WATCHTOWER_TOKEN` and `DEPLOY_SERVER_URL` are no longer used: delete them.

## 6. Check

* `docker compose ps` shows every service running.
* `docker logs mri_watchtower` says `Only checking containers which name matches "mri_web"` and the other three. If it
  says `Checking all containers`, stop it (`docker stop mri_watchtower`): the server also runs other applications, and
  it would update them too.
* Sign in as `admin` and as a doctor, and open one study.
* The audit log shows each user's own address: see the runbook, section 5, "Client addresses".
* Releases now wait for approval: GitHub, Actions, the "Deploy" run, "Review deployments".

## Still open

The server is reached over plain HTTP, so passwords and images cross the network unencrypted. It needs a TLS certificate.
