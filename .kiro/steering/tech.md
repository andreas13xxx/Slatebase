# Slatebase — Tech Stack & Dependencies

## Architecture

Monorepo: `backend/` + `frontend/` + `shared-contracts/`. Separate `package.json` +
`node_modules` each. No workspace tooling.

`shared-contracts/` is a third package consumed by **both** backend and frontend via a `file:`
dependency (a *copy*, not a symlink — see AGENTS.md). It holds the shared Zod schemas and the
Bases parser/expression engine (shared with the MCP `query_base` tool). It carries its own
**runtime** dependencies — `moment@2.31.0` and `yaml@^2.9.1` — so a consumer's install must
resolve those transitively.

### Backend install convention — `npm ci --install-links` (not plain `npm ci`)

The backend installs `shared-contracts` as a **packed `file:` package** (`npm ci --install-links`),
not a symlink. Every backend consumer must agree on this one form:

- `backend/Dockerfile` build stage (line 52) and prod stage (line 70): `npm ci [--omit=dev] --install-links`
- CI `backend` and `e2e` jobs (`.github/workflows/ci.yml`): `npm ci --install-links`
- `backend/.npmrc` sets `install-links=true`, so Dependabot and a plain `npm install` in `backend/`
  generate the lockfile in the same packed form (without it, Dependabot PRs fail with
  `Missing: moment/yaml from lock file`).
- The **frontend never uses `--install-links`** — it stays symlinked (plain `npm ci`).

The two forms are mutually exclusive on npm 11: a lockfile generated with `--install-links`
(packed, transitive `moment`/`yaml` inlined) is rejected by a plain `npm ci`, and vice versa. A
single `backend/package-lock.json` cannot satisfy both. This exact mismatch made Release #313 red
(the backend Docker build failed `EUSAGE` because the lockfile had not resolved the transitive
runtime deps). Before any backend lockfile change, dry-run **both** `npm ci` and
`npm ci --install-links` against the exact Node/npm version (Node 24 / npm 11.16, same as CI/Docker).

## Backend

- **Runtime**: Node.js ≥ 22 (dev: v24, `tsx watch`; prod: `tsc` build)
- **Language**: TypeScript strict, ES2022, ESNext modules, `.js` extensions
- **Framework**: Hono (`@hono/node-server`)
- **Validation**: Zod
- **Logging**: Pino (structured JSON)
- **Test**: Vitest (+ `@vitest/coverage-v8`, thresholds enforced in CI) + fast-check (property-based testing, `.pbt.test.ts` files)
- **Module**: ESM (`"type": "module"`)

## Frontend

- **Framework**: React 19, functional components
- **Build**: Vite 8
- **Language**: TypeScript ~6.0, `erasableSyntaxOnly` (no constructor parameter properties, `enum` or namespaces — type syntax must be strippable)
- **State**: useReducer + Context (no external lib)
- **Icons**: Lucide React
- **Styling**: CSS Custom Properties (Design Tokens), Dark Mode
- **Markdown**: unified + remark-parse + remark-gfm + remark-frontmatter + custom Obsidian plugins
- **Test**: Vitest (+ `@vitest/coverage-v8`) + Testing Library + Playwright (e2e) + fast-check (property-based testing, `.pbt.test.ts` files, e.g. `navigationHistoryState.pbt.test.ts`)
- **Lint**: ESLint (react-hooks, react-refresh, jsx-a11y)
- **Proxy**: Vite → `http://localhost:3000`

## Commands

```bash
# Backend
npm run dev            # tsx watch (hot reload)
npm run build          # tsc → dist/
npm run test           # vitest --run
npm run test:coverage  # vitest --run --coverage (enforces thresholds — what CI runs)

# Frontend
npm run dev            # Vite (port 5173)
npm run build          # Type-check + production build
npm run test           # vitest --run
npm run test:coverage  # vitest --run --coverage (enforces thresholds — what CI runs)
npm run test:e2e       # Playwright
npm run lint           # ESLint
```

CI runs `test` on every PR and `test:coverage` on every push to `master` and on the release-please PR — a coverage-threshold miss fails the build like a failing
test. Config: `backend/vitest.config.ts` and the `test.coverage` block in `frontend/vite.config.ts`.
Threshold rules live in `quality.md`.

## Terminal-Regeln

- **Keine zusammengesetzten Befehle** (`&&`, `;`, `&`). Jeden Befehl einzeln ausführen.
- Statt `cd <dir> && <cmd>` den `cwd`-Parameter des Tools nutzen.
- Unabhängige Befehle als parallele Tool-Calls, nicht als Kette.

## Dependencies

### Backend
| Package | Purpose |
|---------|---------|
| hono | HTTP framework |
| @hono/node-server | Node.js adapter for Hono |
| @modelcontextprotocol/sdk | MCP SDK (Streamable HTTP transport) |
| zod | Schema validation (v4, exact pin — same major as frontend and `shared-contracts`; keep all three on one patched version) |
| pino | Structured logging |
| tsx | Dev server |
| argon2 | Password hashing (argon2id) |
| re2 | Linear-time regex engine for `.base` regex literals in MCP `query_base` (ReDoS fix, `mcp/regex-engine.ts`). Native addon that **needs a prebuilt binary**: published for Node 22/24/26 (ABI 127/137/147) on linux glibc+musl, macOS and Windows (x64/arm64). Its source build fallback is broken on purpose by the `tar` override (`^8.1.5`, set because `re2 → node-gyp` pulls a `tar` 7 with high advisories; node-gyp 13 wants `tar ^7`) — so Node 23/25 or a platform without prebuild fails `npm ci`. Remove the override once node-gyp accepts tar 8. The Docker build stage checks that `re2` and `argon2` load |
| adm-zip | ZIP extraction (plugin upload) |
| undici | `fetch` + `Agent` for the `/api/v1/proxy` route: each hop's connection is pinned to the validated IP (SSRF protection against DNS rebinding, `api/proxyRoutes.ts`) |
| imapflow | IMAP client (mail-import) |
| nodemailer | SMTP delivery of confirmation and password-reset mails (account/) |
| @simplewebauthn/server · @simplewebauthn/browser | WebAuthn passkeys (backend ceremonies · frontend prompts) |
| postal-mime | MIME parsing of fetched mails (mail-import) |
| turndown | HTML → Markdown conversion for HTML mail bodies (mail-import) |
| @whiskeysockets/baileys | Unofficial WhatsApp Web client (module `whatsapp/`): QR pairing, history and message events over the WebSocket protocol, no browser. MIT, pinned exactly (7.3.1), 0 `npm audit` findings, 1 benign install check (`preinstall` engine requirement) plus protobufjs' standard `postinstall`; the optional peers (sharp, jimp, better-sqlite3, ...) are not installed. **WhatsApp can ban a number that uses it**; the module sends only on an explicit user click. Its logger is replaced by an adapter that passes warnings and errors without data (`trace` would log private content) |
| fast-check | Property-based testing (devDependency, `.pbt.test.ts` files) |

### Frontend
| Package | Purpose |
|---------|---------|
| react / react-dom | UI framework |
| vite / vitest | Build + test |
| @testing-library/react | Component testing |
| @playwright/test | E2E testing |
| obsidian (dev) | Official Obsidian API type declarations (`obsidian.d.ts`, MIT) — ground truth for auditing `plugins/compat/` against, instead of hand-written shapes. Types only, never imported at runtime. It peer-deps on older `@codemirror/state`/`@codemirror/view` patch versions; an npm `overrides` entry pins those to the versions the app already uses (rather than `--legacy-peer-deps`), so plugin CM6 types resolve to one copy instead of a second, incompatible one |
| vitest-axe | Automated accessibility testing (axe-core for Vitest) |
| eslint-plugin-jsx-a11y-x | Static JSX accessibility lint rules (ESLint 10 compat fork) |
| unified / remark-parse / remark-gfm / remark-frontmatter | Markdown (MDAST) |
| micromark / mdast-util-from-markdown / mdast-util-to-markdown | Obsidian plugins (transitive, used directly) |
| unist-util-visit | Callout transformer (transitive, used directly) |
| yaml | Frontmatter display |
| highlight.js | Syntax highlighting |
| lucide-react | Icons |
| jszip | ZIP export (Firefox fallback) |
| html-to-image | Renders the live canvas DOM to a PNG blob (`canvas:export-as-image`) |
| brotli-dec-wasm | Lazy Brotli decoder (~200 KB WASM) for plugin bundles that call `zlib.brotliDecompressSync` (`plugins/compat/brotli-decoder.ts`) |
| pdfjs-dist / pixi.js / prismjs | Lazy-loaded only when a plugin calls Obsidian's `loadPdfJs()` / `loadPixi()` / `loadPrism()` (`plugins/compat/obsidian-api-extensions.ts`); Slatebase's own UI does not use them |
| d3-force | Knowledge graph layout |
| pele | Diagram rendering for ```mermaid blocks (Obsidian's renderer since 1.15, MIT, no dependencies; pinned exactly; lazy-loaded per diagram type via `pele/lazy`; full module only when a plugin calls `loadMermaid()`) |
| katex | LaTeX math rendering (lazy-loaded) |
| @codemirror/view | CodeMirror 6 editor view layer |
| @codemirror/state | CodeMirror 6 editor state |
| @codemirror/commands | CodeMirror 6 standard commands |
| @codemirror/language | CodeMirror 6 language support infrastructure |
| @codemirror/lang-markdown | CodeMirror 6 Markdown language |
| @codemirror/language-data | CodeMirror 6 code-block language registry |
| @codemirror/autocomplete | CodeMirror 6 autocompletion |
| @codemirror/search | CodeMirror 6 search/replace |
| @replit/codemirror-vim | Vim keybindings, lazy-loaded on first use (`editor/vim-mode.ts`) |
| @codemirror/lint | CodeMirror 6 lint infrastructure — re-exported to plugins (`window.__codemirrorLint`) **and** used by the core editor to draw the spellchecker's underlines |
| nspell | Hunspell-compatible spell checker (MIT), runs in the spellcheck Web Worker |
| dictionary-de | German Hunspell dictionary, 1.1 MB (GPL-2.0 OR GPL-3.0 — compatible with Slatebase's AGPL-3.0; an MIT project could not ship it) |
| dictionary-en | English Hunspell dictionary, 0.5 MB (MIT AND BSD) |
| @lezer/highlight | Lezer syntax highlighting primitives |
| @lezer/lr | Lezer LR parser runtime |
| @react-symbols/icons | File type icons (file explorer) |
| moment | Date/time formatting (Calendar plugin compat) |
| i18next | Exposed as `window.i18next` for plugin bundles (Latex Suite calls `createInstance()` at top level); the app's own i18n does not use it (MIT, pinned) |
| buffer | Node `Buffer` polyfill for plugin bundles (obsidian-git/isomorphic-git reference it at module top level) |
| dompurify | Sanitizes raw HTML blocks before they are rendered as real DOM (reading view) |
| zod | Schema validation (canvas parser, frontend-side; v4, exact pin — same major as backend and `shared-contracts`) |
| qrcode-generator | Draws the WhatsApp pairing code (MIT, zero dependencies, pinned exactly 2.0.4); rendered as plain SVG `<rect>`s in `components/whatsapp/QrCode.tsx`, never as injected HTML |
| fast-check | Property-based testing (devDependency, `.pbt.test.ts` files, e.g. `chatState.bugfix.test.ts`, `chatState.preservation.test.ts`) |

### Geplant
- **better-sqlite3** — SQLite für Graph-Index (erst bei Performance-Bedarf, >10k Dateien)

## Dependency-Regeln

- **Pinned Versions** (exakt, kein `^`/`~`)
- Vor Installation: Downloads, Maintainer, letztes Update, Lizenz (MIT/Apache/BSD), `npm audit`
- Frage: Kann das mit Vorhandenem gelöst werden?
- `package-lock.json` immer committen

## Verbotene Dependencies

Kein Express/Fastify/Koa, kein Redux/Zustand, kein ORM, kein DI-Container, kein Tailwind/CSS-Framework, kein Mocking-Framework (Backend), kein JWT/Passport, kein Next.js, kein shadcn/ui, kein Framer Motion, kein CouchDB als interner Store.

## Obsidian Plugin Compat — Architektur-Entscheidungen

### requestUrl → Backend-Proxy mit Allowlist
- Obsidian nutzt Electron's Node.js-Prozess für CORS-freie Requests.
- Slatebase ist eine Web-App → Browser-CORS gilt.
- Lösung: `POST /api/v1/proxy` leitet Requests serverseitig weiter.
- Sicherheit: SSRF-Schutz (private IPs blockiert), URL-Allowlist (kommasepariert, Wildcard-Prefix `*.domain.com` unterstützt). Default-deny: leere Liste = Proxy aus (`403 PROXY_NOT_CONFIGURED`), **nicht** „alles erlaubt". Die Allowlist ist admin-konfigurierbar (`proxy.allowedOrigins`, Teil der overridable Server-Config: `default.json < server-config.json < env`, Admin-UI unter Server-Konfiguration → Plugin-Proxy, GitHub-Hosts als Default). Die Env-Var `SLATEBASE_PROXY_ALLOWED_ORIGINS` gewinnt weiterhin und sperrt das UI-Feld — die SSRF-Grenze bleibt beim Betreiber. Die Proxy-Route liest die Liste pro Request (`getAllowedOrigins`), eine UI-Änderung greift ohne Neustart.
- Limits: 30s Timeout, 10MB Request, 50MB Response.

### CodeBlockProcessor → Gemeinsame Registry, zwei Konsumenten
- `CodeBlockProcessorRegistry` (Module-Level-Singleton in `code-block-processor-registry.ts`).
- Plugins registrieren via `registerCodeBlockProcessor(language, handler, pluginId)`.
- **ViewMode**: `useEffect` nach Render → `processCodeBlocks(containerEl)` scannt DOM nach `<pre><code class="language-xxx">`, ersetzt durch Plugin-Container, ruft Handler auf.
- **Live Preview**: CM6 Widget-Decoration ruft denselben Handler auf (über CodeMirror-Extension).
- Lifecycle: `MarkdownRenderChild` pro gerenderten Block, `cleanupRenderChildren()` bei Unmount.

### EditorShim → CM6-Backend-First
- Priority: CM6 EditorView > Textarea > Internal Buffer.
- `setEditorViewAccessor(getActiveEditorView)` verdrahtet einmal bei Vault-Init.
- CM6-Operationen laufen über `view.dispatch()` → korrekte Undo-History, Extension-Awareness.
- `undo()`/`redo()`/`exec()` nutzen dynamic `import('@codemirror/commands')` um Top-Level-Import-Kosten zu vermeiden.
- Position-Konvertierung: Obsidian ist 0-indexed (line/ch), CM6 ist offset-basiert mit 1-indexed Zeilen.

### tokenClassNodeProp + syntaxTree-Wrapper
- `@codemirror/language` v6.x hat `tokenClassNodeProp` entfernt — Obsidian exportiert es noch.
- `token-class-node-prop.ts` definiert Singleton `NodeProp<string>` + Mapping (InlineCode→"inline-code", CodeMark→"inline-code formatting formatting-code", etc.)
- Parser wird in `CodeMirrorEditor.tsx` via `markdownLanguage.parser.configure({props: [tokenClassNodePropSource]})` konfiguriert.
- **InlineCode-Range-Problem**: Standard-Lezer inkludiert Backticks in `node.from/to`, Obsidian nicht. Fix: `createObsidianCompatSyntaxTree()` in `setting-tab.ts` wrapped `syntaxTree()` mit Proxy der `iterate()`-Callbacks für `InlineCode`-Nodes adjustierte from/to liefert (CodeMark-Children-basiert).
- Wichtig: Werte werden nach dem Callback wiederhergestellt (Tree-Navigation bleibt intakt).
- **Schließende Formatierungs-Tokens (Obsidian 1.15)**: Obsidian gibt schließenden Marks ein `formatting-*-end`-Segment (z. B. `formatting-code-end`). Weil `tokenClassNodeProp` pro Lezer-NodeType nur einen Wert hält und öffnende/schließende `CodeMark`/`EmphasisMark` denselben Typ teilen, tauscht der `syntaxTree()`-Wrapper für Plugins (`createObsidianCompatSyntaxTree`, `install-globals.ts`) während des `enter`-Callbacks `cursor.type` gegen einen abgeleiteten Typ (`closingMarkType()` in `token-class-node-prop.ts`) aus. Gilt nur für `CodeMark` und `EmphasisMark` (Paare); der Parser und der Editor selbst bleiben unverändert. Die Knotennamen bleiben Lezer-Namen (`cursor.name`), nur die Klassenliste enthält `-end`.

### Rechtschreibprüfung → Web Worker + statische Wörterbücher
- **Nicht die Browser-Prüfung.** Der Editor ersetzt das native Kontextmenü durch ein eigenes (`editor-context-menu.ts`), und kein Browser gibt seine Rechtschreibvorschläge an JavaScript heraus — die native Prüfung könnte also nur unterringeln, nie korrigieren. `contentDOM` bekommt deshalb unbedingt `spellcheck="false"`, sonst stünden zwei verschiedene Unterringelungen unter denselben Wörtern.
- **Worker, nicht Main Thread**: Der Wörterbuchaufbau dauert gemessen ~817 ms (Deutsch). `spellcheck.worker.ts` besitzt die nspell-Instanz; der Main Thread schickt nur Wortlisten und bekommt die unbekannten zurück.
- **Wörterbücher als statische Assets**, nicht als Import: `dictionary-de@3` liest seine Daten mit `node:fs` (im Browser nicht auflösbar) und sperrt über `"exports": "./index.js"` den Deep Import der rohen `.aff`/`.dic`. Das `spellcheckDictionaries()`-Plugin in `vite.config.ts` liefert sie unter `/dictionaries/<lang>.{aff,dic}` aus — in Dev per Middleware, im Build per `emitFile` (inkl. GPL-Lizenztexten). Effekt: 1,6 MB bleiben aus dem JS-Bundle, der Browser cacht sie separat.
- **nginx** (`frontend/nginx.conf`) deklariert `.aff`/`.dic` als `text/plain`, damit `gzip_types` greift (sonst `application/octet-stream`, ungzippt). Cache bewusst 7 Tage statt `immutable`: die Dateinamen sind nicht content-hashed.
- **Nur der Haupteditor.** Die sieben `<textarea>`-Oberflächen (Canvas-Knoten, Canvas-Source, Snippet-Editor, Git-Sync-Felder, Plugin-Settings, Chat-Eingabe) haben keine Prüfung — sie sind bewusst keine CM6-Instanzen.
- **CSP:** Das ausgelieferte Frontend-Dokument hat aktuell keine Content-Security-Policy (nginx setzt nur `X-Frame-Options`/`X-Content-Type-Options`/`Referrer-Policy`; die CSP in `backend/src/index.ts` gilt nur für die Backend-Antworten selbst). Falls das Frontend je eine bekommt: der Modul-Worker braucht `worker-src 'self' blob:` (bzw. Fallback über `script-src`) und der Wörterbuch-Abruf `connect-src 'self'`.
- **Neue Sprache hinzufügen:** Eintrag in `SPELLCHECK_DICTIONARIES` (`vite.config.ts`) **und** in `SPELLCHECK_LANGUAGES`/`SPELLCHECK_LANGUAGE_LABELS` (`editor/spellcheck/protocol.ts`), plus je ein Core-Command in `core-commands.ts`/`core-command-i18n.ts`. Die Compound-Zerlegung (`compound.ts`) ist deutschspezifisch und wird über `compoundSplitting` nur für `de` aktiviert — für andere Sprachen mit produktiver Komposition müsste das explizit freigeschaltet werden.

### MetadataCacheShim → On-Demand-Parsing
- Obsidian's MetadataCache wird automatisch vom internen Parser befüllt. In Slatebase fehlt dieser Parser.
- Lösung: `VaultShim.read()` ruft `onFileRead` Callback → `MetadataCacheShim.populateFromContent(path, content)` → synchrones Parsing (Frontmatter, Tags, Links).
- `getFileCache()` prüft: expliziter Cache → contentStore on-demand-Parse → Tree-Fallback `{}` → `null`.
- Dataview's Worker bekommt `metadata` von `getFileCache()` und liest daraus Tags + Frontmatter (parst den Content-Body NICHT für diese Felder).

### Plugin-Fehler-Isolation
- `onLayoutReady`: try/catch für synchrone throws + `.catch()` für async rejections.
- `iterateAllLeaves`: Überspringt Leaves ohne view/containerEl.
- `activatePlugin`: 10s Timeout, Error → Plugin-Status `error`, nächstes Plugin wird geladen.
- Plugin-Registrierungs-Callbacks (addCommand, registerView, registerExtensions): Vault-Generation-Guard verhindert Registrierungen nach Vault-Wechsel.

### Plugin-Ausführungskontext → `data-plugin-id` beim Erzeugen
- Problem: `CssInjector` schopt Plugin-CSS über `[data-plugin-id]`. Plugins, die UI in geteiltes Workspace-DOM einhängen (Toolbars, Popovers), haben keinen geschopten Ancestor — ihr CSS greift dort nie.
- Lösung, zwei Hälften: (1) `plugin-execution-context.ts` verfolgt, welches Plugin gerade läuft; `createEl`/`createDiv` taggen jedes erzeugte Element damit. (2) `scopeSingleSelector()` emittiert pro Regel zusätzlich eine Self-Form (`sel[data-plugin-id="x"]`) neben der Descendant-Form.
- Kontext-Propagierung: synchron via `withPluginContext()` (Save/Restore, reentrant-sicher); über `await`-Grenzen hinweg via `scopeForPlugin()` (Proxy, bindet die ID in eine Closure und wrappt übergebene Callbacks). `EventSystem` speichert die ID am Listener und stellt sie beim `trigger()` wieder her.
- Bewusst kein `AsyncLocalStorage`-Äquivalent: alle Plugins laufen im selben JS-Realm ohne Iframes/Worker, und die Call-Sites mit bekannter pluginId sind abzählbar.
- Ausnahme vom Scoping: Obsidians Host-Marker-Klassen (`OBSIDIAN_HOST_BODY_CLASSES` in `body-classes.ts`) sitzen auf `<body>` und bleiben als Prefix *vor* dem Scope stehen — auf jeder erzeugten Alternative. Siehe `lessons-learned.md`.

### Plugin-Store-Statistiken → aggregierter CDN-Feed statt API-Fanout
- `community-plugin-stats.json` (Obsidians eigene Aggregation: Downloads + Last-Updated pro Plugin-ID) statt `releases/latest` pro Repo.
- Ein CDN-Request ohne Rate-Limit, unabhängig von der Plugin-Anzahl — der Fanout hätte das geteilte GitHub-Limit bei ~6000 Plugins sofort erschöpft.
- Fehlerpfad: Fallback auf Stale-Cache, sonst `UpstreamError`.
