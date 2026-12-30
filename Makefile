.PHONY: up down logs build test lint migrate backup backup-schedule restore clean lock-inference

# ── Stack lifecycle ────────────────────────────────────────────────────────────
up:
	docker compose up -d
	@echo "Stack is up. Access: https://localhost"

down:
	docker compose down

restart:
	docker compose restart

logs:
	docker compose logs -f

# ── Build ──────────────────────────────────────────────────────────────────────
build:
	docker compose build --no-cache

build-api:
	docker compose build --no-cache api

build-inference:
	docker compose build --no-cache inference

# Rebuild the AI service's dependency locks after editing its pyproject.toml (needs uv)
lock-inference:
	python services/inference/scripts/lock_dependencies.py

build-web:
	docker compose build --no-cache web

# ── Database ───────────────────────────────────────────────────────────────────
migrate:
	docker compose run --rm api java -jar /app/app.jar --spring.flyway.enabled=true

psql:
	docker compose exec postgres psql -U $${POSTGRES_USER} -d $${POSTGRES_DB}

# ── Testing ────────────────────────────────────────────────────────────────────
test:
	$(MAKE) test-api
	$(MAKE) test-inference
	$(MAKE) test-viewer

test-api:
	docker compose run --rm api mvn test

test-inference:
	docker compose run --rm inference pytest services/inference/tests/

test-viewer:
	cd viewer && npm test -- --watchAll=false

test-e2e:
	cd tests/e2e && npx playwright test

test-perf:
	cd tests/performance && k6 run worklist.js

# ── Lint ───────────────────────────────────────────────────────────────────────
lint:
	$(MAKE) lint-api
	$(MAKE) lint-inference
	$(MAKE) lint-viewer

lint-api:
	docker compose run --rm api mvn spotless:check

lint-inference:
	docker compose run --rm inference ruff check .
	docker compose run --rm inference black --check .

lint-viewer:
	cd viewer && npm run lint

# ── Backup & restore ──────────────────────────────────────────────────────────
backup:
	bash scripts/backup.sh

restore:
	bash scripts/restore_test.sh $(BACKUP)

backup-schedule:
	bash scripts/install_backup_cron.sh

# ── Dev data ──────────────────────────────────────────────────────────────────
seed:
	docker compose run --rm api python scripts/seed_synthetic_data.py

deidentify:
	python scripts/deidentify.py $(INPUT) $(OUTPUT)

# ── Cleanup ───────────────────────────────────────────────────────────────────
clean:
	docker compose down -v --remove-orphans
	@echo "Volumes and orphan containers removed."
