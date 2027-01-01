# Home Keeper Scanner

The scanner for covers and spines that the companions of
[Home Keeper](https://github.com/prestomation/ha-home-keeper) share: Home Keeper Library for
books, and Home Keeper Media for movies, games and music.

This is not an integration, so do not install it. Each companion has a copy of it at a fixed
version.

- How it works: [docs/design/core.md](docs/design/core.md) and
  [docs/design/engine.md](docs/design/engine.md).
- The screens: [docs/design/screens.md](docs/design/screens.md). Ideas: [IDEAS.md](IDEAS.md).
- The test page for a phone: [docs/design/test-page.md](docs/design/test-page.md).
- How a companion takes it: [docs/design/copies.md](docs/design/copies.md).
- Rules for a change: [AGENTS.md](AGENTS.md).

## Licenses of others

The text models are PP-OCRv6 tiny of PaddlePaddle (Apache-2.0). The runtime is ONNX Runtime
(MIT). The barcode reader is `@zxing/library` (Apache-2.0). `web/src/assets.json` names each file
that a companion ships, with its license and its SHA-256.
