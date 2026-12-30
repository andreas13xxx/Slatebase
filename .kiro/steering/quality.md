# Slatebase — Qualität & Sicherheit

Code-Review-Checkliste und Sicherheitsregeln in einem Dokument.

## Bugfix-Workflow

Bei gemeldeten Problemen/Bugs:
1. **Erst analysieren** — Root Cause identifizieren, betroffene Stellen zeigen
2. **Lösungsvorschlag präsentieren** — beschreiben was geändert wird und warum
3. **Auf Bestätigung warten** — erst nach explizitem OK die Dateien ändern

Keine Dateien modifizieren bevor der Nutzer den Fix bestätigt hat.

## Vor-Push-Pflicht

Vor jedem `git push` MÜSSEN folgende Checks bestehen:
1. **Backend**: `npx tsc --noEmit` — keine TypeScript-Fehler
2. **Frontend**: `npm run build` (`tsc -b && vite build`) — keine TypeScript-Fehler
3. **Backend Tests**: `npm run test` — alle grün (Coverage prüft die CI nach dem Merge, nicht lokal)
4. **Frontend Tests**: `npm run test` — alle grün (Coverage prüft die CI nach dem Merge, nicht lokal)
5. **Frontend Lint**: `npx eslint . --quiet` — **0 Errors** (Warnings sind OK)
6. **Code Review**: Den Diff gegen `master` wirklich lesen (`git diff origin/master...HEAD`) und reviewen (`/code-review` oder manuell). Lint/Build/Tests ersetzen kein Review. Funde beheben oder mit dem Nutzer klären, erst dann pushen. Im Bericht klar sagen, ob ein Review stattfand.

Wenn ein Check fehlschlägt: **erst fixen, dann pushen**. Kein `--no-verify` ohne vorherige Behebung aller Errors.

### Coverage-Schwellen

CI fährt `test` bei jedem PR und `test:coverage` bei jedem Push auf `master` sowie im release-please-PR — ein Unterschreiten der Schwellen bricht den Build wie ein roter Test (bei `master` also erst nach dem Merge: sofort beheben). Die Werte in `backend/vitest.config.ts` bzw. `frontend/vite.config.ts` sind eine **Regressions-Baseline** (gemessener Stand minus kleiner Puffer), kein Zielwert.

- Schwellen nach oben nachziehen, wenn Coverage steigt. **Nie senken**, um einen Push durchzubekommen — dann fehlen Tests.
- `include` explizit auf `src/**` lassen: v8 scannt sonst „all files" und zieht Backend-`data/` (installierte Plugin-Bundles) bzw. Frontend-`scripts/` mit rein, die im CI-Checkout gar nicht existieren.

---

## Code-Review Checkliste

### Funktionalität
- [ ] Feature entspricht Requirements/Design
- [ ] Error-Pfade abgedeckt (nicht nur Happy Path)
- [ ] Edge Cases (leere Listen, max. Längen, ungültige Eingaben)

### TypeScript
- [ ] Keine `any`-Types
- [ ] `noUncheckedIndexedAccess` beachtet (Null-Checks)
- [ ] `exactOptionalPropertyTypes` beachtet
- [ ] Kompiliert fehlerfrei (`npm run build` Frontend, `npx tsc --noEmit` Backend)

### Code-Qualität
- [ ] JSDoc auf öffentlichen Methoden/Interfaces
- [ ] Keine auskommentierten Blöcke, kein `console.log`
- [ ] Naming-Konventionen (I-Prefix, Error-Suffix, etc.)
- [ ] Keine Default-Exports
- [ ] Error-Handling in catch-Blöcken: `extractErrorMessage(err, fallback)` aus `utils/error.ts` — kein inline `err as { message }`
- [ ] Keine Inline-Styles (`CSSProperties`-Objekte) — CSS-Klassen mit Design Tokens
- [ ] Keine hartcodierten deutschen Strings — `t('section.key')` verwenden

### Tests
- [ ] Unit Tests vorhanden (Success + Error)
- [ ] Alle Tests grün
- [ ] Mocks: `createMock*`-Pattern

### Integration
- [ ] Backend: `.js`-Extension, Barrel-Export aktualisiert
- [ ] API-Error-Format: `{ code, message, timestamp }`
- [ ] Frontend: `IApiClient` erweitert falls neuer Endpoint
- [ ] Neue i18n-Keys in `de.ts` UND `en.ts` ergänzt (Struktur muss identisch sein)


### Accessibility (WCAG 2.1 AA)
- [ ] Neue Modals/Dialoge nutzen `useFocusTrap` aus `hooks/useFocusTrap.ts` (kein manueller `document`-Keydown-Listener)
- [ ] Interaktive Elemente (`onClick`) auf nicht-interaktiven Tags (`div`, `span`) haben `role="button"`, `tabIndex={0}`, `onKeyDown` (Enter/Space)
- [ ] Neue Farbtoken in `index.css`: Kontrast = 4.5:1 (Normal-Text) / 3:1 (Large Text, UI-Komponenten) prüfen
- [ ] Resize-Handles: `role="separator"` + `aria-valuenow/min/max` + `tabIndex={0}` + Pfeiltasten-Handler
- [ ] SVG-Visualisierungen: `role="img"` + beschreibendes `aria-label`
- [ ] Ladezustände: `role="status" aria-live="polite"`; Fehler: `role="alert"`
- [ ] axe-Test (`*.a11y.test.tsx`) für neue Kern-Komponenten (Modals, Panels, Listen)

### CSS
- [ ] Tokens existieren in `index.css` (nie hartcodierte Farben)
- [ ] Dark Mode in `:root[data-theme="dark"]` UND `@media (prefers-color-scheme: dark)`
- [ ] `appearance: none` + `disabled` → `opacity: 1`
- [ ] Kein `overflow: hidden` auf Containern mit absolut positionierten Kindern

---

## Sicherheitsregeln

### Path Traversal
- `validateFilePath()` vor JEDEM Vault-Dateizugriff
- Neue Endpoints mit Pfaden: Path-Traversal-Test zuerst
- Blockiert: Null-Bytes, absolute Pfade, `..`-Sequenzen
- `validateContentName()` in `business/validation.ts` für Rename/Move-Ziele: blockiert `/`, `\`, `\0`, `.`, `..`. Defense-in-depth: `renameContent` prüft ZUSÄTZLICH `resolvedTargetPath.startsWith(vault.info.path + path.sep)`.

### Input-Validierung
- Zod im Controller-Layer, BEVOR Business-Logik aufgerufen wird
- Zwei Schichten: Zod (Controller) + Business-Validierung
- Max-Längen definieren (Vault-Name: 128, Pfade: sinnvoll)
- Jedes Route-Modul, das Body/Query/Params entgegennimmt, hat Zod-Schemas. Neue Routen MÜSSEN vor Merge validiert sein — Test der 400-Antworten mitliefern.

### Secrets & Credentials
- Keine Secrets in Logs (Pino: sensible Felder exclude)
- Keine Secrets in API-Responses
- `.env` nie committen
- Env-Vars: `SLATEBASE_`-Prefix

### Auth & Sessions
- Opake Tokens: `crypto.randomBytes(64).toString('hex')` (128 Zeichen)
- CSRF: `crypto.randomBytes(32).toString('hex')`, `X-CSRF-Token`-Header bei POST/PUT/PATCH/DELETE
- Session: 24h sliding expiry, 7d absolute Lebensdauer; abgelaufene Session-Dateien werden periodisch aufgeräumt
- Rate-Limiting: In-Memory Map, Composite Key `username:ip` (verhindert Account-Lockout), Reset bei Neustart OK
- Login-Fehler: Identische Antwort (kein Username/Passwort-Unterschied)
- Passwort-Hashing: argon2id
- SSE-Auth: Einmal-Ticket (`POST /auth/sse-ticket`, 30s TTL) statt Session-Token in URL. `SseTicketStore` in-memory, max 5 pro User.
- Request-ID: `X-Request-Id` Header auf jeder Response (reuse incoming oder UUIDv4). Im Error-Log mitloggen.
- Passwort-Änderung (`PUT /users/me/password`): rate-limited pro userId (5/15min, `SlidingWindowRateLimiter`) — eine gekaperte/CSRF-erzwungene Session könnte sonst das aktuelle Passwort unbegrenzt brute-forcen.
- Jeder state-changing Endpoint, der nur durch eine gültige Session geschützt ist (kein zusätzliches Secret wie CSRF-Token oder MFA), ist durch ein Rate-Limit begrenzt — Session-Diebstahl/CSRF-Bypass ist die Bedrohung, nicht nur der ursprüngliche Login. Der Default greift zentral (`auth/session-write-rate-limit.ts`: 600 Writes/min/User, Autosave `PUT /vaults/:id/files` eigener Bucket 1500/min), neue Routen sind damit abgedeckt. Teure oder gefährliche Routen (Netzwerk/Prozess-Spawn, Installationen, Löschen/Transfer, Admin-Aktionen, Regex-Suche) gehören zusätzlich in die deklarative Tabelle `EXPENSIVE_ROUTE_RULES` ([session-write-rate-limit.ts](../../backend/src/auth/session-write-rate-limit.ts)). Die Tabelle deckt u.a. auch Mail-Versand (`PUT /users/me/email`, `POST /admin/account-settings/test`), Chat-Anlage, MCP-Token-Widerruf, `PUT /admin/config`, Passkey-Routen und Public-Share-`regenerate` ab; Suche (240/min) gilt auch für HEAD. Routen mit eigenem Limit (Login, Passwort, MCP-Transport und Token-Anlage, Chat-Nachrichten, Proxy, Transkription, Welcome-Vault) stehen in der Ausnahmeliste dort, damit nicht doppelt gezählt wird. Modus per `SLATEBASE_WRITE_RATE_LIMIT_MODE` (`log-only` Voreinstellung, `enforce`, `off`; ungültiger Wert: Warnung beim Start, Fallback `log-only`). Im `log-only`-Modus wird pro User und Bucket höchstens eine Warnung pro Minute geloggt (mit Zähler `suppressedSinceLastWarning`).

### Security-Header
- `hono/secure-headers` global aktiv. Vollständige CSP: `default-src 'self'`, `script-src 'self' blob: 'unsafe-eval' 'wasm-unsafe-eval'` (Plugin-Bundles via Blob URL + dynamic import; `'unsafe-eval'`/`'wasm-unsafe-eval'` bewusst gesetzt, damit Drittanbieter-Obsidian-Plugins wie Templater, Excalidraw und Kanban lauffähig bleiben — trust-on-install-Modell, siehe docs/SECURITY-AUDIT.md), `style-src 'self' 'unsafe-inline'` (Plugin-CSS-Injection), `img-src 'self' data: blob: https:` (Inline-/Externe Bilder, mit der Session geholte Bilder), `media-src 'self' blob:` (WhatsApp-Audio/Video), `connect-src 'self'`, `frame-src 'self' https:` (Canvas Link-Node iframes), X, `frame-ancestors 'none'`. HSTS `max-age=63072000; includeSubDomains`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`.
- `crossOriginResourcePolicy` bewusst deaktiviert: Frontend und Backend laufen laut `allowedOrigins`-Konfiguration auf unterschiedlichen Origins — `same-origin` CORP würde `<img src>`-Ladevorgänge von Vault-Dateien (raw-file-Endpoint) blockieren.
- Rohes SVG/HTML (`raw=true`-Dateiendpoint) niemals mit `Content-Disposition: inline` ausliefern — beide können `<script>` enthalten und werden bei direkter Navigation (geteilter Link, neuer Tab) ausgeführt. `attachment` erzwingt Download statt Rendern; `<img>`-Einbettung im Frontend bleibt unbetroffen (Disposition wirkt nur bei Top-Level-Navigation).

### MCP-Tokens
- SHA-256-Hash gespeichert, Klartext nur bei Erstellung
- In-Memory-Index für O(1) Validierung
- Max 10 Tokens pro User, Rate-Limit 60 req/min (Requests pro Token, `McpRateLimiter`)
- Token-*Erstellung* separat rate-limited (10/15min pro User, `SlidingWindowRateLimiter`) — sonst nur durch das 10-Token-Limit begrenzt, das ein Create/Revoke-Loop umgehen kann
- Auto-Invalidierung bei User-Löschung/Sperrung
- Write-Tools prüfen `checkWriteAccess()`

### Filesystem
- Atomare Writes: Temp → `rename()` — Standard-Implementierung in `shared/json-file-store.ts` (`writeJsonFileAtomic`, `JsonFileStore`, `KeyedJsonFileStore`) nutzen statt neu zu implementieren
- Read-Modify-Write über mehrere Requests hinweg IMMER durch `AsyncMutex`/`KeyedMutex` serialisieren (`shared/async-mutex.ts`) — sonst Lost-Update oder Out-of-Order-Rename bei zwei nahezu gleichzeitigen Schreibern. Bei Requests, die mehr als eine Datei anfassen (z.B. Filesystem-Move + Index-Update), den Lock um die GESAMTE Operation legen, nicht nur um den Index-Write (siehe `TrashService` — sonst kann ein periodischer Cleanup-Job ein Verzeichnis löschen, aus dem gerade parallel restored wird)
- Kein `eval()` mit User-Input
- File-Size-Limits vor vollständigem Lesen
- Symlinks nicht folgen

### Untrusted Content Rendering (XSS)
- `dangerouslySetInnerHTML` nur mit einer der beiden Garantien: (a) Bibliothek mit eingebautem Escaping (`highlight.js`-Output), oder (b) explizites Sanitizing durch uns. Diagramme (Pele) haben beides: Pele erzeugt kein HTML/Skript und filtert Link-Schemata (`linkSchemes` nur http/https/mailto/obsidian), und `diagram-renderer.ts` setzt das SVG über Peles `sanitize`-Haken mit DOMPurify statt per `innerHTML`. Keine eigenen Pele-`icons`/`math`-Resolver ohne Escaping — deren Ausgabe geht ungefiltert ins SVG.
- Content aus externen/Dritt-Quellen (Plugin-READMEs von GitHub, Community-Plugin-Metadaten, o.ä.) gilt als nicht vertrauenswürdig — auch wenn kein direkter User-Input.
- Eigenes Sanitizing MUSS: Text-Escaping (`&`/`<`/`>`) UND Attribut-Quote-Escaping (`"`/`'`) UND URL-Schema-Allowlist (http/https/mailto, alles andere → `#`) — reines Text-Escaping lässt `javascript:`-URIs und Attribut-Breakout durch. Whitespace/Steuerzeichen vor der Schema-Prüfung entfernen (`java<TAB>script:`-Bypass).
- Roh-HTML aus Markdown (` ```html ` o.ä.) grundsätzlich als Text rendern, nicht als HTML.

### CORS & Errors
- Explizite `allowedOrigins` — nie `*`
- Interne Details (Stack Traces) nie an Client
- Generische 500er-Messages, Details nur in Server-Log

### Audit-Logging
- Append-Only JSONL (`data/audit/YYYY-MM-DD.jsonl`)
- Pflichtfelder: Timestamp (ISO 8601), userId, action, target, IP, success/failure
- Keine sensiblen Daten in Einträgen

### Plugin-Compat-Shims (Fehlerbehandlung)
- **Keine Silent Failures**: No-Op-Stubs MÜSSEN entweder die API korrekt implementieren oder einen sichtbaren Fehler erzeugen (console.warn bei Funktionsaufruf, Error im Modal bei onOpen-Crash). Niemals still `undefined` zurückgeben. Das gilt auch für bewusste Verzichtsentscheidungen — „wir haben das absichtlich nicht“ ist ein Grund für die richtige Log-Stufe, kein Grund für Stille.
- **Log-Stufe nach Bedeutung wählen** (`log.ts`): `debugOnce`/`debugLog` für einen bewussten Trade-off, bei dem dem Plugin kein Weg fehlt (CM5-Legacy neben vorhandenem CM6-Pfad, nicht persistierter Fold-Zustand). `warnOnce`/`warnNoOp` für eine echte Lücke, bei der Plugin-Code stillschweigend nicht läuft (`onNodeInserted` feuert nie, Hotkey wird nicht gespeichert). `errorOnce` für Exceptions. In Render-/Event-Pfaden immer die `*Once`-Variante, sonst flutet ein einziger Auslöser die Konsole.
- **Neue Shim-Oberflächen brauchen das Proxy-Sicherheitsnetz**: Jedes Objekt, das Plugins als Obsidian-API in die Hand bekommen, wird per `new Proxy` gewrapped und meldet nicht emulierte Zugriffe an `api-gap-registry` (Shim-Name in `GapShim` ergänzen). Zwei Fallstricke, die alle bestehenden Shims bereits gelöst haben: `target` (nicht der Proxy) als `receiver` an `Reflect.get`, sonst laufen Getter mit falschem `this`; und `then` MUSS `undefined` bleiben, sonst hängt ein `await` auf dem Objekt für immer.
- **Modal.onOpen() in try/catch**: Fehler werden direkt im Modal-Content angezeigt — kein Auto-Close leerer Modals (versteckt Root Cause).
- **Fehlermeldungen mit Detail**: `extractErrorMessage(err, fallback)` für aussagekräftige Fehlertexte bei Plugin-Reload, Settings-Rendering etc.
- **DOM-Extensions synchron**: Alle Obsidian DOM-Prototype-Patches (`addClass`, `appendText`, `createEl` etc.) MÜSSEN synchron in `setting-tab.ts` registriert werden (vor Plugin-Bundle-Evaluation), nicht async per dynamic import.
- **Icon-Registry synchron**: `addIcon()`/`getIcon()` und `window.__obsidianCustomIcons` MÜSSEN vor `onload()` verfügbar sein.
- **Keine leeren DOM-Stubs für Einhängepunkte**: Ein detachtes `document.createElement('div')` als `containerEl` ist für Plugins nicht von „nichts gefunden" unterscheidbar — sie suchen darin per `querySelector()` und geben still auf. Entweder echtes, eingehängtes DOM liefern (siehe `getActiveEditorContainerEl()`) oder den Fall sichtbar machen. Gilt genauso für Elemente, die das Plugin *selbst* bekommt und danach befüllt (`Notice.messageEl`, `StatusBarItem`): Es muss dasselbe Element sein, das auf dem Bildschirm hängt — sonst schreibt das Plugin in einen Waisenknoten und nichts passiert. Der Weg dahin ist, das Element an die React-Seite durchzureichen und dort einhängen zu lassen (siehe `MountedNode` in `ToastNotification.tsx`), nicht seinen Inhalt zu kopieren.
- **Obsidian-Klassennamen zusätzlich vergeben**: Wo Slatebase eine eigene Klasse für ein Element hat, das es in Obsidian auch gibt, trägt das Element beide (`toolbar-btn toolbar-btn--plugin side-dock-ribbon-action`). Plugin-CSS zielt auf den Obsidian-Namen; die Gestaltung bleibt bei unserem.
- **Host-Klassen beim CSS-Scoping nicht einfalten**: `theme-dark`/`is-mobile`/`mod-macos` sitzen auf `<body>`, nicht auf dem Plugin-Element — sie bleiben als Prefix *vor* dem `[data-plugin-id]`-Scope, und zwar vor **jeder** erzeugten Alternative. Liste zentral in `OBSIDIAN_HOST_BODY_CLASSES` (`body-classes.ts`). Begründung: `lessons-learned.md`.
- **Rückgabewerte der echten API nachbauen**: `addCommand()` gibt in Obsidian das `Command` zurück, `executeCommandById()` ein `boolean`. Plugins stashen/prüfen diese Werte; ein `void`/`undefined` crasht erst viel später und weit weg von der Ursache. Gilt auch für Guard-Pfade (z.B. Vault-Wechsel): Form der Rückgabe beibehalten statt früh leer zu returnen.
- **Container-Objekte müssen existieren, auch wenn leer**: Plugins indizieren direkt (`hotkeyManager.customKeys[id]`) statt vorher zu prüfen. Ein fehlendes Feld ist ein `undefined[id]`-TypeError; `{}` ist ein sauberer Miss.
