# OwnTracks

Slatebase kann Standorte der Handy-App [OwnTracks](https://owntracks.org) annehmen und daraus pro Tag eine Markdown-Datei mit den Orten schreiben. Auf Wunsch kommt derselbe Überblick als Block in die Daily Note des Tages.

Das Feature heißt `owntracks`, ist **standardmäßig an** (hot) und ein eigenes Modul. Es ist unabhängig vom Timeline-Import (Google Maps); beide teilen keine Daten. Nur die Namenssuche nutzt den Namensdienst und den Ortscache der Timeline (s. u.).

## Einrichtung

1. In Slatebase: Einstellungen → Integrationen → **OwnTracks** (gehört zu deinem Konto, nicht zu einem Vault). Wähle dort den **Ziel-Vault**: einen Vault, der dir gehört. Bis einer gewählt ist, nimmt der Server nichts an.
2. **Token erzeugen.** Es wird nur einmal angezeigt. Ein neues Token macht das alte ungültig.
3. In der OwnTracks-App: Modus **HTTP**, URL = die Adresse aus dem Abschnitt (`https://<server>/api/v1/owntracks/<Konto-ID>`; die alte Adresse mit der Vault-ID und das alte Token gehen weiter, solange der Vault dir gehört), Benutzer = ein Gerätename, Passwort = das Token. Bearer funktioniert auch.
4. Der Server muss über HTTPS erreichbar sein (sonst läuft das Token offen durchs Netz).

## Einstellungen

| Feld | Bedeutung | Bereich |
|---|---|---|
| Zielordner | Ort der Tagesdateien: `<Ordner>/JJJJ/MM/JJJJ-MM-TT.md` | kein Teil mit Punkt am Anfang |
| Orte in die Daily Note | schreibt einen Block in die Daily Note | Standard: an |
| Kürzester Aufenthalt | ab wann ein Halt als Ort zählt | 5–120 Minuten |
| Schlechteste Genauigkeit | Punkte mit schlechterer Genauigkeit werden abgelehnt | 10–1000 m |
| Zeitzone | bestimmt, zu welchem Tag ein Punkt gehört | IANA-Name, z. B. `Europe/Berlin` |

## Was geschrieben wird

- **Rohpunkte** liegen unter `.slatebase/owntracks/<Datum>.jsonl` (Rechte 0600, höchstens 5000 pro Tag, doppelte Punkte werden verworfen). Sie sind die Wahrheit; Markdown wird daraus abgeleitet. `.slatebase/*` wird von Git-Sync nicht übertragen.
- **Tagesdatei:** Tabelle der Orte und Wege, eine `leaflet`-Karte und Summen im Frontmatter (`owntracks: true`). Nur der Bereich zwischen `<!--ot:start-->` und `<!--ot:end-->` wird neu geschrieben; Text darum bleibt erhalten. Eine Datei, die nicht von OwnTracks stammt, wird nicht angefasst.
- **Wege in der Karte** (Einstellung „Wege in der Karte zeichnen“, standardmäßig an): neben der Tagesdatei liegt `<Tag>.geojson` mit einer Linie je Weg (höchstens 200 Punkte je Weg). Die Karte verweist mit `geojson: [[…]]` darauf. Ohne Wege wird eine ältere Datei geleert.
- **Namen für unbekannte Orte** (Einstellung „Namen für unbekannte Orte suchen“, standardmäßig aus): Hat das Handy einen Ort nicht benannt (`inregions`/`desc`), fragt der Server im Hintergrund den Dienst, den die Timeline-Einstellungen des Vaults wählen (OpenStreetMap oder Google). Der Name steht danach in Tabelle, Marker und Daily Note. Jeder Ort wird einmal gefragt; die Antwort liegt im Ortscache der Timeline (`.slatebase/timeline-places.json`). Ist dort kein Dienst gewählt, steht das im Status. Die Koordinaten verlassen den Server nur bei eingeschalteter Einstellung.
- **Daily Note:** nur der Block zwischen `<!--owntracks:start-->` und `<!--owntracks:end-->`. Die Daily Note wird **nie angelegt**; fehlt sie, bleibt sie fehlend. Der Pfad folgt `.obsidian/daily-notes.json`.
- Geschrieben wird gebündelt: 60 Sekunden nach dem ersten neuen Punkt, beim Herunterfahren sofort. Unveränderter Inhalt wird nicht neu geschrieben. Die Übersichten (siehe unten) werden seltener geschrieben: die Woche höchstens einmal pro Stunde, Monat und Jahr höchstens einmal pro Tag. Ein Punkt geht dabei nie verloren, denn die Übersichten werden aus den Rohpunkten gerechnet; was wartet, schreibt ein Zeitgeber nach, beim Herunterfahren sofort. „Alle Tage neu schreiben“ schreibt jede Übersicht einmal am Ende. Nach einem Neustart des Servers geht die nächste Tagesschreibung sofort durch.
- **Tagesrahmen:** Jeder Tag beginnt um 00:00 mit einem Ort: dem letzten bekannten Ort der Tage davor (bis zu 7 Tage zurück). Ein vergangener Tag endet um 23:59 mit einem Ort. Der heutige Tag bleibt offen, bis er vorbei ist. Ohne frühere Daten fehlt der Ort am Anfang.
- **Spur der Wege:** Die Punkte eines Wegs (höchstens 300) liegen in `JJJJ-MM-TT.geojson` neben der Tagesdatei. Die Karte zeichnet sie über `geojson:` (4 px). Jeder Weg hat eine eigene Farbe (blau, rot, grün, orange, lila, gelb, braun, schwarz, danach von vorn); die Spalte „Was“ zeigt sie als Kreis (`➡ 🔵 Weg`). Wege ohne Linie haben keinen Kreis. In der Tabelle stehen Start, bis zu acht Zwischenpunkte (`Via 1 2 …`) und Ziel als Links.
- **Fortbewegungsmittel (geschätzt):** Jeder Weg ab 150 m bekommt eine Schätzung aus Tempo und Dauer (`Weg · 🚶 Zu Fuß (geschätzt)`): zu Fuß, Fahrrad, Auto, ÖPNV, Bahn oder Flugzeug. Das Modul kennt keine Karte, darum ist ÖPNV gegen Auto unsicher und Schiffe erkennt es nicht. Ein zu kurzer Weg heißt weiter nur „Weg“.
- **Kartenausschnitt:** Mitte und Zoom rechnet das Modul aus allen Orten und Wegpunkten, damit alles zu sehen ist (ein einzelner Ort: Zoom 15). `maxZoom: 17` erlaubt Straßenniveau; ohne die Angabe hört das Leaflet-Plugin bei Zoom 10 auf. Das `zoomFeatures` des Plugins wird nicht benutzt: in Slatebase passt es den Ausschnitt an, bevor die Karte ihre Größe hat, und zeigt dann die ganze Welt.
- **Nummern:** Tabelle und Marker tragen dieselbe Nummer. In den Tabellen steht derselbe blaue Pin wie in der Karte, eingebettet aus `<Ordner>/pins/pin-1.svg` … `pin-50.svg` (das Modul legt die Dateien an und stellt geänderte wieder her; über 50 steht `📍 #n`). In einer Tagesdatei bekommt ein Ort, an den der Tag zurückkehrt, jedes Mal dieselbe Nummer (ein Ort ist sein Name, ohne Namen seine gerundeten Koordinaten). In den Übersichten ist die Nummer der Rang in der Tabelle der meisten Orte. Im Tab „Bekannte Orte“ tragen Listenzeile und Marker dieselbe laufende Nummer. Die Pins in den Dateien zeigen die Nummer selbst: Das Leaflet-Plugin kann das nicht von sich aus, deshalb trägt das Modul vor jeder Tagesschreibung die Markertypen `owntracks-1` bis `owntracks-50` (Bild-Pins mit Zahl) in die Einstellungen des Plugins ein (`.obsidian/plugins/obsidian-leaflet-plugin/data.json`, `markerIcons`; alles andere dort bleibt). Ist das Plugin nicht installiert, passiert nichts. Eine geöffnete Seite sieht neue Typen erst nach dem Neuladen; bis dahin zeigt sie den normalen Pin. Speichert das Plugin danach seine alten Einstellungen, trägt die nächste Tagesschreibung die Typen wieder ein.
- **Kartenebenen:** Jede Karte hat neben der Voreinstellung des Plugins die Ebenen „Satellit“ (Esri World Imagery), „Straßenkarte“ (OpenStreetMap) und „Gelände“ (OpenTopoMap) sowie das abschaltbare Overlay „Ortsnamen“ (`tileServer:`/`tileOverlay:`), umschaltbar im Ebenen-Schalter der Karte. Die Kacheln lädt der Browser direkt von diesen Servern. Der Tab „Bekannte Orte“ hat einen eigenen Schalter, der Straßenkarte, Satellit und Gelände der Reihe nach zeigt.
- **Übersichten:** Zu jedem Tag schreibt das Modul auch die Woche (`<Ordner>/Übersicht/JJJJ-Www.md`, ISO-Woche), den Monat (`JJJJ-MM.md`) und das Jahr (`JJJJ.md`). Woche und Monat haben eine Zeile pro Tag (km, Orte, Zeit unterwegs, Link zur Tagesdatei), das Jahr eine Zeile pro Monat. Dazu kommen die Summe, die zehn Orte mit der meisten Zeit und eine `leaflet`-Karte dieser Orte. Bei Woche und Monat zeichnet die Karte auch die Wege aller Tage (eine `geojson:`-Zeile je Tag mit Weg); die Jahreskarte zeigt nur Orte, sonst läse das Plugin bis zu 365 Dateien. Wie bei Tagesdateien gehört nur der Bereich zwischen den Markierungen dem Modul; eine fremde Notiz am selben Pfad bleibt unverändert. Die Zeit an einem Ort zählt nur, was die Punkte belegen.
- Mehrere Geräte am selben Tag: Es zählt das Gerät mit den meisten Punkten. Ein einzelner GPS-Ausreißer trennt keinen Aufenthalt.

## Fehler und Zustand

Im Abschnitt „Zustand" stehen der letzte Punkt, die Punkte heute, die Zahl abgelehnter Punkte und der letzte Fehler mit Grund. Eine Datei, die sich nicht lesen lässt, wird nie überschrieben („Lesefehler ≠ Datei fehlt"); der Grund steht im Zustand.

## Sicherheit

- Das Token wird nur als SHA-256-Hash im verschlüsselten Modul-Secret-Store gehalten (`data/module-secrets/<userId>/owntracks/`), nicht im Vault.
- `POST /api/v1/owntracks/:id` hat keine Sitzung und kein CSRF; das Token ist der Nachweis. Falsche Tokens sperren die IP (20 je 10 Minuten), je Nutzer höchstens 120 Anfragen pro Minute, Body höchstens 64 KB. Unbekannte Adressen und falsche Tokens bekommen dieselbe 401-Antwort.
- Antwort an die App ist immer `[]` (HTTP 200); nur ein Speicherfehler gibt 500, damit die App es später erneut sendet.
- Einstellungen, Token und Zustand gehören dem Nutzer; die Orte gehen nur in einen eigenen Vault (siehe `VAULT-ROUTE-AUTHORIZATION.md`). Hatte ein Besitzer OwnTracks in mehreren Vaults, bleibt beim Umzug der erste (nach ID); die anderen werden im Log genannt, ihr Token gilt nicht mehr. Ihre Einstellungen bleiben als `.slatebase/owntracks.json.not-migrated` im Vault liegen, ihr Token-Hash im Modul `owntracks-not-migrated` (nichts liest beides, es geht nur nichts verloren). Rohpunkte und bekannte Orte bleiben im jeweiligen Vault.

Spec: `.kiro/specs/owntracks/`
