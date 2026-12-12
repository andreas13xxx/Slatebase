# Requirements Document

## Introduction

**Fehlerbericht (Error Reporting)** sammelt echte Fehler und Warnungen des Frontends in einer Logdatei auf dem Backend. Die Datei liest später ein Mensch oder ein Bot und entwirft daraus Fixes.

Das Backend schreibt seine eigenen Logs schon: `ServerLogStore` legt unter `data/logs/YYYY-MM-DD.jsonl` Einträge ab (mit Schwärzung sensibler Felder), der Admin-Log-Viewer liest sie. Neu ist nur der **Weg vom Browser zum Server** plus ein **Filter, der Rauschen früh aussortiert**. Die Backend-Seite bekommt nur eine Anpassung: eine Auswahl, die für den Bot reicht (siehe Anforderung 8).

Ziel ist wenig, aber brauchbares Material. Lieber 20 verschiedene Fehler mit Zähler als 20 000 Zeilen Lärm.

## Glossary

- **Bericht**: Ein gesammelter Fehler oder eine Warnung aus dem Browser
- **Fingerabdruck**: Hash aus Art, bereinigter Meldung und Fundstelle; gleicher Fingerabdruck = gleicher Fehler
- **Rauschen**: Meldungen, die kein Mensch beheben kann oder muss (404 auf optionale Dateien, Netz weg, abgebrochene Anfragen, fremde Erweiterungen)
- **Sammler**: Frontend-Modul, das Konsole und globale Fehler abfängt
- **Sieb**: Frontend-Regeln, die Rauschen vor dem Senden verwerfen
- **Paket**: Eine Sendung aus mehreren Berichten

## Requirements

### Requirement 1: Feature-Toggle, Standard aus

**User Story:** Als Admin möchte ich das Sammeln bewusst einschalten.

#### Acceptance Criteria

1. THE Backend SHALL ein Feature `error-reporting` mit `defaultEnabled: false` und Typ `hot` registrieren
2. WHEN das Feature aus ist, SHALL das Frontend keinen Hook setzen und nichts senden; die Route SHALL mit 403 antworten (`createFeatureGuard`)
3. THE Admin-Oberfläche SHALL beim Einschalten sagen, was gespeichert wird (Meldung, Stack, Seite, Version; keine Notizinhalte)

### Requirement 2: Was gesammelt wird

**User Story:** Als Entwickler möchte ich alle relevanten Fehler sehen, ohne Debug-Lärm.

#### Acceptance Criteria

1. THE Sammler SHALL `console.error` und `console.warn` abfangen, UND `window.onerror`, `unhandledrejection` und React-Error-Boundary-Fehler
2. THE Sammler SHALL `console.log`, `console.info` und `console.debug` nie senden
3. THE Sammler SHALL die Original-Konsole unverändert weiter ausgeben (Hook ruft die alte Funktion auf)
4. THE Sammler SHALL Fehler aus dem Plugin-Compat-Layer mit der `pluginId` kennzeichnen, soweit bekannt (`plugin-execution-context.ts`)
5. THE `log.ts` des Compat-Layers SHALL seine Stufen behalten; `warn*` (echte Lücke) wird gesammelt, `debug*` (gewollter Kompromiss) nie

### Requirement 3: Das Sieb — Rauschen früh verwerfen

**User Story:** Als Nutzer des Berichts möchte ich, dass schon der Browser Rauschen aussortiert, damit Netz, Platte und Bot geschont werden.

#### Acceptance Criteria

1. THE Sieb SHALL HTTP-Antworten **404** und **410** verwerfen, wenn die Anfrage ein optionales Gut betraf: Dateien, die per Wikilink gesucht werden und fehlen dürfen, `styles.css` eines Plugins, `data.json`, Favicons, Wörterbuchdateien, Vorschaubilder
2. THE Sieb SHALL 401, 403 und 429 verwerfen (Sitzung, Rechte und Grenzen sind erwartetes Verhalten und haben eigene Behandlung); 401 nur, wenn der geteilte Sitzungs-Probe schon entschieden hat
3. THE Sieb SHALL Netzfehler verwerfen, wenn das Gerät offline ist (`navigator.onLine === false`) oder der Server gerade neu startet (SSE `server:shutdown`, Reconnect-Phase)
4. THE Sieb SHALL `AbortError`, abgebrochene `fetch`-Aufrufe und `ResizeObserver loop`-Meldungen verwerfen
5. THE Sieb SHALL Fehler verwerfen, deren Stack **nur** aus Browser-Erweiterungen kommt (`chrome-extension://`, `moz-extension://`, `safari-extension://`) oder aus `Script error.` ohne Stack (fremde Herkunft)
6. THE Sieb SHALL 5xx-Antworten **behalten**, UND 400/409/422 behalten, wenn die Anfrage von Slatebase selbst kam (Client schickt Ungültiges = Fehler im Code)
7. THE Sieb SHALL Regeln als Tabelle halten (`noise-rules.ts`: `{ id, test(report) }`), jede Regel mit Test; neue Regeln sind eine Zeile
8. THE Sieb SHALL pro Regel mitzählen, wie oft sie verworfen hat (nur im Speicher, abrufbar über `window.__slatebaseErrorReportStats()`), damit zu grobe Regeln auffallen
9. THE Sieb SHALL im Zweifel **senden**: eine Regel verwirft nur, was sie sicher erkennt

### Requirement 4: Gleiche Fehler zusammenfassen

**User Story:** Als Leser möchte ich eine Fehlerart nur einmal sehen, mit Zähler.

#### Acceptance Criteria

1. THE Sammler SHALL je Bericht einen Fingerabdruck bilden aus: Art (`error`/`warn`/`rejection`/`http`), Meldung mit entfernten Zahlen, IDs, UUIDs und Pfadnamen, und den obersten Stack-Rahmen der eigenen Dateien
2. THE Sammler SHALL gleiche Fingerabdrücke im Paket zu einem Eintrag mit `count`, `firstSeen`, `lastSeen` zusammenlegen
3. THE Sammler SHALL denselben Fingerabdruck pro Sitzung höchstens einmal je 10 Minuten erneut senden, mit dem aufgelaufenen Zähler
4. THE Sammler SHALL höchstens 20 verschiedene Fingerabdrücke pro Minute annehmen; darüber wird nur gezählt (`droppedByLimit`)

### Requirement 5: Senden

**User Story:** Als Betreiber möchte ich, dass das Senden den Editor nie stört.

#### Acceptance Criteria

1. THE Sammler SHALL Berichte höchstens alle 10 s als ein Paket senden (`POST /api/v1/error-reports`), UND beim Verlassen der Seite (`pagehide`) per `navigator.sendBeacon` oder `fetch` mit `keepalive`
2. THE Paket SHALL höchstens 50 Einträge und 64 KB groß sein; Stacks werden auf 4 KB, Meldungen auf 1 KB gekürzt
3. IF das Senden fehlschlägt, THEN SHALL der Sammler das Paket verwerfen und nie erneut melden, dass das Melden fehlschlug (kein Rückkopplungs-Kreis)
4. THE Sammler SHALL seine eigenen Fehler und die der Berichts-Route nie selbst melden
5. THE Sammler SHALL bei einem 403 der Route (Feature aus) den Hook dauerhaft ablegen, bis die Seite neu lädt
6. THE Sammler SHALL vor Anmeldung nichts senden; Berichte davor werden bis zu 50 Stück gepuffert und nach der Anmeldung gesendet

### Requirement 6: Datenschutz

**User Story:** Als Nutzer möchte ich nicht, dass meine Notizen im Fehlerprotokoll landen.

#### Acceptance Criteria

1. THE Sammler SHALL URLs auf den Pfad ohne Query und ohne Fragment kürzen; bei `/open?vault=…&file=…` und Vault-Dateipfaden werden Datei- und Ordnernamen durch `<path>` ersetzt
2. THE Sammler SHALL Meldungen und Stacks von Bearer-Token, 64+ langen Hex-Folgen, `slatebase_token`/`slatebase_csrf`, E-Mail-Adressen und `password=`-Werten säubern
3. THE Sammler SHALL nie Notizinhalt, Editor-Zustand, `localStorage` oder Antwort-Körper senden
4. THE Bericht SHALL nur enthalten: Zeit, Art, Meldung, Stack, gekürzte Seite, App-Version, Browser-Familie und -Version, Plugin-ID, Zähler, Sitzungs-Kurz-ID (zufällig, nicht die Sitzung selbst) und `userId`
5. THE Backend SHALL die Säuberung **erneut** anwenden (nie dem Client trauen) UND zusätzlich `sanitizeMeta()` des `ServerLogStore` nutzen

### Requirement 7: Route

**User Story:** Als Betreiber möchte ich, dass die Route niemanden die Platte füllen lässt.

#### Acceptance Criteria

1. THE Route `POST /api/v1/error-reports` SHALL Anmeldung und CSRF verlangen
2. THE Route SHALL den Körper mit Zod prüfen (Anzahl, Längen, erlaubte Arten) VOR jeder weiteren Arbeit; ungültig → 400 `{ code, message, timestamp }`
3. THE Route SHALL pro Nutzer höchstens 30 Pakete pro Minute annehmen (Eintrag in `EXPENSIVE_ROUTE_RULES` und eigenes Limit); darüber → 429
4. THE Route SHALL den Körper auf 64 KB begrenzen (413)
5. THE Route SHALL mit 204 antworten und nie Fehlerdetails ausgeben
6. THE Route SHALL in der Zugriffs-Tabelle `docs/VAULT-ROUTE-AUTHORIZATION.md` stehen (sitzungsgebunden, nicht vault-gebunden)

### Requirement 8: Logdatei

**User Story:** Als Leser (Mensch oder Bot) möchte ich eine kleine, sortierte Datei.

#### Acceptance Criteria

1. THE Backend SHALL Berichte nach `data/error-reports/YYYY-MM-DD.jsonl` schreiben (Zeile = ein Eintrag), über `JsonFileStore`-Muster mit `AsyncMutex` und Append, nicht über Eigenbau
2. THE Eintrag SHALL `source: "frontend"` tragen; fehlerhafte Backend-Einträge (`level` `error`, optional `warn`) SHALL zusätzlich mit `source: "backend"` in dieselbe Datei gespiegelt werden, ohne Erwartbares (Zod-400er, 401/403/404 aus Routen)
3. THE Backend SHALL Einträge mit gleichem Fingerabdruck am selben Tag in der **Tagesdatei zusammenfassen**: der Zähler einer schon vorhandenen Zeile wird nicht umgeschrieben (Append-only), stattdessen schreibt ein täglicher Zusammenzug `YYYY-MM-DD.summary.json` (Fingerabdruck → Zähler, erste/letzte Zeit, Beispiel, betroffene Versionen)
4. THE Backend SHALL die Dateien nach `SLATEBASE_ERROR_REPORTS_RETENTION_DAYS` (Standard 14, 1–90) im bestehenden `CleanupJob` löschen
5. THE Backend SHALL eine Obergrenze je Tag setzen (Standard 5 MB); danach wird nur gezählt, und `summary.json` markiert `truncated: true`
6. THE Dateien SHALL nicht in Git-Sync oder Vault-Export gelangen (liegen unter `data/`, nicht im Vault)

### Requirement 9: Lesen durch Mensch und Bot

**User Story:** Als Betreiber möchte ich die Fehler ansehen und einem Bot geben können.

#### Acceptance Criteria

1. THE Admin-Oberfläche SHALL die Zusammenzüge listen (Fehlerart, Zähler, zuletzt, Version, Beispiel) und nach „neu seit Version X" filtern
2. THE Admin-Oberfläche SHALL einen Fehler als „erledigt" markieren können; erledigte erscheinen nur wieder, wenn sie nach einer neueren Version erneut auftreten
3. THE Backend SHALL `GET /api/v1/admin/error-reports/summary` (nur Admin) liefern, UND ein MCP-Werkzeug `list_error_reports` (nur Admin-Token, nur lesen), damit ein Bot die Zusammenzüge ohne Dateizugriff holen kann
4. THE Dokumentation SHALL ein Beispiel für einen täglichen Cron-Job enthalten, der den Zusammenzug liest und je neuer Fehlerart einen Fix-Entwurf (nie Auto-Merge) anlegt

### Requirement 10: Qualität

#### Acceptance Criteria

1. THE Feature SHALL Tests haben für: jede Sieb-Regel (Treffer und Nicht-Treffer), Fingerabdruck (Zahlen, IDs, UUIDs werden gleich), Säuberung (Token, Pfad, E-Mail), Rate-Limit, 400/403/413/429, Rückkopplungsschutz, Flush bei `pagehide`
2. THE Texte der Oberfläche SHALL in `de.ts` und `en.ts` stehen
3. THE Feature SHALL in `product.md`, `structure.md`, `docs/` und beiden Welcome-Vaults beschrieben sein
