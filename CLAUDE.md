# Working on Meshy

- `docs/spec.md` is the plan. Follow its build order. The current code is only an
  empty server with a health check.
- Work on a branch from `staging` and open pull requests into `staging`. `main` is
  production: it only receives merges from `staging`.
- Before pushing, run `ruff check .` and `python -m pytest`.
- Deployments rely on these, so keep them working:
  - `python -m meshy --config FILE [--host H] [--port P] [--fake-radio]`
  - `GET /healthz` for 127.0.0.1, returning the text of the `VERSION` file as `version`
  - `--fake-radio` never opens the real radio. Each release is tried this way while
    the live copy still holds it.
  - relative paths in the config are relative to the working directory
- The page may not load anything from another host. It must work with no internet.
- Never commit an access code, a channel key or a message database.
