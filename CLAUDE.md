# Working on Meshy

- `docs/spec.md` is the plan and the record of decisions. Most of it is built; it says
  what is not. Keep it, the README, the primer and the guide in the app, and the printed
  sheet (`card.html`), the slideshows (`slides.html`, `meshy.html`) and the page on the web
  (`site/index.html`) true when something changes.
- `docs/feedback.md` holds the owner’s feedback and your replies. After pulling, look there for
  points marked `new`, and set the status and write a reply as you work on them.
- `docs/ideas.md` holds ideas for later. Add the owner’s there when they come up, and take one out
  once it is built.
- The laptop on its battery comes first. Never make anything that matters in an emergency depend on
  Wi-Fi or a phone.
- Say “two-way radio” where someone new first meets it, and “(a transceiver)” once. In the
  slideshows and the first steps of setting up, say it first and most of the time: for many people a
  radio only plays music. Where it is clear, “the radio” is fine (the owner relaxed this).
- Commit and push to `staging` freely. Merge to `main` only when the owner asks,
  through a pull request with a merge commit. GitHub runs checks and builds the
  download (`tools/package.py`). Once all checks pass, a push to `main` publishes it as the
  latest release, and a push to `staging` replaces the public *preview*. Nothing is deployed
  to anyone. The owner and a collaborator each clone the
  repository and run it; others use the download.
- The repository is public. Never connect a self-hosted runner to it, and never
  add a workflow that deploys to someone's PC.
- Before pushing, run `ruff check .` and `python -m pytest -n 4`. That includes `tests/test_pages.py`,
  which clicks through the pages in Edge or Chrome and takes two or three minutes. When a fault of the page
  got through, add what would have found it. Only change a page after such a run has ended.
- Keep these working:
  - `python -m meshy --config FILE [--host H] [--port P] [--fake-radio]`
  - `--fake-radio` never opens the real radio, so it can run beside a copy that holds it.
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
