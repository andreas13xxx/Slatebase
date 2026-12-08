# Timeline (Google-Maps-Verlauf als Markdown) — Requirements

## Kontext

Google Maps liefert den Standortverlauf als `Timeline.json` (Besuche, Fahrten, Rohpfade). Diese Spec beschreibt, wie
Slatebase daraus lesbare Markdown-Dateien im Vault macht, neue Exporte in vorhandene Dateien einmischt, Orte benennt
und eine Karte über das Leaflet-Plugin zeigt.

## Entschieden

| Punkt | Entscheidung |
|---|---|
| Ausgabe | **Eine Datei pro Tag** unter dem Zielordner, z. B. `Timeline/2026/09/2026-09-01.md`, plus eine Übersichtsdatei `Timeline/Übersicht.md` |
| Zielordner | pro Vault einstellbar, Standard `Timeline` |
| Quelle der Wahrheit | Die Markdown-Dateien. Es gibt keine zweite Datenbank. Bearbeiten und Zusammenführen lesen und schreiben dieselben Dateien |
| Ortsnamen | Wahl pro Vault: **keine** (Standard), **OpenStreetMap** (Nominatim), **Google Places** |
| Google-Schlüssel | verschlüsselt im Modul-Geheimnisspeicher (`module-secrets/<vault>/timeline/`), **nicht** im Vault-Schlüsselbund: der Schlüsselbund ist für alle Plugins des Vaults lesbar. Nie in einer Vault-Datei, nie in einer Antwort |
| Datenschutz | Ortsnamen schicken Koordinaten an Dritte. Standard ist „keine“. Die Einstellungen warnen vor dem Einschalten |
| Zuhause/Arbeit | Orte, die Google als `Home` oder `Work` markiert, werden **nie** abgefragt |
| Karte | Leaflet-Plugin. Marker als `leaflet`-Block, Routen als `.geojson` neben der Tagesdatei |
| Feature-Toggle | `timeline`, kalt, standardmäßig **an** (Admin kann es ausschalten) |
| Bearbeiten | Phase 5, optional, eigene Ansicht |

## Nicht-Ziele

- Echtzeit-Standort, Aufzeichnung auf dem Server, Abruf von Google-Konten
- Auswertung der Rohpfade (`timelinePath`) als eigene Linie (v1 nutzt Start/Ende der Fahrten)
- Andere Formate als der Google-Export (GPX, Apple u. a.) in v1
- Eigene Kartenanzeige ohne Leaflet-Plugin

## Anforderungen

### 1. Import

1.1 Ein Nutzer mit Schreibrecht lädt eine `Timeline.json` hoch (`POST /vaults/:vaultId/timeline/import`, multipart).
1.2 Die Datei wird geprüft, bevor etwas geschrieben wird: gültiges JSON, ein Array, jede Zeile hat `startTime` und
    `endTime`. Ungültige Zeilen werden gezählt und gemeldet, der Rest wird verarbeitet.
1.3 Größe: höchstens 50 MB. Die Grenze gilt vor dem vollständigen Lesen.
1.4 Einträge: `visit` (Aufenthalt) und `activity` (Fahrt). `timelinePath` wird ignoriert.
1.5 Zeiten und Tageszuordnung kommen aus dem Offset, den der Google-Export bei jeder Zeit mitschreibt (lokale Zeit vor Ort). Nur eine Zeit ohne Offset fällt auf `Europe/Berlin` zurück.
    Ein Eintrag über Mitternacht gehört zum Tag seines Beginns.
1.6 Die Antwort nennt: Tage angelegt, Tage ergänzt, Einträge neu, Einträge übersprungen, Zeilen ungültig.
1.7 Der Import ist wiederholbar. Derselbe Export zweimal importiert ändert nichts.

### 2. Zusammenführen

2.1 Existiert die Tagesdatei, werden nur **neue** Einträge ergänzt und nach Zeit einsortiert.
2.2 Ein neuer Eintrag gilt als vorhanden, wenn ein vorhandener Eintrag **derselben Art** ihn zu mindestens 50 %
    seiner Dauer überlappt. Dann wird er übersprungen.
2.3 Von Hand geänderte Einträge (Ort, Verkehrsmittel, Name) sind mit `✎` markiert und werden nie überschrieben.
2.4 Von Hand gelöschte Einträge kommen bei einem erneuten Import **nicht** zurück (Grabstein, siehe Design).
2.5 Text außerhalb der Tabelle und der Karte (eigene Notizen im Tag) bleibt unverändert.
2.6 Schreiben ist atomar. Zwei gleichzeitige Importe auf denselben Vault werden nacheinander ausgeführt.
2.7 Ist eine Tagesdatei nicht lesbar zerlegbar (keine erkennbare Tabelle), wird sie **nicht** angefasst. Der Tag
    erscheint in der Antwort als „übersprungen“ mit Grund.

### 3. Dateiformat

3.1 Frontmatter: `timeline: true`, `date`, `km` (Summe der Fahrten), `places` (Zahl der Aufenthalte).
3.2 Eine Tabelle `Zeit | Was | Dauer | Details`. Jede Zeile trägt am Ende einen Kommentar mit dem Eintragsschlüssel,
    den Markdown nicht anzeigt.
3.3 Ein `leaflet`-Block mit einem Marker je Aufenthalt (Anforderung 6).
3.4 `Timeline/Übersicht.md` fasst zusammen: Zeitraum, Fahrten je Verkehrsmittel, wichtigste Orte, Liste der Monate.
    Sie wird bei jedem Import neu erzeugt.
3.5 Die Dateien sind gewöhnliche Notizen: sichtbar, durchsuchbar, im Link-Index, mit Papierkorb, Versionen und
    Aktivitätsverlauf. Jeder Schreibweg läuft über denselben Dienst wie sonst (Nebenwirkungsliste).

### 4. Ortsnamen

4.1 Einstellung pro Vault: `none` | `osm` | `google`. Nur der Vault-Eigentümer ändert sie.
4.2 Bei `none` steht in der Tabelle „Ort“ und der Koordinatenlink. Es geht keine Anfrage nach außen.
4.3 Die Benennung läuft **nach** dem Import im Hintergrund. Der Import antwortet sofort. Ein Statusaufruf zeigt
    Fortschritt (n von m) und Fehler. Die Dateien werden zeilenweise aktualisiert und melden `vault:change`.
4.4 OpenStreetMap: höchstens 1 Anfrage pro Sekunde, `User-Agent` mit Slatebase-Namen und Version, nur
    `nominatim.openstreetmap.org`, ohne Anmeldedaten.
4.5 Google Places: der Schlüssel liegt im Modul-Geheimnisspeicher (`timeline` / `google-places-key`), nicht im Vault-Schlüsselbund. Fehlt er, ist die Wahl
    `google` nicht speicherbar. Ein Test-Aufruf prüft den Schlüssel beim Speichern.
4.6 Ergebnisse werden je Vault zwischengespeichert (Koordinate auf 4 Stellen gerundet, rund 11 m). Ein Ort wird nie
    zweimal abgefragt.
4.7 Fehler einer Anfrage (Netz, Limit, ungültiger Schlüssel) lassen den Ort unbenannt und brechen den Lauf nicht ab.
    Ein ungültiger Schlüssel oder ein Tageslimit beendet den Lauf mit klarer Meldung (Grund steht im Status).
4.8 Alle Ziel-Hosts sind fest (Allowlist, auf jedem Redirect geprüft), Antwortgröße begrenzt. Es gibt keine
    nutzerdefinierte URL.
4.9 Ein neu benannter Ort gilt nicht als „von Hand geändert“.

### 5. Einstellungen und Rechte

5.1 Bereich „Timeline“ in den Einstellungen unter Integrationen, nur mit eingeschaltetem Toggle sichtbar.
5.2 Felder: Zielordner, Ortsnamen-Dienst, Google-Schlüssel (nur schreibbar, nie angezeigt), Routen als GeoJSON
    an/aus, Import-Knopf mit Ergebnisanzeige.
5.3 Import und Einstellungen verlangen Schreibrecht. Lesen verlangt Leserecht.
5.4 Beide Routen sind durch das zentrale Schreib-Limit abgedeckt. Der Import steht zusätzlich in `EXPENSIVE_ROUTE_RULES`.
5.5 Fehlermeldungen nennen den Grund (z. B. „Zeile 12: startTime fehlt“), nicht nur „Fehler“.

### 6. Karte (Leaflet)

6.1 Die Tagesdatei enthält einen `leaflet`-Block mit `id`, Mittelpunkt, `height`, `defaultZoom` und je Aufenthalt
    eine `marker:`-Zeile (Typ, Breite, Länge, Link leer, Beschriftung).
6.2 Ist „Routen“ an, schreibt der Import neben die Tagesdatei `<datum>.geojson` (Linien Start→Ziel je Fahrt, Farbe je
    Verkehrsmittel) und der Block verweist mit `geojson:` darauf.
6.3 Ohne Aufenthalte und ohne Fahrten gibt es keinen Block.
6.4 Die Datei bleibt ohne Leaflet-Plugin lesbar: der Block erscheint dann als Code.

### 7. Bearbeiten (optional, Phase 5)

7.1 Eigene Ansicht `__timeline::<Datum>` für einen Tag: Liste der Einträge. (Die Karte zeigt das Leaflet-Plugin in der Tagesnotiz; die Ansicht selbst zeichnet keine Karte.)
7.2 Ort ändern mit Suche in der Nähe (Dienst aus 4.1, bei `none` nur Freitext), Eintrag löschen, Eintrag hinzufügen,
    Verkehrsmittel ändern.
7.3 Jede Änderung schreibt in die Markdown-Datei (Anforderung 3) und setzt `✎`. Die Ansicht hält keinen eigenen Stand.
7.4 Konflikte (Datei außerhalb geändert) werden erkannt, die Ansicht lädt neu statt zu überschreiben.
7.5 Tastatur und Screenreader: Liste mit Rollen, Fokus-Falle in Dialogen (`useFocusTrap`).

## Sicherheit

- Pfade aus Einstellungen laufen durch `validateFilePath()`. Der Zielordner darf nicht mit `.` beginnen und nicht
  aus dem Vault zeigen.
- Der Upload wird als Daten behandelt: keine Auswertung von Feldern als Pfad oder Befehl, Beschriftungen werden für
  Markdown und das `leaflet`-Blockformat maskiert (`|`, Zeilenumbruch, Backticks).
- Der Google-Schlüssel erscheint in keinem Log und keiner Antwort. Er geht als Header (nicht in der URL) zu `places.googleapis.com`, die Anfrage folgt keiner Weiterleitung.
- Externe Antworten (Namen) gelten als nicht vertrauenswürdig und werden gekürzt (120 Zeichen) und maskiert.
