# Implementation Plan: Error Reporting

## Overview

Fünf Phasen, jede einzeln grün (tsc, Lint, betroffene Tests) und einzeln committbar. Phase 1 und 2 sind die Kette, die allein schon Nutzen bringt; Phase 3 bis 5 machen sie lesbar.

## Tasks

- [x] 0. Bestandsaufnahme (vor dem Bauen)
  - [x] 0.1 49 Dateien nutzen `console.error`/`warn`; der `ApiClient` selbst loggt nur bei Sitzungsproblemen
  - [x] 0.2 Ergebnis: Der `ApiClient` wirft **nur `{ code, message }` ohne Statuszahl** (`handleErrorResponse`). Das Sieb erkennt „404/401/403/429" deshalb am **Fehlercode** (`*_NOT_FOUND`, `NOT_FOUND`, `UNAUTHORIZED`, `FORBIDDEN`, `ACCESS_DENIED`, `RATE_LIMITED`, `CHAT_RATE_LIMITED`, `ACCOUNT_SUSPENDED`) und an der Ersatzmeldung `Request failed with status N` (Antwort ohne JSON). Das ersetzt `optional: true` am ApiClient (Aufgabe 1.4): kein Umbau der rund 300 Aufrufer nötig
  - [x] 0.3 Kein zweiter Fehlerpfad: Fehler erreichen den Sammler über `console.error` der Aufrufer, `unhandledrejection` und Error Boundaries
  - _Requirements: 3.1, 3.7_

- [ ] 1. Frontend: Sammler und Sieb
  - [ ] 1.1 `types.ts`, `scrub.ts` + Tests (Token, E-Mail, Pfad, URL ohne Query)
  - [ ] 1.2 `fingerprint.ts` + Tests (Zahlen/UUID/Hex gleich; verschiedene Fehler verschieden)
  - [ ] 1.3 `noise-rules.ts`: Regeln aus dem Design, je eine Datei-Test-Gruppe mit Treffer und Nicht-Treffer; Regel-Zähler
  - [ ] 1.4 Sieb-Regel `api-expected-code`: erkennt `{code,message}`-Objekte in den Konsolenargumenten und Ablehnungsgründen; Test, dass `FILE_NOT_FOUND`/`UNAUTHORIZED`/`RATE_LIMITED`/`Request failed with status 404` verworfen, `INTERNAL_ERROR`/`VALIDATION_ERROR`/Status 500 behalten werden
  - [ ] 1.5 `collector.ts`: Hooks für `console.error/warn`, `onerror`, `unhandledrejection`; ruft Originale weiter; `uninstall()` stellt sie wieder her
  - [ ] 1.6 Error Boundary meldet an den Sammler (`ErrorBoundary`, Plugin-Boundary mit `pluginId`)
  - [ ] 1.7 `queue.ts`: Zusammenlegen, 10-Minuten-Wiederholsperre, 20/min-Grenze, Puffer vor Anmeldung
  - _Requirements: 2.1–2.5, 3.1–3.9, 4.1–4.4, 6.1–6.4_

- [ ] 2. Backend: Route, Store, Logdatei
  - [ ] 2.1 Feature `error-reporting` (`hot`, Standard aus) in `index.ts` registrieren
  - [ ] 2.2 `error-report/types.ts`, `scrub.ts` (zweite Schicht), Zod-Schema, `error-report-store.ts` (Append, Mutex, Tageslimit, Zusammenzug, Neuberechnung)
  - [ ] 2.3 `api/errorReportRoutes.ts` `POST /error-reports`: Auth, CSRF, `createFeatureGuard`, `bodyLimit`, Zod, Rate-Limit, 204
  - [ ] 2.4 `EXPENSIVE_ROUTE_RULES` und Ausnahmeliste in `session-write-rate-limit.ts` ergänzen
  - [ ] 2.5 Aufbewahrung im `CleanupJob` (Einstellung `errorReports.retentionDays`)
  - [ ] 2.6 Tests: 400/401/403/413/429/204, Tageslimit, Zusammenzug nach Neustart, Löschen alter Dateien, Säuberung gegen Umgehung
  - [ ] 2.7 `docs/VAULT-ROUTE-AUTHORIZATION.md` ergänzen
  - _Requirements: 1.1–1.2, 6.5, 7.1–7.6, 8.1–8.6_

- [ ] 3. Frontend: Senden und Einschalten
  - [ ] 3.1 `transport.ts`: Paket, 10-s-Takt, `pagehide`-Flush mit `keepalive`, Header `X-Error-Report`, 403-Abschaltung, Rückkopplungsschutz
  - [ ] 3.2 `useErrorReporting.ts` im Provider-Baum; installiert nur bei angemeldet und Feature an
  - [ ] 3.3 Admin-Server-Konfiguration: Schalter plus Hinweistext, was gespeichert wird (i18n de/en)
  - [ ] 3.4 Tests: Flush bei `pagehide`, kein Senden vor Anmeldung, kein Senden bei Feature aus, Meldung über Meldung wird nicht erzeugt
  - _Requirements: 1.2–1.3, 5.1–5.6_

- [ ] 4. Backend-Spiegelung
  - [ ] 4.1 `backend-tap.ts` am Logger anschließen; nur `error`, `warn` per Positivliste
  - [ ] 4.2 Erwartete Fehlerklassen ausnehmen; Test mit gemockten Fehlerarten
  - _Requirements: 8.2_

- [ ] 5. Lesen: Admin-Seite, API, MCP, Bot
  - [ ] 5.1 `GET /admin/error-reports/summary`, `PATCH …/:fingerprint` (erledigt, `resolved.json`)
  - [ ] 5.2 Admin-Seite: Liste mit Zähler, Version, Beispiel; Filter „neu seit Version"; „erledigt"; a11y-Test
  - [ ] 5.3 MCP-Werkzeuge `list_error_reports` und `get_error_report` (nur Admin-Token, nur lesen); `docs/MCP.md`
  - [ ] 5.4 Doku: Beispiel-Cron für den Bot (liest Zusammenzug, legt Fix-Entwurf an, nie Auto-Merge)
  - [ ] 5.5 `product.md`, `structure.md`, beide Welcome-Vaults, README
  - _Requirements: 9.1–9.4, 10.3_

- [ ] 6. Nachmessen
  - [ ] 6.1 Eine Woche im Betrieb laufen lassen, Regel-Zähler und Zusammenzug prüfen; Regeln nachschärfen
  - [ ] 6.2 Prüfen, ob Rauschen übrig ist (Quote verworfen/gesendet), und Sieb-Tabelle anpassen

- [ ] 7. (Später) Source-Maps
  - [ ] 7.1 Build legt `*.map` je Version außerhalb des öffentlichen Ordners ab
  - [ ] 7.2 `get_error_report` liefert Stack mit Quellzeilen
