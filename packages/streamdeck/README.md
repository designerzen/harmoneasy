# Stream Deck profile generator

Generates the Regular and XL downloads used by the [Stream Deck setup page](../../app/harmoneasy/stream-deck.html). The app input and exported keys share layouts, icons and contrast rules.

- Rebuild the two public downloads: `pnpm --filter harmoneasy-streamdeck profiles`.
- Verify archives, navigation, shortcuts, images and AAA text contrast: `pnpm --filter harmoneasy-streamdeck test`.

Outputs are in `app/harmoneasy/public/stream-deck/`. Rebuild them after editing `packages/audiobus/io/stream-deck-*.ts`; the tests reject stale downloads.
