# The test page for a phone

`web/demo/` is a page with the real scan screens, the real camera and the real text reader. It
needs no Home Assistant. It shows 8 steps, keeps the results, and makes a report as text.
`npm run demo` builds it in `dist/demo` and does the test in a browser. `pages.yml` publishes it.

## Goals

- **No picture leaves the page.** The page loads all its files and puts them in memory. Then it
  gives itself a policy with no network, which it cannot undo. The text worker starts from memory,
  so it has the same policy. The policy does not stop a link to another page, so the page must
  have no code that opens one with data. `run.mjs` proves that the server gets no request.
- **The same code.** The page uses `web/src/` as a companion does. Only the companion is a small
  one, in `companion.ts`.
- **A report to paste.** It has each result, the times of the readings, the titles, each problem
  of the text reader, the phone and the browser. It has no picture. It stays in the browser until the user copies or deletes it.
- **A stop of the page shows.** A phone can stop a page that uses much memory. The page saves the
  results after each reading, and the report says how many times the page stopped.

## What the page cannot show

- **The Home Assistant apps.** They show a page in a part of their own, which can have other camera
  rules and less memory.
- **A real AI.** The "Pretend AI" waits 20 seconds and gives the text that the phone read.
- **The search for a title and the save.** They are in each companion.
- **The start of the worker from an address.** Here it starts from memory. `npm run e2e` tests the
  usual start.

## Turn on GitHub Pages

An owner of the repository does this 1 time:

1. Open **Settings**, then **Pages**. At **Source**, choose **GitHub Actions**.
2. To publish a branch before its merge, open **Settings**, **Environments**, **github-pages**. At
   **Deployment branches and tags**, add the name of the branch.
3. Open **Actions**, **Test page**, the newest run, and choose **Re-run all jobs**.

The address is <https://prestomation.github.io/ha-home-keeper-scanner/>. Each person can open it.
