---
tags: [features]
---

# Workspaces

A workspace saves your current layout under a name: the split panes, the open tabs and both side panels. Later you switch back with one command, for example between "Writing" and "Research".

---

## Save a layout

1. Arrange tabs, [[Features/Split Panes|split panes]] and side panels.
2. Open the command palette (`Ctrl+P`).
3. Choose **Workspaces: Save current layout**.
4. Type a name and confirm.

If the name exists, Slatebase asks again before overwriting.

---

## Load a layout

1. Command palette → **Workspaces: Load layout**.
2. Choose a workspace.

In the list you can **rename** and **delete** entries.

---

## What is saved

- The split into panes
- The open tabs
- The layout of both side panels

The content of your notes is **not** copied. If a tab points to a deleted file, the rest still loads. Only that tab is missing.

---

## Where are they stored?

Layouts live in the vault at `.obsidian/workspaces.json`, in Obsidian's format. Everyone who opens the vault sees the same workspaces. You need write access to save.

---

> [!todo] Exercise
> Save your layout as "Writing". Then open two notes side by side, save that as "Compare" and switch between them.

---

## Related features

- [[Features/Split Panes]] — Several notes side by side
- [[Features/Command Palette]] — Start commands
- [[Features/Vault Management]] — Vault permissions
