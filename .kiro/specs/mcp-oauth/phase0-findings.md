# OAuth für den MCP-Server — Befunde Phase 0

Stand 2026-11-29. Quellen: Code im Repo, MCP-Spezifikation (Autorisierung), Claude-Doku „Connectors → Authentication“.

## Protokoll (Spezifikation und Claude)

| Punkt | Befund | Folge für die Spec |
|---|---|---|
| Protected Resource Metadata | Pflicht für MCP-Server (RFC 9728). Das `401` muss `WWW-Authenticate: Bearer resource_metadata="…"` tragen. Auf einem `200` wertet Claude den Header **nicht** aus | Req 1.3 bleibt. Der 401 darf nie als 200 mit Fehlertext kommen |
| Fallback-Pfade | Ohne Zeiger probt Claude `/.well-known/oauth-protected-resource/<mcp-pfad>`, dann `/.well-known/oauth-protected-resource` | Beide Pfade bedienen (mit und ohne Pfad-Suffix) |
| Autorisierungsserver | Claude nutzt nur den **ersten** Eintrag in `authorization_servers`. Metadaten per RFC 8414 oder OIDC-Discovery | Genau ein Eintrag. Zusätzlich `/.well-known/openid-configuration` mit denselben Feldern anbieten ist optional |
| PKCE | Claude sendet immer `S256` | Wie geplant |
| `resource`-Parameter | In der Claude-Doku **nicht erwähnt**. Ein Client darf ihn also weglassen | **Änderung:** `resource` ist optional. Fehlt er, gilt die MCP-URL. Ist er da, muss er passen (Req 3.3) |
| Token-Route | Muss `application/x-www-form-urlencoded` annehmen. `/register` nimmt JSON. Zeitlimit 10 s, 30 s beim Erneuern | Zwei Body-Parser. `415` vermeiden |
| Erneuern | Claude erneuert bei `401` und bis zu 5 Minuten vor Ablauf. Bei ungültigem Refresh-Token muss `invalid_grant` kommen. Rotation wird für öffentliche Clients **empfohlen**, das neue Token kommt in derselben Antwort | Design stimmt. Fehlercode `invalid_grant` festschreiben |
| `offline_access` | Claude hängt es an den Scope, wenn es in `scopes_supported` steht | `scopes_supported: ["mcp:read","mcp:write","offline_access"]`. Refresh-Token gibt es immer, `offline_access` wird nur akzeptiert |
| Scope-Wahl | Claude fragt den `scope` aus dem `WWW-Authenticate` an, sonst alle `scopes_supported` | Challenge mit `scope="mcp:read mcp:write"`. Der Nutzer kann bei der Zustimmung enger wählen; die Antwort nennt den gewährten Scope |
| Redirect-URIs | claude.ai: `https://claude.ai/api/mcp/auth_callback` (kann auf `claude.com` wechseln). Claude Code: Loopback, Port wechselt, Pfad `/callback` | Regeln aus Req 2.2 reichen. Loopback-Port-Lockerung ist nötig, nicht optional |
| Client-Anlage | DCR legt bei **jeder neuen Verbindung** einen neuen Client an. Claude Code nutzt zusätzlich CIMD (Client-ID als URL) | **Änderung:** Gleiche `client_name` + gleiche `redirect_uris` liefern den vorhandenen Client zurück, statt neu anzulegen. CIMD ist Nicht-Ziel v1 |
| `client_credentials` | Von Claude nicht unterstützt | Passt zu den Nicht-Zielen |

Offene Frage 1 ist damit beantwortet: **Rotation ist vorgesehen und erwünscht.** Es gibt aber Fehlerberichte der Nutzer (nicht bestätigt), dass claude.ai-Web Tokens manchmal nicht erneuert. Das lässt sich nur mit einem echten Test klären (Phase 6.3). Gegenmaßnahme in der Spec: Access-Token-Laufzeit großzügig lassen (1 h bleibt), Refresh 30 Tage.

## Code im Repo

1. **`currentUserId` ist ein Modul-weiter Wert** (`backend/src/index.ts`, ~Z. 359 und 431). `onAuthenticated` überschreibt ihn bei jeder Anfrage, und `getUserId: () => currentUserId` liest ihn in den Werkzeugen. Bei zwei gleichzeitigen Aufrufen verschiedener Nutzer kann ein Aufruf mit der falschen `userId` laufen. Das ist ein **bestehender Fehler**, kein Teil dieser Spec. Für OAuth wäre ein Scope im selben Muster ebenso unsicher.
   **Folge:** Phase 4 baut den Kontext pro Sitzung (`createServer(ctx)`, `getUserId`/`scope` aus dem Kontext der Sitzung), und behebt damit den Fehler mit. `McpServerFactory.createServer()` hat heute keinen Parameter.
2. **Auth-Bypass:** `isPublicAuthPath` kennt nur feste Pfade unter `/api/v1/auth/`. Die neuen öffentlichen Routen (`register`, `token`, `revoke`) brauchen eigene Einträge, auch bei CSRF.
3. **Pfade:** Alle OAuth-API-Routen gehören unter `/api/v1/oauth/*`. nginx leitet `/api/` schon weiter, eine neue `location /oauth/` entfällt. Nur die `.well-known`-Pfade liegen an der Wurzel; `location /.well-known/` existiert schon.
4. **`authorization_endpoint` ist direkt die SPA-Seite** `<issuer>/connect`. Ein Backend-Redirect ist unnötig, die Frage „SPA oder Backend bei `/oauth/authorize`“ entfällt.
5. **CORS:** Die Origin-Callback in `index.ts` lässt nur `/.well-known/mcp.json` offen durch. Die beiden neuen Metadaten-Pfade müssen dazu.
6. **Rate-Limit:** Die MCP-Pfade stehen in `EXEMPT_PATTERNS` (`session-write-rate-limit.ts`). `/api/v1/oauth/register|token|revoke` kommen dort hinein; `decision` kommt in `EXPENSIVE_ROUTE_RULES`.
7. **Issuer-Einstellung:** `mailBaseUrl` wird gegen `allowedOrigins` geprüft (`normalizeOrigin`, `resolveMailBaseUrl`). `oauthIssuerUrl` nutzt dieselbe Prüfung und liegt in `account/settings-store.ts`.
8. **Feature-Toggle-Hook:** Der Dienst meldet Änderungen an Listener (`setEnabled` mit Listener-Benachrichtigung). Der genaue Methodenname steht nicht in `types.ts`. Er wird in Phase 4.3a bestimmt.
9. **Token-Prüfung:** `McpTokenService.validateToken` hasht und sucht im Index. Der Präfix `slo_` lenkt sauber auf den OAuth-Speicher. Manuelle Tokens (128 Hex) können nie mit `slo_` beginnen.

## Änderungen an der Spec (gleich eingearbeitet)

- Req 3.3: `resource` optional.
- Req 2.x: gleicher Client bei gleichem Namen und gleichen Redirect-URIs.
- Req 1.x: zusätzlicher Metadaten-Pfad mit MCP-Pfad-Suffix; `WWW-Authenticate` mit `scope`.
- Req 4.x: `invalid_grant`, Form-Body am Token-Endpunkt.
- Design: Pfade unter `/api/v1/oauth/*`, `authorization_endpoint = <issuer>/connect`, Sitzungskontext statt `currentUserId`.
