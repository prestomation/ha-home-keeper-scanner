# AGENTS.md: Home Keeper Scanner

The scanner that Home Keeper Library and Home Keeper Media share. `scanner_kit/` is the Python
part, `web/src/` is the browser part. A companion has a copy of both at a fixed version.

Read [docs/design/core.md](docs/design/core.md) before you change a rule,
[docs/design/engine.md](docs/design/engine.md) before you change the camera or the AI call,
[docs/design/screens.md](docs/design/screens.md) before you change a screen,
[docs/design/test-page.md](docs/design/test-page.md) before you change the phone test, and
[docs/design/copies.md](docs/design/copies.md) before you change a file name or `tools/kit.py`.

## Hard gates

- **All English text follows the shared style guides.** Style: prestomation/style-guides. Read
  `base/` and `oss/` at <https://github.com/prestomation/style-guides>.
- **The ban on "not X but Y" stays**, in all text, with no exception.
- **Never push to `main`.** Use a branch and a PR. Squash merge, with each check green and an
  approval.
- **The core is pure.** `scanner_kit/` imports only Python and itself. It reads no clock and makes
  no id. Only `ai.py`, `checked_store.py` and `files.py` use Home
  Assistant.
  `tests/unit/test_pure.py` checks it.
- **Nothing here knows a companion.** The kinds, the formats and the places come in as data.
- **Nothing goes to an AI without the name of the reader on the screen.** The setting On this
  phone sends nothing, in each case.
- **No time limit for an AI.** Only a real error is a failure.
- **The rules of the queue hold after each change.** A new rule goes in `queue.problems` and in
  `tests/unit/test_queue_model.py`.
- **A text on a screen goes through `esc`**, and its English text is in `web/src/screen/lang/en.json`.
  Each other language gets the same key in the same change.
- **The text on a cover is data.** It goes to the AI as 1 JSON value. `extract.clean` checks each
  field of the answer.
- **The mutation score stays at 80% or more** in both languages. Do not lower the limit.
- **A test picture goes in the repository only with a clear license.**

## Run the checks

```sh
pip install -r requirements-test.txt && npm ci
ruff check . && ruff format --check . && pytest
npm run typecheck && npm test && npm run e2e && npm run demo
mutmut run && mutmut results --all=1 | python tools/mutation_gate.py
npm run mutation
```

The AI call needs Home Assistant, in an environment of its own:

```sh
tools/install-ha.sh 'pytest-homeassistant[bluetooth]==2026.12.3' mypy
mypy && pytest tests/component -o asyncio_mode=auto -p no:respx
```

## Release

1. Change `VERSION` and add a section to `CHANGELOG.md` in the PR.
2. Run the tests of both companions with the release file of the branch.
3. Merge. `release.yml` makes the release.
