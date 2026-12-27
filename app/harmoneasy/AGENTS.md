# app/harmoneasy Agent Instructions

Read the root [AGENTS.md](../../AGENTS.md) and [CODING_STANDARDS.md](../../CODING_STANDARDS.md) first.

## Architecture Boundaries

- **Graph vs. App UI:** React (`@xyflow/react`) lives only in `source/components/graph/`. All dialogs, menus, preset browser (`PresetBrowser.ts`), and panels use vanilla TypeScript DOM + `accessible-gadgets` (`source/libs/gadget-controls.ts`, `source/libs/dialog-utils.ts`).
- **Shared Command Surface:** `source/services/application-commands.ts` and `source/services/interface-commands.ts` register into `getProtocolRegistry()`. Every registered command and property is shared across the Command Palette (`source/services/command-palette.ts`), audioBus Protocol remotes, the WebMCP browser bridge (`source/services/webmcp-bridge.ts`), and the static `docs/ai/commands.json` catalog.
- **External Agent Docs:** `scripts/agent-docs.js` generates `llms.txt`, `llms-full.txt`, `docs/ai/index.html`, `docs/ai/catalog.json`, `docs/ai/index.json`, `docs/ai/commands.json`, `docs/ai/schemas/*.json`, `docs/ai/preset-url-api.txt`, `docs/ai/audiobus-protocol.txt`, and `docs/ai/packages/` from the live registries and manifests.
- **Web vs. Electron:** Native `.node` addons are stubbed in `vite.config.web.js`. Do not assume native MIDI or Electron IPC exists in browser builds.

## Fast Verification

- Run one test: `pnpm exec vitest run --config vite.config.web.js tests/<file>.test.ts` (add `// @vitest-environment happy-dom` for DOM tests; setup files in `vite.config.web.js` wire MIDI profiles, audiobus host, and dialog stubs).
- Validate agent docs & package links: `pnpm run docs:validate`
- Validate preset JSON & routes: `pnpm run presets:validate`
- Full CI gate: `pnpm run ci:check`
