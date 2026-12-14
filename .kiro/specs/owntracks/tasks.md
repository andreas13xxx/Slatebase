# OwnTracks — Aufgaben

Jede Phase endet grün (tsc, Lint, betroffene Tests), dann Commit und Code-Review (Diff lesen).

## Phase 1 — Reine Logik
- [ ] 1.1 `types.ts`, `errors.ts`
- [ ] 1.2 `parse.ts`: location/transition → Punkt, Prüfungen (Bereich, Zeit, Genauigkeit); Tests inkl. fast-check
- [ ] 1.3 `analyze.ts`: Aufenthalte, Wege, Namen aus Regionen/Transitions; Tests
- [ ] 1.4 `render.ts`: Tagesdatei, Marker-Ersatz, Daily-Note-Block, Säuberung von Namen; Tests (Handtext bleibt erhalten)

## Phase 2 — Speicher und Dienst
- [x] 2.1 `token.ts`, `validation.ts`, `config-store.ts`
- [x] 2.2 `point-store.ts` (JSONL, Duplikate, Tageslimit)
- [x] 2.3 `service.ts`: ingest, Zusammenfassen (60 s), Tagesdatei, Daily Note, Status, flush
- [x] 2.4 Dienst-Tests (Lesefehler, fremde Datei, gleiche Inhalte, fehlende Daily Note)

## Phase 3 — HTTP und Verdrahtung
- [x] 3.1 `owntracksRoutes.ts`: Empfang (Basic/Bearer), Verwaltung, Zod, Fehlerformat
- [x] 3.2 `auth/middleware.ts`: `isPublicOwnTracksPath` (+ Tests), Rate-Limit-Tabelle/Ausnahmeliste
- [x] 3.3 `index.ts`: Feature `owntracks` (Standard an, heiß), Dienst, Hooks (Link-Index, `vault:change`), Shutdown-Flush
- [x] 3.4 Git-Sync-Ausnahme für `.slatebase/owntracks/` prüfen, Routen-Tests

## Phase 4 — Frontend
- [x] 4.1 `IApiClient` + `ApiClient` (5 Methoden), Typen
- [x] 4.2 `OwnTracksSection.tsx`, Registry-Eintrag, i18n de/en, CSS mit Tokens
- [x] 4.3 Tests (Komponente, axe)

## Phase 5 — Doku
- [x] 5.1 `docs/OWNTRACKS.md` (Einrichtung in der App, Felder), `product.md`, `structure.md`, `docs/VAULT-ROUTE-AUTHORIZATION.md`
- [x] 5.2 Abschluss: Build, Lint, alle betroffenen Tests, Diff gegen master lesen, PR, CI beobachten
