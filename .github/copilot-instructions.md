# GitHub Copilot Instructions for Harmoneasy

Follow [AGENTS.md](../AGENTS.md) and [CODING_STANDARDS.md](../CODING_STANDARDS.md) for all changes.

## Key Constraints

- React is restricted to the node graph (`app/harmoneasy/source/components/graph/`); build all surrounding dialogs, sidebars, browsers, and controls without React.
- Build form controls with `accessible-gadgets` (`ag-*`) components via `packages/audiobus/io/device-controls.ts` / `app/harmoneasy/source/libs/gadget-controls.ts`; never hand-roll raw `<input>`/`<select>` elements.
- Use shared `UPPERCASE_NAMES` event constants from `packages/audiobus/events/event-constants.ts`.
- Formatting uses `oxfmt` (tabs width 4, double quotes, no semicolons, no trailing commas, CRLF, no final newline) and linting uses `oxlint` (`curly: all`, `jsx-a11y`).
- Keep Git submodules (`packages/*` listed in `.gitmodules`) clean unless explicitly asked to edit them.

## Verification

Run `pnpm --dir app/harmoneasy run ci:check` before completing changes to `app/harmoneasy/`, and run `pnpm run fmt:check && pnpm run lint` to verify formatting and lint rules.
