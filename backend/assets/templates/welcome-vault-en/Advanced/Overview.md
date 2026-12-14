---
tags: [advanced]
---

# Advanced — Overview

Here you'll find guides for power users. These topics build on the basics and features, showing you how to configure Slatebase in detail and connect it with external systems.

---

## Guides at a Glance

| Guide | Description |
|-------|-------------|
| [[Advanced/Regex Search\|Regex Search]] | Advanced search patterns with regular expressions — character classes, quantifiers, lookahead |
| [[Advanced/Canvas Workflows\|Canvas Workflows]] | Brainstorming, project planning, and mind maps with the Canvas feature |
| [[Advanced/Custom Keybindings\|Custom Keybindings]] | Configure keyboard shortcuts to your needs |
| [[Advanced/MCP Context Server\|MCP Context Server]] | AI integration via the Model Context Protocol |
| [[Advanced/Obsidian Plugins\|Obsidian Plugins]] | Install and use Obsidian plugins |
| [[Advanced/Bases/Bases\|Bases]] | Metadata as a filterable, editable table — with examples |
| [[Advanced/Bases/Bases Plugins\|Bases Plugins]] | Map, graph, charts, timeline and tasks for Bases |

---

## Recommended Order

Depending on your interest, we recommend these entry points:

### For Productivity Optimizers

1. [[Advanced/Custom Keybindings]] — Define your own shortcuts
2. [[Advanced/Regex Search]] — Master complex search patterns
3. [[Advanced/Canvas Workflows]] — Visual planning

### For Tech Enthusiasts

1. [[Advanced/MCP Context Server]] — AI integration
2. [[Advanced/Obsidian Plugins]] — Extend functionality

---

## Prerequisites

These guides assume you're familiar with the **Basics** and **Features**. If you're unsure:

- [[Basics/Getting Started]] — Learn the basic functions
- [[Features/Overview]] — All features at a glance

---

## Experimental Features

Some features described here are marked as **experimental**:

- **MCP Context Server** — AI integration via the Model Context Protocol
- **Obsidian Plugins** — Compatibility layer for Obsidian plugins

These features may change in future versions. They're protected behind feature toggles and must be enabled by an admin. Use them carefully and create backups beforehand.

---

> [!tip] Step by Step
> You don't need to read all advanced guides. Choose the topic that interests you right now. Each guide is self-contained and includes all necessary information.

> [!warning] Experimental Features
> Guides marked "experimental" describe features still in active development. Data backups before use are recommended.

---

## Integrations

Connections that link Slatebase to other services on the server side. The administrator enables them with feature toggles, and you set them up under **Settings → Integrations**.

| Integration | Description |
|-------------|-------------|
| [[Advanced/Integrations/Git Sync\|Git Sync]] | Sync a vault with a Git remote — HTTPS token or SSH key |
| [[Advanced/Integrations/Mail Import\|Mail Import]] | Import email via IMAP as Markdown notes, with a mail view |
| [[Advanced/Integrations/Calendar\|Calendar]] | View Google calendars in the vault (read-only) |
| [[Advanced/Integrations/Timeline Import\|Timeline Import]] | Import the Google Maps location history as daily notes |
| [[Advanced/Integrations/OwnTracks\|OwnTracks]] | Receive locations from your phone, places per day and in the daily note |

Mail Import and Calendar need an OAuth app of your own: [[Features/Google OAuth App]]

---

## Plugin Guides

Detailed guides for individual Obsidian plugins:

| Plugin | Description |
|--------|-------------|
| [[Advanced/Plugins/Advanced Tables\|Advanced Tables]] | Table editor with auto-formatting and tab navigation |
| [[Advanced/Plugins/Better Word Count\|Better Word Count]] | Detailed writing statistics in the status bar |
| [[Advanced/Plugins/Calendar\|Calendar]] | Monthly calendar + daily notes |
| [[Advanced/Plugins/Dataview\|Dataview]] | Vault as queryable database |
| [[Advanced/Plugins/Day Planner\|Day Planner]] | Checkbox lines as a visual daily timeline |
| [[Advanced/Plugins/Editing Toolbar\|Editing Toolbar]] | Formatting toolbar above the editor |
| [[Advanced/Plugins/Excalidraw\|Excalidraw]] | Freehand drawings |
| [[Advanced/Plugins/Git\|Git]] | Vault versioning via a real Git repository |
| [[Advanced/Plugins/Iconize\|Iconize]] | Custom icons for files and folders |
| [[Advanced/Plugins/Importer\|Importer]] | Migrate notes from other apps into Markdown |
| [[Advanced/Plugins/Kanban\|Kanban]] | Visual task boards |
| [[Advanced/Plugins/Leaflet\|Leaflet]] | Interactive maps with markers and routes |
| [[Advanced/Plugins/LiveSync\|LiveSync]] | Vault synchronization |
| [[Advanced/Plugins/Mind Map\|Mind Map]] | Heading structure as an interactive mind map |
| [[Advanced/Plugins/Nested Properties\|Nested Properties]] | Nested frontmatter as collapsible groups in the properties editor |
| [[Advanced/Plugins/Outliner\|Outliner]] | Lists as a real outline editor |
| [[Advanced/Plugins/Paste URL into Selection\|Paste URL into Selection]] | Turn a selection into a link by pasting |
| [[Advanced/Plugins/Recent Files\|Recent Files]] | Sidebar with recently opened notes |
| [[Advanced/Plugins/Style Settings\|Style Settings]] | Theme and snippet settings in one UI |
| [[Advanced/Plugins/Tasks\|Tasks]] | Checkbox lines as task management with query blocks |
| [[Advanced/Plugins/Templater\|Templater]] | Dynamic templates |

Example files for the plugins are in the subfolder `Advanced/Plugins/Examples`.

Exercises: [[Practice/Plugins/Overview|Plugin Exercises]]

---

## Related Areas

- [[Features/Overview]] — Feature reference
- [[Practice/Overview]] — Hands-on exercises
- [[Practice/Plugins/Overview]] — Plugin exercises
- [[Basics/Getting Started]] — Back to the basics
