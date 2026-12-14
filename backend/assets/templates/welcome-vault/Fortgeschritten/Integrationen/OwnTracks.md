---
tags: [features]
---

# OwnTracks

Mit OwnTracks schickt dein Handy seine Standorte an deinen Slatebase-Server. Daraus entsteht **eine Markdown-Datei pro Tag** mit den Orten und Wegen. Auf Wunsch kommt derselbe Überblick auch als Block in die **Daily Note** des Tages.

OwnTracks ist ein eigenes Modul. Es ist unabhängig vom [[Fortgeschritten/Integrationen/Timeline-Import|Timeline-Import]] (Google Maps).

> [!warning] Datenschutz
> Standorte zeigen, wo du warst. Alles bleibt auf deinem Server. Der Server muss über **HTTPS** erreichbar sein, sonst läuft das Token offen durchs Netz.

---

## Voraussetzungen

- Feature-Toggle `owntracks` aktiviert (siehe [[Admin/Feature-Toggles]]; standardmäßig **an**)
- Du bist der **Besitzer** des Vaults
- Die App [OwnTracks](https://owntracks.org) auf dem Handy

---

## Einrichten

1. Öffne die Einstellungen (`Ctrl+,`) und gehe zu **Integrationen → OwnTracks**
2. Klicke **Token erzeugen**. Das Token wird **nur einmal** angezeigt. Ein neues Token macht das alte ungültig
3. Stelle die OwnTracks-App auf den Modus **HTTP**
4. URL: die Adresse aus dem Abschnitt (`https://<server>/api/v1/owntracks/<vaultId>`)
5. Benutzer: ein Gerätename. Passwort: das Token

Die App antwortet immer ohne Inhalt. Fehlgeschlagene Sendungen schickt sie später erneut.

---

## Einstellungen

| Feld | Bedeutung |
|---|---|
| Zielordner | Hier liegen die Tagesdateien: `<Ordner>/JJJJ/MM/JJJJ-MM-TT.md` |
| Orte in die Daily Note | Schreibt einen Block in die Daily Note (Standard: an) |
| Kürzester Aufenthalt | Ab wann ein Halt als Ort zählt (5 bis 120 Minuten) |
| Schlechteste Genauigkeit | Ungenauere Punkte werden abgelehnt (10 bis 1000 m) |
| Zeitzone | Bestimmt, zu welchem Tag ein Punkt gehört, z. B. `Europe/Berlin` |

---

## Was geschrieben wird

- **Tagesdatei:** eine Tabelle der Orte und Wege, eine `leaflet`-Karte (siehe [[Fortgeschritten/Plugins/Leaflet]]) und Summen im Frontmatter. Nur der Bereich zwischen den Markierungen wird neu geschrieben. **Text, den du darum schreibst, bleibt.** Eine Datei, die nicht von OwnTracks stammt, wird nicht angefasst
- **Daily Note:** nur der Block zwischen `<!--owntracks:start-->` und `<!--owntracks:end-->`. Die Daily Note wird **nie angelegt**. Fehlt sie, bleibt sie fehlend. Der Pfad folgt deiner Daily-Notes-Einstellung
- **Rohpunkte** liegen im versteckten Ordner `.slatebase/owntracks/`. Sie sind die Quelle, das Markdown wird daraus abgeleitet. Git-Sync überträgt sie nicht

Geschrieben wird gebündelt: etwa 60 Sekunden nach dem ersten neuen Punkt. Mehrere Geräte am selben Tag: Es zählt das Gerät mit den meisten Punkten.

---

## Zustand und Fehler

Im Abschnitt **Zustand** siehst du den letzten Punkt, die Punkte von heute, abgelehnte Punkte und den letzten Fehler mit Grund. Eine Datei, die sich nicht lesen lässt, wird nie überschrieben. Der Grund steht dann im Zustand.

---

## Sicherheit

- Vom Token wird nur ein Hash gespeichert, verschlüsselt und nicht im Vault
- Falsche Tokens sperren die IP für eine Weile. Pro Vault gibt es höchstens 120 Anfragen pro Minute
- Unbekannte Vaults und falsche Tokens bekommen dieselbe Antwort
