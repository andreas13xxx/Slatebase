---
tags: [fortgeschritten]
---

# Obsidian Plugins

Slatebase bietet eine experimentelle Kompatibilitätsschicht für Obsidian-Plugins. Du kannst ausgewählte Community-Plugins installieren und nutzen — direkt im Browser, ohne Desktop-App.

> [!warning] Kompatibilitätsgrenzen
> Viele Obsidian-Plugins nutzen Desktop-APIs (Node.js, Electron), die im Browser nicht verfügbar sind. Slatebase emuliert nur einen Teil der Obsidian-API. Nicht jedes Plugin funktioniert — erwarte Einschränkungen.

---

## Voraussetzungen

- Feature-Toggle `obsidian-plugin-compat` ist aktiviert (Standard: an, ein Admin kann ihn ausschalten)
- Schreibzugriff auf den Vault (Plugins gehören zum Vault)
- Für die manuelle Installation: das Plugin als ZIP-Datei (von GitHub oder aus `.obsidian/plugins/<id>/` einer bestehenden Obsidian-Installation)

Das gilt für alle Plugin-Guides unten. Die Guides nennen nur noch, was ein einzelnes Plugin zusätzlich braucht.

---

## Plugin installieren

### Aus dem Community-Plugin-Verzeichnis (empfohlen)

Slatebase bindet das offizielle Obsidian Community-Plugin-Verzeichnis direkt ein — rund 6000 Plugins, durchsuchbar ohne manuellen Download.

1. Öffne **Einstellungen → Vault → Plugins**
2. Wechsle zum Tab **"Verfügbare Plugins"**
3. Suche per Textsuche oder filtere nach Kategorie; die Filter "Kompatibel" und "Nicht installiert" grenzen die Liste weiter ein
4. Desktop-only Plugins sind ausgegraut markiert ("Nur Desktop") und lassen sich nicht installieren
5. Klicke **"Installieren"** bei einem Plugin — Slatebase lädt das neueste Release automatisch von GitHub herunter und installiert es
6. Nach Installation: **Aktivierungs-Toggle** einschalten

### Manuell per ZIP-Datei

Für Plugins, die (noch) nicht im offiziellen Verzeichnis gelistet sind, oder für lokale/private Forks.

Eine gültige ZIP enthält mindestens:
- `manifest.json` — Plugin-Metadaten (ID, Name, Version)
- `main.js` — Plugin-Code (JavaScript-Bundle)
- `styles.css` — Optionale Styles

Quellen: GitHub Releases des Plugins oder `.obsidian/plugins/<id>/` aus einer bestehenden Installation.

1. Öffne **Einstellungen → Vault → Plugins** → Tab **"Installierte Plugins"**
2. Klicke **"Plugin installieren"** → ZIP auswählen oder per Drag & Drop
3. Slatebase validiert Manifest und prüft Kompatibilität
4. Nach Installation: **Aktivierungs-Toggle** einschalten
5. Plugin wird geladen, Commands registriert, Styles injiziert

---

## Updates

Im Tab **"Installierte Plugins"** zeigt **"Nach Updates suchen"**, ob neuere Versionen verfügbar sind (installierte Version → neueste Version). Einzelne Plugins lassen sich gezielt aktualisieren, oder alle auf einmal über **"Alle aktualisieren"** (sequentiell, um GitHub-Rate-Limits zu schonen). Bestehende Plugin-Einstellungen (`data.json`) bleiben beim Update erhalten.

Slatebase prüft zusätzlich automatisch alle 24 Stunden im Hintergrund auf Updates und zeigt einen Hinweis, falls welche verfügbar sind.

---

## Kompatibilität

### Gut kompatibel

| Kategorie | Warum |
|-----------|-------|
| UI-Erweiterungen (Status Bar, Icons) | Nutzen CSS + DOM-APIs |
| Sidebar-Panels (Calendar, Outline) | Nutzen `registerView()` |
| Command-Plugins | Nutzen `addCommand()` |
| Markdown-Erweiterungen | Arbeiten mit DOM |

### Nicht kompatibel

| Ursache | Erklärung |
|---------|-----------|
| `isDesktopOnly: true` im Manifest | Plugin deklariert sich als Desktop-exklusiv |
| Node.js-Module (`fs`, `path`, `child_process`) | Im Browser nicht verfügbar |
| Electron-APIs | Desktop-Framework ohne Web-Äquivalent |
| Native Bindings (`better-sqlite3`) | Kompilierte Module |

### Kompatibilitäts-Level

Slatebase zeigt nach Installation einen Level an:
- **Kompatibel** — Keine bekannten Einschränkungen
- **Eingeschränkt** — Einige APIs emuliert, Funktionsverlust möglich
- **Inkompatibel** — Nicht unterstützte APIs, wird wahrscheinlich nicht funktionieren

---

## Getestete Plugins

Diese Plugins wurden getestet und funktionieren in Slatebase:

| Plugin | Kompatibilität | Hinweise |
|--------|---------------|----------|
| Calendar | Gut | Sidebar-Kalender, Daily-Note-Erstellung — ⚠️ seit ~2 Jahren kein Update mehr |
| Dataview | Gut | DQL-Queries funktionieren, DataviewJS eingeschränkt |
| Templater | Gut | Datums-/Datei-Funktionen, keine System-Commands |
| Kanban | Gut | Board-Ansicht, Drag & Drop |
| Leaflet | Gut | Interaktive Karten mit Markern und Routen (GeoJSON, GPX); der Standard-Kartenserver braucht einen API-Schlüssel (siehe Plugin-Guide) |
| Excalidraw | Eingeschränkt | Zeichenwerkzeuge funktionieren, Libraries nicht |
| LiveSync | Eingeschränkt | Periodic/OneShot empfohlen, LiveSync-Modus Timeout-begrenzt |
| Tasks | Gut | Emoji-Signifikatoren, Query-Blöcke, wiederkehrende Aufgaben |
| Advanced Tables | Gut | Auto-Formatierung, Navigation, Sortierung, Formeln |
| Git | Gut | Commit/Push/Pull über HTTPS + PAT, kein SSH |
| Mind Map | Gut | Überschriften/Listen als interaktive Mindmap — ⚠️ Plugin selbst vermutlich kaputt (siehe Plugin-Guide) |
| Editing Toolbar | Gut | Fixe und schwebende Formatierungsleiste |
| Iconize | Teilweise | Icon-Picker funktioniert, Icons im Dateibaum erscheinen zusätzlich zum Slatebase-Icon |
| Day Planner | Gut | Timeline-Ansicht + Time Tracker, mit echtem Plugin-Bundle verifiziert |
| Outliner | Gut | Ganze Äste verschieben/einrücken/zoomen/falten, optionale Vim-Tastenüberschreibung nur bei eingeschaltetem Vim-Modus |
| Nested Properties | Teilweise | Verschachtelte Frontmatter-Objekte als Gruppen im Eigenschaften-Editor (Seitenleiste, Live Preview, Hover-Vorschau, Lese-Ansicht nur Anzeige); frisch angebunden, Bases-Verhalten nicht geprüft |
| Recent Files | Gut | Sidebar-Liste zuletzt geöffneter Notizen, Anpinnen/Ausschließen möglich |
| Importer | Eingeschränkt | Migriert Notion/Evernote/Keep/HTML/Markdown; Apple Notes braucht macOS und funktioniert hier nicht |
| Paste URL into Selection | Gut | URL über eine Markierung einfügen wandelt sie in einen Markdown-Link um |
| Better Word Count | Gut | Erweiterte Statusleisten-Statistik (Sätze, Lesezeit, Seitenanzahl), mit echtem Plugin-Bundle verifiziert |
| Style Settings | Teilweise | Theme-Einstellungen: Variablen wirken voll, Klassen-Schalter nur wo Slatebase das Element hat |
| Maps | Gut | Fügt Bases eine Karten-Ansicht (`type: map`) hinzu — Notizen mit Geokoordinaten als Pins. Slatebase hat keine eingebaute Karte; diese Ansicht kommt nur von diesem Plugin. Demo: [[Fortgeschritten/Bases/Beispiel-Orte (Base)]] |
| Base Graph | Gut | Fügt Bases eine Graph-Ansicht (`type: base-graph`) hinzu — Notizen als kräftegesteuerter Graph. Demo: [[Fortgeschritten/Bases/Beispiel-Aufgaben (Base)]] |
| Bases Charts | Gut | Fügt Bases Balken-/Linien-/Streudiagramme hinzu (`type: chart-bar` usw.). Demo: [[Fortgeschritten/Bases/Beispiel-Aufgaben (Base)]] |
| Bases Timeline View | Gut | Fügt Bases eine Zeitleiste (`type: timeline-view`) hinzu — Notizen mit Start-/Enddatum als Balken. Demo: [[Fortgeschritten/Bases/Beispiel-Projekte (Base)]] |
| QuickAdd | Gut | Einstellungsseite (Choices, Packages, Templates) wird vollständig angezeigt; Choices selbst wurden nicht ausgeführt. Protokoll- und CLI-Handler gibt es in einer Web-App nicht |
| Remotely Save | Gut | Einstellungsseite und Zustimmungsfenster funktionieren; ein Sync gegen einen echten Dienst wurde nicht geprüft |
| Minimal Theme Settings | Gut | Farbschemata und Funktionen des Minimal-Themes; Schalter setzen ihre Klassen auf `<body>` |
| TaskNotes | Teilweise | Aufgaben als Notizen (Status, Priorität und Termine in der Frontmatter) mit Bases-Ansichten für Aufgabenliste, Kanban, Kalender und Mini-Kalender (`type: tasknotesTaskList` usw.). Funktionen, die einen lokalen Server brauchen (HTTP-API, Kalender-Synchronisation), laufen im Browser nicht. Demo: [[Fortgeschritten/Bases/Beispiel-TaskNotes (Base)]] |

Siehe die einzelnen [[Fortgeschritten/Plugins/Calendar|Plugin-Guides]] für detaillierte Kompatibilitäts-Informationen.

> [!tip] Ausprobieren statt raten
> Auch "Eingeschränkt" kann funktionieren — die Analyse ist konservativ. Installiere und teste. Du kannst jederzeit deaktivieren.

---

## Fehlerbehandlung

| Problem | Lösung |
|---------|--------|
| Plugin lädt nicht | Browser-Konsole prüfen (F12), Plugin wird automatisch deaktiviert |
| Styles sehen falsch aus | Plugin-CSS wird per `[data-plugin-id]` auf das Plugin begrenzt. Regeln, die Slatebases eigene Oberfläche umgestalten wollen, greifen deshalb absichtlich nicht — Dark-Mode-Regeln des Plugins dagegen schon |
| App wird langsam | Plugin deaktivieren, Seite neu laden |
| "Umgebung nicht unterstützt" | Plugin ist Desktop-only, kein Workaround |

Slatebase bricht die Plugin-Initialisierung nach 10 Sekunden ab.

---

## Aktivieren / Deaktivieren / Löschen

**Deaktivieren** entfernt: Commands, Views, CSS, Settings-Tabs, Ribbon-Icons. Das Plugin bleibt installiert.

**Löschen** entfernt alle Plugin-Dateien inkl. gespeicherter Einstellungen (unwiderruflich).

---

## Plugin-Einstellungen

Viele Plugins bringen eigene Settings mit:
1. Aktiviere das Plugin
2. In den Einstellungen erscheint ein neuer Plugin-Abschnitt
3. Einstellungen werden pro Vault in `data.json` gespeichert
4. Sie gelten für **alle Nutzer, die den Vault verwenden**, nicht pro Person. Wer eine Einstellung ändert, ändert sie für alle (genau wie beim Theme)
5. Bleiben bei Plugin-Updates erhalten

---

## Technische Details

### Emulierte APIs

- `Plugin`-Lifecycle (`onload`, `onunload`)
- `Vault` (read, create, modify, delete, getAbstractFileByPath)
- `Workspace` (getLeaf, openLinkText, registerView)
- `addCommand()`, `addSettingTab()`, `addStatusBarItem()`
- `registerView()` für Sidebar und Tab-Views
- `registerEditorSuggest()` — Autocomplete-Popover im Editor (Datum, Zeit, etc.)

### Plugin-CSS

Die `styles.css` eines Plugins wird beim Aktivieren geladen und beim Deaktivieren wieder entfernt. Alle Selektoren werden dabei auf das Plugin begrenzt, damit ein Plugin nicht die übrige Oberfläche umbauen kann.

Obsidians Theme- und Plattform-Klassen bleiben davon ausgenommen: Slatebase setzt `theme-dark`/`theme-light` sowie `is-mobile`, `mod-macos` & Co. auf `<body>`, genau wie Obsidian. Regeln wie `.theme-dark .mein-panel { … }` funktionieren deshalb, und Plugins, die zur Laufzeit das Theme abfragen, bekommen die richtige Antwort.

Was **nicht** funktioniert, sind Regeln, die Slatebases eigene Oberfläche umgestalten (Dateibaum, Editor-Bereich, Tab-Leiste) — das ist die bewusste Grenze. Obsidian-Themes sind davon getrennt: Sie werden als eigenes CSS geladen und funktionieren (siehe [[Features/Themes]]).

### Sandbox-Isolation

- Vault-Zugriff nur auf aktiven Vault
- Storage pro Plugin und Vault getrennt
- Netzwerk nur auf erlaubte Domains
- Kein Zugriff auf andere Plugins oder Slatebase-Interna

---

## Plugin-Guides

Ausführliche Anleitungen mit Beispielen und Übungen für getestete Plugins:

| Plugin | Beschreibung | Guide |
|--------|--------------|-------|
| Calendar | Monatskalender + Daily Notes | [[Fortgeschritten/Plugins/Calendar]] |
| Dataview | Vault als abfragbare Datenbank | [[Fortgeschritten/Plugins/Dataview]] |
| Kanban | Visuelle Aufgaben-Boards | [[Fortgeschritten/Plugins/Kanban]] |
| Leaflet | Interaktive Karten mit Markern und Routen | [[Fortgeschritten/Plugins/Leaflet]] |
| Templater | Dynamische Vorlagen mit JavaScript | [[Fortgeschritten/Plugins/Templater]] |
| Excalidraw | Freihand-Zeichnungen und Diagramme | [[Fortgeschritten/Plugins/Excalidraw]] |
| LiveSync | Bidirektionale Vault-Synchronisation | [[Fortgeschritten/Plugins/LiveSync]] |
| Tasks | Aufgabenverwaltung mit Fälligkeiten und Prioritäten | [[Fortgeschritten/Plugins/Tasks]] |
| Advanced Tables | Tabellen-Editor mit Formeln | [[Fortgeschritten/Plugins/Advanced Tables]] |
| Git | Versionierung mit externem Remote-Repository | [[Fortgeschritten/Plugins/Git]] |
| Mind Map | Notizen als interaktive Mindmap darstellen | [[Fortgeschritten/Plugins/Mind Map]] |
| Editing Toolbar | Formatierungsleiste für den Editor | [[Fortgeschritten/Plugins/Editing Toolbar]] |
| Iconize | Individuelle Icons für Dateien und Ordner | [[Fortgeschritten/Plugins/Iconize]] |
| Day Planner | Zeitlich geblockte Aufgaben als visuelle Timeline | [[Fortgeschritten/Plugins/Day Planner]] |
| Nested Properties | Verschachteltes Frontmatter im Eigenschaften-Editor | [[Fortgeschritten/Plugins/Nested Properties]] |
| Outliner | Outline-Bearbeitung für Aufzählungslisten | [[Fortgeschritten/Plugins/Outliner]] |
| Recent Files | Sidebar-Liste zuletzt geöffneter Notizen | [[Fortgeschritten/Plugins/Recent Files]] |
| Importer | Notizen aus Notion, Evernote und mehr migrieren | [[Fortgeschritten/Plugins/Importer]] |
| Paste URL into Selection | Markierung durch Einfügen einer URL in einen Markdown-Link umwandeln | [[Fortgeschritten/Plugins/Paste URL into Selection]] |
| Better Word Count | Erweiterte Statusleisten-Schreibstatistik | [[Fortgeschritten/Plugins/Better Word Count]] |
| Style Settings | Einstellungen von Themes und Snippets | [[Fortgeschritten/Plugins/Style Settings]] |

### Praktische Übungen

- [[Praxis/Plugins/Übersicht]] — Übungsübersicht
- [[Praxis/Plugins/Kanban-Board erstellen]] — Kanban-Board aufbauen
- [[Praxis/Plugins/Dataview Queries]] — Dynamische Queries schreiben

---

## Verwandte Features

- [[Features/Command Palette]] — Plugin-Commands in der Palette
- [[Features/Einstellungen]] — Plugin-Verwaltung
- [[Fortgeschritten/Tastenkürzel anpassen]] — Plugin-Shortcuts konfigurieren
