# Pull request checks: secret scan and merge conflicts

Two GitHub Actions workflows protect `main`:

| Workflow | Check name | Fails when |
|---|---|---|
| `.github/workflows/secret-scan.yml` | **Secret scan (gitleaks)** | A secret (API token, key, password) appears anywhere in the git history |
| `.github/workflows/merge-conflicts.yml` | **Merge conflict check** | A pull request can't be merged cleanly into its base branch, or contains leftover `<<<<<<<` / `>>>>>>>` markers |

Both are **required status checks** on `main`, together with "branches must be up to date before merging", so a pull
request can't be merged while either check is failing or has not run.

## Secret scan

- Tool: [gitleaks](https://github.com/gitleaks/gitleaks) v8.28.0, downloaded from its GitHub release and verified
  against a pinned SHA-256 checksum.
- Rules: all built-in gitleaks rules, including a dedicated **`duffel-api-token`** rule, plus AWS, GitHub, Stripe,
  private keys and generic API keys. Configuration: `.gitleaks.toml`.
- Scope: the **full git history**, because a secret deleted in a later commit is still public in the history.
- Runs on: every pull request, every push to `main`, every Monday 06:00 UTC, and on demand (**Actions → Secret scan →
  Run workflow**).
- Output: findings in the job log with values **redacted**, a job summary, and a SARIF report artifact
  (`gitleaks-report`) when something is found.

### If the secret scan fails

1. Treat the secret as compromised. **Rotate it at the provider** first (for Duffel: create a new token in the
   dashboard and delete the old one), then update `backend/.env` and the Render environment.
2. Remove it from the code. Secrets belong only in `backend/.env` (git-ignored) or the hosting environment.
3. If it was already pushed, rewrite the branch history to remove it (or ask a maintainer to).
4. For a genuine false positive (an example value, not a credential), allow that **exact value** in the
   `[allowlist]` of `.gitleaks.toml`, with a comment. Never disable rules or whole files.

Run the same scan locally (requires Docker):

```bash
docker run --rm -v "$PWD:/repo:ro" zricethezav/gitleaks:v8.28.0 git /repo --config /repo/.gitleaks.toml --redact --no-banner
```

## Merge conflict check

- Runs when a pull request is opened, updated, reopened, or its base branch is changed.
- Checks out the base branch, fetches the pull request and tries `git merge --no-commit`. Conflicting files are listed
  in the job summary and annotated in the pull request. It also fails if a committed file still contains conflict
  markers.
- Uses the `pull_request_target` event so it also runs on pull requests that already conflict (ordinary pull request
  workflows don't run then). It only runs git commands on the pull request's files and never installs or executes
  code from the pull request, with read-only permissions.
- `pull_request_target` workflows always run from the version on `main`, so edits to this workflow take effect after
  they are merged.

Because `main` requires branches to be up to date, a pull request that falls behind `main` must be updated first
(GitHub's **Update branch** button, or merging `main` into the branch). That re-runs the checks against the latest
`main`, so a conflict introduced by another merge is always caught.

### If the merge conflict check fails

```bash
git checkout your-branch
```

```bash
git fetch origin && git merge origin/main
```

Resolve the conflicts listed by git, then:

```bash
git add -A && git commit && git push
```

## Required checks on `main`

| Setting | Value |
|---|---|
| Require a pull request before merging | on (0 approvals) |
| Require status checks to pass | `Secret scan (gitleaks)`, `Merge conflict check` |
| Require branches to be up to date before merging | on |
| Require conversation resolution | on |
| Force pushes / deletion | blocked |
| Applies to administrators | yes |

Change these in GitHub → **Settings → Branches → `main`**.
