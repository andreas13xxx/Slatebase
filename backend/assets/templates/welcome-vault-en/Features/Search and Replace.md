---
tags: [features]
---

# Search and Replace

Slatebase offers powerful search capabilities — from simple full-text search to regex patterns and batch replace across multiple files.

![[Screenshots/suche-ergebnisse.png]]

*Search results with context lines*

---

## Opening the Search

| Method | Description |
|--------|-------------|
| `Ctrl+Shift+F` | Opens the search panel |
| Command Palette | Search for "Search" |

Search lives in the left sidebar, right next to the file explorer, as in Obsidian. You can drag its tab to the right sidebar, too.

---

## Full-Text Search

Type your query and results appear in real-time:

- Results show the file name, line number, and matching text, with every match highlighted
- Click a result to jump directly to that location
- Accents do not matter: `cafe` finds "Café", `strasse` finds "Straße"

### Several Terms, OR and Parentheses

Search understands the same logic as Obsidian:

| Query | Finds |
|-------|-------|
| `meeting work` | Files containing **both** words, anywhere |
| `"star wars"` | Exactly this phrase |
| `meeting OR meetup` | Files with either word |
| `meeting (work OR club)` | "meeting" plus "work" or "club" |
| `meeting -cancelled` | "meeting", but not "cancelled" |
| `-draft` | Every file **without** "draft" |
| `/\d{4}-\d{2}-\d{2}/` | A regular expression between slashes |

`OR` must be uppercase. A space binds tighter than `OR`: `a b OR c` means `(a b) OR c`.

### Adjusting the Results

A toolbar below the search field holds these tools:

| Tool | Effect |
|------|--------|
| Sort order | By file name, modified time or created time, each ascending or descending |
| Collapse results | Shows only the file names; a click opens one file again |
| Show more context | Shows the lines before and after each match |
| Explain search terms | Explains in words how search reads your query |
| Copy search results | Copies the files as a list of wikilinks, e.g. `- [[Projects/Plan]]` |

---

## Search Options

| Option | Description |
|--------|-------------|
| Case sensitive | Match exact capitalization |
| Regex | Enable regular expression patterns |
| Multi-vault | Search across all your vaults simultaneously |
| Regex toggle | Reads the whole free text as one regular expression (`/…/` works without it) |

---

## Regular Expressions

Enable regex mode to use patterns:

| Pattern | Matches |
|---------|---------|
| `todo\|fixme` | "todo" or "fixme" |
| `\d{4}-\d{2}-\d{2}` | Dates like 2025-01-15 |
| `^# ` | Lines starting with H1 heading |
| `\[[ ]\]` | Unchecked checkboxes |

For more regex details, see [[Advanced/Regex Search|Regex Search]].

---

## Search Operators

Beyond plain text, you can use structured **operators** to narrow your search. Operators are written directly into the search field. Files that already fail on path, name, tag or property are never read.

### Available Operators

| Operator | Example | Description |
|----------|---------|-------------|
| `path:<text>` | `path:projects` | Path contains the text |
| `path:<pattern>` | `path:Projects/**` | Path matches the pattern (`*`, `**`, `?`) |
| `path:/<regex>/` | `path:/^Daily/` | Path matches the regular expression |
| `file:<name>` | `file:meeting` | File name contains the text |
| `file:( … )` | `file:(daily OR weekly)` | Sub-query on the file name |
| `tag:<tag>` | `tag:todo` | Files with the tag, nested ones included (`#todo/today`) |
| `property:<key>` | `property:status` | Only files with the property |
| `property:<key>=<value>` | `property:status=active` | Property with specific value |
| `-path:<pattern>` | `-path:Archive/**` | Exclude path |
| `-tag:<tag>` | `-tag:done` | Exclude tag |
| `-property:<key>` | `-property:draft` | Exclude property |
| `[<key>]` | `[status]` | Short form of `property:<key>` |
| `[<key>:<value>]` | `[status:active]` | Short form of `property:<key>=<value>` |
| `line:( … )` | `line:(flour eggs)` | The sub-query matches on one line |
| `section:( … )` | `section:(flour eggs)` | … below the same heading |
| `block:( … )` | `block:(flour eggs)` | … in the same paragraph |
| `content:( … )` | `content:(flour eggs)` | … anywhere in the file content |
| `task:<text>` | `task:shopping` | Text in a task (`- [ ]` or `- [x]`) |
| `task-todo:<text>` | `task-todo:shopping` | Text in an open task |
| `task-done:<text>` | `task-done:shopping` | Text in a completed task |
| `match-case:<text>` | `match-case:API` | Match this term case-sensitively |
| `ignore-case:<text>` | `ignore-case:api` | Match this term case-insensitively |

A leading `-` excludes files for the text operators too, for example `-content:draft`. The parentheses hold a whole sub-query, with OR and phrases: `line:("whole wheat" (eggs OR milk))`.

### Embedding Search Results in a Note

A code block with the language `query` shows the results of a search live inside the note. Its content is a normal search query, operators included:

````
```query
task-todo:shopping path:Household/**
```
````

The results update when the vault changes. Click a file name to open the note.

### Combining Operators

Operators can be freely combined: with spaces (AND), `OR` and parentheses.

```
tag:project path:Work/** meeting
```

Finds files that have tag `#project` AND are in the `Work/` folder AND contain "meeting". With `tag:project (meeting OR call)` either word is enough.

### Values with Spaces

Use quotes for values containing spaces:

```
property:status="in progress" path:"My Folder/**"
```

### Operator-Only Mode

When you type only operators without free text, Slatebase shows a file list of all matching files (without text snippets):

```
tag:meeting -tag:archived
```

> [!tip] Autocomplete
> Type `tag:` or `property:` and wait — a dropdown shows matching suggestions from your vault. Navigate with arrow keys, select with Enter.

> [!tip] Operator Help
> Click the `?` icon next to the search field for a quick reference of all supported operators.

---

## Replace

### Single Replace

1. Enter your search term
2. Enter the replacement text
3. Click **Replace** next to a file

### Batch Replace

1. Enter search and replacement
2. Click **Replace All** to replace in all files the search found in this vault
3. A confirmation shows how many replacements were made

The search term is what gets replaced: one word, a quoted phrase, or several plain words as one phrase. Operators such as `path:` or `tag:` only narrow the files. A query with `OR`, an exclusion (`-`) or a `/regex/` cannot be replaced; use the regex toggle for that.

> [!warning] Batch Replace
> Replace All modifies multiple files at once. Changes are saved immediately. Use with care — check the preview before confirming.

---

## Multi-Vault Search

When enabled, the search spans all vaults you have access to. Results are grouped by vault name.

---

## Context Lines

Turn on **Show more context** to see the lines before and after each match, so you can identify the right result without opening the file.

---

## Practical Example

Find all unchecked tasks across your vault:

1. Open search with `Ctrl+Shift+F`
2. Enable regex mode
3. Enter: `- \[ \]`
4. Browse results — each is a pending task

---

> [!tip] Search Tips
> - Use quotes for exact phrases: `"project plan"`
> - Combine with tags: search for `#todo` to find all tagged items
> - Use the context to verify results before making changes

> [!todo] Exercise
> 1. Open the search panel with `Ctrl+Shift+F`
> 2. Search for the word "exercise" — how many results appear?
> 3. Try a regex search: `\[\[Features/.*\]\]` (finds all feature links)
> 4. Try replacing "example" with "sample" in a test file
> 5. Search for `exercise OR task` and turn on "Explain search terms"

---

## Related Features

- [[Advanced/Regex Search]] — Advanced regex patterns
- [[Features/Tags and Properties]] — Search by tags
- [[Features/Command Palette]] — Quick file search
