---
tags: [features]
---

# Slash Commands

Type `/` in the editor and a menu opens at the cursor. You pick headings, lists, tables and more without remembering Markdown characters.

---

## Use it

1. Type `/` at the start of a line or after a space.
2. Keep typing to filter the list, for example `/tab`.
3. Choose with `↑` and `↓`, confirm with `Enter` or `Tab`.
4. `Esc` closes the menu.

The `/` itself is removed, then the action runs.

---

## The menu

| Entry | Result |
|-------|--------|
| Heading 1 to 3 | Heading |
| Bullet list, Numbered list, Task list | List |
| Quote | Block quote |
| Code block | Code block |
| Callout | Callout box |
| Table | Table |
| Horizontal rule | `---` |
| Internal link | `[[…]]` |
| Insert template | Template from the templates folder |
| Insert date, Insert time | current date, time |

---

## When it does not appear

The menu stays off **inside code, inside wikilinks and inside math**. A `/` in `https://…` or in the middle of a word does not trigger it either.

---

## Same commands as the command palette

The entries call the same commands as the [[Features/Command Palette|command palette]]. Both behave the same.

---

> [!todo] Exercise
> Type `/` on an empty line, choose **Table**, then on the next line **Insert date**.

---

## Related features

- [[Features/Command Palette]] — The same commands by search
- [[Features/Templates and Daily Notes]] — "Insert template"
- [[Features/Callouts]] — The "Callout" entry
