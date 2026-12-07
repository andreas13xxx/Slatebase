# Timeline — Design

## Module (Backend)

```
backend/src/timeline/
├── index.ts              Barrel
├── types.ts              TimelineEntry, ParsedDay, TimelineConfig, ImportResult, GeocodeStatus, ITimelineService
├── errors.ts             TimelineParseError, TimelineTooLargeError, TimelineDayUnreadableError, TimelineConfigError
├── validation.ts         Zod: Config, Import-Felder, Kartenpunkte
├── google-parser.ts      Google-Export → TimelineEntry[] (rein, ohne Dateizugriff)
├── day-file.ts           Tagesdatei lesen/schreiben (rein): parseDay(), renderDay(), mergeEntries()
├── geojson.ts            Routen → GeoJSON
├── overview.ts           Übersichtsdatei rendern
├── config-store.ts       TimelineConfigStore (KeyedJsonFileStore, `.slatebase/timeline.json`)
├── place-cache.ts        PlaceCache (KeyedJsonFileStore, `.slatebase/timeline-places.json`)
├── geocoder.ts           IGeocoder; NominatimGeocoder, GooglePlacesGeocoder (über shared/guarded-fetch.ts)
├── geocode-job.ts        GeocodeJob: Warteschlange, 1 Anfrage/s bei OSM, Status je Vault
└── timeline-service.ts   TimelineService: import(), setConfig(), status()
backend/src/api/timelineRoutes.ts
```

Route → Dienst → Store, wie bei `public-share/`. Die Reinfunktionen (`google-parser`, `day-file`, `geojson`,
`overview`) haben keinen Dateizugriff und sind einzeln testbar (auch mit fast-check, `.pbt.test.ts`).

## Datenmodell

```ts
type EntryKind = 'visit' | 'trip'
interface TimelineEntry {
  key: string            // `v|2026-09-01T18:55` oder `t|2026-09-01T18:35`  (Art + Beginn, Minute, Zone Berlin)
  kind: EntryKind
  start: string; end: string          // ISO mit Offset
  // visit
  placeId?: string; lat?: number; lon?: number; semantic?: 'home' | 'work' | 'other'
  name?: string                       // Ortsname, falls bekannt
  // trip
  mode?: 'car' | 'walk' | 'bike' | 'train' | 'bus' | 'plane' | 'other'
  distanceM?: number; from?: LatLon; to?: LatLon
  edited: boolean                     // ✎
}
```

## Tagesdatei

````markdown
---
timeline: true
date: 2026-09-01
km: 23.1
places: 4
---

# Mo, 01.09.2026

| Zeit | Was | Dauer | Details |
|---|---|---:|---|
| 18:35–18:55 | 🚗 Auto | 20 Min | 10.4 km · [50.1357, 8.5104](…) → [50.0665, 8.4920](…) <!--tl:t|2026-09-01T18:35--> |
| 18:55–18:58 | 📍 Ort ✎ | 2 Min | [50.0667, 8.4911](…) <!--tl:v|2026-09-01T18:55--> |

```leaflet
id: timeline-2026-09-01
lat: 50.0667
long: 8.4911
height: 350px
defaultZoom: 12
marker: default, 50.0667, 8.4911, , 18:55 Ort
geojson: [[Timeline/2026/09/2026-09-01.geojson]]
```

<!--tl:deleted v|2026-09-01T19:10-->
````

- Den Eintragsschlüssel trägt der Kommentar am Zeilenende. `parseDay()` liest nur Tabellenzeilen mit diesem Kommentar.
  Zeilen ohne Kommentar (von Hand eingefügt) bleiben unverändert erhalten und zählen als eigener Eintrag mit `edited`.
- **Grabsteine** (Anforderung 2.4): `<!--tl:deleted KEY-->` am Dateiende, eine Zeile je gelöschtem Eintrag. Der Import
  überspringt Schlüssel mit Grabstein. Die Ansicht aus Phase 5 schreibt sie.
- Den Block `leaflet` erzeugt der Dienst neu (immer aus der Tabelle abgeleitet), alles, was außerhalb von Tabelle,
  `leaflet`-Block und Grabsteinen steht, bleibt als Text unverändert (2.5).
- Zerlegen schlägt fehl (z. B. Tabellenkopf fehlt, Frontmatter ohne `timeline: true`): `TimelineDayUnreadableError`,
  Tag wird nicht geschrieben (2.7).

## Zusammenführen

`mergeEntries(existing, incoming, tombstones)`:

1. Für jeden `incoming` gleicher Art: überlappt er einen `existing` zu ≥ 50 % seiner Dauer → überspringen.
2. Schlüssel in Grabsteinen → überspringen.
3. Sonst ergänzen. Ergebnis nach `start` sortieren, Schlüssel bei Kollision mit Suffix `#2` eindeutig machen.
4. `existing` mit `edited` bleibt unverändert, auch wenn `incoming` den Eintrag überlappt.

Der Schlüssel allein genügt nicht, weil Google beim erneuten Export Segmente verschieben kann (daher die
Überlappungsregel). Die Eigenschaft „zweimal importieren ändert nichts“ (1.7) wird per Property-Test geprüft.

## Schreiben

Pro Tag in dieser Reihenfolge, unter einem `KeyedMutex` je Vault (2.6):

1. Datei lesen (falls vorhanden) → `parseDay`.
2. `mergeEntries` → `renderDay`.
3. Über `VaultService.saveFile()` schreiben. Das liefert Versionen, Link-Index und `vault:change` wie überall sonst.
   `recordActivity` mit `origin: 'timeline'` (neuer Ursprungstyp, Frontend-Badge ergänzen, siehe Aktivitätsleiste).
4. `.geojson` über denselben Weg (Binär/Text, über `saveFile`).

Der Lock umschließt den **ganzen** Import. Tagesdateien liegen unter `<Ziel>/<JJJJ>/<MM>/<JJJJ-MM-TT>.md`.
Viele Tage (Import eines Jahres) erzeugen bis zu ~370 Dateien. Obergrenze je Aufruf: 1000 Tage. Mehr wird abgelehnt
mit Grund.

Die Aktivitätsleiste würde bei vielen Dateien geflutet: Der Import schreibt höchstens **ein** `sync`-artiges Ereignis
pro Aufruf (`timeline.imported`), keine Einzelereignisse je Tag (gleiche Regel wie bei git-sync ab 500 Dateien). Der
`ActivityEventType` ist ein Mehrdateien-Vertrag (siehe lessons-learned): Backend-Union, Frontend-Union,
`ACTIVITY_EVENT_META`, `ALL_LANES`, `EVENT_TYPES` in `activityRoutes.ts` werden zusammen angefasst.

## Ortsnamen

```ts
interface IGeocoder {
  /** Name und Anschrift für einen Punkt, oder null. */
  reverse(lat: number, lon: number): Promise<PlaceName | null>
  /** Phase 5: Orte in der Nähe, nach Nähe sortiert, höchstens 10. */
  nearby(lat: number, lon: number): Promise<PlaceName[]>
}
```

- `NominatimGeocoder`: `GET https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&accept-language=de`.
  Nähe-Suche: `search` mit `viewbox` + `bounded=1`.
- `GooglePlacesGeocoder`: Places API (New), `places:searchNearby` mit `locationRestriction` (Kreis, 30 m) und
  Feldmaske `places.displayName,places.formattedAddress`. Schlüssel im Header `X-Goog-Api-Key`, nicht in der URL.
  Der Schlüssel kommt aus `KeychainService.get(vaultId, 'timeline-google-places-key')` bei jedem Lauf (nie im
  Speicher gehalten, nie geloggt).
- Beide über `shared/guarded-fetch.ts` (Host-Allowlist je Weiterleitung, Größenlimit, keine Anmeldedaten außer dem
  Google-Header). Neue Hosts: `nominatim.openstreetmap.org`, `places.googleapis.com`.
- `GeocodeJob`: eine Warteschlange je Vault, Zustand `idle | running | done | error`, `done/total`, `lastError`.
  Start nach `import()` mit den Orten, die noch keinen Namen haben und nicht `home`/`work` sind. Aktualisiert
  Dateien gebündelt je Tag (ein Schreibvorgang je Tag, nicht je Ort).
- Zustand nur im Speicher (Einzelprozess-Betrieb, siehe AGENTS.md). Nach Neustart startet der Nutzer den Lauf über
  „Namen ergänzen“ erneut. Der Cache sorgt dafür, dass nichts doppelt abgefragt wird.

## Routen (HTTP)

| Methode | Pfad | Recht | Zweck |
|---|---|---|---|
| GET | `/vaults/:id/timeline/config` | lesen | Einstellungen (Schlüssel nur als `googleKeySet: boolean`) |
| PUT | `/vaults/:id/timeline/config` | schreiben (Eigentümer) | Einstellungen speichern |
| PUT | `/vaults/:id/timeline/google-key` | schreiben (Eigentümer) | Schlüssel in den Schlüsselbund, prüft ihn mit einer Testanfrage |
| POST | `/vaults/:id/timeline/import` | schreiben | Upload + Merge |
| GET | `/vaults/:id/timeline/status` | lesen | Fortschritt der Benennung |
| POST | `/vaults/:id/timeline/names` | schreiben | Benennung neu starten |
| GET | `/vaults/:id/timeline/nearby?lat&lon` | schreiben | Phase 5 |

Feature-Guard `timeline` auf allen. Zod auf Params/Query/Body. Fehlerformat `{ code, message, timestamp }`.

## Frontend

- `components/settings/TimelineSection.tsx` (Integrationen, `feature: 'timeline'` in `settingsRegistry.ts`).
- API-Methoden in `IApiClient` + `ApiClient`, Typen in `types.ts`, i18n `timeline.*` in `de.ts` und `en.ts`.
- Phase 5: Tab `__view::timeline` (`components/timeline/TimelineDayView.tsx`) mit Liste, Dialogen (`useFocusTrap`),
  gemeinsamer Parser über `shared-contracts/` (`parseDay`/`renderDay` dort ablegen, damit Backend und Ansicht
  dieselbe Datei gleich lesen). Daher liegen `day-file.ts`, `types` und `geojson.ts` ab Phase 2 in
  `shared-contracts/src/timeline/` (nach AGENTS.md: dort `build`, in Backend und Frontend `npm install`).

## Leaflet

Das Leaflet-Plugin zeichnet Marker aus `marker:`-Zeilen und Linien aus `geojson:`. Eine Polylinie ohne Datei gibt es
im Block nicht. Darum die `.geojson`-Datei daneben (6.2). Format der `marker:`-Zeile siehe
`backend/assets/templates/welcome-vault/Fortgeschritten/Plugins/Beispiel-Karte (Leaflet).md`.

## Offene Punkte

- Exportformat des **neuen** Google-Timeline-Formats auf dem Gerät (`Timeline.json` mit `semanticSegments`) weicht ab.
  Die vorliegende Datei ist das ältere Array-Format (`visit`/`activity`/`timelinePath`). v1 liest dieses.
  Phase 2 prüft zusätzlich `semanticSegments` und meldet sonst klar „Format nicht erkannt“.
- Zeitzone je Vault statt fest `Europe/Berlin`? v1: fest, wie die Nutzerin/der Nutzer sie hat.
