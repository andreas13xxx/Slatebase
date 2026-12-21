<p align="center">
  <h1 align="center">Slatebase</h1>
  <p align="center">
    Self-hosted Knowledge-Context-Server for Markdown vaults.<br/>
    Browse, edit, and share your Obsidian-compatible notes from any browser.
  </p>
</p>

<p align="center">
  <a href="#quick-start">Quick Start</a> •
  <a href="#features">Features</a> •
  <a href="#demo">Demo</a> •
  <a href="#mcp--ai-integration">MCP</a> •
  <a href="#contributing">Contributing</a>
</p>

---

## Why Slatebase?

You have Markdown vaults (Obsidian, Logseq, or plain files) on a server or NAS — but no way to access them from your phone, a shared computer, or a browser. Slatebase gives you a fast, self-hosted web UI for your vaults without requiring any sync service or desktop app.

- **No vendor lock-in** — your files stay as plain Markdown on disk
- **Obsidian-compatible** — reads your existing vault structure as-is
- **Multi-user** — share vaults with others, with granular read/write permissions
- **No database** — everything is filesystem-based, easy to backup and migrate
- **AI-ready** — built-in MCP server lets AI assistants read and write your knowledge base

## Quick Start

### Prerequisites

- Docker Engine ≥ 24
- Docker Compose ≥ 2.20

### 1. Create a project directory

```bash
mkdir slatebase && cd slatebase
```

### 2. Download the compose file and environment template

```bash
curl -O https://raw.githubusercontent.com/andreas13xxx/Slatebase/master/docker-compose.yml
curl -O https://raw.githubusercontent.com/andreas13xxx/Slatebase/master/docker.env.example
cp docker.env.example docker.env
```

### 3. Configure secrets

```bash
# Generate a CSRF secret (recommended: keeps sessions valid even if the data volume is lost)
openssl rand -hex 32
# → Paste the output as SLATEBASE_CSRF_SECRET in docker.env
```

### 4. Start Slatebase

```bash
docker compose up -d
```

Open **http://localhost:8080** and log in with `admin` / `admin`. You'll be prompted to change the password on first login.

### Configuration

All settings live in `docker.env`. Key options:

| Variable | Default | Description |
|----------|---------|-------------|
| `SLATEBASE_EXTERNAL_PORT` | `8080` | Port exposed on the host |
| `SLATEBASE_ALLOWED_ORIGINS` | `http://localhost:8080` | Your public URL (for CORS). Also editable in Admin → Server configuration and now applied without a restart |
| `SLATEBASE_CSRF_SECRET` | *(generated once, kept in `data/.csrf-secret`)* | Persistent CSRF secret — set it so sessions survive a lost or non-durable data directory |
| `SLATEBASE_MODULE_SECRET_KEY` | *(auto)* | Encrypts the vault keychain, Git-Sync and Mail-Import credentials — set if you use any of them |
| `SLATEBASE_TRUSTED_PROXIES` | *(empty)* | Reverse proxy IPs/CIDRs for real client IPs |
| `SLATEBASE_COOKIE_SECURE` | `auto` | `Secure` attribute on the session cookie: `auto` detects HTTPS via a trusted proxy, or force `true`/`false` |
| `SLATEBASE_MAX_FILE_SIZE` | `16777216` | Max size of a file the editor/API reads or writes, in bytes (16 MB; plugin data such as the Smart Connections index goes through the same route). Uploads have their own limit (100 MB per file) |
| `SLATEBASE_LINK_INDEX_MAX_LOADED` | `20` | Max vaults' link indexes kept loaded in memory at once; idle ones beyond this are evicted (and reloaded on next access) |
| `SLATEBASE_WRITE_RATE_LIMIT_MODE` | `log-only` | Per-user rate limit for session write requests (default 600/min, editor autosave 1500/min, stricter limits for costly routes such as sync, installs, vault delete, admin actions, mail sending, passkeys, chat creation). `log-only` counts and logs `would block` (max. one warning per user and rule per minute) without rejecting; `enforce` answers `429 RATE_LIMITED` with `Retry-After`; `off` disables it; an invalid value logs a warning at startup and falls back to `log-only` |
| `SLATEBASE_PROXY_ALLOWED_ORIGINS` | *(admin-managed — GitHub hosts by default)* | Comma-separated hosts the plugin request proxy (`POST /api/v1/proxy`) may reach, `*.` prefix for subdomains — e.g. `api.example.com,*.couchdb.example.com`. The allowlist is normally managed in **Admin → Server configuration → Plugin proxy** (GitHub hosts are seeded by default for plugin updates/language packs). Setting this variable *pins* the list and locks the UI field; an empty value (`=`) turns the proxy off entirely |
| `SLATEBASE_LOG_LEVEL` | `info` | Log level: debug, info, warn, error |

See `docker.env.example` for the full list with documentation.

### Reverse Proxy (HTTPS)

Slatebase is designed to run behind a reverse proxy for TLS termination. Point your proxy to the frontend container's port (default `8080`), set `SLATEBASE_ALLOWED_ORIGINS` to your public URL, and configure `SLATEBASE_TRUSTED_PROXIES` with your proxy's subnet for accurate client IP logging.

Example with Caddy:

```
slatebase.example.com {
    reverse_proxy localhost:8080
}
```

For detailed reverse proxy setup (Nginx Proxy Manager, Traefik, etc.), see [CONTRIBUTING.md](CONTRIBUTING.md#reverse-proxy).

### Mail sign-in with Google or Microsoft

Mail accounts can be added with a "Sign in with Google / Microsoft" button instead of a password. This needs an OAuth app that **each vault owner** registers once for their own vault; Slatebase ships none and the administrator does not enter one. Client ID and secret are stored per vault, in the vault's settings (owner only).

1. Administrator: set the address Slatebase is reachable at: Admin → Server configuration → *Email* → link base (one of your `allowedOrigins`, HTTPS). The redirect address is `<that address>/mail-oauth/callback`; the owner's settings show it ready to copy (Settings → Integrations → Mail import → *OAuth apps for sign-in*). It is never taken from a request.
2. **Google:** Google Cloud Console → create a project → enable the Gmail API → OAuth consent screen → create an *OAuth client ID* of type *Web application* with the redirect address above. IMAP access needs the restricted scope `https://mail.google.com/`. An app in *Testing* mode works for up to 100 named test users, but Google expires its refresh tokens after 7 days (the account then shows "Sign in again"); for lasting use make the app *Internal* (Google Workspace) or go through Google's verification. A step-by-step guide ships in the Welcome vault (*Create your own Google OAuth app*).
3. **Microsoft:** Entra admin center → App registrations → new registration, supported accounts *any directory and personal accounts*, platform *Web* with the redirect address. Add the delegated permission `IMAP.AccessAsUser.All` (Office 365 Exchange Online) and create a client secret.
4. Vault owner: enter client ID and secret in Settings → Integrations → Mail import → *OAuth apps for sign-in*. The secret is stored encrypted and never shown again. A provider's sign-in button works as soon as both values are set for that vault. Credentials that earlier versions kept server-wide are not read any more and have to be entered again per vault.

A new account starts with fetching new mail **off**; turn it on under Settings → Integrations → Mail import. Server, port and sign-in of such an account are fixed by the provider.

### Calendar (Google Calendar, read-only)

The calendar view (command palette → *Open calendar*; feature `calendar`, on by default) shows the Google calendars of the vault owner in day, week, month and year views. Accounts belong to the vault, like mail accounts, and only its owner connects and reads them. The sign-in is read-only (`calendar.readonly`).

1. Google Cloud Console → enable the *Google Calendar API* → OAuth consent screen → create an *OAuth client ID* of type *Web application* with the redirect address `<link base>/calendar-oauth/callback` (the link base is the one from the mail setup above; the owner's settings show the exact address).
2. The vault owner enters client ID and secret in Settings → Integrations → Calendar → *Google OAuth app* (one app per vault, owner only). The secret is stored encrypted and never shown again.
3. The vault owner then connects an account in the same section. As with mail, an app in *Testing* mode lets Google expire the refresh token after 7 days; the account then shows "Sign in again".

### Passkeys, password reset by mail, and the reverse proxy

Two features, both on by default (`passkeys`, `mail-recovery`); their UI appears only when the prerequisites are met.

- **Passkeys (WebAuthn)** sign a user in without a password and sit next to the password, which always stays valid. A passkey is
  bound to one domain, so a public and an internal address need one passkey each — unless both share a parent domain, which an
  admin can set as the shared passkey domain. Passkeys work only on origins listed in `SLATEBASE_ALLOWED_ORIGINS` (Admin → Server
  configuration) that are HTTPS (or `localhost`). Slatebase takes the origin from the browser's `Origin` header and checks it against
  that list; it never derives it from `Host` or `X-Forwarded-Host`, so **your proxy must pass `Origin` through unchanged**. TLS
  termination at the proxy is fine. Changing the domain later invalidates existing passkeys (the password still works).
- **Password reset by mail** needs SMTP (Admin → Server configuration → *Email*; passkey domain under *Sign-in*; the password is stored encrypted and
  never shown) and a *confirmed* address per user (Settings → Security). Links in mails use one of the allowed origins, by default the
  first HTTPS one. Reset links are single-use, valid 30 minutes, stored only as hashes, answer identically for unknown accounts, are
  rate-limited, and end all sessions of the account on use. Without a confirmed address only an admin can reset a password (and can
  remove all of an account's passkeys).

### Public links and the reverse proxy

If `public-shares` is on (the default), the paths `/s/*` (the reading page) and `/api/v1/public/*` must be reachable by people outside
your network — that is the point. Everything else can stay restricted. The links carry a 192-bit random token that is stored
only as a hash; reader routes are rate-limited per address, answer 404 for unknown, expired and revoked links alike, and are
never indexed. Revoke a link in the note's dialog or under *Settings → Public links*.

### Production Secrets

Slatebase uses two secrets in production. Without them it falls back to a value generated on startup or kept in the data directory — meaning sessions are invalidated and encrypted data becomes unreadable whenever that state is lost. The first is always required; the other two only if you use the feature they protect.

| Variable | Purpose |
|----------|---------|
| `SLATEBASE_CSRF_SECRET` | HMAC-based CSRF token generation. Without it a secret is generated once and kept in `data/.csrf-secret`; sessions break if that file is lost. |
| `SLATEBASE_MODULE_SECRET_KEY` | Encrypts the vault keychain (secrets of plugins), Git-Sync remote credentials and Mail-Import mailbox passwords at rest. Falls back to a key file in the data directory, so set this if that directory is not durable. Only required if you use plugins that store credentials, Git-Sync or Mail-Import. |

**Generate a secure secret:**

```bash
# Option A: OpenSSL
openssl rand -hex 32

# Option B: Node.js
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

**Set them in your `docker.env` (or via `-e` flags):**

```bash
SLATEBASE_CSRF_SECRET=<your-64-char-hex-secret>
SLATEBASE_MODULE_SECRET_KEY=<your-64-char-hex-secret>
```

Or directly with Docker:

```bash
docker run -e SLATEBASE_CSRF_SECRET=... -e SLATEBASE_MODULE_SECRET_KEY=... ghcr.io/andreas13xxx/slatebase:latest
```

The server logs a visible warning at startup for any of these that is not set.

### Updates

```bash
docker compose pull
docker compose up -d
```

Data is stored in a Docker volume (`slatebase-data`) and persists across updates.

### Backup & Restore

```bash
# Backup
docker run --rm -v slatebase_slatebase-data:/data -v $(pwd):/backup alpine \
  tar czf /backup/slatebase-backup-$(date +%Y%m%d).tar.gz -C /data .

# Restore
docker compose down
docker run --rm -v slatebase_slatebase-data:/data -v $(pwd):/backup alpine \
  sh -c "rm -rf /data/* && tar xzf /backup/slatebase-backup-YYYYMMDD.tar.gz -C /data"
docker compose up -d
```

## Operating Model

Slatebase is built to run as **one process**. There's no supported way to run two instances
of the same deployment (e.g. behind a load balancer for horizontal scaling) — they would
silently corrupt each other's state rather than fail loudly:

- Session store, live SSE connections, presence, and login/rate-limit counters all live in
  process memory. A second instance wouldn't see any of it, so users would get logged out
  or rate-limited at random depending on which instance handled a given request.
- Writes to the JSON files under the data directory (vault registry, shares, preferences,
  etc.) are serialized by an in-process lock. Two processes writing the same file via
  read-modify-write with no shared lock **will** race and can corrupt or drop data — this
  is a real risk, not a theoretical one, the moment two instances share a data directory.

This is a deliberate trade-off for a self-hosted, single-tenant-per-deployment tool, not an
oversight — but it means:

- **Run exactly one instance per data directory.** Never point two containers or processes
  at the same `SLATEBASE_DATA_DIR` (or the same Docker volume).
- **No load balancing across instances.** If you need TLS termination or a public hostname,
  put a reverse proxy in front of the single instance (see [Reverse Proxy](#reverse-proxy-https)
  above) — don't fan requests out across multiple backend instances.
- **For resilience, restart the same instance rather than replicate it.** The provided
  `docker-compose.yml` uses `restart: unless-stopped`; that's the supported recovery model.
  Vertical scaling (more CPU/RAM for the one instance) is fine — horizontal scaling isn't.

## Features

| Feature | Description |
|---------|-------------|
| 📁 **Multi-Vault Management** | Create, delete, import, and switch between multiple vaults |
| 🌳 **File Explorer** | Navigate your vault's directory tree with context menus, drag & drop, and an optional "follow active file" auto-reveal, and a name filter ("Show search filter", Obsidian 1.16; accent-insensitive, remembered per user and vault) |
| 📝 **Markdown Editor** | CodeMirror 6 editor with Live Preview, auto-save, optional Vim key bindings (vault setting `vimMode`, as in Obsidian), and keyboard shortcuts — formatting via Command Palette or an Obsidian toolbar plugin. Typing `[[` suggests notes, aliases, `#` headings and `^` blocks (`[[##` for headings across the vault); `#` suggests tags, and the Properties block suggests property names and tag values |
| ✅ **Spellchecker** | Built in, with corrections — not the browser's. Unknown words are underlined; right-click offers suggestions, "add to dictionary", and "ignore for this session". Your own words are stored in the vault and travel with Git Sync. German and English dictionaries, switchable per editor; German compounds are resolved by splitting |
| 🎙️ **Voice Dictation** | Record in the browser and transcribe to text at the cursor via a self-hosted Whisper backend — multilingual, optional audio attachment. Off by default (`voice-transcription` toggle); the Whisper backend is operator-provided |
| 👁️ **Markdown Viewer** | Rendered view with GFM, syntax highlighting, frontmatter, collapsible headings, and colored `==highlights==` (yellow + 🔴🟠🟢🔵🟣, with `==` autocomplete) |
| 🗂️ **Tabs & Navigation** | Open multiple files simultaneously with unsaved indicators; split the editor into resizable panes (side-by-side or stacked, drag tabs between them, optional stacked-tabs view per pane); browser-like back/forward history, fuzzy Quick Switcher (Ctrl+O), Ctrl+Shift+]/[ tab cycling, and a clickable folder breadcrumb |
| 📱 **Touch & iPad** | Works with a finger: long-press opens the context menus (canvas, explorer, reading-mode links), the graph pans, drags and pinch-zooms, split and panel dividers can be dragged, and targets are 44 px on touch screens. Everything you can drag has a menu alternative ("Move to…" for files and folders, move tabs left/right/to another pane, move bookmarks up/down). Add it to the Home Screen on iPad for a full-screen app; Cmd works as the primary key with a hardware keyboard |
| 👥 **Multi-User & Sharing** | Invite others to your vaults with read or write access, transfer ownership |
| 🔗 **Public Links** | Share a single note read-only with people who have no account: a link with optional password and expiry that always shows the current note, embedded notes and media included. On by default (`public-shares` toggle); see [Public links and the reverse proxy](#public-links-and-the-reverse-proxy) |
| 💬 **Real-time Chat** | Messaging between users with unread badges, archiving, and pagination. Optional one-to-one **video calls** in direct conversations (WebRTC, browser to browser; the server only relays signaling; no TURN server yet, so calls work inside one network). Off by default (`chat-video` toggle) |
| 🔒 **Authentication** | Session-based auth with argon2id hashing, CSRF protection, rate limiting. Optional **passkeys** (WebAuthn) next to the password, and **password reset by mail** with confirmed addresses; see [Passkeys, password reset by mail, and the reverse proxy](#passkeys-password-reset-by-mail-and-the-reverse-proxy) |
| 🔄 **Vault Sync** | Via Obsidian LiveSync plugin (running in plugin compat layer with server-side CORS proxy) |
| 🗃️ **Git-Sync** | Sync a vault with one or more git remotes — HTTPS token or SSH deploy key, shared branch, per-remote interval, manual sync; a pull acts like a normal edit — deleted files go to the trash, changed files get a version, every file shows up in the activity timeline; credentials encrypted at rest |
| 📧 **Mail-Import** | Poll IMAP mailboxes server-side and file unread mails as Markdown notes with attachments — mailbox tree picker, target folder, per-config interval. An Outlook-style **mail view** (folders, messages, reading pane) lets the vault owner read a mailbox without marking anything read and import single mails or a selection by click; accounts can be added with **Google or Microsoft sign-in** (see [Mail sign-in with Google or Microsoft](#mail-sign-in-with-google-or-microsoft)) |
| 🤖 **MCP Context Server** | AI assistants (Claude, Cursor, etc.) read and write your vaults via MCP — with an API token or, for remote clients such as claude.ai, via OAuth (`mcp-oauth` toggle); see [MCP.md](docs/MCP.md) |
| 🎨 **Canvas** | Open and edit Obsidian `.canvas` whiteboards: text, file, link, and group nodes with edges, drag, resize, zoom/pan, minimap, file-path search, and auto-save |
| 🕸️ **Knowledge Graph** | Interactive visualization of vault link structure with zoom, pan, drag, and search; a time-lapse replays how the vault grew |
| 🎞️ **Presentation** | Show a note as full-screen slides (`---` separates slides, `slides:start`) |
| 📑 **Context Panel** | Right-side panel with document outline, forward/backlinks, unlinked mentions, tags, a footnotes list, and typed frontmatter properties — properties are also editable inline in the link hover preview |
| 🧮 **Bases** | Real Obsidian `.base` files as filterable, sortable, editable views over your notes' metadata — with a toolbar to create/rename/duplicate/delete views and to set filters (nested and/or/not), sorting, grouping and visible properties without writing YAML, a table, an image-card grid (`cards` with `image`/`imageFit`/`imageAspectRatio`/`cardSize`), a Kanban board (`kanban`, built into Obsidian 1.14+, or `cards` with `groupBy`; drag cards between columns, `groupOrder`, `columnWidth`; as in Obsidian the board is read-only when grouped by a formula or by a file property other than `file.folder`, and only Markdown notes move by property), a list, filters and formulas written in Obsidian's expression language (a pragmatic subset), inline cell editing, `![[x.base]]` / `![[x.base#View]]` embeds and inline ```` ```base ```` code blocks in notes (read-only, in the view's own type — table, cards, Kanban or list —, refreshed live on vault changes; `this` in filters refers to the embedding note), and an MCP tool (`query_base`) to evaluate a base from AI clients. Limits: at most 5000 candidate notes per query (cheap filters run before that cut, a visible notice shows when it is still hit), formula columns are read-only (but sortable); the expression language covers list lambdas (`map`/`filter`/`reduce`), regular expressions, custom `summaries` formulas, `file.embeds` and `file.properties` as an object (no object literals). On by default (`bases` toggle) |
| 🔖 **Bookmarks** | Bookmark files, headings, blocks, or saved searches — reorder by drag and drop, rename, and bookmark all open tabs at once |
| 🐈 **Companion** | An optional animated creature (cat, ghost, dog, owl, axolotl) that lives over the app, reacts to your work and delivers reminders — breaks, stretching, a missing daily note, an optional daily word goal — with quiet hours and snooze. Per user and vault, stores only numbers and dates, no network access; off below 768 px. On by default (`companion` toggle), configurable under Settings → Integrationen |
| 🗓️ **Calendar** | Read-only view of the vault owner's Google calendars in day, week, month and year views; per-vault OAuth app, see [Calendar](#calendar-google-calendar-read-only). On by default (`calendar` toggle) |
| 🧭 **Timeline** | Import a Google Maps `Timeline.json` as one Markdown file per day (merged into existing days), name places in the background via a configurable place-name service, edit entries by hand. On by default (`timeline` toggle), configured under Settings → Integrations |
| 🕒 **Activity Timeline** | Chronological activity of a vault (note created, edited, moved, deleted, restored, …) as a tab and sidebar; Git-Sync pulls and imports show up too. On by default (`activity-timeline` toggle) |
| 📟 **Status Bar** | Clock, vault name, word/character count, and cursor position with click-to-"go to line" — each item toggleable |
| 🖌️ **Obsidian Themes** | Obsidian themes read straight from the vault's `.obsidian/themes/` folder (the active one is Obsidian's `cssTheme` in `.obsidian/appearance.json`, so the choice applies to everyone using the vault and a vault brought over from Obsidian shows its themes without an import). Works for themes built on Obsidian CSS variables — colors, fonts, headings, line width, plus the editor's Obsidian classes (`mod-cm6`, `HyperMD-*`, `cm-inline-code`, `cm-strong`, `cm-formatting-*`, …) so rules such as Minimal's tables and editor width apply; error/success backgrounds, shadow color, code background, toolbar background, tab divider and the active search match follow the theme's variables too. Themes that restyle Obsidian's own layout (tabs, sidebars, title bars) are only partly applied, and Options a theme offers through the Style Settings plugin work in part: the plugin runs here (variable-based options take full effect, class toggles only where Slatebase has the element — about 11 of 64 for Minimal), and the theme list hints at themes that have such options. Besides "Slatebase (Standard)", the list has a built-in **Obsidian (Standard)** that reproduces the look of Obsidian's default theme (reference: Obsidian 1.14.5, light and dark): its colors, accent, system font, radii, heading scale and the chrome — tab bar, pane header, ribbon, file tree, floating status bar, command palette, dialogs and settings. It ships with Slatebase (no import, not deletable) and is selected per vault like any theme; it is stored as `cssTheme: "builtin:obsidian"`, which Obsidian itself does not know: it shows its own default there and may overwrite the value when it next saves its appearance settings (Slatebase then falls back to "Slatebase (Standard)"; select the theme again). A **community catalog** (Settings → Themes → Discover, about 900 themes from Obsidian's catalog) installs themes with one click and checks for updates on demand; the server fetches everything from `raw.githubusercontent.com`, the browser never contacts GitHub, and an admin can switch it off (feature `obsidian-theme-store`) |
| 🎨 **CSS Snippets** | Per-vault custom CSS, uploaded or written in an embedded editor, enabled and disabled individually |
| 🔍 **Search & Replace** | Vault-wide full-text search with regex, context lines, multi-vault, find & replace, and operators (`path:`, `file:`, `tag:`, `property:`, `[prop:value]`, plus `line:`, `section:`, `block:`, `content:`, `task:`/`task-todo:`/`task-done:`, `match-case:`/`ignore-case:`); a `query` code block embeds live search results in a note |
| 📊 **Mermaid & LaTeX** | Mermaid code blocks as SVG diagrams with zoom/pan (drawn with [Pele](https://pele.run/), like Obsidian 1.15) and KaTeX math (inline `$…$` and block `$$…$$`), both following the theme |
| 🗑️ **Trash & Versions** | Soft-delete with configurable retention plus a per-file version browser with inline diff |
| 🖨️ **PDF Export** | "Export to PDF…" in the Command Palette prints the reading view through the browser's print dialog |
| 🧩 **Plugin Compat** | Run browser-compatible Obsidian Community Plugins in the web UI |
| 🛒 **Plugin Store** | Browse the Obsidian community plugin list, install from GitHub releases, and keep plugins updated — all from Settings |
| 📦 **Import & Export** | Import files/folders, export vaults as ZIP or to a local directory |
| 🌐 **Real-time Updates** | SSE-based push for chat messages, vault changes, presence, and notifications |
| 🌙 **Dark Mode** | Automatic light/dark theme based on system preference or manual override |
| 🌐 **i18n** | German and English UI, switchable per user |
| 🛡️ **Admin Panel** | User management, feature toggles, audit log, server configuration |
| 🐳 **Docker Ready** | Pre-built multi-arch images (amd64 + arm64), runs as non-root user |
| 📖 **Tutorial Vault** | Comprehensive welcome vault with 70+ guides (DE/EN), practice exercises, screenshots, and templates — auto-created for new users or on-demand via Settings/Command Palette |


## Demo

<p align="center">
  <img src="demo.gif" alt="Slatebase Demo — Login, Vault Navigation, Markdown Editor, Sharing, Admin Panel" width="800" />
</p>

## MCP — AI Integration

Slatebase includes a built-in [Model Context Protocol](https://modelcontextprotocol.io/) server. AI assistants like Claude, Cursor, or Continue can list vaults, read files, search content, and create/edit/delete/move files — all respecting your vault permissions.

For setup instructions, available tools, and configuration details, see **[MCP.md](docs/MCP.md)**.

## Tech Stack

| Layer | Technology |
|-------|-----------|
| **Backend** | Node.js 22+, [Hono](https://hono.dev/), TypeScript, Zod, Pino |
| **Frontend** | React 19, Vite 8, TypeScript, Lucide Icons |
| **Auth** | Opaque tokens, argon2id, CSRF, rate limiting |
| **Storage** | Plain filesystem (no database) |
| **Testing** | Vitest, Testing Library, Playwright |
| **Deployment** | Docker, Docker Compose, multi-arch images (GHCR) |

## API

All routes under `/api/v1`. Authentication required (session cookie or Bearer token).

<details>
<summary>Full API reference</summary>

### Vaults

| Method | Path | Description |
|--------|------|-------------|
| GET | `/vaults` | List vaults (filtered by access) |
| POST | `/vaults` | Create vault |
| PATCH | `/vaults/:vaultId` | Rename vault |
| DELETE | `/vaults/:vaultId` | Delete vault |
| GET | `/vaults/:vaultId/tree` | Directory tree |
| GET | `/vaults/:vaultId/files?path=` | Read file |
| PUT | `/vaults/:vaultId/files` | Save file |
| PUT | `/vaults/:vaultId/rename` | Rename file/folder (rewrites wikilinks vault-wide) |
| PUT | `/vaults/:vaultId/move` | Move file/folder (rewrites wikilinks vault-wide) |
| POST | `/vaults/:vaultId/upload` | Upload file (multipart) |
| POST | `/vaults/:vaultId/import/file` | Import file |
| POST | `/vaults/:vaultId/import/folder` | Import folder |
| DELETE | `/vaults/:vaultId/content?path=` | Delete file/folder (moves to trash) |
| GET | `/vaults/:vaultId/statistics` | File/folder count and total size |
| GET/PUT | `/vaults/:vaultId/config` | Per-vault config: template folder, daily-note folder and template (read from / written to `.obsidian/templates.json` and `.obsidian/daily-notes.json`), unique-note folder, activity retention |
| GET/PATCH | `/vaults/:vaultId/app-config` | The vault's `.obsidian/app.json` (attachment folder, readable line length, line numbers, spellcheck on/off, …); unknown keys are kept, a file that is not a JSON object is never overwritten |
| GET/PATCH | `/vaults/:vaultId/appearance-config` | The vault's `.obsidian/appearance.json`: base theme, accent colour, font size, fonts (theme and snippets keep their own routes). Reference for all `.obsidian/` files: [docs/app-json.md](docs/app-json.md) |
| GET/PATCH | `/vaults/:vaultId/graph-config` | The vault's `.obsidian/graph.json`: forces of the graph view and the tag switch |
| GET/PATCH | `/vaults/:vaultId/bookmarks-config` | The vault's `.obsidian/bookmarks.json` (the bookmark list; groups and unknown entries are kept) |
| GET/PATCH | `/vaults/:vaultId/hotkeys-config` | The vault's `.obsidian/hotkeys.json`: key bindings in Obsidian's format, for Slatebase's commands, Obsidian's core commands and plugins' ([docs/hotkeys.md](docs/hotkeys.md)) |
| GET/PATCH | `/vaults/:vaultId/page-preview-config` | The vault's `.obsidian/page-preview.json`: settings of the core "Page preview" plugin |
| GET/PATCH | `/vaults/:vaultId/explorer-sort-config` | The sort order of the file explorer (`sortOrder` of the explorer leaf in `.obsidian/workspace.json`; the rest of that file is left alone) |
| GET/PATCH | `/vaults/:vaultId/workspaces-config` | The vault's `.obsidian/workspaces.json`: saved layouts, the same for everyone who opens the vault |
| GET/PUT/DELETE | `/vaults/:vaultId/keychain[/:secretId]` | Vault keychain (named secrets shared by the vault's plugins); listing names needs read access, values and changes need write access |

### Trash, Versions & Templates

| Method | Path | Description |
|--------|------|-------------|
| GET | `/vaults/:vaultId/trash` | List trash entries |
| POST | `/vaults/:vaultId/trash/:entryId/restore` | Restore entry |
| DELETE | `/vaults/:vaultId/trash/:entryId` | Delete permanently |
| GET | `/vaults/:vaultId/versions` | List versions of a file |
| GET | `/vaults/:vaultId/versions/content` | Read one version |
| POST | `/vaults/:vaultId/versions/restore` | Restore a version |
| GET | `/vaults/:vaultId/templates` | List templates |
| POST | `/vaults/:vaultId/templates/create` | Create a file from a template |

### Sharing

| Method | Path | Description |
|--------|------|-------------|
| GET | `/vaults/:vaultId/shares` | List shares |
| POST | `/vaults/:vaultId/shares` | Create share |
| PUT | `/vaults/:vaultId/shares/:userId` | Update permission |
| DELETE | `/vaults/:vaultId/shares/:userId` | Revoke share |
| POST | `/vaults/:vaultId/transfer` | Transfer ownership |

### Public links

Behind the `public-shares` feature toggle (on by default). The first group needs a session; the reader routes are anonymous.

| Method | Path | Description |
|--------|------|-------------|
| POST | `/vaults/:vaultId/public-shares` | Create a link for `{ path, expiresAt?, password? }` (the token is returned once) |
| GET | `/vaults/:vaultId/public-shares` | List the vault's links (writers only) |
| GET | `/vaults/:vaultId/public-shares/preview?path=` | What a link for this note would include |
| PUT | `/vaults/:vaultId/public-shares/:id` | Change expiry / password (`null` removes) |
| POST | `/vaults/:vaultId/public-shares/:id/regenerate` | New URL for the same link; password and expiry are kept, the old URL stops working (new token returned once) |
| DELETE | `/vaults/:vaultId/public-shares/:id` | Revoke |
| GET | `/public-shares` | The caller's own links across vaults |
| DELETE | `/public-shares/:id` | Revoke one of the caller's own links |
| GET | `/public/s/:token` | **Anonymous.** The note with its resolved embeds |
| POST | `/public/s/:token/unlock` | **Anonymous.** Password → link-scoped cookie |
| GET | `/public/s/:token/asset?ref=` | **Anonymous.** An asset the note embeds |

### Auth & Users

| Method | Path | Description |
|--------|------|-------------|
| POST | `/auth/login` | Login |
| POST | `/auth/logout` | Logout |
| GET | `/auth/session` | Current session's user plus a fresh CSRF token |
| GET | `/auth/sessions` | List own sessions |
| DELETE | `/auth/sessions/:sessionId` | Invalidate session |
| DELETE | `/auth/sessions` | Invalidate all other sessions (the current one stays) |
| GET | `/users/search?q=` | Search users |
| GET | `/users/me` | Get profile |
| PUT | `/users/me` | Update profile |
| PUT | `/users/me/password` | Change password |
| DELETE | `/users/me` | Delete account |
| GET | `/auth/capabilities?origin=` | Public: which login options apply (`passkey`, `passwordReset`) |
| POST | `/auth/passkey/login/options` · `/auth/passkey/login/verify` | Public: sign in with a passkey (needs an allowed `Origin`) |
| POST | `/auth/passkey/register/options` · `/auth/passkey/register/verify` | Register a passkey (password re-entered) |
| GET | `/users/me/security` | Address state and passkeys |
| PUT | `/users/me/email` | Start an address change (password required); sends a confirmation mail |
| PUT · DELETE | `/users/me/passkeys/:id` | Rename · delete a passkey |
| POST | `/auth/email/verify` | Public: confirm an address with the mailed token |
| POST | `/auth/password-reset/request` · `/auth/password-reset/confirm` | Public: request a reset mail · set a new password with the token |

### Admin

| Method | Path | Description |
|--------|------|-------------|
| GET | `/admin/users` | List all users |
| POST | `/admin/users` | Create user |
| DELETE | `/admin/users/:userId` | Delete user |
| PUT | `/admin/users/:userId/role` | Change role |
| PUT | `/admin/users/:userId/password` | Reset a user's password |
| GET | `/admin/users/:userId/sessions` | List a user's sessions |
| DELETE | `/admin/users/:userId/sessions/:sessionId` | Invalidate one of a user's sessions |
| PUT | `/admin/users/:userId/suspend` | Suspend user |
| PUT | `/admin/users/:userId/unsuspend` | Unsuspend user |
| GET | `/admin/audit` | Audit log |
| DELETE | `/admin/users/:userId/passkeys` | Remove all passkeys of an account |
| GET · PUT | `/admin/account-settings` | SMTP, link base, shared passkey domain (the SMTP password is write-only) |
| POST | `/admin/account-settings/test` | Send a test mail with the saved settings |
| GET | `/admin/config` | Server config |
| PUT | `/admin/config` | Update config |
| GET | `/admin/features` | List feature toggles |
| PUT | `/admin/features/:name` | Toggle feature |
| GET | `/admin/logs` | Recent server logs (in-memory ring buffer) |
| POST | `/admin/restart` | Restart the server |

### Chat

| Method | Path | Description |
|--------|------|-------------|
| GET | `/chat/conversations` | List conversations |
| POST | `/chat/conversations` | Create conversation |
| DELETE | `/chat/conversations/:id/participants/me` | Leave conversation |
| GET | `/chat/conversations/:id/messages` | Get messages |
| POST | `/chat/conversations/:id/messages` | Send message |
| POST | `/chat/conversations/:id/call/signal` | Relay a video-call signal to the other member (`chat-video` toggle) |
| GET | `/chat/unread/total` | Global unread count |

### Search & Replace

| Method | Path | Description |
|--------|------|-------------|
| GET | `/vaults/:vaultId/search` | Single-vault search |
| GET | `/search` | Multi-vault search |
| POST | `/vaults/:vaultId/replace` | Replace in files |

### Graph

| Method | Path | Description |
|--------|------|-------------|
| GET | `/vaults/:vaultId/graph` | Full link graph |
| GET | `/vaults/:vaultId/backlinks?path=` | Backlinks for a file |
| GET | `/vaults/:vaultId/graph/meta` | Graph metadata (counts, tags, property keys) |
| GET | `/vaults/:vaultId/tags` | All tags in vault |
| GET | `/vaults/:vaultId/aliases` | Alias → file path list (one entry per alias) |

### Properties

| Method | Path | Description |
|--------|------|-------------|
| GET | `/vaults/:vaultId/properties` | All frontmatter property keys in use |
| GET | `/vaults/:vaultId/properties/:key/values` | Distinct values for one key |
| POST | `/vaults/:vaultId/properties/query` | Files matching property filters |
| POST | `/vaults/:vaultId/bases/query` | Evaluate a `.base` query against the link index (`bases` toggle) |
| GET/PUT | `/vaults/:vaultId/property-types` | Per-vault property type registry |
| PUT | `/vaults/:vaultId/property-types/:key` | Declare the type of one key |
| GET/POST | `/vaults/:vaultId/spellcheck/words` | The vault's personal spellcheck words / add words |
| POST | `/vaults/:vaultId/spellcheck/words/remove` | Remove a word (sent in the body — `..` and `/` do not survive a URL path) |

### Plugins

| Method | Path | Description |
|--------|------|-------------|
| GET | `/vaults/:vaultId/plugins` | List the plugins in the vault's `.obsidian/plugins/` |
| POST | `/vaults/:vaultId/plugins` | Install plugin (ZIP) |
| GET | `/vaults/:vaultId/plugins/:pluginId` | Details of one plugin |
| DELETE | `/vaults/:vaultId/plugins/:pluginId` | Uninstall |
| GET | `/vaults/:vaultId/plugins/:pluginId/bundle` | JS bundle |
| GET | `/vaults/:vaultId/plugins/:pluginId/styles` | CSS styles |
| GET/PUT | `/vaults/:vaultId/plugins/:pluginId/settings` | Settings |
| GET/PUT | `/vaults/:vaultId/plugins/registry` | Registry (permissions, compatibility, approval; enabled state is mirrored to `.obsidian/community-plugins.json`) |
| GET | `/plugin-store/plugins` | Community plugin list (store); also `/plugin-store/plugins/stats` and `/plugin-store/plugins/:pluginId/manifest` |
| POST | `/vaults/:vaultId/plugins/store-install` | Install from a GitHub release |
| POST | `/vaults/:vaultId/plugins/check-updates` | Check all installed plugins for updates |
| POST | `/vaults/:vaultId/plugins/:pluginId/update` | Update one plugin |
| POST | `/vaults/:vaultId/plugins/update-all` | Update all plugins |
| POST | `/proxy` | CORS-free HTTP proxy for plugin `requestUrl` (SSRF-protected, allowlisted) |

Plugins are stored the way Obsidian stores them: files and settings in `<vault>/.obsidian/plugins/<id>/`, the enabled ones in `<vault>/.obsidian/community-plugins.json`. A plugin that Obsidian or a sync put there appears in the list on its own. It does **not** start by itself: the server's approval (permissions, compatibility) is kept outside the vault in `data/plugins/<vaultId>/_registry.json`, and a plugin only runs while it is both approved there and enabled in `community-plugins.json`. Disabling it in Obsidian therefore switches it off here too; enabling it only in Obsidian does not switch it on. Installing, deleting and activating need write access to the vault, since plugin code runs in every user's browser. Secrets that plugins store (Obsidian's `app.secretStorage`) go to the vault's keychain: named entries shared by all plugins of the vault, encrypted on the server under `data/module-secrets/<vaultId>/keychain/` and never written into the vault, so Git-Sync and other devices do not see them. You manage them under Settings → Vault → Schlüsselbund; reading a value and changing entries need write access to the vault, collaborators with read access see the names only. Every active plugin can read every entry, as in Obsidian. Secrets from the former per-plugin store are moved into the keychain at startup (colliding names get a `<pluginId>-` prefix). Installing, updating, deleting and activating a plugin publish a `vault:change` event for the other users and tabs of the vault, whose plugin page then refreshes on its own; a plugin that is already running is never reloaded by that and picks the change up on the next page load. A plugin's `data.json` does not publish it (plugins write it while they run) — it has its own `plugin-settings:change` event.

### CSS Snippets

| Method | Path | Description |
|--------|------|-------------|
| GET | `/vaults/:vaultId/snippets` | List snippets |
| POST | `/vaults/:vaultId/snippets` | Create snippet |
| GET/PUT | `/vaults/:vaultId/snippets/:snippetId` | Read / write snippet content |
| DELETE | `/vaults/:vaultId/snippets/:snippetId` | Delete snippet (also removes it from `enabledCssSnippets`) |
| GET/PUT | `/vaults/:vaultId/snippets/registry` | Enabled state, stored as `enabledCssSnippets` in `.obsidian/appearance.json` |

### Themes

Themes live in the vault (`.obsidian/themes/<id>/theme.css` + `manifest.json`); the selection is `cssTheme` in `.obsidian/appearance.json`. Reads need read access to the vault, every mutating route needs write access. Writes publish a `vault:change` event for the changed path.

| Method | Path | Description |
|--------|------|-------------|
| GET | `/vaults/:vaultId/themes` | List themes plus the active theme id |
| GET/PUT | `/vaults/:vaultId/themes/active` | Read / set the active theme (`{ "themeId": "Name" \| "builtin:obsidian" \| null }`; `builtin:obsidian` is the built-in Obsidian look and needs no theme folder) |
| GET | `/vaults/:vaultId/themes/:themeId` | Theme CSS and metadata |
| PUT | `/vaults/:vaultId/themes/:themeId` | Create or overwrite a theme (`{ "css", "manifest"? }`, CSS up to 6 MB) |
| DELETE | `/vaults/:vaultId/themes/:themeId` | Delete a theme (resets the selection if it was active) |
| GET | `/theme-store/themes` | Community theme catalog (`{ themes, stale }`; `stale` = GitHub unreachable, last known list) |
| GET | `/theme-store/screenshot?repo=owner/repo` | Preview image of a catalog theme, served by the backend (PNG/JPEG/GIF/WebP only) |
| GET | `/vaults/:vaultId/theme-store/updates` | Compare installed themes with the catalog (read access) |
| POST | `/vaults/:vaultId/theme-store/install` | Install a catalog theme (`{ "repo", "replace"?, "activate"? }`; write access; 409 if it exists and `replace` is not set) |

The theme store routes sit behind the `obsidian-theme-store` feature toggle (403 when off).

### Git-Sync & Mail-Import

| Method | Path | Description |
|--------|------|-------------|
| GET | `/vaults/:vaultId/git-sync` | Remotes + branch for a vault |
| PATCH | `/vaults/:vaultId/git-sync/branch` | Set the shared local branch |
| POST | `/vaults/:vaultId/git-sync/remotes` | Add a remote |
| PATCH/DELETE | `/vaults/:vaultId/git-sync/remotes/:remoteId` | Update / remove a remote |
| POST | `/vaults/:vaultId/git-sync/generate-ssh-key` | Generate an SSH deploy keypair |
| GET | `/vaults/:vaultId/git-sync/remotes/:remoteId/status` | Last run, result, error |
| POST | `/vaults/:vaultId/git-sync/remotes/:remoteId/sync-now` | Run a sync immediately |
| GET | `/vaults/:vaultId/mail-import` | List IMAP configs |
| POST | `/vaults/:vaultId/mail-import` | Create IMAP config |
| PATCH/DELETE | `/vaults/:vaultId/mail-import/:configId` | Update / remove a config |
| GET | `/vaults/:vaultId/mail-import/:configId/mailbox-tree` | Browse the account's mailboxes |
| GET | `/vaults/:vaultId/mail-import/:configId/status` | Last run, counts, error |
| POST | `/vaults/:vaultId/mail-import/:configId/import-now` | Run an import immediately |
| GET | `/vaults/:vaultId/mail-import/:configId/folders/messages` · `/folders/message` · `/folders/message/attachment` | Mail view: list messages of a folder · read one message · fetch an attachment (read-only, nothing is marked read) |
| POST | `/vaults/:vaultId/mail-import/:configId/import` | Import the selected mails of one folder from the mail view |
| GET/PUT | `/vaults/:vaultId/mail-oauth/providers[/:provider]` | Per-vault OAuth app (client ID/secret) for Google/Microsoft sign-in (PUT: owner; the secret is never returned) |
| POST | `/vaults/:vaultId/mail-oauth/start` · `/mail-oauth/complete` | Start the provider sign-in for a mail account · finish it from the callback page |

### Calendar (feature `calendar`; every route is owner-only)

| Method | Path | Description |
|--------|------|-------------|
| GET/PUT | `/vaults/:vaultId/calendar-oauth/providers[/:provider]` | Per-vault Google OAuth app (PUT: owner; the secret is never returned) |
| POST | `/vaults/:vaultId/calendar-oauth/start` · `/calendar-oauth/complete` | Start the Google sign-in · finish it from the callback page |
| GET/DELETE | `/vaults/:vaultId/calendar/accounts[/:accountId]` | List connected accounts · disconnect one |
| GET | `/vaults/:vaultId/calendar/calendars` · `/vaults/:vaultId/calendar/events` | Calendars of all connected accounts · events in a time window |

### Activity, Dictation & Releases

| Method | Path | Description |
|--------|------|-------------|
| GET | `/vaults/:vaultId/activity` | Activity timeline of the vault (`activity-timeline` toggle) |
| POST | `/vaults/:vaultId/transcribe` | Transcribe recorded audio via the configured Whisper backend (`voice-transcription` toggle) |
| GET | `/releases` | Slatebase's own release list for the update hint and release notes (fetched server-side) |

### Timeline (feature `timeline`)

| Method | Path | Description |
|--------|------|-------------|
| GET/PUT | `/vaults/:vaultId/timeline/config` | Settings: target folder, place-name service, route files (PUT: owner) |
| PUT/DELETE | `/vaults/:vaultId/timeline/google-key` | Check and store / remove the Google Places key (owner; never returned) |
| POST | `/vaults/:vaultId/timeline/import` | Upload `Timeline.json` (multipart `file`, max 50 MB); one markdown file per day, merged into existing ones |
| GET/POST | `/vaults/:vaultId/timeline/names` | Progress of / start naming places in the background |
| GET | `/vaults/:vaultId/timeline/days`, `/days/:date` | Days that exist / one day as rows with the version (`etag`) of its file |
| POST | `/vaults/:vaultId/timeline/days/:date/entries` | Add an entry by hand |
| PATCH/DELETE | `/vaults/:vaultId/timeline/days/:date/entries/:key` | Change the place or means of transport / delete an entry (409 if the file changed since `etag`) |
| GET | `/vaults/:vaultId/timeline/nearby` | Places near a point (asks the chosen service; write access) |

### Preferences

| Method | Path | Description |
|--------|------|-------------|
| GET/PUT | `/users/me/recent-files` | Recent files |
| GET/PUT | `/users/me/favorites` | Bookmarks |
| GET/PATCH | `/users/me/ui-settings` | Account-wide UI settings |
| GET/PATCH | `/users/me/vault-settings/:vaultId` | Per-vault UI settings |

### MCP

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST/GET/DELETE | `/mcp` | Bearer | MCP transport |
| GET | `/mcp/tokens` | Session | List tokens |
| POST | `/mcp/tokens` | Session+CSRF | Create token |
| DELETE | `/mcp/tokens/:tokenId` | Session+CSRF | Revoke token |
| DELETE | `/mcp/tokens/:tokenId/record` | Session+CSRF | Remove a revoked or expired token from the list |
| DELETE | `/mcp/tokens/invalid` | Session+CSRF | Remove all revoked and expired tokens of the user |
| POST | `/oauth/register` | Public | OAuth dynamic client registration (`mcp-oauth` toggle) |
| GET | `/oauth/authorize/request` | Session | Details of a pending authorization request (consent page) |
| POST | `/oauth/authorize/decision` | Session+CSRF | Approve or deny an authorization request |
| POST | `/oauth/token` | Public | Token endpoint (authorization code, refresh) |
| POST | `/oauth/revoke` | Public | Revoke a token |
| GET | `/oauth/grants` | Session | Connected apps |
| DELETE | `/oauth/grants/:grantId` | Session+CSRF | Disconnect an app |
| GET | `/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource` | Public | OAuth discovery metadata |

### Realtime & Version

| Method | Path | Description |
|--------|------|-------------|
| POST | `/auth/sse-ticket` | One-time ticket for the SSE stream (30s TTL) |
| GET | `/events` | SSE stream (chat, presence, vault changes, toasts) |
| GET | `/version` | Installed version (public, no auth) |
| GET | `/features` | Feature toggle states (session) |
| GET | `/.well-known/mcp.json` | MCP discovery (public) |
| POST | `/welcome-vault` | Create tutorial vault on-demand |

</details>

## Contributing

Contributions are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) for development setup, architecture overview, code conventions, and how to submit changes.

## License

This project is licensed under the [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0).

If you modify Slatebase and make it available over a network, you must publish the source code of your modified version. See [LICENSE](LICENSE) for the full text.
