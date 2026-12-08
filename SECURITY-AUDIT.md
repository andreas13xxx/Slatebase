# Security Audit — Slatebase

Current security posture, structured along the OWASP Top 10. This document records the
defenses that are in place, the risks that were consciously accepted, and the work that is
still open. It is not a change log — resolved findings are removed once they are fixed.

## Open Items

| # | Item | Category | Severity | Trigger / Precondition |
|---|------|----------|----------|------------------------|
| 1 | Per-user rate limiter on `POST /vaults/:vaultId/shares` (20/hour) | A01 Access Control | Low | When share notifications are added (there is no notification channel today) |
| 2 | Per-user rate limiter + timeout for `GET /search` and `GET /vaults/:vaultId/search` | A05 Misconfiguration | Low | If DoS via complex regex queries becomes a concern; add the `SearchService` timeout first |
| 3 | Real plugin sandbox isolation (Worker / VM / iframe) | A08 Data Integrity | Low | Scoped in the `server-side-plugins` spec — do not attempt without it |

Items 1–2 are ~1h each using the existing `SlidingWindowRateLimiter`. The ReDoS through `.base`
regex literals formerly listed here as item 4 is fixed with RE2 (see the A04 addendum on the MCP
review). The `POST /proxy`
rate limiter formerly listed here is implemented (`proxyRoutes.ts`, 60 req/min per userId).
The manual browser CSP regression pass formerly listed here happened — against production,
via real plugin usage rather than a staged pre-deploy check — and found three gaps, since
fixed; see the A05 correction below.
The public share follow-ups from the #516 review (links of deleted users, NFC/NFD paths, failed
cleanup writes, untested deletion wiring) are closed; see the A01 addendum on public share links.

## Accepted Risks

| Risk | Rationale |
|------|-----------|
| No global rate limiter — `createRateLimitMiddleware` only covers `POST /auth/login` | Session auth is the primary barrier on every other route. A global per-IP limiter would add resilience against credential-stuffing probes, but the residual risk is low. |
| Plugin sandbox is proxy-based soft isolation, not a security boundary | Plugins are trust-on-install, exactly as in Obsidian — see A08. |
| `PUT /admin/users/:userId/password` has no dedicated limiter | Admin-role-gated, and single-user deployments are the norm. Revisit if admin accounts become high-value targets. |
| Dev-dependency advisories (`brace-expansion`, `esbuild`, `@babel/core`) | Dev-only, never shipped — Docker images install with `--omit=dev`. Tracked by Dependabot; see A06. |
| Public share link removals that could not be written are held in memory only | If every write to `public-shares.json` keeps failing until a restart, a link of a deleted/moved note comes back. Needs a persistently unwritable data dir (logged as `Public share cleanup failed`); links of deleted vaults/users stay dead anyway via the creator check. See A01, public share links. |
| Public share links do not see changes made on the file system past Slatebase | A note deleted or replaced directly on disk (shell, external sync) fires no hook, so the link keeps pointing at the path. Same trust level as server admin access. |

---

## A01 Broken Access Control

**Authorization model:** owner/read/write ACL per vault plus a separate admin role. No
privilege-escalation paths identified.

### Nachtrag: Default-Deny-Middleware für Vault-Routen — Status: **Implemented**

Die bisherige Bewertung ("Checks vorhanden") war zutreffend — Autorisierung lag in jedem
Handler einzeln (drei Idiome: `checkVaultReadAccess()`-Helper, direkter
`accessControl.check*Access()`, Inline-Owner-Vergleich), und Checks fehlten nirgends
nachweislich. Das Problem war die **Richtung des Defaults**: eine neu hinzugefügte Route
unter `/vaults/:vaultId/*` war offen, bis jemand explizit einen Check einbaute.

Eine Middleware auf `/api/v1/vaults/:vaultId/*` (`api/vault-authorization-middleware.ts`)
erzwingt jetzt für jede Route mindestens `write`, sofern keine explizite Ausnahme greift —
Methode als Default (`GET`/`HEAD` → `read`, sonst → `write`), Ausnahmen in einer
Tabelle (`VAULT_ROUTE_LEVEL_EXCEPTIONS`), aus demselben vollständigen Routeninventar
gezogen wie der Test, der jede Route automatisch durchgeht
(`vault-authorization-middleware.test.ts`, `VAULT-ROUTE-AUTHORIZATION.md`). Die früheren
Handler-Checks blieben zunächst als Sicherheitsgurt bestehen und sind inzwischen abgebaut: die
Middleware ist die einzige Stelle, die die Berechtigungsstufe einer Vault-Route entscheidet.

`IVaultAccessControl` hat dabei eine dritte Stufe bekommen (`checkOwnerAccess`), auf die die
beiden bisherigen Inline-Owner-Vergleiche (`vaultConfigRoutes.ts`, `vaultShareRoutes.ts`)
jetzt umgestellt sind — die Entscheidungslogik liegt an einer Stelle statt an zweien.

Der Umbau war ausdrücklich verhaltensneutral. Seitdem verlangen Installieren und Aktualisieren
von Plugins Schreibzugriff (Plugin-Code liegt im Vault); nur `check-updates` bleibt bei
Lesezugriff. Weil die Middleware jetzt allein entscheidet, sind die Antwortcodes einheitlich (404 für einen unbekannten Vault, 403 für
einen bekannten ohne Zugriff, auch bei `DELETE /vaults/:vaultId`). Weiter offener Einzelbefund:

- ~~`GET /vaults/:vaultId/mail-import/:configId/mailbox-tree` verlangt nur Lesezugriff~~ —
  behoben: die Route ist jetzt `owner`-only (siehe Nachtrag zur Mail-Ansicht unter A07).

Details, vollständiges Routeninventar und die Begründung jeder Ausnahme:
`VAULT-ROUTE-AUTHORIZATION.md`.

**Path traversal:** every `path.join`/`path.resolve` with user-influenced input is guarded:

| Guard | Applies to |
|-------|-----------|
| `validateFilePath()` | `saveFile`, `getFileContent`, `deleteContent`, `moveContent`, and everything layered on them (`TrashService`, `VersionService`, `TemplateService`) |
| `validateContentName()` | Rename/move targets — blocks `/`, `\`, `\0`, and the literal names `.` and `..` |
| Resolved-prefix check | `renameContent` additionally verifies `resolvedTargetPath.startsWith(vault.info.path + path.sep)` and throws `InvalidMoveError` otherwise |
| Id regex + prefix check | `InstalledPluginStore.getPluginDir` (`^[a-z0-9][a-z0-9-]{0,63}$`) |

`validateContentName()` alone is **not** sufficient: it validates a *name*, but
`path.join(dir, '..')` is a legal path operation that leaves the vault. The resolved-prefix
check is the layer that actually contains it. Any new endpoint that builds a path from user
input needs both, and a path-traversal test first.

### Nachtrag: Symlink-Escape aus dem Vault — Status: **Fixed**

Die Prüfung der `path.join`/`path.resolve`-Call-Sites oben hat die *String*-Ebene bewertet
und für ausreichend befunden. Symlink-Auflösung war schlicht nicht Teil der Fragestellung —
und genau dort lag eine Lücke:

**Befund.** `validateFilePath()` ist rein stringbasiert (`decodeURIComponent` →
`normalize` → `resolve` → Prefix-Check). Ein Symlink *innerhalb* des Vaults besteht diese
Prüfung: `notes/x -> ../..` lässt `notes/x/sessions/<id>.json` stringseitig sauber
innerhalb des Vault-Roots auflösen, und `fs.stat`/`fs.open`/`fs.readFile` folgen dem Link
anschließend nach draußen. Weil Vaults unter `<dataDir>/vaults/<vaultId>/` liegen, ist das
ein Ein-Sprung-Zugriff auf `data/sessions/*.json` (Session-Tokens im Klartext) und
`data/users/*.json` (argon2-Hashes). Über die API selbst ließ sich kein Symlink anlegen —
Upload, Import und Mail-Import schreiben ausschließlich reguläre Dateien. Der Weg hinein
war Git-Sync: ein `merge` aus einem bösartigen oder kompromittierten Remote materialisiert
Symlinks echt im Worktree. Zweiter, harmloserer Weg: ein per Config eingebundenes
bestehendes Verzeichnis, das bereits Symlinks enthält.

Nicht über die Verzeichnisliste auffindbar, aber ausnutzbar: `readdir` mit
`withFileTypes` hat lstat-Semantik, ein Symlink ist dort weder `isDirectory()` noch
`isFile()` und fällt aus dem Tree-Scan heraus. Der Lese-Endpunkt nimmt aber einen
beliebigen `path`-Query-Parameter und konsultiert den Tree gar nicht.

**Fix (zwei Ebenen).**

| Ebene | Maßnahme |
|-------|----------|
| Entstehung | `GitCli.run()` — dem einzigen Chokepoint für jeden `git`-Aufruf — wird `-c core.symlinks=false` vor jedes Subkommando gesetzt. Git checkt Symlinks damit als reguläre Dateien mit dem Zielpfad als Inhalt aus. Bewusst per `-c` statt `git config` in `init()`: Letzteres erreicht nur selbst initialisierte Repos und ließe bestehende Arbeitskopien ungeschützt. Für legitime Repos geht nichts verloren — der Eintrag bleibt in der History Modus `120000`. |
| Zugriff | `assertRealPathInsideVault()` (`vault/index.ts`) prüft asynchron den `realpath` gegen den ebenfalls aufgelösten Vault-Root, bei Verstoß `PathTraversalError` (403 `PATH_TRAVERSAL`) plus `logger.warn` mit Vault-ID und angefragtem Pfad. Angewendet an den Stellen, die das Dateisystem tatsächlich anfassen: `VaultReader.readFile` sowie `saveFile`, `deleteContent`, `moveContent`, `renameContent`. `validateFilePath()` bleibt synchron und unverändert der billige erste Filter vor allen 34 Call-Sites. |
| Bestand | `VaultService.initializeVaults()` scannt jeden geladenen Vault einmalig (fire-and-forget) und loggt pro vorhandenem Symlink eine Warnung mit Pfad und Ziel. Nur Sichtbarkeit — es wird nichts gelöscht oder blockiert. |

Der Root wird selbst aufgelöst und gecacht: `dataDir` liegt in Docker- und NAS-Setups
regelmäßig hinter einem Symlink oder Bind-Mount, und ein aufgelöster Kindpfad gegen einen
nicht aufgelösten Root verglichen würde *jede* Datei abweisen. Beim Schreiben existiert
das Ziel oft noch nicht — dann wird das nächste existierende Elternverzeichnis aufgelöst
und der Rest angehängt. Der Vergleich ist auf Windows case-insensitiv.

**Regel für neue Endpunkte:** `validateFilePath()` allein genügt nur, solange kein
Dateisystemzugriff folgt. Wer liest oder schreibt, braucht zusätzlich
`assertRealPathInsideVault()`.

### Nachtrag: `.git/` im Vault beschreibbar — Status: **Fixed**

**Befund.** Das Arbeitsverzeichnis von Git-Sync ist der Vault selbst. `validateFilePath()`
kannte kein `.git`-Segment: Wer Schreibrecht auf einen Vault hatte, konnte per
`PUT /vaults/:id/files` `.git/config` überschreiben. `core.fsmonitor` oder
`core.sshCommand` führen beim nächsten `git`-Aufruf des Servers Befehle aus (RCE),
`url.<x>.insteadOf` leitet Zugangsdaten um. Lesen von `.git/config` konnte das Remote-Token
preisgeben.

**Fix.** `isGitMetadataPath()` (`vault/index.ts`) lehnt jeden Pfad mit einem `.git`-Segment
ab: case-insensitiv, beide Separatoren, Trailing-Dots/-Spaces, NTFS-Stream-Suffix und
`git~1`. Sie sitzt in `validateFilePath()` (alle Aufrufer: Speichern, Upload, Import,
Verschieben/Umbenennen, Löschen, Versionen, Vorlagen, Plugins, Themes, Snippets) und in
`assertRealPathInsideVault()` (Symlink-Ziel in `.git`). Zusätzlich: `renameContent` prüft
den neuen Namen, `TrashService.restore` prüft `originalPath` (steht in der im Vault
schreibbaren `_index.json`).

### Öffentliche Freigabe-Links (`public-share/`) — Status: **Implemented**

Ein Freigabe-Link macht eine Notiz samt eingebetteter Bilder/Notizen für Leute ohne Konto
lesbar. Feature `public-shares`, Standard **aus**. Routen und Rechtestufen:
`VAULT-ROUTE-AUTHORIZATION.md` (Nachträge `publicShareRoutes.ts`).

**Bedrohungsmodell.** (1) Ein Fremder rät oder sammelt Tokens. (2) Ein Link zeigt mehr als die
eine Notiz (Pfad-Tricks, Embeds, Symlinks). (3) Ein Link lebt länger als die Berechtigung
dahinter: Notiz gelöscht oder verschoben (und eine neue Notiz entsteht am alten Pfad), Recht
entzogen, Vault oder Nutzer gelöscht. (4) Lese-Routen ohne Login als DoS- oder Ratehebel.

| Schutz | Umsetzung |
|---|---|
| Token | 24 Byte Zufall (base64url); gespeichert nur SHA-256 (`public-shares.json`, Modus `0600`), Klartext nur einmal bei Anlage. Unbekannt, abgelaufen, widerrufen, Ersteller ohne Recht → immer 404. |
| Nur eine Notiz | `normalizeNotePath`: nur sichtbare `.md`, kein `..`, kein `.`-Segment, kein `\0`. Embeds nur transitiv aus der Notiz (Limits in `DEFAULT_EMBED_LIMITS`); Assets über `assertRealPathInsideVault` und ein offenes Datei-Handle (kein Symlink-Tausch nach der Prüfung). |
| Ersteller muss noch dürfen | Bei jedem Abruf (Seite, Asset, `/unlock`, `unlockVersion`): Nutzer existiert **und** hat Schreibrecht auf den Vault (`createCreatorAuthorizer`). Fehler → kein Zugriff (fail closed). Deckt Rechteentzug, gelöschten Vault und gelöschten Nutzer auch dann, wenn das Aufräumen fehlschlug. |
| Passwort / `/unlock` | scrypt-Hash; 5 Versuche / 15 min je IP+Link; Unlock-Cookie HMAC-signiert, `HttpOnly`, `SameSite=Strict`, auf den Link-Pfad begrenzt, 30 min; neues Passwort macht alte Cookies ungültig. |
| Range / Größe | Assets bis 50 MB (`MAX_PUBLIC_ASSET_BYTES`), größer → 404. Gestreamt, nur der angefragte Bereich; ungültiger Bereich → 416 (Handle wird geschlossen). |
| Lese-Routen | 300 Anfragen/min je IP, `Cache-Control: no-store`, `X-Robots-Tag: noindex`. Ohne Session und CSRF nur genau diese drei Routen (`isPublicSharePath`). |
| Aufräumen | Löschen und Verschieben (REST, MCP, Git-Sync, Papierkorb) laufen über `linkIndexHook` → `onFileDeleted`/`onFileRenamed`, abgewartet vor der Antwort. Vault-Löschung → `onVaultDeleted` (`createVaultDeletionHook`, `deletion-hooks.ts`). Admin- und Selbstlöschung eines Nutzers → `onUserDeleted` (`createUserDeletionHook`, nach dem Löschen des Datensatzes). |
| Pfad-Schreibweisen | Hook-Pfade werden normalisiert (`./`, `//`, `\`, `/` am Ende). Vergleich ohne Groß/Klein **und** ohne Unicode-Form (NFC/NFD): Löschen trifft im Zweifel einen Link zu viel; Verschieben zieht nur bei exakt gleicher Schreibweise mit, sonst endet der Link. Gespeichert wird der Pfad unverändert, denn der Linux-Server liest byte-genau. Ein Link pro Notiz gilt über beide Formen. |
| Schreibfehler beim Aufräumen | Schlägt das Schreiben von `public-shares.json` fehl, werden die betroffenen Links im Speicher gesperrt (nie mehr ausgeliefert, nicht gelistet) und beim nächsten erfolgreichen Schreiben entfernt. Der Fehler wird geloggt. |

Restrisiken: siehe "Accepted Risks" (Sperre nur im Speicher, Änderungen am Dateisystem vorbei
an Slatebase).

---

## A02 Cryptographic Failures

- **Password hashing:** argon2id (`argon2` package), default cost parameters.
- **Session tokens:** 128-character opaque tokens from `crypto.randomBytes(64)` (512 bits) —
  adequate entropy, and was never the question. What was missing, and is fixed as of AP5:
  only `SHA-256(rawToken)` is persisted to `data/sessions/<id>.json` and held in the
  in-memory lookup index; the raw token exists solely at issuance (`login()`'s return
  value) and is never written to disk or kept in the index. Previously the raw,
  directly-reusable-as-`Bearer` token was stored in both places — a single read of
  `data/` (via the symlink escape in A01, a backup, a misconfigured volume mount, a heap
  dump) handed over any active session outright. No `timingSafeEqual` on the lookup: the
  token is a 512-bit random value, not a human-chosen secret, so a Map lookup over the
  hash is not a practical oracle — this is the same reasoning already applied to the MCP
  token store below, now applied consistently to sessions. The CSRF token (see below) is
  no longer persisted alongside it either, since it's fully derivable from the session ID
  and the server's CSRF secret and carried no independent value at rest.
- **Session token transport (AP3):** the raw token now travels in an `HttpOnly`,
  `SameSite=Lax` cookie (`slatebase_session`) rather than `localStorage` — JavaScript,
  including third-party plugin code running in the same document, can no longer read it.
  `Secure` is set based on `SLATEBASE_COOKIE_SECURE` (`auto` detects HTTPS via a trusted
  proxy's `X-Forwarded-Proto`, or force `true`/`false`). The `Authorization: Bearer` path
  is unchanged for external API clients. `GET /api/v1/auth/session` lets the frontend
  recover its (memory-only, never persisted) CSRF token and user info from the cookie
  after a reload without a second login. The query-string `?token=` fallback that raw
  file (`<img src>`) and SSE requests used is gone — those now authenticate via the
  cookie automatically, closing the token-in-URL leak via access logs, `Referer`, and
  browser history that the old fallback's own docstring already called out.
- **CSRF tokens:** HMAC-SHA256 over session ID + server secret, compared with
  `timingSafeEqual`. Kept in memory only on the frontend (never persisted) — the
  double-submit property depends on it being readable by same-origin JS but not carried
  automatically like a cookie would be.
- **MCP API tokens:** only the SHA-256 hash is stored; the raw token is shown once. This was
  the correct pattern from the start — session tokens (above) now follow it too.
- **CSRF secret:** env `SLATEBASE_CSRF_SECRET` → `data/.csrf-secret` → generated. A startup
  warning is emitted at `warn` level when the env var is unset, because a generated secret
  does not survive a container restart without persistent storage.
- **Vault keychain (plugin secrets, `app.secretStorage`):** server-side in
  `data/module-secrets/<vaultId>/keychain/`, AES-256-GCM per value, via `shared-secrets/`
  (key from `SLATEBASE_MODULE_SECRET_KEY` or `data/.module-secret-key`). Never stored in the
  vault. The frontend keeps a write-through cache and no longer has a localStorage fallback.
  Entries are shared by every plugin of the vault (as in Obsidian), which widens what one
  malicious plugin can read compared with the former per-plugin store; the plugin sandbox's
  network rules are the barrier against exfiltration. Listing entry names needs read access,
  reading a value and every change need write access (`VAULT-ROUTE-AUTHORIZATION.md`).
  Limits: 200 entries per vault, 10 KB per value, IDs `[a-z0-9]` with single hyphens.
- **Git-Sync / Mail-Import credentials:** same store via `shared-secrets/`, same key.

---

## A03 Injection

All 24 route modules that accept a request body, query or path parameter validate it with
Zod via `zValidator('json'|'query'|'param', schema)` before the handler runs. The five
remaining route files take no user input at all (`sseRoutes`, `versionRoutes`,
`statisticsRoutes`, `welcomeVaultRoutes`, `mcpWellKnownRoute`).

Validation errors return `{ code: 'VALIDATION_ERROR', message, timestamp }` with a 400 and
no internal detail. A new route module must be validated before merge — a CI test checks
the 400 responses.

There is no database and no ORM, so there is no SQL/NoSQL injection surface. Rendering of
untrusted content is covered by the XSS rules in `.kiro/steering/quality.md`.

---

## A04 Insecure Design

- Session-based auth with opaque tokens rather than JWT — no algorithm confusion, no
  revocation problem.
- Filesystem persistence with atomic writes (temp → rename); no ORM misconfiguration
  possible.
- Plugins are trust-on-install, the same model Obsidian uses — a documented architectural
  decision, not an unnoticed hole (see A08).

### Nachtrag: MCP-Modul-Review 2026-12 — Status: **Fixed**

Review of the MCP module, state `e828027`. Fixed in #519 (master `d0695f9`) and #521:

- **Unbounded request body (High).** `api/mcpRoutes.ts` now refuses a body above
  `ceil(maxFileSize × 4/3) + 1 MB` with 413 — by `Content-Length` before reading and by a
  running count while streaming (chunked uploads) — before `JSON.parse` and before a server is
  built. Auth and rate limit run first, so the path needs a valid token.
- **Token revocation lost to a concurrent `recordUsage` (High).** Every change to an existing
  token record runs under a per-token lock (`token-store.ts`); `updateLastUsedAt` never writes
  back a revoked record, and `lastUsedAt` is written at most once a minute per token. A revoked
  token stays revoked after a restart.
- **No session cap or idle timeout (Medium).** At most 10 sessions per token (the least recently
  used one of the same token is closed), 30 min idle timeout, and a sweep once a minute closes
  sessions of revoked/expired tokens and of OAuth grants while OAuth is off. An unknown session
  ID gets 404, so clients re-initialize.
- **Batch multiplies the rate limit (Medium).** Every message of a JSON-RPC batch counts as one
  request against the per-token limit.
- **Resources always failed (Medium, fail-closed).** Resource handlers now get the user from the
  session context; read access is checked per vault as for the tools.
- **Server paths in error texts (Medium).** `StorageError` carries only the action and the Node
  error code (`storageFailure()` in `business/index.ts`); the full message goes to the log. MCP and
  REST pass only that text to the client.
- **Process-wide `currentUserId` (Low).** Removed; see the OAuth addendum under A07.

- **ReDoS through regex literals in `.base` formulas (Medium).** MCP `query_base` evaluates a
  base's filters and formulas server-side on up to 5000 candidates; a pattern like `/(a+)+$/`
  blocked the single event loop for ~20 s per row. The backend now compiles every `.base` regex
  with RE2 (`mcp/regex-engine.ts`, installed into `toRegExp` via `setRegexFactory`), which matches
  in linear time. The `re2` addon is imported statically: if it does not load, the server does not
  start, so there is no silent fallback to the backtracking engine. Compiled patterns are cached
  (256 entries), because RE2's native memory is invisible to V8's GC. RE2 has no lookahead,
  lookbehind or backreferences; such a pattern makes `query_base` return an error instead of
  matching nothing — also when the pattern sits in a formula the filter reads. The browser keeps
  the native engine: the same rows for common patterns (RE2 differs in edge cases — Unicode `\s`,
  case folding, astral characters without `u`), but a hostile `.base` can still freeze the
  reader's own tab — not the server.

---

## A05 Security Misconfiguration

`hono/secure-headers` is active globally with a complete CSP:

| Directive | Value | Rationale |
|-----------|-------|-----------|
| `default-src` | `'self'` | Restrictive fallback for anything unspecified |
| `script-src` | `'self' blob: 'unsafe-eval' 'wasm-unsafe-eval'` | `blob:` for plugin bundle execution (Blob URL + dynamic `import()` in `plugin-loader.ts`); `unsafe-eval`/`wasm-unsafe-eval` because plugins are trust-on-install (see A08) and several real, popular ones (Templater's WASM engine, Excalidraw, Kanban) use `eval`/`new Function`/WebAssembly internally |
| `style-src` | `'self' 'unsafe-inline'` | Plugin CSS injection via `<style>` tags, inline styles in rendered content |
| `img-src` | `'self' data: https:` | `data:` for base64 images in Markdown, `https:` for external images in notes |
| `font-src` | `'self' data: https:` | Plugins load webfonts from their own CDN of choice (e.g. Excalidraw pulls from unpkg.com) or embed one inline as a base64 `data:` URI (e.g. Excalidraw's bundled "Excalifont") |
| `connect-src` | `'self' https://api.github.com` | API and SSE are same-origin in production. The built-in update checker (`useVersionInfo.ts`, `useReleaseNotes.ts`) does *not* call GitHub from the browser: `releaseApi.ts` fetches the same-origin `/api/v1/releases`, and GitHub is reached only server-side in `release-info-service.ts` / `plugin-store/github-client.ts`. The `https://api.github.com` entry is therefore redundant (`'self'` already covers the update checker) |
| `frame-src` | `'self' https:` | Canvas link-node iframes load external URLs |
| `object-src` | `'none'` | No plugin/embed/object elements needed |
| `frame-ancestors` | `'none'` | Clickjacking protection |

Plus `Strict-Transport-Security: max-age=63072000; includeSubDomains`,
`X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`.

**`unsafe-eval`/`wasm-unsafe-eval` (2026-09):** previously believed unnecessary — "plugin
bundles run via Blob URL + dynamic `import()`, not `eval()`/`new Function()`... don't add it
back for convenience." That held for Slatebase's own bundled code (Mermaid, KaTeX, d3-force,
highlight.js), but was never checked against real community plugins running under a live
*document* CSP, because the CSP wasn't reaching the document at all until this point (see the
correction below). It doesn't hold for plugins in general: A08 already documents plugins as
trust-on-install, with the install-time scanner *detecting and warning about* eval usage
rather than blocking it — CSP blocking it outright contradicted that existing, deliberate
model rather than adding a new one. A plugin with eval blocked still has full same-origin
DOM/fetch/storage access, so the boundary this removes was mostly nominal; the compatibility
cost (Templater, Excalidraw, Kanban all failed to load) was real.

`crossOriginResourcePolicy` is deliberately disabled: frontend and backend can run on
different origins, and `same-origin` CORP would block `<img src>` loads from the raw-file
endpoint.

The raw-file endpoint (`raw=true`) serves SVG and HTML with `Content-Disposition:
attachment`, never `inline` — both can contain `<script>` and would execute on direct
navigation from a shared link. `<img>` embedding in the frontend is unaffected, since the
disposition only applies to top-level navigation.

**Correction (2026-09):** until this point, the CSP above was active only on backend API
responses — CSP applies to the document, not to JSON, so the frontend document itself had
none. `frontend/nginx.conf` now sets the identical policy (via a shared
`security-headers.conf`, `include`d in every location nginx serves directly — the SPA
document, static assets, Hunspell dictionaries — since `add_header` in a `location` block
replaces rather than merges with what `server{}` sets, which had silently been dropping
`nosniff`/`X-Frame-Options`/`Referrer-Policy` for static assets too). `/api/` and
`/.well-known/` are proxied, not served by nginx, and keep only the backend's own headers —
adding the document policy there as well would duplicate it on every proxied response.
No extra `worker-src` was needed for the spellcheck module worker: it loads as a
same-origin module chunk, and CSP's fetch-directive fallback chain
(`worker-src → child-src → script-src`) means `script-src 'self' blob:` already covers it.

Once the policy actually reached the document for the first time, real usage (rather than a
staged pre-deploy pass — no Docker/browser was available in the environment that shipped this
change) surfaced gaps within a day: the update checker's direct `api.github.com` call
(`connect-src`), a plugin loading webfonts from its own CDN (`font-src`, previously absent
and falling back to `default-src 'self'`), `eval`/`new Function`/WebAssembly used by
several real community plugins (`script-src`), and — found in the very next round of the same
plugin, once it got far enough to actually render text — a plugin embedding its own font
inline as a base64 `data:` URI rather than fetching it (`font-src` again, needing `data:`
alongside `https:`, mirroring `img-src`) — all fixed above.

---

## A06 Vulnerable and Outdated Components

CI runs `npm audit --audit-level=high --omit=dev` in both packages. Production
dependencies are clean.

`--omit=dev` is deliberate: production containers never install dev dependencies, and
dev-dep advisories deep in the eslint/vitest toolchains frequently have no upstream fix for
weeks — blocking CI on them would mean permanently red builds with no security benefit.
Dependabot (weekly, minor/patch grouped) proposes PRs as fixes land.

Known dev-only advisories: `brace-expansion` (DoS via unbounded expansion, via
`eslint → minimatch`), `esbuild` (arbitrary file read on the Windows dev server, via
`tsx`/`vitest → vite`), `@babel/core` (arbitrary file read via `sourceMappingURL`, via
`eslint-plugin-react-hooks`). All require local access or are only reachable during
development.

---

## A07 Identification and Authentication Failures

- argon2id password hashing, resistant to GPU/ASIC attacks.
- Login responds identically for unknown usernames (dummy argon2 verify) — no user
  enumeration via timing.
- Sessions: 24h sliding expiry, 7d absolute lifetime; session files on disk with an
  in-memory index for O(1) validation. Expired files are swept periodically.
- Login rate limit: composite `username:ip` key, 5 attempts / 15 min — stops credential
  stuffing without enabling account lockout.
- Password change: per-userId limit (5 / 15 min), so a hijacked session cannot brute-force
  the current password.
- No default credentials baked in; admin-created temporary passwords carry
  `mustChangePassword`.

### Nachtrag: OAuth für den MCP-Endpoint — Status: **Implemented**

Slatebase is the authorization server for its own MCP endpoint (`.kiro/specs/mcp-oauth/`).
The attack surface and the decisions behind it:

- **Open client registration** (Dynamic Client Registration is unauthenticated by design):
  10 registrations / hour / IP, at most 200 clients, identical name + redirect URIs return the
  existing client, a client without any approval is removed after 7 days. A registration alone
  grants nothing.
- **Redirect URIs** are the classic OAuth hole. Accepted: `https://…`, or `http://` on
  `localhost`/`127.0.0.1`/`[::1]`; no fragment, no credentials, no other scheme. The authorization
  request must match a registered URI **exactly** (only a loopback port may differ, RFC 8252).
  A bad `client_id` or `redirect_uri` is never answered with a redirect (no open redirector);
  every other error is.
- **Consent, not just login:** an authorization request does nothing by itself. The user sees
  the client name (explicitly marked unverified) next to the host it will redirect to, and write
  access is never preselected. The decision is a `POST` with session, CSRF token and an `Origin`
  check; the server re-validates the whole request and builds the redirect itself.
- **PKCE S256 is mandatory**, codes are single-use, 60 s, 256 bit, memory-only; a second
  redemption revokes the grant the first one created.
- **Tokens:** 256 bit, stored as SHA-256 only, prefixed (`slo_`/`slr_`) so a leaked token is
  recognisable in a log. Refresh tokens rotate; an old one presented after a 10 s retry window
  ends the grant (`OAUTH_REFRESH_REUSE_DETECTED`).
- **The issuer is configuration, not input:** `oauthIssuerUrl` must be an allowed secure origin;
  `Host`/`X-Forwarded-Host` are never read. Changing it, switching the feature off, or removing the
  user revokes every grant.
- **Scope is enforced twice:** `mcp:write` on the grant *and* `checkWriteAccess` on the vault.
- **Per-session identity:** the MCP server now binds user and scope per session. The previous
  process-wide `currentUserId` was overwritten by every request, so two concurrent sessions of
  different users could act as the same user. The variable, its setter and the fallback are
  removed: `createServer(context)` requires the session context, and resource handlers get the
  user from it too.
- **Audit:** `OAUTH_CLIENT_REGISTERED`, `OAUTH_GRANT_APPROVED`, `OAUTH_GRANT_DENIED`,
  `OAUTH_GRANT_REVOKED`, `OAUTH_REFRESH_REUSE_DETECTED`. No token, code or verifier is logged.

**Rule:** every new state-changing endpoint protected only by a valid session (no second
secret such as a CSRF token or MFA) needs its own rate limit. The threat is session theft
and CSRF bypass, not just the original login.

---

### Nachtrag: Mail-Ansicht und OAuth für Mail-Konten — Status: **Implemented**

Die Mail-Ansicht liest das echte Postfach der Besitzerin über einen gespeicherten Zugang und schreibt Mails in den Vault; die Anmeldung per Google/Microsoft gibt Zugriff auf ein Postfach. Schutzmaßnahmen:

- **Nur Besitzer.** Mail-Liste, Mail lesen, Anhang, Klick-Import, Ordnerbaum und der Start einer OAuth-Anmeldung sind `owner`-Routen (`VAULT-ROUTE-AUTHORIZATION.md` §11); damit ist auch der frühere Einzelbefund zu `mailbox-tree` (Secret auf Read-Niveau) behoben. Die übrigen Konfigurations-Routen behalten ihre Methoden-Defaults.
- **Nur lesen.** Postfächer werden für die Ansicht schreibgeschützt geöffnet (kein `\Seen`, kein Flag-Befehl); nur der Import markiert auf ausdrücklichen Wunsch als gelesen.
- **Mail-HTML ist nicht vertrauenswürdig.** Drei unabhängige Schichten: DOMPurify mit Allowlist (kein `style`, kein Skript, keine Formulare, nur `http(s)`/`mailto`-Links mit `noopener noreferrer`), ein `sandbox`-iframe ohne `allow-scripts`, und eine CSP im iframe-Dokument (`default-src 'none'`). Fremdbilder (Tracking) sind aus, bis die Leserin sie für diese eine Mail zulässt.
- **Anhänge** laufen nur als Download (`Content-Disposition: attachment`, `application/octet-stream`, `nosniff`), Dateiname bereinigt. Ordnerpfade und UIDs sind IMAP-Daten, nie Dateipfade; UIDs sind ganze Zahlen, die Auswahl ist auf 50 begrenzt.
- **OAuth:** Authorization Code + PKCE S256, `state` zufällig, einmalig, 10 Minuten, an Nutzerin und Vault gebunden; der Verifier bleibt auf dem Server. Die Redirect-Adresse kommt aus der Admin-Einstellung (`resolveMailBaseUrl`, erlaubte Origins), nie aus einem Header. Die OAuth-App (Client-ID und Client-Secret) legt jede Vault-Besitzerin bzw. jeder Vault-Besitzer selbst an und trägt sie vault-spezifisch ein; die Routen sind `owner`-Routen, das Secret wird nie zurückgegeben (nur `secretSet`) und beim Löschen des Vaults entfernt. Client-Secret (Modul `mail-oauth` je Vault) und Refresh-Token liegen im verschlüsselten `ModuleSecretStore`, Access-Token nur im Speicher; keine Tokens in Logs oder Antworten. Nur `invalid_grant` markiert ein Konto als „neu anmelden“, jeder andere Fehler gilt als unbekannt.
- **Rate-Limits** (`EXPENSIVE_ROUTE_RULES`): `mail-read` 120/min, `mail-click-import` 20/min, `mail-oauth` 10 pro 15 min.
- **Bekannte Grenze:** Das ID-Token wird nur gelesen (Adresse), nicht kryptografisch geprüft; es kommt direkt vom Token-Endpunkt über TLS. Der IMAP-Zugang nutzt eine neue Verbindung pro Aufruf.

### Kalender (Google Calendar, nur lesen)

- **Privat:** Konten, Kalenderliste, Termine und das Verbinden eines Kontos sind nur für die Besitzerin des Vaults erreichbar (`VAULT_ROUTE_LEVEL_EXCEPTIONS`); Mitnutzende sehen nichts davon, auch mit Schreibrecht.
- **Nur lesen:** Der Scope ist `calendar.readonly`; es gibt keine Schreibroute zum Anbieter.
- **OAuth:** wie bei Mail (Code + PKCE S256, einmaliger `state` an Nutzerin und Vault gebunden, Redirect aus der Admin-Einstellung, nie aus einem Header; die OAuth-App legt der Vault-Besitzer selbst an, Modul `calendar-oauth` je Vault, nur `owner`-Routen, Secret nie in Antworten). Refresh-Token verschlüsselt im `ModuleSecretStore` (Modul `calendar`), Access-Token nur im Speicher; nur `invalid_grant` markiert ein Konto als „neu anmelden“, jeder andere Fehler bleibt „unbekannt“.
- **Anbieter-Antworten sind Daten:** Titel, Ort und Beschreibung werden als Text angezeigt, nie als HTML; der Link zum Termin wird nur bei `https://` übernommen und mit `noopener noreferrer` geöffnet. Die Kalender-ID wird in den Pfad kodiert (`encodeURIComponent`), nie als URL benutzt; der Host ist fest.
- **Grenzen:** Zeitfenster höchstens 400 Tage, höchstens 40 Kalender je Anfrage, 4 Seiten je Kalender; Antworten 2 Minuten im Speicher gepuffert.
- **Rate-Limits** (`EXPENSIVE_ROUTE_RULES`): `calendar-read` 120/min, `calendar-oauth` 10 pro 15 min.

## A08 Software and Data Integrity Failures

`PluginSandbox` uses JavaScript Proxy objects to intercept plugin access to network APIs,
browser storage and vault-scoped operations. This is soft isolation — it prevents
accidental cross-vault leakage and resource exhaustion, but it is **not** a security
boundary. Known bypasses are documented in `sandbox.ts`: same main-thread JS context,
unproxied window properties, pre-proxy closures, `Function.prototype.call/apply/bind`,
shared DOM, and side channels (SharedArrayBuffer, BroadcastChannel, postMessage).

This is accepted because plugins are trust-on-install and come only from the curated
Obsidian community list (domain-allowlisted GitHub releases) or a ZIP the vault owner
uploads themselves. The install-time `eval`/`new Function` scan surfaces elevated-risk
bundles in the UI; `hasEvalUsage` is persisted in the plugin registry, not just returned in
the install response, so the warning survives a page reload.

Session-token theft via plugin code is no longer part of this residual risk (AP3, see
A02): the token now lives in an `HttpOnly` cookie plugins can't read regardless of the
sandbox bypasses above. What the shared-JS-context bypasses still grant a plugin is the
ambient authenticated session itself (any same-origin request it makes carries the
cookie automatically, sandbox or not) and read access to the in-memory CSRF token —
neither is new: a plugin could already act as the logged-in user before this change, and
the CSRF token was never meant to be secret from same-origin code, only from an
off-origin attacker who can't reach it at all.

Real process-level isolation is scoped in the `server-side-plugins` spec.

---

## A09 Security Logging and Monitoring Failures

- **Audit log:** append-only JSONL (`data/audit/YYYY-MM-DD.jsonl`), daily rotation.
  Mandatory fields: ISO-8601 timestamp, userId, action, target, IP, success/failure.
- **Coverage:** login attempts, session lifecycle, vault CRUD, shares, user management,
  config changes, MCP token operations. MCP tool calls and failed MCP token authentications
  are not audited; they appear only in the Pino server log.
- **Tamper resistance:** never overwritten or deleted; admins can read via `GET
  /admin/audit` but not modify.
- **Server logs:** Pino JSON with request-ID correlation. Every response carries
  `X-Request-Id` (incoming reused, else a UUID), so a client-visible error maps to a log
  entry. Sensitive fields are excluded.
- Startup warnings for missing production secrets are logged at `warn`, not `info` — ops
  filters at `level >= warn` would otherwise miss them.

---

## A10 Server-Side Request Forgery (SSRF)

`POST /api/v1/proxy` relays HTTP requests server-side for plugin `requestUrl()`
compatibility. Mitigations in place:

- Private, loopback and link-local addresses are rejected.
- URL allowlist (comma-separated hosts, `*.domain.com` wildcard prefix). Default-deny:
  an empty allowlist disables the route entirely (`403 PROXY_NOT_CONFIGURED`) — there is
  no "allow everything" fallback. The list is admin-managed (`proxy.allowedOrigins` in the
  layered server config, Admin UI → Server configuration → Plugin proxy, seeded with GitHub
  hosts) and validated to bare hostnames/`*.` wildcards (no scheme/path/port). Setting
  `SLATEBASE_PROXY_ALLOWED_ORIGINS` pins the list over the admin UI and locks the field, so
  the SSRF boundary stays with the operator. The route reads the allowlist per request, so
  an admin change takes effect without a restart.
- 30s timeout, 10 MB request body, 50 MB response body.
- Session token required — no unauthenticated access.

The community plugin store fetches from GitHub only, and `GitHubClient` re-validates its
domain allowlist on **every redirect hop**, so an open redirect cannot chain out of the
allowlist.

Remaining gap: no per-user rate limit on the proxy (open item 1).

### Nachtrag: Timeline — Ortsnamen über Dritte — Status: **Implemented**

Die Timeline (Feature `timeline`, an als Standard) kann Ortsnamen bei OpenStreetMap oder Google Places abfragen. Dabei verlassen Koordinaten den Server. Schutzmaßnahmen:

- **Feste Ziele.** Nur `nominatim.openstreetmap.org` und `places.googleapis.com`, über `shared/guarded-fetch.ts` (Host-Liste auf jedem Sprung, Größenlimit 256 KB, Timeout). Es gibt keine einstellbare URL.
- **Google-Schlüssel.** Geht als Header, nie in der URL, und die Anfrage folgt **keiner Weiterleitung** (`guardedFetch` erzwingt das bei eigenen Headern). Er liegt verschlüsselt im `ModuleSecretStore` (`timeline`), **nicht** im Vault-Schlüsselbund, den jedes Plugin lesen kann. Er erscheint in keiner Antwort, keinem Log und keiner Fehlermeldung; die Einstellung zeigt nur `googleKeySet`. Setzen und Entfernen sind `owner`-Routen.
- **Einwilligung.** Standard ist „keine“. Die Einstellungen warnen vor dem Einschalten. Zuhause und Arbeit (von Google markiert) werden nie abgefragt; ein Ort wird je Vault und Dienst nur einmal abgefragt (Cache `.slatebase/timeline-places.json`).
- **Antworten sind nicht vertrauenswürdig.** Namen werden gekürzt (120 Zeichen) und von `|`, Backticks, `<`, `>` und eckigen Klammern bereinigt, bevor sie in eine Markdown-Datei kommen; ein Name kann den Zeilenkommentar nicht schließen (Test).
- **Dateien.** Der Zielordner läuft durch eine eigene Prüfung (kein `..`, kein Punkt-Segment, keine Sonderzeichen) und das Schreiben durch `VaultService.saveFile` (`validateFilePath`, Symlink-Prüfung, Version, atomar). Eine nicht lesbare Tagesdatei wird nie überschrieben; ein Lesefehler gilt nie als „Datei fehlt“.
- **Rate-Limits** (`EXPENSIVE_ROUTE_RULES`): `timeline-import` 5 pro 10 min, `timeline-naming` 10 pro 10 min, `timeline-nearby` 60/min. Der Upload ist auf 50 MB begrenzt (Body-Limit vor dem Lesen), ein Import auf 1000 Tage.

---

## Rate-Limit Coverage

| Limiter | Type | Scope | Config |
|---------|------|-------|--------|
| `RateLimiter` (`auth/ratelimit.ts`) | Login only | Composite `username:ip` | 5 attempts / 15 min, 15 min block |
| `SlidingWindowRateLimiter` | Per-userId | `PUT /users/me/password` | 5 / 15 min |
| `SlidingWindowRateLimiter` | Per-userId | `POST /mcp/tokens` | 10 / 15 min |
| `ChatRateLimiter` | Per-userId | `POST /chat/.../messages` | 30 / 60 s |
| `McpRateLimiter` | Per-tokenId | `POST /mcp` | 60 requests / 60 s (configurable); every message of a JSON-RPC batch counts as one request |
| SSE rate limiter (`realtime/`) | Per-userId, per-event-type | Event publish | 10 / s / type |
| Inline | Per-userId | `POST /welcome-vault` | 3 / 60 min |
| `SseTicketStore` | Per-userId cap | `POST /auth/sse-ticket` | Max 5 pending tickets (oldest evicted) |
| `SlidingWindowRateLimiter` | Per-IP | `POST /oauth/register` | 10 new clients / 60 min (a repeated identical registration is free; max 200 clients) |
| `SlidingWindowRateLimiter` | Per-IP | `POST /oauth/token` | 300 / 60 s (keyed by IP only; a client-supplied id would dodge it) |
| `SlidingWindowRateLimiter` | Per-IP | `POST /oauth/revoke` | 60 / 60 s |
| `EXPENSIVE_ROUTE_RULES` | Per-userId | `POST /oauth/authorize/decision` | 30 / 60 min |

`createRateLimitMiddleware` is mounted on `/api/v1/*` but only processes
`POST /api/v1/auth/login`. There is no global limiter — see Accepted Risks.
