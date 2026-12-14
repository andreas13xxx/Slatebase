---
tags: [features]
---

# Deep Links

A deep link is an address that opens a note in a vault directly. You can share it or save it in other programs.

```
/open?vault=<vault>&file=<path>
```

Example: `https://your-server/open?vault=Welcome&file=Start%20here.md`

> [!warning] An address, not access
> A deep link grants no rights. Whoever opens it must be signed in and have access to the vault.

---

## Copy a link

- Command palette (`Ctrl+P`): **Copy link to current file**
- Right-click a tab: **Copy link**

If no file tab is active, the link points only to the vault.

---

## What happens on open

1. If you are not signed in, the sign-in comes first. Then it continues.
2. The vault is selected. You can give the ID or the exact name.
3. The note opens.
4. If an anchor follows, Slatebase jumps to it.

---

## Anchors

| Anchor | Example | Target |
|--------|---------|--------|
| Heading | `file=Note.md%23Section` | The heading "Section" |
| Block | `file=Note.md%23%5Eblock-id` | The block `^block-id` |

A `#` is written `%23` in an address. Anchors work in reading view and in the editor.

---

## obsidian:// links

Links in the Obsidian format work too, in the address bar and as a click inside a note. A click stays in Slatebase.

| Link | Effect |
|------|--------|
| `obsidian://open?vault=Name&file=Note` | Opens the note (`.md` may be left out) |
| `obsidian://vault/Name/Folder/Note` | Short form of `open` |
| `...&paneType=split` | Opens the note in a split pane |
| `obsidian://search?vault=Name&query=text` | Opens the search with the text |
| `obsidian://choose-vault` | Shows the vault picker |
| `obsidian://new?...` | Creates a note |
| `obsidian://daily?...` | Opens or extends the daily note |
| `obsidian://unique?...` | Creates a unique note |

`new`, `daily` and `unique` write files. They ask you first what will happen. `search` and `choose-vault` run at once and write nothing.

Any other action, for example from **Advanced URI**, runs only if an active plugin knows it. Even then Slatebase asks first.

Not supported: `path` (file paths on the computer) and `x-success`/`x-error`.

---

## If something fails

Unknown vault, missing file and missing access show the **same** message. A link thus does not reveal what exists in other vaults.

---

> [!todo] Exercise
> Copy the link of a note, open it in a new tab and check that the same note appears. Then add a heading anchor.

---

## Related features

- [[Features/Wikilinks]] — Links inside the vault
- [[Basics/Navigation and Tabs]] — Tab menu
- [[Features/Command Palette]] — The "Copy link" command
