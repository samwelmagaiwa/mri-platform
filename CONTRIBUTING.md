# Contributing

## Branching model

| Branch | Purpose |
|---|---|
| `main` | Stable, protected. Changes require a PR and at least one approval. |
| `develop` | Integration branch — completed features merge here first. |
| `feature/<ticket>-<short-name>` | One feature or task per branch. |
| `hotfix/<name>` | Emergency fixes off `main`. |

Clinical logic changes require approval from the clinical lead in addition to a developer review.

## Commit style

Follow [Conventional Commits](https://www.conventionalcommits.org/):

```
feat: add report signing endpoint
fix: prevent duplicate study ingestion on retry
docs: add ADR-005 for PostgreSQL choice
test: cover account lockout flow
chore: bump Spring Boot to 3.3.0
```

## Pull requests

- Reference the task ID in the PR title: `feat(T1-03): JWT issue and validation`
- Keep PRs small — one task per PR where possible
- All CI checks must pass before merge
- Squash-merge into `develop`; merge commits into `main`

## Code standards

### Java (services/api)
- Package root: `org.example.mri.<feature>`
- Classes: PascalCase; services → `*Service`, controllers → `*Controller`
- Run `mvn spotless:check` before pushing

### TypeScript (viewer)
- Feature folders under `src/app/features/`
- Component files: `name.component.ts`, `name.component.html`, `name.component.scss`
- Run `npm run lint` before pushing

### Python (services/inference)
- PEP 8, snake_case, type hints on all public functions
- Run `ruff check .` and `black --check .` before pushing

### Database
- All schema changes via Flyway migration: `V<n>__<description>.sql`
- Tables and columns in snake_case, plural table names
- All timestamps in UTC

## Security rules

- Secrets never go in source code or the repository — use `.env` (gitignored)
- Patient DICOM files (`.dcm`, `.nii`) are blocked by pre-commit hook
- Run `make lint` — includes secret scan via Gitleaks

## Releases

Tags follow semantic versioning: `vMAJOR.MINOR.PATCH`
Each release includes a `CHANGELOG.md` entry and an SRS revision if requirements changed.
