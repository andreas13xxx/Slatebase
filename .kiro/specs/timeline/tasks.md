# Timeline — Tasks

Jede Phase wird einzeln grün (tsc, Lint, betroffene Tests) committet.

## Phase 1 — Spec

- [x] 1.1 requirements.md, design.md, tasks.md

## Phase 2 — Import und Zusammenführen

- [x] 2.1 `shared-contracts/src/timeline/`: Typen, `parseGoogleTimeline`, `parseDay`, `renderDay`, `mergeEntries`, Tests (zweimal importieren ändert nichts, geprüft auch mit dem echten Export: 88 Tage)
- [x] 2.2 Format prüfen: Array-Format (`visit`/`activity`) und `semanticSegments`; sonst klarer Fehler
- [x] 2.3 `backend/src/timeline/`: Config-Store, `TimelineService.import()`, Mutex, Schreiben über `VaultService.saveFile`
- [x] 2.4 Feature `timeline` registrieren (kalt, an), Guard, `timelineRoutes.ts` (Config, Import), Zod, Fehlerabbildung
- [x] 2.5 Aktivität: ein `sync.completed` je Import mit Origin `timeline` (Backend- und Frontend-Union, Badge)
- [x] 2.6 `EXPENSIVE_ROUTE_RULES` für den Import
- [x] 2.7 Übersichtsdatei
- [x] 2.8 Frontend: `IApiClient`, Typen, `TimelineSection` (Zielordner, Upload, Ergebnisanzeige), i18n DE/EN, `settingsRegistry`
- [x] 2.9 Tests: Pfad-Traversal, 400er, Größenlimit, kaputte Tagesdatei bleibt unberührt

## Phase 3 — Ortsnamen

- [x] 3.1 `IGeocoder`, Nominatim, Google Places über `guarded-fetch.ts`, Hosts in der Allowlist
- [x] 3.2 `PlaceCache`, `GeocodeJob`, Status, Neustart-Route
- [x] 3.3 Schlüssel im Modul-Geheimnisspeicher (nicht im Vault-Schlüsselbund, den Plugins lesen können): `PUT google-key` mit Testanfrage, Schlüssel nie in Antwort oder Log
- [x] 3.4 Home/Work werden nicht abgefragt (Test)
- [x] 3.5 Frontend: Dienstwahl, Warnung, Schlüsselfeld (write-only), Fortschrittsanzeige
- [x] 3.6 Tests mit Mock-Geocoder (`createMock*`), Rate-Limit, Fehlerpfade (Netz, Limit, Schlüssel)

## Phase 4 — Karte

- [x] 4.1 `leaflet`-Block mit Markern, Maskierung
- [x] 4.2 `.geojson` je Tag, Farbe je Verkehrsmittel, Option „Routen“
- [ ] 4.3 **Offen:** Prüfen im echten Slatebase mit Leaflet-Plugin (isolierte Instanz, Screenshot). Das Format der `marker:`-Zeilen und des `geojson:`-Schlüssels folgt der Beispielkarte des Welcome-Vaults, ist aber noch nicht im laufenden Plugin gesehen worden

## Phase 5 — Bearbeiten (optional)

- [x] 5.1 Grabsteine, `edited`-Markierung in `renderDay`
- [x] 5.2 `GET nearby`, Nähe-Suche in beiden Diensten
- [x] 5.3 Ansicht `__timeline::<Datum>` (nicht `__view::`, das gehört den Plugin-Ansichten): Liste, Ort ändern, Eintrag löschen/hinzufügen, Verkehrsmittel ändern; Befehl „Timeline: Tag bearbeiten“
- [x] 5.4 Konflikterkennung, a11y-Test, Tastaturbedienung

## Phase 6 — Dokumentation

- [x] 6.1 `structure.md`, `product.md`, README (Routen), Welcome-Vault-Anleitung DE/EN, `docs/SECURITY-AUDIT.md` (neue externe Hosts)
