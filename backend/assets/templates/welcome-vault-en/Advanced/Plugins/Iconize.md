---
tags: [advanced, plugins]
---

# Iconize Plugin

Iconize (`obsidian-icon-folder`) assigns custom icons to files and folders that appear before the name in the file tree. It also ships a searchable icon picker with several loadable icon packs (Boxicons, Feather, Simple Icons, Tabler, Lucide, …).

> [!warning] File tree with deviations
> Iconize assigns icons via direct DOM access to the file explorer (`fileExplorer.view.fileItems[path]`). Slatebase provides that structure, so icons appear in the file tree. Deviations: the icon appears in addition to Slatebase's own icon. Only expanded folders have entries in `fileItems`. After a rename, Iconize sets the icon again. Similar file-explorer extensions (e.g. File Explorer Note Count, Folder Notes) have not been checked one by one.

---

## Assigning an Icon (Core Feature)

1. Right-click a file or folder in the file tree
2. Select "Change icon" from the context menu
3. Browse or search the icon picker
4. Select an icon

In real Obsidian, the icon then appears before the file/folder name in the file tree. In Slatebase, the picker opens and you can make a selection, but the icon itself usually doesn't show up in the file tree (see the warning above) — the rest of the plugin (settings, icon pack management) works independently of that.

---

## Loading Icon Packs

Iconize downloads additional icon packs as a ZIP from GitHub on demand:

| Icon pack | Description |
|-----------|-------------|
| Boxicons | Large, general-purpose icon set |
| Feather | Minimalist outline icons |
| Simple Icons | Brand and product logos |
| Tabler | Large outline icon set |
| Lucide | Overlaps partly with Slatebase's built-in icons |

The download goes through `requestUrl()` and works in principle in Slatebase, but is also subject to the backend proxy's network allowlist.

---

## Limitations in Slatebase

| Feature | Status |
|---------|--------|
| Install/activate plugin | Works |
| Open and browse icon picker | Works |
| Load icon packs | Works (subject to network allowlist) |
| Show icon in the file tree | Works, with deviations (see above) |
| Icon in note titles/tabs | Not supported |

---

## Icons don't show in Obsidian (only the name appears)

If you also open the same vault in Obsidian, the icon name may show up as text (e.g. `LiFaceGrinning`) instead of the icon.

**Cause:** Slatebase ships a newer Lucide library than the one built into Obsidian. Slatebase's icon picker therefore offers Lucide icons (prefix `Li`) that Obsidian's version doesn't know yet. Iconize only stores the ID. If Obsidian can't find the icon, it shows the name as text. Mostly newer icons are affected, such as the `Face…` icons like `face-grinning`.

**What doesn't help:**
- Loading the "Lucide" pack in Obsidian and setting "Lucide icon pack type" to "Custom". The custom pack uses the prefix `Lu` instead of `Li`, so your stored `Li…` assignments no longer match.
- The `.obsidian/icons/` folder is empty with the "Native" type (the default), which is normal. It's only needed for downloaded packs.

**What helps:** Use icons that exist in both, e.g. `LiSmile` instead of `LiFaceGrinning`. You can check in Obsidian's Iconize picker whether an icon is available there.

> [!note] Note
> This is the most plausible explanation. It was only verified by testing other icons, not against the Lucide version of your Obsidian.

---

> [!tip] Alternative for visible file distinction
> As long as Iconize icons don't reliably show up in the file tree, emoji prefixes in the filename itself (e.g. `📌 Important Note.md`) or consistent naming conventions work better for visual distinction in Slatebase.

> [!todo] Exercise
> 1. Install and activate the Iconize plugin
> 2. Open the icon picker by right-clicking a file in the file tree
> 3. Select an icon from one of the bundled icon packs
> 4. Check whether the icon appears in the file tree
> 5. Load an additional icon pack as a test (e.g. Boxicons)

---

## Related Features

- [[Advanced/Obsidian Plugins]] — Plugin basics
- [[Advanced/Plugins/Calendar]] — Another tested plugin with sidebar integration
