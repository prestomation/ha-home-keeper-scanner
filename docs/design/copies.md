# Copies in the companions

Each companion has the files of 1 release in its own folders and puts them in its own bundle.

## Goals

- **G1. No companion needs another one.** A user can update them in any order.
- **G2. A copy cannot drift.** A test in the companion fails if a file is not the one in
  the lock file, and only `kit.py update` writes that file.

## Design

`tools/kit.py build` writes `scanner-kit-<version>.zip`: the Python files, the browser files, the
license and a manifest with the SHA-256 of each file. `kit.py update` puts a release in a
companion and writes `scanner.lock.json`. `kit.py check` compares the files with the lock file,
and the CI of the companion runs it.

A companion with no screens yet names only the folder `python` in its lock file.

The Python files use relative imports, so the folder can have any name in the companion.

## Trade-offs

- **A copy** over **`requirements` in the manifest**: Home Assistant installs the requirements of
  all integrations in 1 Python environment. `is_installed` compares the version, and a different
  version is installed over the first. With 2 companions at 2 versions, 1 of them gets the wrong
  one.
- **A copy** over **a module that Home Keeper serves**: most homes do not need a text reader, and an
  update of Home Keeper must not break the scan of a companion.
- **2 copies of the models** in a home with both companions: 18 MB more on the disk, or 27 MB with
  the compressed files. The phone also downloads 9 MB for each companion.

## One-way doors

- The names `python/` and `web/` in the release file, and the format of `scanner.lock.json`.
