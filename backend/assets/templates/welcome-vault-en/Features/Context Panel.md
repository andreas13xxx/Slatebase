---
tags: [features]
---

# Context Panel

The Context Panel is the right sidebar that shows information about the currently open file — outline, links, tags, and properties at a glance.

![[Screenshots/context-panel.png]]

*The Context Panel shows outline, links, and tags*

---

## Sections

The panel has four main sections:

### Outline

Shows the heading structure of the current file. Click a heading to jump to that section.

### Links

- **Forward links** — Files that the current file links to
- **Backlinks** — Files that link back to the current file. Updates automatically when another file is saved, renamed, or deleted in the background — even from another tab, device, or user — no need to switch documents to refresh the list
- **Unlinked Mentions** — Below Backlinks, files that mention the current file's name as plain text, without an actual wikilink to it. A mention already inside a wikilink to this file doesn't count — only genuinely unlinked text shows up here
- Unresolved links are shown separately

Each Unlinked Mentions entry shows the file and a short snippet of the matching line. Click an entry to open that file, or click **Link** next to it to turn just that one occurrence into a real `[[wikilink]]`, without touching anything else in the file — useful for catching references you wrote before the note existed, or before you realized a wikilink would make sense there.

#### Live Example: Unlinked Mentions

This very file already has real unlinked mentions in this vault — writers mention "Context Panel" by name without always wikilinking it. Try it:

1. Keep this file (`Features/Context Panel.md`) open
2. Scroll the Links section down to **Unlinked Mentions**
3. You'll see entries like `Features/Tags and Properties`, `Features/Wikilinks`, and a few `Practice/` exercises — each mentions "Context Panel" as plain text
4. Click **Link** on one of them — open that file afterward and confirm the mention is now a real `[[Features/Context Panel]]` link

### Tags

All tags used in the current vault, with counts. Expand a tag to see which files use it. Use the filter box to narrow the list, pick a sort order (A–Z, Z–A, most or fewest notes) and switch between a tree of nested tags and a flat list. `#Todo` and `#todo` count as one tag.

### Properties

The YAML frontmatter of the current file displayed as a readable key-value table.

### Footnotes

Lists every footnote in the current file:

- Each entry shows its number, a preview of the definition text, and — for footnotes used more than once — how many times it is referenced
- Numbering follows the order footnotes are **referenced** in the text (not the order of their definitions), matching the rendered footnote list at the foot of the note
- A definition nothing points at is still listed and flagged "unreferenced", so no footnote goes missing
- Clicking an entry jumps to the footnote's first use in the text, so you don't lose your place in a long note

---

## Tab Management

Each section is accessible via tabs in the panel header. You can:

- **Reorder tabs** — Drag and drop tabs to change their order
- **Split sections** — Drag a tab down to create a vertical split (view two sections at once)

---

## Opening the Context Panel

The Context Panel is visible by default on the right side. If it's hidden:

| Method | Description |
|--------|-------------|
| Command Palette | Search for "Context Panel" |
| Drag the right edge | Pull the panel open from the right |

---

## Practical Example

1. Open any file with wikilinks (e.g., [[Start here]])
2. Look at the Context Panel on the right
3. Check the **Links** section — you'll see forward links and backlinks
4. Scroll down within Links to **Unlinked Mentions** — plain-text mentions of this file's name elsewhere in the vault
5. Check the **Outline** — the heading structure is clickable
6. Check **Tags** — expand a tag to see all files using it

---

## Split View

To view two sections simultaneously:

1. Grab a tab in the Context Panel
2. Drag it downward
3. A split indicator appears — release to create a vertical split
4. Now both sections are visible at the same time

This is useful for seeing the outline and backlinks together while editing.

---

> [!tip] Tip: Backlinks Discovery
> The backlinks section is one of the most powerful features for rediscovering connections. Even if you forget where you mentioned something, backlinks show you all references automatically.

> [!tip] Edit properties in the link preview
> Hovering over a wikilink shows a preview of the target note. Its frontmatter properties are editable right there — change a value, add or remove a property — without opening the file. The change is saved to the target file immediately.

> [!todo] Exercise
> 1. Open this file and check the Context Panel
> 2. How many backlinks does this file have?
> 3. Check Unlinked Mentions — click **Link** on one entry and verify it becomes a real wikilink
> 4. Click on the Outline section and navigate to a heading
> 5. Try splitting: drag the Tags tab below the Links section

---

## Related Features

- [[Features/Wikilinks]] — Creating links between notes
- [[Features/Knowledge Graph]] — Visual representation of connections
- [[Features/Tags and Properties]] — Tags and frontmatter
