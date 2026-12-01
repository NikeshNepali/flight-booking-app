# Continuous integration

GitHub Actions runs the checks in `.github/workflows/ci.yml` on **every pull request** and **every push to `main`**.
You can also start it by hand: GitHub → **Actions → CI → Run workflow**.

## Jobs

| Job | What it does |
|---|---|
| **Lint, typecheck and build** | `npm ci`, `npm run lint`, `npm run typecheck`, `npm run build` for backend and frontend |
| **Tests and coverage** | Starts a PostgreSQL 17 service, runs `npm test` (unit tests), then `npm run test:coverage` (unit + integration tests with coverage and minimum thresholds) |
| **Docker images build** | Builds the Render image (`docker build .`) and the docker compose images (`docker compose build`) |

All three jobs run in parallel. A failing job marks the pull request's checks as failed.

### Tests and the database

The **Tests and coverage** job runs a `postgres:17-alpine` service container on port 5432 with user `postgres`, password
`postgres`. `TEST_DATABASE_URL` points the integration tests at a separate `flightbooking_test` database, which the test
setup creates and migrates. No secrets are needed: tests never call Duffel.

The coverage step runs `npm run test:coverage --if-present`, so it is skipped on branches that don't have the coverage
script yet.

## Results

Open a pull request (or the commit on `main`) → **Checks**, or the **Actions** tab:

- Each job shows its log; a failing step is highlighted.
- The **Tests and coverage** job's summary page shows a coverage table for backend and frontend.
- The full HTML coverage reports are attached to the run as the **`coverage-reports`** artifact (kept for 14 days).
  Download it, unzip it and open `backend/coverage/index.html` or `frontend/coverage/index.html`.

## Running the same checks locally

```bash
npm ci
```

```bash
npm run lint && npm run typecheck && npm run build
```

```bash
npm run db:up && npm test && npm run test:coverage --if-present
```

```bash
docker build . && docker compose build
```

## Optional: make CI required

CI reports results but doesn't block anything by itself. To make it a gate:

- **Require checks before merging:** GitHub → **Settings → Branches → `main`** → enable *Require status checks to pass*
  and select `Lint, typecheck and build`, `Tests and coverage` and `Docker images build`.
- **Deploy only green commits on Render:** in `render.yaml`, change `autoDeployTrigger: commit` to
  `autoDeployTrigger: checksPass`.
