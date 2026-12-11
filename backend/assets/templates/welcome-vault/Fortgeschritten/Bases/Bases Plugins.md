---
tags: [fortgeschritten, bases, plugins]
---

# Bases Plugins

Slatebase bringt für [[Fortgeschritten/Bases/Bases|Bases]] die Ansichten Tabelle, Galerie, Kanban und Liste mit. Weitere Ansichten liefern Obsidian-Community-Plugins: eine Karte, einen Graphen, Diagramme, eine Zeitleiste und eine Aufgabenverwaltung. Diese Seite beschreibt die fünf Plugins und ihre Demo-Bases.

> [!info] Voraussetzungen
> - Die Obsidian-Plugin-Kompatibilität ist aktiv (Feature-Toggle `obsidian-plugin-compat`, siehe [[Fortgeschritten/Obsidian Plugins]])
> - Das jeweilige Plugin ist installiert und aktiviert (**Einstellungen → Vault → Plugins → Verfügbare Plugins**)
> - Das Feature-Toggle `bases` ist aktiv

Jede Demo-Base enthält zusätzlich eine `type: table`-Ansicht. Ohne das passende Plugin fällt sie auf diese Tabelle zurück, statt leer zu bleiben.

| Plugin | Ansicht (`type`) | Demo |
|--------|------------------|------|
| [[#Maps]] | `map` | [[Fortgeschritten/Bases/Beispiel-Orte (Base)]] |
| [[#Base Graph]] | `base-graph` | [[Fortgeschritten/Bases/Beispiel-Aufgaben (Base)]] |
| [[#Bases Charts]] | `chart-bar`, `chart-line`, `chart-scatter` | [[Fortgeschritten/Bases/Beispiel-Aufgaben (Base)]] |
| [[#Bases Timeline View]] | `timeline-view` | [[Fortgeschritten/Bases/Beispiel-Projekte (Base)]] |
| [[#TaskNotes]] | `tasknotesTaskList`, `tasknotesKanban`, `tasknotesCalendar`, `tasknotesMiniCalendar` | [[Fortgeschritten/Bases/Beispiel-TaskNotes (Base)]] |

---

## Maps

Fügt Bases eine **Kartenansicht** hinzu. Slatebase hat keine eingebaute Karte; diese Ansicht kommt nur von diesem Plugin. Es zeichnet Notizen mit Geokoordinaten als Pins auf eine Karte.

**Kompatibilität:** Gut.

**Die Ansicht in der `.base`-Datei:**

```yaml
views:
  - type: map
    name: "Karte"
    coordinates: coordinates
```

`coordinates` nennt die Property mit den Koordinaten. Das Format ist `"Breite, Länge"`, zum Beispiel `"52.5200, 13.4050"`.

**Demo:** [[Fortgeschritten/Bases/Beispiel-Orte (Base)]] liest die fünf Notizen im Ordner `Fortgeschritten/Bases/Beispiel-Orte` (Berlin, Hamburg, Köln, München, Frankfurt am Main). Jede Notiz hat die Properties `type: place`, `region` und `coordinates`. Die Base hat zwei Ansichten: die Karte und eine Tabelle „Liste".

> [!tip] Eigene Karte
> Lege Notizen mit einer `coordinates`-Property an und filtere in der Base auf ihren Ordner oder Typ. Für Karten **in** einer Notiz, mit Markern und Routen, gibt es das Plugin [[Fortgeschritten/Plugins/Leaflet|Leaflet]].

---

## Base Graph

Fügt Bases eine **Graph-Ansicht** hinzu. Die Notizen der Base erscheinen als kräftegesteuerter Graph. Die Kanten sind die Wikilinks zwischen diesen Notizen.

**Kompatibilität:** Gut.

```yaml
views:
  - type: base-graph
    name: "Verknüpfungen (Graph)"
```

**Demo:** [[Fortgeschritten/Bases/Beispiel-Aufgaben (Base)]] enthält die Ansicht „Verknüpfungen (Graph)". Die drei Beispiel-Aufgaben (Vault einrichten, Dokumentation prüfen, Projektantrag schreiben) verlinken aufeinander. Ohne Links gäbe es Knoten, aber keine Kanten.

> [!note] Anderer Graph
> Der Graph des Plugins zeigt nur die Notizen **dieser Base**. Alle Notizen des Vaults zeigt der [[Features/Knowledge Graph|Knowledge Graph]].

---

## Bases Charts

Fügt Bases **Diagramme** hinzu: Balken, Linien und Streudiagramm.

**Kompatibilität:** Gut.

| `type` | Diagramm |
|--------|----------|
| `chart-bar` | Balken |
| `chart-line` | Linie |
| `chart-scatter` | Streudiagramm |

Die X-Achse wählst du mit `x` als Property oder Formel. Die Y-Werte kommen aus den Zahlen-Spalten der Ansicht (`order`).

```yaml
views:
  - type: chart-bar
    name: "Aufwand (Diagramm)"
    x: file.name
    order:
      - estimate
```

**Demo:** [[Fortgeschritten/Bases/Beispiel-Aufgaben (Base)]] enthält die Ansicht „Aufwand (Diagramm)". Sie zeigt den Aufwand je Aufgabe als Balken (X = Aufgabe, Y = `estimate`).

---

## Bases Timeline View

Fügt Bases eine **Zeitleiste** hinzu. Notizen mit Start- und Enddatum erscheinen als Balken auf einer Zeitachse.

**Kompatibilität:** Gut.

```yaml
views:
  - type: timeline-view
    name: "Zeitleiste"
    startField: start
    endField: end
    contentField: file.name
```

| Option | Bedeutung |
|--------|-----------|
| `startField` | Property mit dem Startdatum |
| `endField` | Property mit dem Enddatum |
| `contentField` | Was auf dem Balken steht |

**Demo:** [[Fortgeschritten/Bases/Beispiel-Projekte (Base)]] zeigt vier Projekte über das Jahr: [[Fortgeschritten/Bases/Beispiel-Projekte/Vault-Rollout|Vault-Rollout]], [[Fortgeschritten/Bases/Beispiel-Projekte/Schulungen|Schulungen]], [[Fortgeschritten/Bases/Beispiel-Projekte/Migration Altbestand|Migration Altbestand]] und [[Fortgeschritten/Bases/Beispiel-Projekte/Abschlussreview|Abschlussreview]]. Jede Notiz hat `start`, `end` und `phase` in der Frontmatter.

---

## TaskNotes

Verwaltet **Aufgaben als Notizen**. Jede Aufgabe ist eine eigene Notiz mit dem Tag `task`. Status, Priorität und Termine stehen in der Frontmatter. Für Bases liefert das Plugin vier Ansichten:

| `type` | Ansicht |
|--------|---------|
| `tasknotesTaskList` | Aufgabenliste, gruppiert |
| `tasknotesKanban` | Kanban-Board |
| `tasknotesCalendar` | Kalender |
| `tasknotesMiniCalendar` | Mini-Kalender |

**Kompatibilität:** Teilweise. Funktionen, die einen lokalen Server brauchen (HTTP-API, Kalender-Synchronisation), laufen im Browser nicht.

**Eine Aufgabe in der Frontmatter:**

```yaml
---
tags:
  - task
title: Backup prüfen
status: open
priority: normal
due: 2026-11-24
scheduled: 2026-11-23
contexts:
  - "@server"
timeEstimate: 30
---
```

| Property | Bedeutung |
|----------|-----------|
| `status` | Zustand, zum Beispiel `open` oder `done` |
| `priority` | Wichtigkeit |
| `due` | Fällig am |
| `scheduled` | Geplant für |
| `contexts` | Kontexte wie `@server` |
| `timeEstimate` | Geschätzter Aufwand in Minuten |

**Demo:** [[Fortgeschritten/Bases/Beispiel-TaskNotes (Base)]] bündelt fünf Ansichten über sechs Beispiel-Aufgaben:

| Ansicht | Zeigt |
|---------|-------|
| Tabelle | Alle Aufgaben, nach Fälligkeit sortiert, mit Summe des Aufwands |
| Aufgabenliste | Gruppiert nach `status` |
| Kanban-Board | Spalten nach `status` |
| Kalender | `due` (fällig) und `scheduled` (geplant) im Monat |
| Mini-Kalender (fällig) | Nach `due` |

Die Termine der Beispiel-Aufgaben liegen im Spätherbst 2026. Im Kalender blätterst du dorthin. In Liste und Board spielt das Datum keine Rolle.

---

## Verwandte Features

- [[Fortgeschritten/Bases/Bases]] — Alles über Bases
- [[Fortgeschritten/Obsidian Plugins]] — Plugins installieren und Kompatibilität
- [[Fortgeschritten/Plugins/Leaflet]] — Karten in Notizen
- [[Features/Knowledge Graph]] — Graph des ganzen Vaults
