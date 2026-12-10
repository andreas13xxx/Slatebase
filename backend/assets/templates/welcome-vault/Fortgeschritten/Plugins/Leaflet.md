---
tags: [fortgeschritten, plugins]
---

# Leaflet Plugin

Das Leaflet-Plugin zeigt interaktive Karten direkt in deinen Notizen. Du setzt Marker, verlinkst sie mit Notizen und zeichnest Routen aus GeoJSON- oder GPX-Dateien ein.

---

## Voraussetzungen

- Feature-Toggle `obsidian-plugin-compat` aktiviert
- Leaflet-Plugin installiert und aktiviert
- Plugin-ZIP von GitHub: `obsidian-leaflet-plugin`

---

## Installation

1. **Plugin-Verwaltung** → Tab **"Verfügbare Plugins"** öffnen und nach "Leaflet" suchen
2. **Installieren** klicken, dann den **Aktivierungs-Schalter** einschalten

Nicht gelistet, oder ein bestimmter Fork/eine bestimmte Version nötig? Stattdessen die Plugin-ZIP von GitHub herunterladen und unter **"Installierte Plugins" → Plugin hochladen** verwenden.

---

## Kartenserver einstellen

Der Standard-Kartenserver des Plugins (CARTO) verlangt inzwischen einen API-Schlüssel. Ohne Schlüssel zeigen die Kacheln nur "API KEY REQUIRED".

Ein Server ohne Schlüssel ist OpenTopoMap. Trage in den Leaflet-Einstellungen ein:

| Einstellung | Wert |
|-------------|------|
| Default Tile Server | `https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png` |
| Default Tile Server (Dark Mode) | `https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png` |
| Default Tile Server Subdomains | `a,b,c` |
| Default Tile Server Attribution | `&copy; OpenStreetMap contributors, &copy; OpenTopoMap (CC-BY-SA)` |

> [!warning] OpenStreetMap-Hinweis
> Steht "openstreetmap" in der Server-Adresse, zeigt das Plugin immer einen Hinweis, dass OpenStreetMap seinen Server für Obsidian eingeschränkt hat. Für viele Karten bittet OpenStreetMap um einen eigenen oder bezahlten Kartenserver.

---

## Karte erstellen

Jede Karte ist ein Code-Block mit der Sprache `leaflet`. Die `id` ist Pflicht und muss im Vault eindeutig sein.

````markdown
```leaflet
id: berlin
lat: 52.5200
long: 13.4050
height: 400px
defaultZoom: 12
```
````

### Marker

Pro Marker eine `marker:`-Zeile: Typ, Breite, Länge, optional ein Link und eine Beschreibung.

````markdown
```leaflet
id: berlin-marker
lat: 52.5163
long: 13.3777
defaultZoom: 13
marker: default, 52.5163, 13.3777, [[Start hier]], Brandenburger Tor
marker: default, 52.5186, 13.4081, , Fernsehturm
```
````

> [!info] Meldung in der Konsole
> Mehrere `marker:`-Zeilen sind kein gültiges YAML. Das Plugin schreibt dann "YAML Parsing failed" in die Browser-Konsole und liest die Zeilen selbst. Die Meldung ist harmlos, in Obsidian erscheint sie genauso.

### Routen

Routen kommen aus Dateien im Vault:

| Parameter | Datei | Inhalt |
|-----------|-------|--------|
| `geojson: [[Datei.geojson]]` | GeoJSON | Linien, Flächen, Punkte |
| `gpx: [[Datei.gpx]]` | GPX | Aufgezeichnete Tracks, mit Start und Ziel |

Farben setzt du mit `geojsonColor` und `gpxColor`.

### Wichtige Parameter

| Parameter | Bedeutung |
|-----------|-----------|
| `id` | Eindeutiger Name der Karte (Pflicht) |
| `lat`, `long` | Mittelpunkt |
| `height` | Höhe, z.B. `400px` |
| `defaultZoom`, `minZoom`, `maxZoom` | Zoomstufen |
| `darkMode` | Dunkle Kacheln |
| `zoomFeatures` | Zoomt so, dass alle Marker und Routen sichtbar sind |
| `markerFile` | Marker aus dem Frontmatter (`location`) einer Notiz |

---

## Selbst zeichnen

Rechts unten in jeder Karte gibt es Zeichen-Werkzeuge: Linie, Fläche, Rechteck, freies Malen. Mit dem Linien-Werkzeug klickst du eine Route Punkt für Punkt.

---

## Einschränkungen in Slatebase

| Feature | Status |
|---------|--------|
| Karten, Marker, Zoom | Funktioniert |
| Routen aus GeoJSON und GPX | Funktioniert |
| Einstellungen | Funktioniert |
| Standard-Kartenserver (CARTO) | Braucht API-Schlüssel |

---

## Live-Beispiel

Die folgende Notiz zeigt Karten mit Markern und zwei Routen, wenn das Plugin aktiviert ist:

→ [[Fortgeschritten/Plugins/Beispiel-Karte (Leaflet)]]

---

> [!todo] Übung
> 1. Installiere und aktiviere das Leaflet-Plugin
> 2. Stelle einen Kartenserver ohne Schlüssel ein (siehe oben)
> 3. Öffne das Live-Beispiel und zoome in die Routen
> 4. Erstelle eine eigene Karte mit deinem Wohnort als Marker
> 5. Verlinke den Marker mit einer Notiz

---

## Verwandte Features

- [[Fortgeschritten/Obsidian Plugins]] — Plugin-Grundlagen
- [[Fortgeschritten/Bases/Bases]] — Das Maps-Plugin zeigt Notizen mit Koordinaten als Karte in Bases
