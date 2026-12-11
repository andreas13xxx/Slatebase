---
tags: [advanced, bases, plugins]
---

# Bases Plugins

Slatebase ships the table, gallery, Kanban and list views for [[Advanced/Bases/Bases|Bases]]. Obsidian community plugins add more: a map, a graph, charts, a timeline and task management. This page describes the five plugins and their demo bases.

> [!info] Requirements
> - Obsidian plugin compatibility is on (feature toggle `obsidian-plugin-compat`, see [[Advanced/Obsidian Plugins]])
> - The plugin is installed and enabled (**Settings → Vault → Plugins → Available Plugins**)
> - The `bases` feature toggle is on

Every demo base also has a `type: table` view. Without the matching plugin it falls back to that table instead of staying empty.

| Plugin | View (`type`) | Demo |
|--------|---------------|------|
| [[#Maps]] | `map` | [[Advanced/Bases/Example Places (Base)]] |
| [[#Base Graph]] | `base-graph` | [[Advanced/Bases/Example Tasks (Base)]] |
| [[#Bases Charts]] | `chart-bar`, `chart-line`, `chart-scatter` | [[Advanced/Bases/Example Tasks (Base)]] |
| [[#Bases Timeline View]] | `timeline-view` | [[Advanced/Bases/Example Projects (Base)]] |
| [[#TaskNotes]] | `tasknotesTaskList`, `tasknotesKanban`, `tasknotesCalendar`, `tasknotesMiniCalendar` | [[Advanced/Bases/Example TaskNotes (Base)]] |

---

## Maps

Adds a **map view** to Bases. Slatebase has no built-in map; this view comes only from this plugin. It plots notes with geo coordinates as pins on a map.

**Compatibility:** Good.

**The view in the `.base` file:**

```yaml
views:
  - type: map
    name: "Map"
    coordinates: coordinates
```

`coordinates` names the property that holds the coordinates. The format is `"latitude, longitude"`, for example `"52.5200, 13.4050"`.

**Demo:** [[Advanced/Bases/Example Places (Base)]] reads the five notes in the folder `Advanced/Bases/Example Places` (Berlin, Hamburg, Cologne, Munich, Frankfurt). Each note has the properties `type: place`, `region` and `coordinates`. The base has two views: the map and a table called "List".

> [!tip] Your own map
> Create notes with a `coordinates` property and filter the base on their folder or type. For maps **inside** a note, with markers and routes, use the plugin [[Advanced/Plugins/Leaflet|Leaflet]].

---

## Base Graph

Adds a **graph view** to Bases. The base's notes appear as a force-directed graph. The edges are the wikilinks between those notes.

**Compatibility:** Good.

```yaml
views:
  - type: base-graph
    name: "Connections (graph)"
```

**Demo:** [[Advanced/Bases/Example Tasks (Base)]] contains the graph view. The three example tasks link to each other. Without links there would be nodes but no edges.

> [!note] A different graph
> The plugin's graph shows only the notes of **this base**. The [[Features/Knowledge Graph|Knowledge Graph]] shows all notes in the vault.

---

## Bases Charts

Adds **charts** to Bases: bar, line and scatter.

**Compatibility:** Good.

| `type` | Chart |
|--------|-------|
| `chart-bar` | Bar |
| `chart-line` | Line |
| `chart-scatter` | Scatter |

Pick the X axis with `x` as a property or formula. The Y values come from the numeric columns of the view (`order`).

```yaml
views:
  - type: chart-bar
    name: "Effort (chart)"
    x: file.name
    order:
      - estimate
```

**Demo:** [[Advanced/Bases/Example Tasks (Base)]] contains a bar chart of the effort per task (X = task, Y = `estimate`).

---

## Bases Timeline View

Adds a **timeline** to Bases. Notes with start and end dates appear as bars on a time axis.

**Compatibility:** Good.

```yaml
views:
  - type: timeline-view
    name: "Timeline"
    startField: start
    endField: end
    contentField: file.name
```

| Option | Meaning |
|--------|---------|
| `startField` | Property with the start date |
| `endField` | Property with the end date |
| `contentField` | What the bar shows |

**Demo:** [[Advanced/Bases/Example Projects (Base)]] shows four projects across the year: [[Advanced/Bases/Example Projects/Vault Rollout|Vault Rollout]], [[Advanced/Bases/Example Projects/Training|Training]], [[Advanced/Bases/Example Projects/Legacy Migration|Legacy Migration]] and [[Advanced/Bases/Example Projects/Final Review|Final Review]]. Each note has `start`, `end` and `phase` in its frontmatter.

---

## TaskNotes

Manages **tasks as notes**. Each task is a note with the tag `task`. Status, priority and dates live in the frontmatter. For Bases the plugin provides four views:

| `type` | View |
|--------|------|
| `tasknotesTaskList` | Task list, grouped |
| `tasknotesKanban` | Kanban board |
| `tasknotesCalendar` | Calendar |
| `tasknotesMiniCalendar` | Mini calendar |

**Compatibility:** Partial. Features that need a local server (HTTP API, calendar sync) do not run in the browser.

**A task in the frontmatter:**

```yaml
---
tags:
  - task
title: Check backup
status: open
priority: normal
due: 2026-11-24
scheduled: 2026-11-23
contexts:
  - "@server"
timeEstimate: 30
---
```

| Property | Meaning |
|----------|---------|
| `status` | State, for example `open` or `done` |
| `priority` | Importance |
| `due` | Due date |
| `scheduled` | Scheduled date |
| `contexts` | Contexts such as `@server` |
| `timeEstimate` | Estimated effort in minutes |

**Demo:** [[Advanced/Bases/Example TaskNotes (Base)]] bundles five views over six example tasks:

| View | Shows |
|------|-------|
| Table | All tasks, sorted by due date, with the sum of the effort |
| Task list | Grouped by `status` |
| Kanban board | Columns by `status` |
| Calendar | `due` and `scheduled` in the month |
| Mini calendar (due) | By `due` |

The example tasks' dates lie in late autumn 2026. In the calendar you page there. In the list and board the date does not matter.

---

## Related Features

- [[Advanced/Bases/Bases]] — Everything about Bases
- [[Advanced/Obsidian Plugins]] — Install plugins and compatibility
- [[Advanced/Plugins/Leaflet]] — Maps inside notes
- [[Features/Knowledge Graph]] — Graph of the whole vault
