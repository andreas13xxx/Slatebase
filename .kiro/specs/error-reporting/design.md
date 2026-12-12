# Design Document: Error Reporting

## Überblick

```
Browser                                              Server
console.error/warn ─┐
window.onerror      ├─► Sammler ─► Sieb ─► Fingerabdruck ─► Puffer ─► POST /error-reports
unhandledrejection  │   (hook)   (Regeln)   (zusammenlegen)  (10 s)        │
ErrorBoundary ──────┘                                                      ▼
                                                           Zod ─► Säubern ─► ErrorReportStore
                                                                              │
Backend-Logger (error/warn) ─ Filter ─────────────────────────────────────────┤
                                                                              ▼
                                             data/error-reports/YYYY-MM-DD.jsonl
                                             data/error-reports/YYYY-MM-DD.summary.json
                                                                              │
                                        Admin-Seite · GET …/summary · MCP list_error_reports · Bot (Cron)
```

Bewusst **nicht** `ServerLogStore` erweitert: Der Log-Viewer zeigt alles, auch Info. Die Berichte sind eine kleine, gefilterte, gruppierte Sicht mit eigener Aufbewahrung. Wiederverwendet werden `sanitizeMeta()`-Schlüsselliste, Mutex, Cleanup-Job und Rate-Limiter.

## Frontend

### Dateien (`frontend/src/error-reporting/`)

| Datei | Aufgabe |
|---|---|
| `collector.ts` | Hooks setzen/entfernen (`install()`/`uninstall()`), ruft die Original-Funktionen weiter auf |
| `noise-rules.ts` | Tabelle der Sieb-Regeln, rein, ohne Zugriff auf DOM |
| `fingerprint.ts` | Meldung normalisieren, Hash bilden (synchron, kleiner FNV/cyrb53, keine Abhängigkeit) |
| `scrub.ts` | Säuberung (URL, Token, E-Mail, Pfade) — rein |
| `queue.ts` | Zusammenlegen, Rate-Grenzen, Puffer vor Anmeldung, Paket bauen |
| `transport.ts` | Senden, `pagehide`-Flush, 403-Abschaltung, Rückkopplungsschutz |
| `useErrorReporting.ts` | Hook im `AppContent`-Umfeld: installiert, wenn Feature an und angemeldet |
| `types.ts` | `ErrorReport`, `ErrorReportBatch` |

### Wo der Hook sitzt

`useErrorReporting()` wird im Provider-Baum **unterhalb** von `AuthProvider` und `FeatureProvider` gesetzt (kein Eintrag in `AppContent`-Effekten, nach der Lehre „neuer `hooks/use*.ts` statt weiterer `useEffect`"). Der Sammler startet früh (vor Plugin-Laden), damit Plugin-Fehler beim Start erfasst werden; gesendet wird erst nach Anmeldung (Puffer, Anforderung 5.6).

### Sieb: Regeln

Eingang ist ein normalisierter Bericht:

```ts
interface RawReport {
  kind: 'error' | 'warn' | 'rejection' | 'http' | 'boundary'
  message: string
  stack?: string
  http?: { method: string; status: number; url: string; origin: 'app' | 'plugin' | 'unknown' }
  pluginId?: string
}
interface NoiseRule { id: string; test(r: RawReport, env: NoiseEnv): boolean }
```

`NoiseEnv` liefert `online`, `serverRestarting`, `sessionState` — als Funktionen, damit Tests sie steuern.

| Regel-ID | Verwirft | Warum |
|---|---|---|
| `http-optional-404` | 404/410 auf optionale Ziele (Liste von Pfadmustern: `…/styles.css`, `…/data.json`, `favicon`, `/dictionaries/…`, Vorschaubilder, `files?path=…` bei Wikilink-Suche) | Fehlen ist erlaubt |
| `http-auth-limit` | 401/403/429 | erwartet, eigene Behandlung |
| `net-offline` | `TypeError: Failed to fetch`/`NetworkError` bei `!online` oder Neustart | Nutzer/Server nicht erreichbar, kein Fehler im Code |
| `abort` | `AbortError`, `The operation was aborted`, `signal is aborted` | gewollter Abbruch (Debounce, Tab-Wechsel) |
| `resize-observer` | `ResizeObserver loop …` | harmlos, Browser-eigen |
| `extension-only-stack` | alle Rahmen aus `*-extension://` oder `Script error.` ohne Stack | nicht unser Code |
| `sse-reconnect` | `EventSource`-Fehler während Backoff | Wiederverbindung ist eingebaut |
| `known-benign` | kleine, **namentlich** gepflegte Liste (Meldungstext genau) | gezielt, jede Zeile mit Kommentar und Datum |

**Nie verworfen:** 5xx; 400/409/422 aus der App; jede Meldung, die kein Regel-Treffer ist.

**Stand nach Aufgabe 0:** Der `ApiClient` wirft nur `{ code, message }`, keine Statuszahl. Die Regel `http-optional-404` heißt deshalb `api-expected-code` und prüft den Fehlercode (`*_NOT_FOUND` usw.) sowie die Ersatzmeldung `Request failed with status N`. Ein `optional`-Flag am `ApiClient` und ein eigener `reportHttpFailure()` entfallen.

Warum 404 so wichtig ist: Slatebase fragt Dateien an, die fehlen dürfen. Das Verzeichnis-Gerüst aus `vaultTrees` ist die bessere Quelle als ein 404 vom Server. Die Regel trifft deshalb **über die Anfrage-Art**, nicht über den Statuscode allein: Der `ApiClient` kennzeichnet Aufrufe mit `optional: true`, wo ein Fehlen erwartet wird (Plugin-Assets, Wikilink-Auflösung). Die Mustertabelle ist nur Sicherheitsnetz für Aufrufe, die noch nicht gekennzeichnet sind.

### Fehler im ApiClient

`ApiClient` meldet HTTP-Fehler **nicht selbst** an die Konsole; ein dünner `reportHttpFailure(info)` im zentralen Fehlerpfad gibt `RawReport{kind:'http'}` an den Sammler. So gibt es genau eine Stelle, und `origin: 'app'` ist sicher. Fremde Plugin-`fetch`-Aufrufe (über `sandbox.ts`-Proxy) tragen `origin: 'plugin'` samt `pluginId`.

### Fingerabdruck

1. Meldung: Zahlen → `N`, UUID → `U`, Hex ≥ 16 → `H`, Pfad-Segmente (Vault-Dateinamen) → `<path>`, Anführungsstrings ≥ 40 Zeichen kürzen.
2. Stack: ersten Rahmen nehmen, der **nicht** aus `node_modules`/Bundle-Hilfscode stammt; Zeilen- und Spaltennummer weglassen (ändern sich je Build), Dateinamen ohne Content-Hash.
3. `hash(kind + '|' + message + '|' + frame)` → 12 Hex.

### Senden

- Intervall 10 s, nur wenn Puffer nicht leer; `pagehide` und `visibilitychange: hidden` lösen sofortigen Flush aus (`fetch(..., { keepalive: true })`; `sendBeacon` geht nicht, weil CSRF-Header nötig sind).
- Eigene Anfrage trägt Header `X-Error-Report: 1`; der `ApiClient`-Fehlerpfad und der Sammler ignorieren Antworten darauf (Rückkopplungsschutz).
- `App.tsx`-Regel: kein Singleton-Zugriff im Modul-Scope außer dem Sammler selbst (er hält nur Funktionen, keinen React-State).

## Backend

### Dateien (`backend/src/error-report/`)

| Datei | Aufgabe |
|---|---|
| `types.ts`, `index.ts` | Typen (`IErrorReportStore`), Barrel |
| `scrub.ts` | gleiche Regeln wie Frontend, zweite Schicht |
| `error-report-store.ts` | Append mit `AsyncMutex`, Tageslimit, Tages-Zusammenzug |
| `backend-tap.ts` | Anschluss an den Logger: spiegelt `error` (und gefiltert `warn`) |
| `api/errorReportRoutes.ts` | `POST /error-reports`, `GET /admin/error-reports/summary`, `PATCH …/:fingerprint` (erledigt) |

Route → Service → Store wie in `structure.md`; die Route prüft nur Anmeldung, Zod und Status.

### Eintrag

```json
{ "ts": "2026-12-12T10:01:02.123Z", "source": "frontend", "kind": "error",
  "fp": "a1b2c3d4e5f6", "count": 3, "message": "Cannot read properties of undefined (reading 'path')",
  "stack": "…", "page": "/", "tab": "file", "version": "1.42.0", "browser": "Firefox 140",
  "pluginId": "dataview", "userId": "u_…", "session": "k3j2…" }
```

### Zusammenzug

`YYYY-MM-DD.summary.json` wird beim Append im Speicher geführt und höchstens alle 30 s (und beim Herunterfahren) atomar geschrieben (`writeJsonFileAtomic`). Felder je `fp`: `count`, `firstSeen`, `lastSeen`, `versions[]`, `sources[]`, `pluginIds[]`, `sample` (ein Eintrag), `resolved` (Version oder `null`). Ein Neustart lädt den heutigen Zusammenzug zurück; liegt er nicht vor, wird er aus der JSONL-Datei neu berechnet.

„Erledigt" liegt in `data/error-reports/resolved.json` (`fp → Version`), nicht in den Tagesdateien.

### Backend-Spiegelung

`backend-tap.ts` wird am Composition Root an den Logger gehängt (`logger.setLogStore` zeigt das Muster). Es spiegelt nur `error`. `warn` nur, wenn die Meldung auf einer kleinen Positivliste steht (zum Start leer, Tabelle). Auslassen: erwartete Fehlerklassen (`ValidationError`, `NotFound`, `Unauthorized`), die der Controller schon in 4xx wandelt.

### Zugriffsschutz und Grenzen

- Route in `EXPENSIVE_ROUTE_RULES`; eigener Eintrag in der Ausnahmeliste, falls ein eigenes Limit gilt (30/min/User, `SlidingWindowRateLimiter`).
- 64-KB-Grenze am Hono-Eingang (`bodyLimit`).
- Admin-Routen nur mit Admin-Rolle; MCP-Werkzeug prüft Admin am Token-Besitzer und ist read-only.

## Lesen durch den Bot

Zwei Wege, beide ohne Dateizugriff: MCP `list_error_reports` (Parameter: `sinceVersion`, `includeResolved`, `limit` ≤ 100) und der Admin-GET. Antwort ist der Zusammenzug, nicht die Rohzeilen. Eine zweite Abfrage `get_error_report(fp)` liefert bis zu 5 Beispiele samt Stack.

## Entscheidungen

| Frage | Entscheidung | Grund |
|---|---|---|
| Eigene Datei oder `data/logs/`? | eigene | Log-Viewer bleibt klein; eigene Aufbewahrung |
| Sieb im Browser oder Server? | **beides**, Browser zuerst | Browser spart Netz und Platte; Server ist die zweite Schicht und kennt mehr (Version, Rolle) |
| 404 nach Statuscode oder Anfrage-Art? | Anfrage-Art (`optional: true`), Muster als Netz | Statuscode allein verwirft echte Fehler (kaputter Link in der App) |
| Dritte Dienste (Sentry)? | nein | Selbst gehostet, keine neue Abhängigkeit, Daten bleiben im Haus |
| Stacks entmischen (Source-Maps)? | später | Produktions-Bundles sind minifiziert; ein Zuordnungsschritt kann der Bot offline machen, wenn Source-Maps mit der Version abgelegt werden (Aufgabe 9) |
| Warnungen mit sammeln? | ja, aber strenger gesiebt | `warn*` des Compat-Layers zeigt echte Lücken |

## Risiken

- **Sieb zu grob** verschluckt echte Fehler → Regel-Zähler (3.8), Regeln einzeln getestet, „im Zweifel senden".
- **Rückkopplung** (Meldung über fehlgeschlagene Meldung) → Header, eigene Ausnahmen, Hook entfernt sich bei 403.
- **Datenschutz** → zwei Säuberungsschichten, Feature standardmäßig aus, Admin-Hinweis.
- **Platte** → Tageslimit, Aufbewahrung, Rate-Limit.
- **Minifizierte Stacks** → Fingerabdruck nutzt Dateinamen ohne Hash und Version; Source-Maps später.
