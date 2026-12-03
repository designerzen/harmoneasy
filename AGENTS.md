# Harmoneasy Agent Instructions

- Keep responses to 1-3 sentences or short paragraphs; omit lengthy recaps, flattery, and emojis.
- Write documentation, summaries, or Markdown files to disk only when explicitly requested.
- Before implementing or reviewing code changes, read [CODING_STANDARDS.md](CODING_STANDARDS.md).
- Build every form control (checkbox, switch, slider, select, input, etc.) with the `accessible-gadgets` web components (`ag-*`, e.g. `accessible-gadgets/src/components/checkbox`); never hand-roll raw `<input>`/`<select>` controls. See `packages/audiobus/io/device-controls.ts` for the pattern.
- Do not inject settings into every device panel. Rarely changed, universal settings belong in the node header's ☰ menu (opening a dialog), not at the top of each node.
