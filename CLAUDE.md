# Working on Meshy

- `docs/spec.md` is the plan. Follow its build order. The current code is only an
  empty server with a health check.
- Commit and push to `staging` freely. Merge to `main` only when the owner asks,
  through a pull request with a merge commit. GitHub only runs checks: nothing is
  deployed. The owner and a collaborator each clone the repository and run it.
- The repository is public. Never connect a self-hosted runner to it, and never
  add a workflow that deploys to someone's PC.
- Before pushing, run `ruff check .` and `python -m pytest`.
- Keep these working:
  - `python -m meshy --config FILE [--host H] [--port P] [--fake-radio]`
  - `GET /healthz` for 127.0.0.1, returning the text of the `VERSION` file as `version`
  - `--fake-radio` never opens the real radio. Each release is tried this way while
    the live copy still holds it.
  - relative paths in the config are relative to the working directory
- The page may not load anything from another host. It must work with no internet.
- Never commit an access code, a channel key or a message database.

## How the owner likes to work

- A short plan first for anything new, then move quickly to something on staging
  they can look at. Not a stop at every step.
- Check a page change in a real browser at desktop and phone (about 390 px) widths
  before calling it done.
- Report in plain language for a non-developer.
- Push back where a spec or request would lead somewhere poor, and say why.
