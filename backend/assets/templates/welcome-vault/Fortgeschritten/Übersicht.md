---
tags: [fortgeschritten]
---

# Fortgeschritten — Übersicht

Hier findest du Guides für Power-User. Diese Themen bauen auf den Grundlagen und Features auf und zeigen dir, wie du Slatebase bis ins Detail konfigurieren und mit externen Systemen verbinden kannst.

---

## Guides im Überblick

| Guide | Beschreibung |
|-------|--------------|
| [[Fortgeschritten/Regex Suche\|Regex Suche]] | Erweiterte Suchmuster mit regulären Ausdrücken — Character Classes, Quantifier, Lookahead |
| [[Fortgeschritten/Canvas Workflows\|Canvas Workflows]] | Brainstorming, Projektplanung und Mindmaps mit dem Canvas-Feature |
| [[Fortgeschritten/Tastenkürzel anpassen\|Tastenkürzel anpassen]] | Keyboard-Shortcuts nach eigenem Bedarf konfigurieren |
| [[Fortgeschritten/MCP Context Server\|MCP Context Server]] | KI-Integration über das Model Context Protocol |
| [[Fortgeschritten/Obsidian Plugins\|Obsidian Plugins]] | Obsidian-Plugins installieren und nutzen |
| [[Fortgeschritten/Bases/Bases\|Bases]] | Metadaten als filterbare, editierbare Tabelle — mit Beispielen |
| [[Fortgeschritten/Bases/Bases Plugins\|Bases Plugins]] | Karte, Graph, Diagramme, Zeitleiste und Aufgaben für Bases |

---

## Empfohlene Reihenfolge

Je nach Interesse empfehlen wir folgende Einstiegspunkte:

### Für Produktivitäts-Optimierer

1. [[Fortgeschritten/Tastenkürzel anpassen]] — Eigene Shortcuts definieren
2. [[Fortgeschritten/Regex Suche]] — Komplexe Suchmuster beherrschen
3. [[Fortgeschritten/Canvas Workflows]] — Visuelle Planung

### Für Technik-Enthusiasten

1. [[Fortgeschritten/MCP Context Server]] — KI-Anbindung
2. [[Fortgeschritten/Obsidian Plugins]] — Funktionen erweitern

---

## Voraussetzungen

Diese Guides setzen voraus, dass du mit den **Grundlagen** und **Features** vertraut bist. Falls du unsicher bist:

- [[Grundlagen/Erste Schritte]] — Die Basis-Funktionen kennenlernen
- [[Features/Übersicht]] — Alle Features im Überblick

---

## Experimentelle Features

Einige der hier beschriebenen Funktionen sind als **experimentell** gekennzeichnet:

- **MCP Context Server** — KI-Anbindung über das Model Context Protocol
- **Obsidian Plugins** — Kompatibilitätsschicht für Obsidian-Plugins

Diese Features können sich in zukünftigen Versionen ändern. Sie sind hinter Feature-Toggles geschützt und müssen vom Admin aktiviert werden. Nutze sie mit Bedacht und erstelle vorher ein Backup.

---

> [!tip] Schritt für Schritt
> Du musst nicht alle Fortgeschritten-Guides lesen. Wähle das Thema, das dich gerade interessiert. Jeder Guide ist in sich abgeschlossen und enthält alle nötigen Informationen.

> [!warning] Experimentelle Features
> Guides mit dem Hinweis "experimentell" beschreiben Funktionen, die sich noch in aktiver Entwicklung befinden. Daten-Backups vor der Nutzung sind empfohlen.

---

## Integrationen

Anbindungen, die Slatebase serverseitig mit anderen Diensten verbinden. Sie werden vom Administrator über Feature-Toggles freigeschaltet und unter **Einstellungen → Integrationen** eingerichtet.

| Integration | Beschreibung |
|-------------|--------------|
| [[Fortgeschritten/Integrationen/Git-Sync\|Git-Sync]] | Vault mit einem Git-Remote synchronisieren — HTTPS-Token oder SSH-Schlüssel |
| [[Fortgeschritten/Integrationen/Mail-Import\|Mail-Import]] | E-Mails per IMAP als Markdown-Notizen importieren, mit Mail-Ansicht |
| [[Fortgeschritten/Integrationen/Kalender\|Kalender]] | Google-Kalender im Vault ansehen (nur lesend) |
| [[Fortgeschritten/Integrationen/Timeline-Import\|Timeline-Import]] | Google-Maps-Standortverlauf als Tagesnotizen importieren |
| [[Fortgeschritten/Integrationen/OwnTracks\|OwnTracks]] | Standorte vom Handy empfangen, Orte pro Tag und in der Daily Note |

Für Mail-Import und Kalender brauchst du eine eigene OAuth-App: [[Features/Google-OAuth-App]]

---

## Plugin-Guides

Detaillierte Anleitungen für einzelne Obsidian-Plugins:

| Plugin | Beschreibung |
|--------|--------------|
| [[Fortgeschritten/Plugins/Advanced Tables\|Advanced Tables]] | Tabellen-Editor mit Auto-Formatierung und Tab-Navigation |
| [[Fortgeschritten/Plugins/Better Word Count\|Better Word Count]] | Detaillierte Schreibstatistiken in der Statusleiste |
| [[Fortgeschritten/Plugins/Calendar\|Calendar]] | Monatskalender + Daily Notes |
| [[Fortgeschritten/Plugins/Dataview\|Dataview]] | Vault als abfragbare Datenbank |
| [[Fortgeschritten/Plugins/Day Planner\|Day Planner]] | Checkbox-Zeilen als visuelle Tages-Timeline |
| [[Fortgeschritten/Plugins/Editing Toolbar\|Editing Toolbar]] | Formatierungsleiste über dem Editor |
| [[Fortgeschritten/Plugins/Excalidraw\|Excalidraw]] | Freihand-Zeichnungen |
| [[Fortgeschritten/Plugins/Git\|Git]] | Vault-Versionierung über ein echtes Git-Repository |
| [[Fortgeschritten/Plugins/Iconize\|Iconize]] | Individuelle Icons für Dateien und Ordner |
| [[Fortgeschritten/Plugins/Importer\|Importer]] | Notizen aus anderen Apps zu Markdown migrieren |
| [[Fortgeschritten/Plugins/Kanban\|Kanban]] | Visuelle Aufgaben-Boards |
| [[Fortgeschritten/Plugins/Leaflet\|Leaflet]] | Interaktive Karten mit Markern und Routen |
| [[Fortgeschritten/Plugins/LiveSync\|LiveSync]] | Vault-Synchronisation |
| [[Fortgeschritten/Plugins/Mind Map\|Mind Map]] | Überschriften-Struktur als interaktive Mindmap |
| [[Fortgeschritten/Plugins/Nested Properties\|Nested Properties]] | Verschachteltes Frontmatter als aufklappbare Gruppen im Eigenschaften-Editor |
| [[Fortgeschritten/Plugins/Outliner\|Outliner]] | Listen als echter Outline-Editor |
| [[Fortgeschritten/Plugins/Paste URL into Selection\|Paste URL into Selection]] | Markierten Text per Einfügen zum Link machen |
| [[Fortgeschritten/Plugins/Recent Files\|Recent Files]] | Seitenleiste mit zuletzt geöffneten Notizen |
| [[Fortgeschritten/Plugins/Style Settings\|Style Settings]] | Einstellungen von Themes und Snippets in einer Oberfläche |
| [[Fortgeschritten/Plugins/Tasks\|Tasks]] | Checkbox-Zeilen als Aufgabenverwaltung mit Query-Blöcken |
| [[Fortgeschritten/Plugins/Templater\|Templater]] | Dynamische Vorlagen |

Beispieldateien zu den Plugins liegen im Unterordner `Fortgeschritten/Plugins/Beispiele`.

Übungen: [[Praxis/Plugins/Übersicht|Plugin-Übungen]]

---

## Verwandte Bereiche

- [[Features/Übersicht]] — Feature-Referenz
- [[Praxis/Übersicht]] — Praktische Übungen
- [[Praxis/Plugins/Übersicht]] — Plugin-Übungen
- [[Grundlagen/Erste Schritte]] — Zurück zu den Grundlagen
