# OwnTracks — Design

## Module (Backend)

```
backend/src/owntracks/
├── index.ts            Barrel
├── types.ts            OwnTracksPoint, Stay, Leg, OwnTracksConfig, OwnTracksStatus, I*-Schnittstellen
├── errors.ts           OwnTracksConfigError
├── parse.ts            Nachricht → OwnTracksPoint | null (rein, ohne Dateizugriff)
├── analyze.ts          Punkte eines Tages → Aufenthalte und Wege (rein)
├── render.ts           Tagesdatei, Marker-Bereich, Daily-Note-Block (rein)
├── token.ts            Token erzeugen, hashen, zeitkonstant prüfen
├── config-store.ts     OwnTracksConfigStore (KeyedJsonFileStore, `.slatebase/owntracks.json`)
├── point-store.ts      PointStore: JSONL je Tag unter `.slatebase/owntracks/`
├── service.ts          OwnTracksService: ingest(), Konfiguration, Status, Zusammenfassen der Schreibläufe
└── validation.ts       Zod: Konfiguration, Vault-ID, Ordner
backend/src/api/owntracksRoutes.ts
```

Route → Dienst → Store, wie bei `public-share/`. `parse`, `analyze`, `render` sind rein und einzeln testbar
(auch mit fast-check). Der Dienst bekommt den Dateizugriff über eine eigene Schnittstelle
`IOwnTracksVaultAccess { readText, writeText }` (gleiche Form wie beim Timeline-Zugriff; die
Zusammenstellung in `index.ts` reicht dieselbe Implementierung durch, ohne das Timeline-Modul zu ändern).

## Datenmodell

```ts
interface OwnTracksPoint {
  tst: number            // Sekunden seit 1970 (UTC), vom Gerät
  lat: number; lon: number
  acc?: number           // m
  device: string         // aus dem Benutzernamen, sonst `tid`, sonst "gerät"
  regions?: string[]     // `inregions`
}
interface Stay { start: number; end: number; lat: number; lon: number; name?: string }   // ms
interface Leg  { start: number; end: number; distanceM: number }
```

Zeile in `.slatebase/owntracks/<Tag>.jsonl`: `{"t":1700000000,"a":50.1,"o":8.5,"c":12,"d":"phone","r":["Zuhause"]}`
(kurze Schlüssel, eine Zeile je Punkt). Eine unlesbare Zeile wird beim Lesen übersprungen und gezählt.

## Eingang (`POST /api/v1/owntracks/:vaultId`)

1. Feature-Schalter (`createFeatureGuard`) und Body-Limit 64 KB.
2. IP-Sperre prüfen (Fehlversuche), dann Token prüfen (Basic-Passwort oder Bearer, Hash-Vergleich zeitkonstant).
3. Vault-Limit prüfen (120/min je Vault, `SlidingWindowRateLimiter`).
4. Body mit Zod prüfen (`_type`-Union; unbekannte Typen → ignorieren).
5. `service.ingest(vaultId, device, message)`: Punkt bauen, Prüfungen (Bereich, Zeit, Genauigkeit), Duplikat, anhängen,
   Tag „schmutzig" markieren. Antwort `200 []`.

Die Route steht auf der Allowlist öffentlicher Pfade (`isPublicOwnTracksPath` in `auth/middleware.ts`: nur
`POST /api/v1/owntracks/<vaultId>`, strikt geprüft, ohne Session und CSRF — das Token ist die Anmeldung).
Die Verwaltungsrouten (`/vaults/:vaultId/owntracks/*`) laufen normal mit Session; Schreiben nur Eigentümer.

## Zusammenfassen und Schreiben

`ingest` ruft `schedule(vaultId, date)`. Je (Vault, Tag) läuft ein Timer (60 s, `unref`); weitere Punkte setzen keinen
zweiten. Wenn er feuert (unter `KeyedMutex` je Vault):

1. Punkte des Tages lesen → `analyze` → `render`.
2. Tagesdatei lesen (`null` = fehlt, Fehler = Lauf abbrechen, Grund in den Status). Nur der Marker-Bereich wird ersetzt;
   Datei ohne `owntracks: true` → nicht anfassen (Grund in den Status).
3. Ist der Text gleich, nichts schreiben. Sonst `writeText` + Hook `fileWritten` (Link-Index) und `vault:change`.
4. `dailyNote` an: Pfad aus `daily-notes.json` bestimmen, Datei lesen; fehlt sie, überspringen; sonst Block ersetzen/anhängen.

Beim Start läuft nichts nach; die Rohdaten sind sicher. Der nächste angenommene Punkt eines Tages löst den Lauf wieder aus.
Beim Herunterfahren schreibt `flush()` offene Tage (der Composition Root ruft es in der Shutdown-Kette auf).

## Aufenthalte (`analyze`)

- Punkte nach `tst` sortieren, Duplikate entfernen.
- Laufender Mittelpunkt: Ein Punkt gehört zum Aufenthalt, wenn er höchstens 100 m vom Mittelpunkt der bisherigen
  Punkte entfernt ist. Verlässt ein Punkt den Radius, endet der Aufenthalt; er zählt nur, wenn seine Dauer ≥ Mindestdauer ist.
- Zwischen zwei Aufenthalten liegt ein Weg: Länge = Summe der Haversine-Abstände der Punkte dazwischen
  (Sprünge über 200 km/h werden ignoriert).
- Name: häufigste `inregions`-Angabe der Punkte des Aufenthalts, sonst ein `transition`-Beschreibungstext (`desc`) mit
  `event: enter` im Zeitraum, sonst leer (Anzeige: Koordinate mit Karten-Link).
- Aufenthalte am selben Ort innerhalb einer Stunde werden nicht verschmolzen (ein Weg dazwischen bleibt sichtbar).

## Tagesdatei

````markdown
---
owntracks: true
date: 2026-12-13
places: 3
km: 12.4
---

# So, 13.12.2026

<!--ot:start-->
| Zeit | Was | Dauer | Details |
|---|---|---:|---|
| 08:10–17:30 | 📍 Zuhause | 9 Std 20 Min | [50.1000, 8.5000](https://www.openstreetmap.org/?mlat=50.1&mlon=8.5) |
| 17:30–17:50 | ➡️ Weg | 20 Min | 4.2 km |

```leaflet
id: owntracks-2026-12-13
lat: 50.1
long: 8.5
height: 350px
defaultZoom: 12
marker: default, 50.1, 8.5, , Zuhause
```
<!--ot:end-->
````

Frontmatter und Text außerhalb der Marker bleiben beim Neuschreiben wie sie sind (der Kopf wird nur aktualisiert, wenn
er von Slatebase stammt: `owntracks: true`). Namen werden gegen Tabellen-Zerstörer gesäubert (`|`, Zeilenumbruch, `<!--`).

## Daily-Note-Block

```markdown
<!--owntracks:start-->
## Orte
- 08:10–17:30 Zuhause (9 Std 20 Min)
- 18:05–19:40 [50.2, 8.6](karte)
→ [[OwnTracks/2026/12/2026-12-13|Tagesdatei]]
<!--owntracks:end-->
```

Pfad der Daily Note: `folder` aus `.obsidian/daily-notes.json` plus `format` (Moment-Muster) auf den Tag angewendet.
Die Formatierung nutzt `renderTemplatePlaceholders` aus `@slatebase/shared-contracts` (`{{date:FORMAT}}`), wie die
Daily-Note-Vorlage; `format` kann `/` enthalten (Unterordner). Wird kein Pfad gebildet (ungültig, `..`): nichts schreiben.

## Konfiguration

`.slatebase/owntracks.json` (je Vault, wandert mit dem Vault, aber ohne Rohpunkte — `owntracks/` steht in der
Git-Sync-Ausnahmeliste wie `activity/`; siehe Aufgabe 3):

```ts
interface OwnTracksConfig {
  folder: string            // 'OwnTracks'
  dailyNote: boolean        // true
  minStayMinutes: number    // 10 (5–120)
  maxAccuracyM: number      // 100 (10–1000)
  timezone: string          // 'Europe/Berlin' (IANA, geprüft mit Intl)
}
```

Der Token-Hash steht **nicht** in dieser Datei (sie kann per Git-Sync wandern), sondern im Modul-Geheimnisspeicher
(`ModuleSecretStore`, Modul `owntracks`, Name `token-hash`). Gespeichert wird nur der Hash.

## Routen (Verwaltung, Session, Feature-Schalter)

| Methode | Pfad | Recht | Zweck |
|---|---|---|---|
| GET | `/vaults/:id/owntracks/config` | Eigentümer | Einstellungen + `tokenSet` + Empfangs-URL |
| PUT | `/vaults/:id/owntracks/config` | Eigentümer | Einstellungen ändern |
| POST | `/vaults/:id/owntracks/token` | Eigentümer | Token erzeugen/ersetzen; Antwort enthält das Token einmalig |
| DELETE | `/vaults/:id/owntracks/token` | Eigentümer | Token entfernen |
| GET | `/vaults/:id/owntracks/status` | Eigentümer | Zähler und letzter Fehler |

Alle neuen schreibenden Pfade stehen mit Rate-Limit in `EXPENSIVE_ROUTE_RULES` (Token erzeugen) bzw. haben ein eigenes
Limit (Empfang, in der Ausnahmeliste). Der Empfang prüft nie die Session.

## Status

Nur im Speicher (Einzelprozess): letzter Punkt (Zeit, Gerät), Punkte heute, verworfene Punkte nach Grund, letzter
Schreibfehler. Nach Neustart leer; „Punkte heute" wird beim ersten Abruf aus der Tagesdatei der Rohdaten gezählt.

## Frontend

`components/settings/OwnTracksSection.tsx` (Settings-UI-Primitive), `state/settingsRegistry.ts` (`feature: 'owntracks'`,
Bereich Integrationen), `IApiClient` um fünf Methoden, i18n `settings.owntracks.*` in de.ts und en.ts, axe-Test.
Das Token wird nach dem Erzeugen einmal angezeigt (mit Kopieren), dazu die Empfangs-URL
`<Basis>/api/v1/owntracks/<vaultId>` — Basis aus der Adresse des Browsers.

## Sicherheit (Zusammenfassung)

Token-Hash im Geheimnisspeicher, zeitkonstanter Vergleich, IP-Sperre bei Fehlversuchen, Vault-Limit, Body-Limit,
Zod, keine Pfade aus dem Request, Lesefehler ≠ Datei fehlt, fremde Notizen werden nie überschrieben.
