# OwnTracks — Anforderungen

Die Handy-App [OwnTracks](https://owntracks.org) schickt Standortpunkte per HTTP an Slatebase. Slatebase sammelt sie
je Tag, erkennt Aufenthalte und schreibt sie als Markdown-Datei je Tag. Optional steht eine Kurzliste der Orte
zusätzlich in der Daily Note des Tages.

**Abgrenzung:** Das ist ein eigenes Modul (`backend/src/owntracks/`) mit eigenem Feature-Schalter `owntracks`,
eigenem Ordner und eigenem Dateiformat. Das Timeline-Modul (Google-Import) bleibt unverändert; beide teilen weder
Code noch Dateien.

## 1. Empfang

1.1 Slatebase nimmt OwnTracks-Nachrichten im HTTP-Modus an: `POST /api/v1/owntracks/:vaultId` mit JSON-Body.
1.2 Die Anmeldung ist das Token des Vaults, gesendet als HTTP Basic (Passwort = Token, Benutzername frei, wird als
    Gerätename gemerkt) oder als `Authorization: Bearer <Token>`. Ohne gültiges Token: 401, es wird nichts gespeichert.
1.3 Angenommen werden `_type: location` und `_type: transition`. Alle anderen Typen (`lwt`, `waypoint`, `card`,
    `cmd`, `status` …) werden ohne Fehler ignoriert.
1.4 Die Antwort ist immer `200` mit `[]` (OwnTracks erwartet ein JSON-Array) — auch für ignorierte Typen.
1.5 Ein Punkt wird verworfen, wenn Breite/Länge außerhalb des Bereichs liegen, die Zeit (`tst`) mehr als 1 Tag in der
    Zukunft liegt oder die Genauigkeit (`acc`) schlechter ist als der Grenzwert (Standard 100 m). Der Grund wird in
    der Antwort nicht verraten, im Status des Vaults aber gezählt.
1.6 Derselbe Punkt (Gerät + `tst`) wird nur einmal gespeichert (OwnTracks sendet beim Puffern doppelt).

## 2. Sicherheit

2.1 Das Token ist ein Zufallswert (mind. 32 Byte), wird nur einmal angezeigt; gespeichert wird nur der SHA-256-Hash.
2.2 Der Vergleich läuft zeitkonstant. Fehlversuche sind je IP begrenzt (Sperre nach 10 in 15 Minuten, danach 429).
2.3 Der Empfang ist je Vault begrenzt (120 Anfragen/Minute) und der Body höchstens 64 KB.
2.4 Der Empfang schreibt nur in den eingestellten Ordner und in `.slatebase/owntracks/` — nie an einen Pfad aus
    dem Request. Der Ordnername wird wie beim Timeline-Ordner geprüft (kein `..`, kein versteckter Teil).
2.5 Ein Vault ohne Token nimmt nichts an (401). Das Token kann jederzeit neu erzeugt (altes sofort ungültig)
    oder entfernt werden. Nur der Eigentümer des Vaults darf das.
2.6 Das Token steht nie in Logs, Antworten (außer der Antwort beim Erzeugen) oder URLs.

## 3. Speichern und Tagesdatei

3.1 Jeder angenommene Punkt wird sofort in `.slatebase/owntracks/<JJJJ-MM-TT>.jsonl` geschrieben (angehängt). Das sind
    die Rohdaten; sie sind die Wahrheit, die Markdown-Datei wird daraus abgeleitet.
3.2 Pro Tag und Vault höchstens 5000 Punkte; darüber wird verworfen und gezählt.
3.3 Aus den Punkten eines Tages entstehen **Aufenthalte**: Punkte innerhalb von 100 m, mindestens 10 Minuten
    (einstellbar 5–120). Dazwischen liegen **Wege**. Eine OwnTracks-Region (`inregions`) oder ein
    `transition`-Ereignis liefert den Namen des Ortes; sonst steht die Koordinate mit Link zur Karte.
3.4 Die Tagesdatei heißt `<Ordner>/<JJJJ>/<MM>/<JJJJ-MM-TT>.md` (Standardordner `OwnTracks`) und enthält Kopf
    (`owntracks: true`, `date`, `places`, `km`), eine Tabelle der Aufenthalte und Wege und einen `leaflet`-Kartenblock.
3.5 Nur der Bereich zwischen den Markern `<!--ot:start-->` und `<!--ot:end-->` gehört Slatebase und wird neu
    geschrieben. Alles davor und danach (eigene Notizen) bleibt unverändert.
3.6 Eine Datei, die sich nicht lesen lässt (gesperrt, zu groß, ein Ordner), wird nicht überschrieben. Ein Lesefehler
    heißt nie „Datei fehlt". Die Rohdaten bleiben erhalten; der nächste Lauf versucht es erneut.
3.7 Eine vorhandene Datei am Zielpfad ohne `owntracks: true` im Kopf wird nie überschrieben (eigene Notiz).
3.8 Die Datei wird höchstens alle 60 Sekunden je Vault und Tag neu geschrieben (Zusammenfassen). Unveränderter
    Inhalt wird nicht geschrieben. Geschrieben wird über `VaultService.saveFile` (Versionen, Link-Index, `vault:change`).
3.9 Der Tag richtet sich nach der Zeitzone des Vaults (Einstellung, Standard `Europe/Berlin`).

## 4. Daily Note

4.1 Einstellung `dailyNote` (Standard an): Zusätzlich zur Tagesdatei steht ein Block „Orte" in der Daily Note des Tages.
4.2 Der Pfad der Daily Note kommt aus `.obsidian/daily-notes.json` (`folder`, `format`), wie bei den übrigen Funktionen.
4.3 Der Block steht zwischen `<!--owntracks:start-->` und `<!--owntracks:end-->`, wird dort neu geschrieben und
    am Ende der Notiz angefügt, wenn er fehlt. Text außerhalb bleibt unverändert.
4.4 Eine nicht vorhandene Daily Note wird **nicht** angelegt (sie gehört dem Daily-Note-Ablauf mit Vorlage). Sobald sie
    existiert, trägt der nächste Lauf den Block nach.
4.5 Der Block enthält eine Kurzliste der Aufenthalte (Zeit, Ort, Dauer) und einen Link auf die Tagesdatei.
4.6 Nicht lesbare Daily Note: nicht anfassen, Grund im Status melden.

## 5. Bedienung

5.1 Feature-Schalter `owntracks`, Standard **an** (heiß schaltbar). Ohne Token passiert trotzdem nichts.
5.2 Einstellungen → Integrationen → OwnTracks (nur Eigentümer, nur wenn der Schalter an ist): Token erzeugen/neu/entfernen
    (mit Kopieren und der fertigen URL), Ordner, Daily-Note-Block, Mindestdauer, Genauigkeit, Zeitzone.
5.3 Der Bereich zeigt den Status: letzter Punkt (Zeit, Gerät), Punkte heute, verworfene Punkte, letzter Fehler mit Grund.
5.4 Fehlermeldungen nennen den konkreten Grund (nicht nur „fehlgeschlagen").
5.5 Texte deutsch und englisch (i18n), Barrierefreiheit wie die übrigen Einstellungen.

## 6. Nicht Teil dieser Spec

- Ortsnamen aus Geocoding-Diensten (nur Regionen aus OwnTracks).
- Mehrere Geräte auf einer Karte, Live-Karte, MQTT-Modus.
- Import alter OwnTracks-Aufzeichnungen (`.rec`-Dateien).
- Änderungen am Timeline-Modul.
