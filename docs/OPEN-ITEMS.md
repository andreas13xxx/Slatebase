# Open items

Known gaps and deferred work, kept in one place. Last reviewed: 2026-12-13
(Obsidian 1.16 inventory).

## Deferred feature gaps (compared with Obsidian 1.16)

| Item | What is missing | Effort | Benefit | When to pick up |
|---|---|---|---|---|
| Vim, rest | Loading a `.obsidian.vimrc` file; a setting for `nopcre`. The engine (`@replit/codemirror-vim`), the "Vim key bindings" toggle and the plugin adapter (`plugins/compat/vim-adapter.ts`) exist. | small–medium | low | When Vim users ask for it |
| Slides, rest | Transitions, speaker notes, fragments, PDF export. Obsidian's own Slides plugin does not have them either, so this is not a gap to Obsidian. | – | low | Not planned |
| Advanced Slides plugin | Not supported (desktop-only, see [PLUGIN-COMPAT.md](PLUGIN-COMPAT.md)). | large | low | Not planned |
| Scan, draw, insert photo | Scanning documents, drawing and inserting photos. A browser could use the camera or a file upload. | large | low–medium | On a clear request |
| Mobile-only features | Single mobile-app features of the 1.16 inventory. | per item | low | On a clear request |

## Known small defects

- Sum over a regex query has an edge case.
- A very bad regex can freeze the browser tab (the backend uses RE2, the
  frontend does not).

## Upkeep

Remove an item when it is done; add new ones when a review finds them.
