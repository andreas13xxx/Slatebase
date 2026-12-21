# Slatebase — MCP (Model Context Protocol) Integration

Slatebase includes a built-in [MCP](https://modelcontextprotocol.io/) server that allows AI assistants like Claude, Cursor, or Continue to access your vault contents as context — both reading and writing.

## How it works

1. **Connect with OAuth** (claude.ai and other clients that support it — no token to copy) or **create an API token** via the Slatebase web UI (Profile → MCP Tokens) or the API
2. **Configure your MCP client** to connect to your Slatebase instance
3. **AI assistants can now** list vaults, read files, search content, browse structures, and create/edit/delete/move files

## Setup

### 1. Create an API Token

**Via the Web UI:** Go to Profile → MCP Tokens → Create Token.

**Via the API:**

```bash
curl -X POST http://localhost:3000/api/v1/mcp/tokens \
  -H "Content-Type: application/json" \
  -H "X-CSRF-Token: <your-csrf-token>" \
  -H "Cookie: session=<your-session-token>" \
  -d '{"name": "Claude Desktop", "expiryDays": 90}'
```

Response:
```json
{ "token": "abc123...def456", "tokenId": "...", "expiresAt": "..." }
```

> ⚠️ Save the token immediately — it's shown only once!

### 2. Configure your MCP Client

**Claude Desktop** (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "slatebase": {
      "url": "http://localhost:3000/api/v1/mcp",
      "headers": {
        "Authorization": "Bearer <your-api-token>"
      }
    }
  }
}
```

**Cursor / Continue** (or any MCP-compatible client):

Use the Streamable HTTP transport with `http://your-server:3000/api/v1/mcp` and a Bearer token in the Authorization header.

**Auto-discovery:** Clients that support MCP discovery can use:
```
GET http://your-server:3000/.well-known/mcp.json
```
It answers `{ "endpoint": "/api/v1/mcp", "authentication": { "type": "bearer", "token_url": "/api/v1/mcp/tokens" }, "capabilities": ["resources", "tools"] }` (404 while MCP is off).

### Connect with OAuth (claude.ai and other remote MCP clients)

Clients that speak the MCP authorization flow connect without a copied token: you give them the server address, a browser tab opens, you approve, done.

**One-time setup by the admin** (admin account settings, section *MCP OAuth*): set **Public address for MCP OAuth** to the HTTPS address the server is reachable at from the internet (it must be in the list of allowed origins; plain HTTP is accepted on localhost only). The address is never derived from a request. Without a valid address, or with the `mcp` or `mcp-oauth` feature off, OAuth stays off (all OAuth endpoints and the `.well-known/oauth-*` documents answer 404) and nothing changes for existing tokens. The server must be reachable by the client — a purely local network address will not work for claude.ai.

**Connecting:** add a custom connector in Claude with the address `https://<your-server>/api/v1/mcp`. Claude registers itself, opens the Slatebase consent page, you sign in (password or passkey) and choose the rights:

- **Read** (always): list vaults, read, search, query bases
- **Write** (off by default, only offered when the app asked for it): write, create folders, move, rename, delete

The right applies to *you*: the app sees the vaults you can access, never more. A read-only vault share stays read-only even with the write right.

**Managing connections:** Profile → MCP Tokens → *Connected apps* lists every app with its rights and last use; *Disconnect* ends the access immediately. The app's name is its own claim and not verified, so the consent page also shows the address it redirects to.

**Lifetimes:** access token 1 hour, refresh token 30 days (rotated on every use). Claude renews silently. A connection that is not used for 30 days has to be approved again.

**Limits:** a user can hold at most 20 connected apps; the server keeps at most 200 registered clients (clients that were never approved are cleaned up after 7 days); a client registers with 1–5 redirect URIs. Scopes are `mcp:read` and `mcp:write`; `offline_access` is accepted and adds no right.

**What switches connections off:** disconnecting the app, switching the `mcp-oauth` feature off, changing or clearing the public address, deleting or suspending the user. Approving the same app again replaces its earlier connection.

Manual API tokens keep working exactly as before.

## Available Tools

| Tool | Access | Description |
|------|--------|-------------|
| `list_vaults` | Read | List all vaults you have access to (with name, permission, file count) |
| `get_vault_structure` | Read | Get the directory tree of a vault as JSON |
| `search_vault` | Read | Case-insensitive text search across the files of a vault (`query` 1–500 characters, `maxResults` 1–100, default 20) → `path`, `name`, `snippet` per hit |
| `query_base` | Read | Evaluate a Bases (`.base`) file server-side: filters, formulas, sort and limit of one view → rows as JSON (`view`, `limit`, `thisPath` optional) |
| `list_error_reports` | Read (admin only) | Error fingerprints collected from browsers and the server's own log (feature `error-reporting`): count, first/last seen, versions, one sample; most frequent first (`days`, `sinceVersion`, `includeResolved`, `limit` optional) |
| `get_error_report` | Read (admin only) | Up to 5 stored lines with stack traces for one fingerprint (`fingerprint`; `days`, `limit` optional) |
| `read_file` | Read | Read the content of a specific file — text, or binary base64-encoded (see below) |
| `write_file` | Write | Create or overwrite a file — UTF-8 text, or binary passed base64-encoded (supports ETag conflict detection) |
| `create_directory` | Write | Create a directory (with intermediate directories) |
| `delete_file` | Write | Delete a file or folder (with its contents) — moved to the vault's trash when trash retention is on (`retentionDays > 0`, same as the web UI and REST API), deleted permanently only when it is `0` |
| `move_file` | Write | Move a file or folder to a new location (rewrites wikilinks elsewhere in the vault that pointed at the old path — see below) |
| `rename_file` | Write | Rename a file or folder, stays in same directory (rewrites wikilinks elsewhere in the vault that pointed at the old path — see below) |

**Link migration on move/rename:** `move_file` and `rename_file` rewrite every wikilink in *other* files that pointed at the old path — including bare-name links (`[[Note]]`) to a file in a subfolder, and every descendant file when a whole folder is moved — the same behavior as moving/renaming through the web UI or REST API. This runs synchronously before the tool call returns. If rewriting fails for some of the affected files, the move/rename itself still succeeds and the result includes an additional `linkMigrationWarnings` field: `[{ "path": "...", "reason": "..." }, ...]`.

**Realtime push:** Every write tool (`write_file`, `create_directory`, `delete_file`, `move_file`, `rename_file`) publishes a `vault:change` event on success, same as the web UI and REST API. All open sessions with access to the vault are notified — including the calling user's own browser tabs, since an MCP write bypasses them entirely and has no local state to already reflect the change.

## Binary files

Images, PDFs, audio and any other non-text file are supported — they travel base64-encoded. A file counts as binary when it contains a NUL byte in its first 8 KB, the same heuristic the rest of Slatebase uses.

**Reading** (`read_file`): the returned content block depends on the file's media type (derived from its extension):

| File | Content block |
|------|---------------|
| Text (`.md`, `.txt`, …) | `{ "type": "text", "text": "…" }` — unchanged |
| Images (`.png`, `.jpg`, `.webp`, …) | `{ "type": "image", "data": "<base64>", "mimeType": "image/png" }` |
| Audio (`.mp3`, `.wav`, `.ogg`) | `{ "type": "audio", "data": "<base64>", "mimeType": "audio/mpeg" }` |
| Everything else (`.pdf`, `.zip`, …) | `{ "type": "resource", "resource": { "uri": "vault://<vaultId>/<path>", "blob": "<base64>", "mimeType": "application/pdf" } }` |

Pass `encoding: "base64"` to force the base64 form for any file, including text ones (useful to get the exact bytes rather than a UTF-8 decode).

**Writing** (`write_file`): pass `encoding: "base64"` and put the base64 payload in `content`; it is decoded into raw bytes before the file is written. Malformed base64 is rejected with `-32602` rather than written as a corrupt file. Without the parameter, `content` is written as UTF-8 text exactly as before.

`search_vault` skips binary files — full-text search only covers text. It also leaves out files the vault lists under "Excluded files" (`userIgnoreFilters` in `.obsidian/app.json`), like the search in the app, and they do not count towards the 1000 files. It looks at the first 1000 files of the tree (alphabetical), skips files over 10 MB and gives up after 30 seconds. The size limit (`mcp.maxFileSize`, 16 MB by default) applies to both reads and writes and is measured on the raw bytes, before base64 inflates the payload by ~⅓. It equals the default of the server-wide `maxFileSize` (16 MB), which guards files read or written through the file API and loaded into the editor. Both can be set separately.

**Bases** (`query_base`): evaluates a `.base` file server-side with the same expression engine the web UI uses. Arguments: `vaultId`, `path` (must end in `.base`), optional `view` (name; defaults to the first view), `limit` (default 100, max 1000, applied on top of the view's own `limit`) and `thisPath` (vault-relative path of a note that serves as `this` in the base's filters and formulas, as if the base were embedded in that note; max 4096 characters, no `..`, no leading `/` or backslash — otherwise `Invalid thisPath`). With `thisPath` the result also echoes `thisPath` and `thisUsed` (false when the base never mentions `this`), plus `thisFound` (false when the note is not in the index, then `this` is empty) when `this` is used; without `thisPath`, `this` is empty. The result lists `columns`, one row per matching note (`path` + `cells`), `total` (rows the view shows, i.e. after the view's own `limit`), `matches` (before that limit), `returned` and `truncated` (true when the call's `limit` cut further rows or the candidate cap below was hit). Formula cells come back as text (`#ERR: …` when a formula fails); other cells are resolved like in the web UI (`file.path`/`file.folder`/…, the `note.` prefix, numbers and booleans as JSON numbers and booleans, a property that is a list in the vault stays a list even with one value). The list keys include those the property-type registry declares, as in the REST route. The view's `summaries` are computed over all matching rows (not only the returned page) and come back as `summaries: { <column>: { summary, value } }` when the view defines any. Known limits: the link index supplies at most 5000 candidate notes; a conservative prefilter (property equality, `file.hasProperty`, a bare property as condition, `file.hasTag`, `file.inFolder`) narrows the candidates before that cut and the full filter runs after it. When the cut is still hit, the result carries `candidateCapHit: true` and `truncated: true`, so matches beyond it are never silently lost. A sort by a formula column is applied before the view's `limit`, like in the web UI. A filter that cannot be evaluated is listed in `filterErrors` (filter text and reason), a failing summary carries `error`. `query_base` refuses while the `bases` feature toggle is off. Regex literals (`/re/.matches(x)`, `replace`, `split`) run on RE2 here, not on the browser's JavaScript engine: matching time is linear, but lookahead, lookbehind and backreferences are not supported — a filter using one (directly or through a formula) makes the call fail with an error naming the pattern, a formula column using one shows `#ERR: …`. The web UI accepts those patterns. Results match the web UI for common patterns; edge cases differ (Unicode `\s`, case folding, astral characters without the `u` flag). Date text from `relative()` and `format()` (month and day names) is English here; the web UI uses the user's language, as Obsidian does with its app language. The tool is only registered when the link index is available.

## Available Resources

`resources/list` lists the vaults the token's user can access; `resources/read` checks read access per vault, like the tools. The user comes from the session, the same as for the tools.

| URI Pattern | Description |
|-------------|-------------|
| `vault://<vaultId>/` | Directory tree as JSON |
| `vault://<vaultId>/<path>` | File content — text files as `text` (`text/markdown` for `.md`, `text/plain` for others), binary files as a base64 `blob` with their real media type (`image/png`, `application/pdf`, …) |

## Token Management

- Each user can have up to **10 active tokens**
- Tokens expire after the chosen period: 7–365 days. The API requires `expiryDays` (no server-side default); the web UI pre-fills 90
- Tokens can be revoked immediately via the web UI or API; revoked and expired tokens can be removed from the list one by one ("Remove") or all at once ("Remove revoked")
- Token usage is logged (last used timestamp visible in token list)
- Tokens are automatically invalidated when a user is deleted or suspended

## Configuration

| Variable | Default | Description |
|----------|---------|-------------|
| `SLATEBASE_FEATURE_MCP` | `true` | Enable/disable the MCP server (overrides the `mcp` feature toggle) |
| `SLATEBASE_MCP_MAX_FILE_SIZE` | `16777216` | Max file size for MCP reads and writes (16 MB) — overrides `mcp.maxFileSize` in the config file |
| `SLATEBASE_MCP_RATE_LIMIT` | `60` | Max requests per minute per token — overrides `mcp.rateLimit` (an OAuth connection counts as one token). Every message of a JSON-RPC batch counts as one request, so a batch of 5 messages uses 5 |
| `SLATEBASE_FEATURE_MCP_OAUTH` | `true` | Enable/disable OAuth for MCP (`mcp-oauth` toggle, hot). Needs the public address set by the admin |

Both limits can also be set in the config file without environment variables:

```json
{
  "mcp": {
    "maxFileSize": 16777216,
    "rateLimit": 60
  }
}
```

### Transport limits

- **Request body:** at most `ceil(maxFileSize × 4/3) + 1 MB` (≈ 22.3 MB with the 16 MB default), so a base64-encoded `write_file` of a file at the size limit still fits. A larger body is refused with HTTP 413 (`PAYLOAD_TOO_LARGE`) before it is parsed; the check uses `Content-Length` first and also counts while reading, so chunked uploads are cut off too. Text with very many JSON escapes (`\n`, `\uXXXX`) can exceed the 4/3 estimate and hit 413 a bit below `maxFileSize`.
- **Sessions:** at most 10 open sessions per token (an OAuth connection counts as one token). A new session beyond that closes the least recently used session of the same token; sessions of other tokens are never touched.
- **Idle timeout:** a session without any request for 30 minutes is closed (checked once a minute). An open SSE stream (`GET /mcp`) does not count as activity, so a stream on an otherwise idle session ends after 30 minutes as well. Sessions of a revoked or expired token, or of an OAuth connection while OAuth is off or has no valid public address, are closed by the same check.
- **Unknown session:** a request with an `mcp-session-id` the server does not know (closed, timed out, or lost in a server restart) gets HTTP 404 (`Session not found`). Per the MCP spec the client must then start a new session with `initialize`. A client that does not do this stops working after 30 minutes without a request or after a server restart.

MCP is controlled by the `mcp` feature toggle, a `cold` toggle (requires a server restart to take effect). Set `SLATEBASE_FEATURE_MCP=false` to completely disable the MCP server (no routes registered, `.well-known/mcp.json` returns 404).

## Security

- Tokens are stored as **SHA-256 hashes** — the raw value is never persisted
- Each token is scoped to the creating user's vault permissions (read-only shares = read-only MCP access)
- **Rate limiting** per token (HTTP 429 with `Retry-After` header); every message of a JSON-RPC batch counts as one request
- **Request size, session count and idle time are capped** — see [Transport limits](#transport-limits)
- **Error texts carry no server paths:** a failed filesystem step is reported as `Storage error: <action> (<code>)`, e.g. `(EISDIR)`; the full message with the absolute path goes to the server log only (same for the REST API)
- **Audit trail:** token management (create, revoke, remove) and OAuth events are written to the audit log. Individual tool calls and failed token authentications are not audited — they appear only in the server log (Pino)
- Path traversal protection on all file operations
- Write tools check `checkWriteAccess()` — read-only shares cannot write via MCP
- OAuth connections: authorization code with **PKCE (S256, mandatory)**, exact redirect-URI matching (`https`, or `http` on loopback only), single-use codes (60 s), access and refresh tokens stored only as SHA-256 hashes, refresh-token rotation with replay detection (a rotated-out token presented again within 10 seconds counts as a client retry and is answered `invalid_grant`; later it ends the connection), `mcp:write` enforced in addition to the vault permission
- **OAuth rate limits** (per client IP): registration 10 per hour, token endpoint 300 per minute, revocation 60 per minute. Creating API tokens: 10 per 15 minutes per user (HTTP 429)

## API Endpoints

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST/GET/DELETE | `/api/v1/mcp` | Bearer Token | MCP Streamable HTTP transport |
| GET | `/api/v1/mcp/tokens` | Session | List user's API tokens |
| POST | `/api/v1/mcp/tokens` | Session + CSRF | Create new API token |
| DELETE | `/api/v1/mcp/tokens/:tokenId` | Session + CSRF | Revoke a token |
| DELETE | `/api/v1/mcp/tokens/:tokenId/record` | Session + CSRF | Delete one revoked or expired token (400 if still active) |
| DELETE | `/api/v1/mcp/tokens/invalid` | Session + CSRF | Delete all revoked and expired tokens of the user (`{ removed }`) |
| GET | `/.well-known/mcp.json` | None | MCP discovery metadata |
| GET | `/.well-known/oauth-protected-resource` (also `…/oauth-protected-resource/api/v1/mcp`) | None | OAuth resource metadata (RFC 9728); 404 while OAuth is unavailable |
| GET | `/.well-known/oauth-authorization-server` | None | OAuth server metadata (RFC 8414); public clients only (`token_endpoint_auth_methods_supported: none`), grants `authorization_code` and `refresh_token`, PKCE `S256`; the authorization endpoint is the consent page `<public address>/connect` |
| POST | `/api/v1/oauth/register` | None (rate-limited) | Dynamic client registration (RFC 7591, JSON) |
| POST | `/api/v1/oauth/token` | None (PKCE / refresh token) | Token endpoint (form-encoded) |
| POST | `/api/v1/oauth/revoke` | None | Token revocation (RFC 7009) |
| GET | `/api/v1/oauth/authorize/request` | Session | Validate a request for the consent page |
| POST | `/api/v1/oauth/authorize/decision` | Session + CSRF | Approve or deny |
| GET / DELETE | `/api/v1/oauth/grants[/:grantId]` | Session (+ CSRF) | List / disconnect connected apps |
