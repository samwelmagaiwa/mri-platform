# Server security checklist

One-time steps on the PACS server after the security update of December 2026. Commands are run in the project folder on
the server, except section 2, which runs on a developer's computer. Until they are done the server keeps its old
settings: images update on their own, but `docker-compose.yml`, `nginx.conf` and `.env` do not.

## 1. Now, before anything else

1. Back up the database (runbook, section 3).
2. In the application, change the `admin`, `radiologist` and `technician` passwords (12 characters or more) and
   deactivate `ml_engineer`. The passwords these accounts were seeded with are public.

The update switches off the other three if they still use a seeded password, and makes `admin` change theirs at the next
sign-in. Whoever signs in first with a seeded password can set the new one, so do not wait for the update to do this.

## 2. Update the server's files

**Never run `git` in the project folder on the server.** That folder is not its own clone: git there resolves to
**another project's repository**, so `git pull`, `git reset` or `git clean` there can destroy or change that project's
files.

Copy the files from a developer's computer instead. In Git Bash, in a checkout of this repository:

```bash
./scripts/deploy.sh sync
```

It copies the compose files and `infra/` settings of `origin/main` to the server, after listing the files that differ and
asking. If one has a change made only on the server that you need, answer no and put the change in the repository first.
Each replaced file is saved on the server under `~/mri-backups/config-<time>/`. `.env`, `env/`, certificates and
`updates/` are never written.

Never push from a copy of the repository made before its history was rewritten: that would publish the removed history
again.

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

With the production override, add `-f docker-compose.yml -f docker-compose.prod.yml` to both. Also
`docker compose restart` any other service whose files section 2 replaced.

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
