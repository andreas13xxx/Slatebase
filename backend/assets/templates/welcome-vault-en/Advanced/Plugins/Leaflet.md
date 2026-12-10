---
tags: [advanced, plugins]
---

# Leaflet Plugin

The Leaflet plugin shows interactive maps right inside your notes. You place markers, link them to notes, and draw routes from GeoJSON or GPX files.

---

## Requirements

- Feature toggle `obsidian-plugin-compat` enabled
- Leaflet plugin installed and enabled
- Plugin ZIP from GitHub: `obsidian-leaflet-plugin`

---

## Installation

1. Open **Plugin Management** → tab **"Available Plugins"** and search for "Leaflet"
2. Click **Install**, then turn on the **activation switch**

Not listed, or need a specific fork/version? Download the plugin ZIP from GitHub instead and use **"Installed Plugins" → Upload plugin**.

---

## Set up a tile server

The plugin's default tile server (CARTO) now requires an API key. Without a key, the tiles only show "API KEY REQUIRED".

OpenTopoMap works without a key. Enter this in the Leaflet settings:

| Setting | Value |
|---------|-------|
| Default Tile Server | `https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png` |
| Default Tile Server (Dark Mode) | `https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png` |
| Default Tile Server Subdomains | `a,b,c` |
| Default Tile Server Attribution | `&copy; OpenStreetMap contributors, &copy; OpenTopoMap (CC-BY-SA)` |

> [!warning] OpenStreetMap notice
> If the server address contains "openstreetmap", the plugin always shows a notice that OpenStreetMap restricted its server for Obsidian. For heavy use, OpenStreetMap asks for your own or a paid tile server.

---

## Create a map

Each map is a code block with the language `leaflet`. The `id` is required and must be unique in the vault.

````markdown
```leaflet
id: berlin
lat: 52.5200
long: 13.4050
height: 400px
defaultZoom: 12
```
````

### Markers

One `marker:` line per marker: type, latitude, longitude, optionally a link and a description.

````markdown
```leaflet
id: berlin-markers
lat: 52.5163
long: 13.3777
defaultZoom: 13
marker: default, 52.5163, 13.3777, [[Start here]], Brandenburg Gate
marker: default, 52.5186, 13.4081, , TV Tower
```
````

> [!info] Console message
> Several `marker:` lines are not valid YAML. The plugin then writes "YAML Parsing failed" to the browser console and reads the lines itself. The message is harmless; Obsidian shows it too.

### Routes

Routes come from files in the vault:

| Parameter | File | Contents |
|-----------|------|----------|
| `geojson: [[File.geojson]]` | GeoJSON | Lines, areas, points |
| `gpx: [[File.gpx]]` | GPX | Recorded tracks, with start and end |

Set colors with `geojsonColor` and `gpxColor`.

### Key parameters

| Parameter | Meaning |
|-----------|---------|
| `id` | Unique name of the map (required) |
| `lat`, `long` | Center |
| `height` | Height, e.g. `400px` |
| `defaultZoom`, `minZoom`, `maxZoom` | Zoom levels |
| `darkMode` | Dark tiles |
| `zoomFeatures` | Zooms so all markers and routes are visible |
| `markerFile` | Markers from a note's frontmatter (`location`) |

---

## Draw yourself

Every map has drawing tools in the bottom right: line, area, rectangle, freehand. With the line tool you click a route point by point.

---

## Limitations in Slatebase

| Feature | Status |
|---------|--------|
| Maps, markers, zoom | Works |
| Routes from GeoJSON and GPX | Works |
| Settings | Works |
| Default tile server (CARTO) | Needs an API key |

---

## Live example

The following note shows maps with markers and two routes when the plugin is enabled:

→ [[Advanced/Plugins/Example-Map (Leaflet)]]

---

> [!todo] Exercise
> 1. Install and enable the Leaflet plugin
> 2. Set up a tile server without a key (see above)
> 3. Open the live example and zoom into the routes
> 4. Create your own map with your home town as a marker
> 5. Link the marker to a note

---

## Related features

- [[Advanced/Obsidian Plugins]] — Plugin basics
- [[Advanced/Bases/Bases]] — The Maps plugin shows notes with coordinates as a map in Bases
