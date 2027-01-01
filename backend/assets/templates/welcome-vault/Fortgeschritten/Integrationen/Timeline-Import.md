---
tags: [features]
---

# Timeline-Import

Der Timeline-Import macht aus dem Standortverlauf von Google Maps (`Timeline.json`) lesbare Notizen: **eine Markdown-Datei pro Tag** mit allen Aufenthalten und Fahrten, dazu eine Übersicht über den ganzen Zeitraum.

> [!warning] Datenschutz
> Ein Standortverlauf zeigt, wo du warst. Die Dateien liegen in deinem Vault auf deinem Server. Nur wenn du unten einen Dienst für **Ortsnamen** wählst, gehen die Koordinaten der Orte an diesen Dienst.

---

## Voraussetzungen

- Feature-Toggle `timeline` aktiviert (siehe [[Admin/Feature-Toggles]]; standardmäßig **an**)
- Ein Vault ist ausgewählt, du darfst darin schreiben
- Die Datei `Timeline.json` aus deinem Google-Export (Format mit `visit` und `activity` oder das neuere Geräte-Format mit `semanticSegments`; beide für denselben Zeitraum zu importieren erzeugt keine doppelten Aufenthalte)

---

## Importieren

1. Öffne die Einstellungen (`Ctrl+,`) und gehe zu **Integrationen → Timeline**
2. Prüfe den **Zielordner** (Standard: `Timeline`). Ändern darf ihn nur, wem der Vault gehört
3. Wähle die `Timeline.json` und klicke **Importieren**

Es entstehen Dateien wie `Timeline/2026/09/2026-09-01.md` und `Timeline/Übersicht.md`. Das Ergebnis nennt, wie viele Tage neu, ergänzt oder unverändert sind. Zeilen, die nicht lesbar waren, stehen mit Grund darunter.

### Mehrfach importieren

Du kannst jederzeit einen neuen Export einspielen. Vorhandene Tage bekommen nur die **neuen** Einträge dazu. Ein zweiter Import derselben Datei ändert nichts.

- Zeilen, die du von Hand geändert hast (mit `✎` markiert), bleiben, wie sie sind.
- Einträge, die du gelöscht hast, kommen nicht zurück.
- Text, den du selbst in einen Tag geschrieben hast, bleibt stehen.
- Eine Tagesdatei, die das Programm nicht lesen kann, wird **nicht angefasst**. Das Ergebnis nennt den Tag und den Grund.

---

## Ortsnamen

Der Import kennt nur Koordinaten. Unter **Ortsnamen** wählst du, woher die Namen kommen:

| Dienst | Was passiert |
|---|---|
| Keine | Nichts verlässt den Server. Orte stehen als Koordinaten mit Karten-Link da |
| OpenStreetMap | Die Koordinaten der Orte gehen an `nominatim.openstreetmap.org` (höchstens eine Anfrage pro Sekunde) |
| Google Places | Die Koordinaten gehen an Google. Du brauchst einen eigenen Schlüssel |

Die Namen kommen **nach** dem Import im Hintergrund dazu. Ein Ort wird nur einmal abgefragt. **Zuhause und Arbeit werden nie abgefragt.** Ein Name ist der nächste Eintrag auf der Karte und kann daneben liegen.

### Google-Schlüssel

Der Schlüssel wird mit einer Testanfrage geprüft und **verschlüsselt auf dem Server** gespeichert, getrennt vom Schlüsselbund des Vaults (den auch Plugins lesen können). Er wird nie wieder angezeigt.

---

## Karte mit dem Leaflet-Plugin

Jede Tagesdatei enthält einen `leaflet`-Block mit einem Marker pro Aufenthalt. Mit dem Leaflet-Plugin siehst du dort eine Karte (siehe [[Fortgeschritten/Plugins/Leaflet]]). Ohne das Plugin erscheint der Block als Text.

Schaltest du **Routen als GeoJSON-Datei** ein, entsteht neben jedem Tag eine `.geojson`-Datei. Die Karte zeichnet die Fahrten dann als Linien.

---

## Einen Tag bearbeiten

Öffne die Befehlspalette (`Ctrl+P`) und wähle **Timeline: Tag bearbeiten**. Steht gerade eine Tagesnotiz offen, öffnet sich dieser Tag, sonst der heutige.

- **Ort ändern**: Name und Koordinaten eines Aufenthalts, auch mit einer Suche in der Nähe (braucht einen Ortsnamen-Dienst)
- **Verkehrsmittel** einer Fahrt ändern
- **Löschen** und **Eintrag hinzufügen**

Jede Änderung schreibt direkt in die Markdown-Datei. Wurde der Tag inzwischen anderswo geändert, lädt die Ansicht ihn neu und lässt die Änderung nicht über neuere Daten laufen.
