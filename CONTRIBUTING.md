# Contributing to Slatebase

Thanks for your interest in contributing! This document covers everything from development setup to code conventions and deployment details.

## Issues First

Before starting work on a feature or bugfix, please open an [issue](https://github.com/andreas13xxx/Slatebase/issues) to discuss scope and approach.

Exception: Small typo fixes or obvious bugfixes can be submitted directly as a PR.

---

## Development Setup

### Prerequisites

- Node.js ≥ 22 (recommended: v24)
- npm (ships with Node.js)
- Git

### Getting Started

```bash
git clone https://github.com/andreas13xxx/Slatebase.git
cd Slatebase

# Backend
cd backend
npm install
cp .env.example .env
npm run dev

# Frontend (new terminal)
cd frontend
npm install
npm run dev
```

The frontend runs on `http://localhost:5173` and proxies `/api` requests to the backend (`localhost:3000`).

`shared-contracts/` (Zod schemas and pure logic used by both sides, e.g. the Bases engine) is built automatically: `npm run dev`, `build`, `test` and `test:coverage` in `backend/` and `frontend/` run `build:contracts` first. The backend installs it as a packed copy, so use `npm install` (`backend/.npmrc` sets `install-links=true`) or, as CI and Docker do, `npm ci --install-links`; the frontend uses a plain `npm ci`/`npm install` (symlink). Never mix the two forms — details in `.kiro/steering/tech.md`.

**Default login:** `admin` / `admin` (password change is enforced on first login).

### Git Hooks

One-time setup per clone:

```bash
git config core.hooksPath .githooks
```

This activates `.githooks/pre-commit`, which on every commit:

- Asks you to confirm your configured git identity (`user.name`/`user.email`)
- Blocks commits containing merge-conflict markers or likely secret/credential files (`.env`, `.pem`, `.key`, `id_rsa`, `credentials.json`)
- Runs ESLint and `tsc --noEmit` for `backend`/`frontend` when staged files touch that package

This catches the same lint/type errors CI would fail on, before you push. Skip in an emergency with `git commit --no-verify` (use sparingly).

### Commands

#### Backend (`cd backend`)

| Command | Purpose |
|---------|---------|
| `npm run dev` | Dev server with hot reload (tsx watch) |
| `npm run start` | Production start (Node.js native TS stripping) |
| `npm run start:dist` | Start the compiled output (`dist/index.js`) |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm run lint` | ESLint check |
| `npm run test` | Run tests once (vitest --run) |
| `npm run test:watch` | Run tests in watch mode |
| `npm run test:coverage` | Run tests with coverage + thresholds (what CI runs) |

#### Frontend (`cd frontend`)

| Command | Purpose |
|---------|---------|
| `npm run dev` | Vite dev server (port 5173) |
| `npm run build` | Type-check + Vite production build |
| `npm run test` | Run unit tests once |
| `npm run test:watch` | Run tests in watch mode |
| `npm run test:coverage` | Run tests with coverage + thresholds (what CI runs) |
| `npm run test:e2e` | Playwright E2E tests |
| `npm run lint` | ESLint check |

---

## Project Structure

Slatebase is a monorepo of three packages — `backend/`, `frontend/` and `shared-contracts/` — each with its own `package.json` and `node_modules`. No workspace-level tooling.

```
backend/           — Node.js REST API (Hono + TypeScript, ESM)
├── src/           — Source code (layered architecture)
│   ├── config/    — Zod-validated configuration
│   ├── logger/    — Pino structured logging
│   ├── shared/    — Cross-cutting utilities (atomic JSON-file stores, mutexes, rate limiter, semver, fs helpers)
│   ├── vault/     — Data access (filesystem)
│   ├── business/  — Business logic orchestration
│   ├── auth/      — Authentication, sessions, CSRF
│   ├── account/   — Passkeys and password reset by mail
│   ├── oauth/     — OAuth authorization server for the MCP endpoint
│   ├── user/      — User management, roles
│   ├── api/       — HTTP controllers + routes
│   ├── chat/      — Messaging system
│   ├── mcp/       — MCP server (AI integration)
│   ├── activity/  — Per-vault activity log for the activity timeline
│   ├── calendar/  — Read-only Google Calendar view (per-vault OAuth app and accounts)
│   ├── timeline/  — Google Maps `Timeline.json` import → one Markdown file per day
│   ├── search/    — Full-text search + replace
│   ├── link-index/— Knowledge graph indexing, backlinks, link migration on rename/move
│   ├── property-type/ — Per-vault frontmatter property type registry
│   ├── plugin/    — Installed-plugin management (plugins live in the vault's `.obsidian/plugins/`)
│   ├── keychain/  — Vault keychain: named secrets shared by all plugins of a vault
│   ├── plugin-store/ — Community plugin marketplace (browse/install/update from GitHub)
│   ├── snippets/  — Per-vault user CSS snippets (`.obsidian/snippets/`)
│   ├── themes/    — Obsidian themes (vault content in `.obsidian/themes/`)
│   ├── theme-store/ — Community theme catalog (browse/install/update)
│   ├── obsidian-config/ — Typed access to the vault's `.obsidian/*.json` config files
│   ├── feature-toggle/ — Feature flag system
│   ├── realtime/  — SSE connections + event bus
│   ├── audit/     — Audit logging
│   ├── trash/     — Soft-delete, restore, retention purge
│   ├── version/   — File version history
│   ├── template/  — Note templates + daily notes
│   ├── statistics/ — Vault file/folder/size statistics
│   ├── cleanup/   — Periodic trash purge + version pruning job
│   ├── preferences/ — Per-user preferences (recent files, favorites, keybindings)
│   ├── vault-config/ — Per-vault configuration (template and daily-note folders, read from `.obsidian/templates.json` / `daily-notes.json`; attachments directory)
│   ├── spellcheck-dictionary/ — Per-vault personal spellcheck words
│   ├── public-share/ — Public read-only links for single notes
│   ├── transcription/ — Voice dictation via a self-hosted Whisper backend
│   ├── release-info/ — Release list for the release notes dialog
│   ├── welcome-vault/ — Tutorial vault creation
│   ├── shared-secrets/ — Encrypted at-rest credentials shared by git-sync, mail-import and the vault keychain
│   ├── git-sync/  — Per-vault git remotes (sync engine, scheduler, SSH keygen)
│   ├── mail-import/ — IMAP polling → Markdown notes (client, converter, writer, scheduler, OAuth sign-in for Google/Microsoft)
│   ├── upload/    — File upload handling
│   └── import/    — File/folder import
├── config/        — Default configuration (default.json)
└── data/          — Runtime data (created at startup)

Two sync paths exist side by side: **Git-Sync** (`git-sync/`) runs server-side against git remotes, while **LiveSync** (CouchDB) runs client-side in the Obsidian plugin-compat layer and only uses the backend as a CORS proxy.

frontend/          — React SPA (Vite + TypeScript)
├── src/
│   ├── components/  — React components
│   ├── state/       — Reducers, contexts, action creators, settings stores
│   ├── plugins/     — Markdown plugins + Obsidian compat layer
│   ├── editor/      — CodeMirror 6 Live Preview editor + spellchecker + Vim mode
│   ├── canvas/      — Obsidian `.canvas` whiteboard editor
│   ├── bases/       — Bases query round-trip; the parser/expression engine lives in `shared-contracts`
│   ├── companion/   — Optional animated companion
│   ├── call/        — Chat video calls (WebRTC)
│   ├── account/, oauth/, public-share/, deep-link/ — Passkeys and password reset, MCP OAuth consent, public links, deep links
│   ├── hooks/       — Reusable hooks (focus trap, resize, shortcuts, workspace restore)
│   ├── i18n/        — Internationalization (de, en)
│   ├── api/         — API client (IApiClient interface)
│   └── utils/       — Shared utilities
└── public/        — Static assets

shared-contracts/  — Zod schemas and pure logic shared by backend and frontend (Bases parser/expression engine, `.obsidian/*.json` key tables, timeline); own tests (`npm test`)
```

### Architecture

**Backend:** Layered, interface-driven design.

```
Config → Logger → Vault (Data Access) → Business → API (Controller)
```

- Every layer exposes an `I*` interface
- Composition root in `src/index.ts` — manual DI, no container
- Custom error classes per layer → mapped to HTTP status codes in controllers
- ESM with `.js` extensions on relative imports

**Frontend:** React with useReducer + Context.

- Separate providers per concern: `AuthProvider → I18nBridge → FeatureProvider → RealtimeBridge → AppProvider → SearchProvider → PaneTreeProvider → TabProvider → NavigationHistoryProvider → LeftPanelProvider → RightPanelProvider`
- Action creators are standalone async functions (not hooks)
- Singleton `IApiClient` — never instantiate in components

---

## Code Conventions

### Language

| Context | Language |
|---------|----------|
| Code, comments, identifiers, JSDoc | English |
| UI labels | German |
| Issues, PRs, documentation | English or German |

### TypeScript

- Strict mode (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`)
- No `any` — use explicit types or `unknown`
- No default exports — always named exports
- JSDoc on all public methods and interfaces

### Naming

| Category | Pattern | Example |
|----------|---------|---------|
| Interface | `I` prefix | `IVaultReader`, `ILogger` |
| Error class | `Error` suffix | `VaultNotFoundError` |
| Factory function | `create` prefix | `createLogger()` |
| Mock factory | `createMock` prefix | `createMockVaultManager()` |
| Action type | SCREAMING_SNAKE_CASE | `'VAULTS_LOADED'` |

### Imports

- **Backend:** Always `.js` extension on relative imports (Node.js ESM)
- **Frontend:** No extension (Vite resolves)
- Barrel exports via `index.ts` per module

### Styling

- CSS Custom Properties (design tokens) in `frontend/src/index.css`
- No hardcoded colors — always `var(--token-name)`
- Dark mode tokens in `:root[data-theme="dark"]` AND `@media (prefers-color-scheme: dark)`
- No Tailwind, no CSS framework

---

## Branching & Commits

1. Create a feature branch: `git checkout -b feature/short-description` (or `fix/...`)
2. Commit messages with Conventional Commits prefix:
   - `feat:` — New feature
   - `fix:` — Bugfix
   - `refactor:` — Restructuring without behavior change
   - `docs:` — Documentation only
   - `test:` — Tests only
   - `chore:` — Build, dependencies, tooling
3. Short title (max 70 characters), optional body after blank line
4. Stage specific files (`git add <file>`) rather than `git add .`
5. Never push directly to `master`

---

## Testing

Vitest is used in both packages. Tests are co-located (`*.test.ts` next to source).

```bash
cd backend && npm test
cd frontend && npm test
cd frontend && npm run test:e2e  # (backend must be running)
```

### Conventions

- Backend mocks: hand-written factories (`createMockLogger()`, etc.) — no mocking library
- Frontend mocks: `vi.fn()` for API client methods
- Test both success and error paths
- Integration tests: real filesystem with temp dirs, cleanup in `afterAll`

### Before Submitting a PR

- [ ] `npm test` passes in `backend/` and `frontend/` (and in `shared-contracts/` if you touched it)
- [ ] `npm run build` succeeds in `frontend/` and `backend/`
- [ ] `npm run lint` passes in `backend/` and `frontend/`
- [ ] No `console.log` — use the logger

---

## Pull Requests

- PR title: short and descriptive (max 70 characters)
- Description: what changed, why, what was tested
- One logical change per PR
- Reference the related issue

---

## Architecture Principles

These decisions are intentional and should be preserved:

| Principle | Rationale |
|-----------|-----------|
| Interface-first design | Enables testing without mocking libraries |
| Manual DI (no container) | Explicit wiring, easy to follow |
| Filesystem-based storage | No DB dependency, easy backups, plain files |
| Atomic writes (temp → rename) | Crash-safe, no partial writes |
| Opaque tokens (no JWT) | Server-side session control, instant revocation |
| useReducer + Context | No external state lib needed |
| ESM throughout | Modern Node.js, tree-shakeable |

---

## Dependencies

- **Pinned versions** (exact, no `^` or `~`)
- Before adding: Does something in the project already solve this?
- Check: downloads, maintainer, last update, license (MIT/Apache/BSD preferred)
- Run `npm audit` after adding

### What NOT to introduce

Express/Fastify, Redux/Zustand, ORMs, DI containers, Tailwind/CSS frameworks, JWT, Passport.js, Next.js, mocking libraries (backend).

---

## Security Checklist

- [ ] `validateFilePath()` before every vault file access
- [ ] Zod validation on all new endpoints (controller layer)
- [ ] No secrets in logs or API responses
- [ ] No secrets in the repository (see below)
- [ ] No `eval()` or dynamic code execution with user input
- [ ] File size limits enforced before reading
- [ ] Atomic writes for all persistent data

### Keine Secrets im Repository

Zugangsdaten gehören ausschließlich in Umgebungsvariablen - **auch in
Beispielaufrufen, Docstrings und Kommentaren**. Genau dort ist schon einmal ein
echtes Admin-Passwort gelandet (`frontend/e2e/manual/demo-recording.spec.ts`), weil es
kein Code, sondern ein Kommentar war und deshalb niemandem auffiel.

Wenn ein Skript Zugangsdaten braucht:

```ts
// So nicht - der Wert landet im öffentlichen Repo:
const PASSWORD = 'meinEchtesPasswort' // gitleaks:allow (Gegenbeispiel in der Doku)

// So: aus der Umgebung lesen, mit klarer Fehlermeldung wenn sie fehlt.
const PASSWORD = requireEnv('SCREENSHOT_PASS')
```

(Das `gitleaks:allow` in der ersten Zeile ist der Escape-Hatch in Aktion - ohne
ihn würde dieses Gegenbeispiel den eigenen Commit blockieren und anschließend
den CI-Scan rot färben. Beide Ebenen erkennen denselben Marker.)

Im Docstring nur Platzhalter (`<your-password>`), nie einen echten Wert.

**Zwei Netze fangen Verstöße ab:**

| Netz | Wo | Umfang |
|------|-----|--------|
| Pre-Commit-Hook | `.githooks/pre-commit`, Abschnitt 3b | Eng gefasste Muster (bekannte Token-Formate, passwortförmige Literale). Schnell, läuft lokal. |
| gitleaks | `.github/workflows/secret-scan.yml` + `.gitleaks.toml` | Vollständiger Regelsatz inkl. Entropie-Heuristik. Bei jedem PR, plus wöchentlicher History-Sweep. |

Der Hook ist nur ein Vorfilter - er läuft erst, nachdem
`git config core.hooksPath .githooks` gesetzt wurde (siehe [Development
Setup](#development-setup)), und lässt sich mit `--no-verify` übergehen. Die
verbindliche Prüfung ist gitleaks in CI.

Echter Fehlalarm: `gitleaks:allow` als Kommentar in dieselbe Zeile - den Marker
erkennen Hook und CI-Scan gleichermaßen. Lässt sich der Wert nicht annotieren
(etwa in einer generierten Datei), gehört er mit Begründung in die Allowlist in
`.gitleaks.toml`.

**Wenn doch einmal ein echtes Secret committet wurde:** Zuerst rotieren -
Passwort ändern, Token widerrufen. Das ist die eigentliche Behebung. Es aus der
History zu entfernen ist Kosmetik: Sobald der Commit gepusht war, muss der Wert
als kompromittiert gelten, und ein `force-push` auf `master` bricht jeden Klon
und jeden Fork, ohne den Wert bei denen zu löschen, die ihn schon haben.

---

## Configuration Reference

Backend configuration via `backend/config/default.json`, overridden by `SLATEBASE_*` environment variables (from `backend/.env` in dev, `docker.env` in Docker).

| Variable | Default | Description |
|----------|---------|-------------|
| `SLATEBASE_PORT` | `3000` | Server port |
| `SLATEBASE_HOST` | `127.0.0.1` | Bind address (`0.0.0.0` in Docker) |
| `SLATEBASE_LOG_LEVEL` | `info` | debug / info / warn / error |
| `SLATEBASE_MAX_FILE_SIZE` | `16777216` | Max size of a file the API reads or writes, in bytes (16 MB) |
| `SLATEBASE_DATA_DIR` | `./data` | Data directory (`/app/data` in Docker) |
| `SLATEBASE_COOKIE_SECURE` | `auto` | `Secure` flag of the session cookie: `auto` (HTTPS detected via a trusted proxy), `true`, `false` |
| `SLATEBASE_SESSION_DURATION_HOURS` | `24` | Sliding session lifetime in hours |
| `SLATEBASE_SESSION_MAX_LIFETIME_DAYS` | `7` | Absolute session lifetime in days |
| `SLATEBASE_MAX_IMPORT_FILE_SIZE` / `_FILES` / `_DEPTH` | `524288000` / `500` / `10` | Limits for file/folder import (bytes / file count / folder depth) |
| `SLATEBASE_LINK_INDEX_MAX_LOADED` | `20` | Max vault link indexes kept in memory |
| `SLATEBASE_WRITE_RATE_LIMIT_MODE` | `log-only` | Per-user write rate limit: `log-only`, `enforce` or `off` |
| `SLATEBASE_PROXY_ALLOWED_ORIGINS` | *(admin-managed)* | Hosts the plugin request proxy may reach; setting it pins the list, an empty value turns the proxy off |
| `SLATEBASE_SSE_MAX_CONNECTIONS` / `_MAX_PER_USER` | `1000` / `3` | SSE connection limits (total / per user); further `SLATEBASE_SSE_*` tune heartbeat, replay buffer and batching, see `docker.env.example` |
| `SLATEBASE_TRANSCRIPTION_BACKEND_URL` | *(none)* | Whisper backend for voice dictation (feature `voice-transcription`, off by default); also `_TIMEOUT_MS` and `_MAX_AUDIO_MB` |
| `SLATEBASE_ALLOWED_ORIGINS` | `http://localhost:5173` | CORS origins (comma-separated) |
| `SLATEBASE_TRUSTED_PROXIES` | *(empty)* | Trusted reverse proxy IPs/CIDRs |
| `SLATEBASE_CSRF_SECRET` | *(generated once, kept in `data/.csrf-secret`)* | Persistent CSRF secret; set it if the data directory is not durable |
| `SLATEBASE_MODULE_SECRET_KEY` | *(auto)* | Encrypts the vault keychain (plugin secrets), Git-Sync remote credentials and Mail-Import mailbox passwords. Falls back to a key file in the data directory if unset |
| `SLATEBASE_VAULT_PATHS` | *(from config)* | Comma-separated pre-configured vault paths (overrides `config/default.json` vaults) |
| `SLATEBASE_TEMPLATES_DIR` | `./assets/templates` | Custom directory for welcome vault templates |
| `SLATEBASE_GITHUB_TOKEN` | *(none)* | Optional GitHub token for the community plugin store, used to raise API rate limits |
| `SLATEBASE_MCP_MAX_FILE_SIZE` | `16777216` | Max file size for MCP reads and writes (16 MB) |
| `SLATEBASE_MCP_RATE_LIMIT` | `60` | MCP requests per minute per token |
| `SLATEBASE_EXTERNAL_PORT` | `8080` | Host port (Docker Compose only) |
| `SLATEBASE_FEATURE_<NAME>` | *(per toggle)* | Overrides a feature toggle, e.g. `SLATEBASE_FEATURE_MCP=false` disables the `mcp` toggle. `cold` toggles require a restart to take effect |

---

## Docker Development Build

To build images locally (instead of using pre-built GHCR images):

```bash
docker compose -f docker-compose.dev.yml up -d --build
```

This uses the Dockerfiles in `backend/` and `frontend/` to build from source.

---

## Reverse Proxy

Slatebase is designed to run behind a reverse proxy for TLS termination. The frontend container serves the SPA via Nginx and proxies `/api/` to the backend internally.

### Nginx Proxy Manager

1. Add the NPM network to your compose setup:

```yaml
networks:
  slatebase-net:
    driver: bridge
  npm-net:
    external: true
    name: nginx-proxy-manager_default
```

2. Add `npm-net` to the frontend service and remove `ports:`:

```yaml
  frontend:
    networks:
      - slatebase-net
      - npm-net
    expose:
      - "80"
```

3. Set environment in `docker.env`:

```env
SLATEBASE_ALLOWED_ORIGINS=https://slatebase.example.com
SLATEBASE_TRUSTED_PROXIES=172.19.0.0/16
```

4. Create a Proxy Host in NPM pointing to `slatebase-frontend` on port `80`, enable SSL.

### Caddy

```
slatebase.example.com {
    reverse_proxy localhost:8080
}
```

### Traefik (Docker labels)

```yaml
services:
  frontend:
    labels:
      - "traefik.enable=true"
      - "traefik.http.routers.slatebase.rule=Host(`slatebase.example.com`)"
      - "traefik.http.routers.slatebase.tls.certresolver=letsencrypt"
      - "traefik.http.services.slatebase.loadbalancer.server.port=80"
```

### Trusted Proxies

Without `SLATEBASE_TRUSTED_PROXIES`, the backend ignores `X-Forwarded-For` headers and logs the proxy's internal IP. With it configured, audit logs show actual client addresses.

Formats: exact IP (`172.19.0.2`), CIDR (`172.19.0.0/16`), wildcard (`*` — not recommended).

---

## Data Storage

All data is filesystem-based under `backend/data/`:

```
data/
├── vaults.json           — Vault registry
├── vaults/<vaultId>/     — Vault files (Markdown, images, etc.); also holds `.obsidian/`
│                           (plugins, themes, CSS snippets, app.json & co.) and `.slatebase/`
│                           (trash, versions, link index, activity log)
├── users/                — User accounts (one JSON per user)
├── sessions/             — Active sessions
├── shares.json           — Vault sharing
├── audit/                — Append-only audit logs (JSONL, daily rotation)
├── chat/                 — Conversations, messages, unread counts
├── mcp/tokens/            — API tokens (SHA-256 hashes)
├── mcp/oauth/             — OAuth clients, grants and tokens for MCP clients
├── plugins/<vaultId>/     — `_registry.json` only (approval, permissions); plugin files live in the vault
├── plugin-store/          — Update-check state; `plugin-store-cache.json` (community plugin list) and `theme-store-cache.json` sit next to it
├── git-sync/              — Remote configs, run status, known-hosts
├── mail-import/           — IMAP configs, run status, imported-message index, per-vault OAuth app settings
├── calendar/              — Per-vault Google OAuth app settings and connected accounts
├── account/               — `settings.json`: SMTP, link base, shared passkey domain
├── module-secrets/        — Encrypted secrets: git-sync / mail-import credentials, calendar and mail OAuth client secrets and refresh tokens, the SMTP password, and the vault keychain
├── logs/                  — Server log files
├── public-shares.json     — Public note links (hashed tokens)
├── features.json          — Feature toggle overrides
├── server-config.json     — Admin overrides from PUT /admin/config
├── .csrf-secret           — Generated CSRF secret (unless `SLATEBASE_CSRF_SECRET` is set)
└── .module-secret-key     — Generated key for `module-secrets/` (unless `SLATEBASE_MODULE_SECRET_KEY` is set)
```

---

## Troubleshooting

| Problem | Solution |
|---------|----------|
| Sessions invalidated after restart | The data directory is not durable (the CSRF secret lives in `data/.csrf-secret`) — mount a persistent volume, or set `SLATEBASE_CSRF_SECRET` in `docker.env` |
| 502 Bad Gateway | Backend not ready yet — wait ~10s for healthcheck |
| File upload fails (413) | Nginx `client_max_body_size` is 512 MB; adjust in `frontend/nginx.conf` |
| `EADDRINUSE` in dev | Previous process still bound — wait 5–10s |
| Backend import error | Check `.js` extension on relative imports |

---

## License

Slatebase is licensed under the [GNU Affero General Public License v3.0](LICENSE). By contributing, you agree that your code will be published under the same license.

---

Questions? Open an [issue](https://github.com/andreas13xxx/Slatebase/issues) or start a [discussion](https://github.com/andreas13xxx/Slatebase/discussions).
