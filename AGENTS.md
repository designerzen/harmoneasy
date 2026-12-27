# Harmoneasy Agent Instructions

- Keep responses to 1-3 sentences or short paragraphs; omit lengthy recaps, flattery, and emojis.
- Write documentation, summaries, or Markdown files to disk only when explicitly requested.
- Before implementing or reviewing code changes, read [CODING_STANDARDS.md](CODING_STANDARDS.md).
- Build every form control (checkbox, switch, slider, select, input, etc.) with the `accessible-gadgets` web components (`ag-*`, e.g. `accessible-gadgets/src/components/checkbox`); never hand-roll raw `<input>`/`<select>` controls. See `packages/audiobus/io/device-controls.ts` for the pattern.
- Do not inject settings into every device panel. Rarely changed, universal settings belong in the node header's ☰ menu (opening a dialog), not at the top of each node.

## Repository Layout & Submodules

- `app/harmoneasy/`: Web and Electron host application (Vite 8, TypeScript, SCSS, React for the node graph only). See [app/harmoneasy/AGENTS.md](app/harmoneasy/AGENTS.md).
- `packages/audiobus/`: Core engine (`IOChainManager`, `IOChain`, inputs, outputs, transformers, instruments, effects, MIDI, formats, protocol registry).
- `packages/*`: Shared libraries and instrument/output engines. **16 directories under `packages/` are Git submodules** (listed in `.gitmodules`), and `pnpm-workspace.yaml` excludes `packages/xr-daw` except `packages/xr-daw/apps/web`.
- `git grep` from the repo root does not search inside submodules; pass `-C packages/<name>` when searching a submodule.
- `.githooks/pre-push` blocks pushes if any submodule is dirty or uninitialized. Keep submodule checkouts clean unless the task explicitly targets that submodule.

## Verification & Tooling

- **CI gate (run before finishing app changes):** `pnpm --dir app/harmoneasy run ci:check` (runs `docs:validate`, `lint:ci`, `type-check`, `presets:validate`, `test:core`).
- **Targeted tests:** `pnpm --dir app/harmoneasy exec vitest run --config vite.config.web.js <test-file>` (default environment is `node`; add `// @vitest-environment happy-dom` for DOM tests).
- **Formatting & linting:** `pnpm run fmt:check` / `pnpm run fmt` (`oxfmt`: tabs width 4, no semicolons, double quotes, no trailing commas, CRLF, no trailing newline) and `pnpm run lint` (`oxlint`: `curly: all`, `jsx-a11y`).
- **Builds & lockfile:** `pnpm --dir app/harmoneasy run build`, `node scripts/check-lockfile.mjs`, `pnpm --filter netronome run build:lib`.
- **Submodule/install note:** Use `pnpm install --frozen-lockfile --ignore-scripts` when avoiding native Electron builds.

## Wiring Checklists

- **New input:** `packages/audiobus/io/inputs/input-types.ts`, `input-definitions.ts`, `input-factory.ts`, plus guidance in `app/harmoneasy/source/components/graph/device-card.ts`.
- **New output / instrument:** `packages/audiobus/io/outputs/output-types.ts`, `output-definitions.ts`, `output-factory.ts` (or host-side registration in `app/harmoneasy/source/audiobus-host.ts` and source mapping in `app/harmoneasy/scripts/agent-docs.js`).
- **New transformer / effect:** `packages/audiobus/io/transformer-definitions.ts` + `transformer-factory.ts`, or `packages/audiobus/effects/effect-registry.ts`.
- **New runtime command / property:** register in `app/harmoneasy/source/services/application-commands.ts` (automatically exposed to Command Palette, audioBus Protocol, WebMCP `navigator.modelContext`, and generated `docs/ai/commands.json`).
- **New preset:** add JSON under `app/harmoneasy/presets/` and verify with `pnpm --dir app/harmoneasy run presets:validate`.
- **Any registry/protocol/doc change:** verify with `pnpm --dir app/harmoneasy run docs:validate`.
