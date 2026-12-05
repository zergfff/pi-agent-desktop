# Third-party notices

This application bundles or depends on the following projects:

- **Node.js** — Copyright Node.js contributors. Licensed under the MIT license.
  The bundled runtime license text is included at
  `src-tauri/resources/pi-runtime/node/LICENSE` in release builds.
- **pi coding agent** (`@earendil-works/pi-coding-agent`) — Copyright the pi
  contributors. MIT license. Upstream: https://github.com/earendil-works/pi
- **JetBrains Mono** — Copyright JetBrains s.r.o. Apache License 2.0.
  The font files are distributed under `src/assets/fonts/`.
- Other JavaScript dependencies retain the licenses declared in their
  respective packages under `node_modules/`.

The bundled pi runtime is fetched by `scripts/prepare-pi-runtime.ps1` and is
not committed to the source repository.
