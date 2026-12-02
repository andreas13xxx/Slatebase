---
tags: [advanced]
---

# MCP Context Server

> [!warning] Experimental Feature
> The MCP Context Server is experimental. It must be enabled by an admin via Feature Toggles.

The Model Context Protocol (MCP) allows AI assistants to read from and write to your Slatebase vaults — turning your knowledge base into context for AI conversations.

---

## What is MCP?

MCP is a standard protocol that lets AI clients (like Claude, Cursor, etc.) interact with external data sources. Slatebase implements an MCP server that exposes your vault content as resources and tools.

---

## Available Tools

When an AI client connects to Slatebase's MCP server, it can:

| Tool | Description |
|------|-------------|
| `list_vaults` | List all vaults the token has access to |
| `get_vault_structure` | Get the file tree of a vault |
| `search_vault` | Full-text search within a vault |
| `query_base` | Evaluate a Bases (`.base`) file: filters, formulas, sort and limit of one view → rows as JSON (see [[Features/Bases]]) |
| `read_file` | Read the content of a file (text, or binary files such as images and PDFs, base64-encoded) |
| `write_file` | Create or update a file (text, or base64-encoded binary content) |
| `create_directory` | Create a folder |
| `delete_file` | Delete a file |
| `move_file` | Move or rename a file |
| `rename_file` | Rename a file |

---

## Creating an API Token

1. Go to **Settings → MCP Tokens** (or via Command Palette)
2. Click **Create Token**
3. Enter a descriptive name (e.g., "Claude Desktop")
4. Copy the token — **it's only shown once!**
5. The token appears in your token list

### Token Limits

- Maximum 10 tokens per user
- Rate limit: 60 requests per minute per token
- Tokens can be revoked at any time

---

## Connecting with OAuth (no token)

Clients such as Claude can connect without a copied token. You give them the server address, a browser tab opens, you approve.

**One-time setup by the admin:** under **Admin → Server configuration → Sign-in and recovery**, set **Public address for MCP OAuth**. This is the HTTPS address the server is reachable at from the internet. It must be in the allowed origins. Without it OAuth stays off. The `mcp-oauth` feature is on by default.

**Connecting:**
1. In Claude, add a custom connector: `https://<your-server>/api/v1/mcp`
2. Claude opens the Slatebase consent page.
3. Sign in (password or passkey).
4. Choose the rights: **Read** is always on, **Write** is off and only offered when the app asks for it.

The rights apply to you: the app only sees your vaults. A read-only vault stays read-only.

**Managing:** **MCP Tokens → Connected apps** lists every app with its rights and last use. **Disconnect** ends access immediately.

**Lifetimes:** access 1 hour, renewal 30 days. After 30 days unused, you approve again.

> [!note] Server on a home network
> Claude on the web only reaches servers with a public HTTPS address. On a plain LAN, use an API token.

Manual tokens keep working as before.

---

## Configuring AI Clients

### General Configuration

AI clients need:
- **Server URL:** `https://your-slatebase.com/api/v1/mcp`
- **Transport:** Streamable HTTP
- **Authentication:** Bearer token (your API token)

### Discovery Endpoint

Slatebase provides a discovery endpoint at:
```
https://your-slatebase.com/.well-known/mcp.json
```

Some AI clients can auto-configure from this URL.

---

## Security Considerations

> [!danger] Token Security
> - Tokens grant access to your vaults — treat them like passwords
> - Revoke tokens you no longer use
> - Write access lets the AI modify your files
> - Use separate tokens for different AI clients

---

## Use Cases

- **Research assistant** — AI reads your notes for context when answering questions
- **Writing helper** — AI accesses your style guides and templates
- **Knowledge synthesis** — AI connects information across your vault
- **Automated organization** — AI helps tag, categorize, or restructure notes

---

> [!tip] Start Read-Only
> When first connecting an AI client, consider creating a read-only token (by configuring access appropriately). Once you trust the integration, enable write access.

> [!todo] Exercise
> 1. Go to Settings → MCP Tokens
> 2. Create a test token
> 3. Note the server URL from the settings
> 4. (Optional) Configure your AI client with the token
> 5. Revoke the test token when done

---

## Related Features

- [[Features/Settings]] — Token management in settings
- [[Features/Search and Replace]] — Search via MCP
- [[Features/Vault Management]] — Vault access control
