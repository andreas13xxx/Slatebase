# OAuth für den MCP-Server — Design

## Ablauf

```
Claude                    Slatebase                         Nutzer (Browser)
  │ POST /api/v1/mcp (ohne Token)
  │──────────────────────────▶ 401 + WWW-Authenticate: resource_metadata=…
  │ GET /.well-known/oauth-protected-resource
  │ GET /.well-known/oauth-authorization-server
  │ POST /api/v1/oauth/register ───▶ client_id
  │ Browser öffnen: <issuer>/connect?…&code_challenge=…
  │                                                    ──▶ Login (falls nötig) ──▶ Zustimmungsseite
  │                                                    ◀── POST Entscheidung (Sitzung + CSRF)
  │◀── Redirect redirect_uri?code=…&state=…
  │ POST /api/v1/oauth/token (code + code_verifier) ──▶ access + refresh
  │ POST /api/v1/mcp  Authorization: Bearer <access>
```

## Bausteine

```
backend/src/oauth/
├── types.ts              OAuthClient, OAuthGrant, AuthorizationRequest, Scope
├── errors.ts             OAuthError (code, description, status) nach RFC 6749
├── validation.ts         Zod: Registrierung, authorize-Query, token-Body, redirect-URI-Regeln
├── client-store.ts       KeyedJsonFileStore  data/mcp/oauth/clients/<clientId>.json
├── grant-store.ts        KeyedJsonFileStore  data/mcp/oauth/grants/<grantId>.json
│                         + Index im Speicher: tokenHash → grantId (Access und Refresh), beim Start aufgebaut
├── code-store.ts         im Speicher, TTL 60 s, einmalig (Muster: SseTicketStore)
├── pending-request.ts    zwischengespeicherte Authorize-Anfrage über den Login (serverseitig, ID im Frontend)
├── oauth-service.ts      registerClient, beginAuthorization, decide, exchangeCode, refresh, revoke, listGrants
└── oauth-service.test.ts
backend/src/api/
├── oauthMetadataRoutes.ts   beide .well-known-Routen (Hono, CORS offen)
├── oauthRoutes.ts           /oauth/register, /oauth/authorize (GET, POST), /oauth/token, /oauth/revoke
└── oauthGrantRoutes.ts      GET/DELETE /users/me/mcp-grants  (Sitzung)
```

Der MCP-Endpoint bleibt ein roher Node-Handler (siehe `mcpRoutes.ts`). Er bekommt nur zwei Änderungen: die
`WWW-Authenticate`-Antwort und die Token-Prüfung über einen kombinierten Validator.

## Datenmodell

```ts
interface OAuthClient {
  clientId: string            // 128 Bit, base64url
  name: string                // Selbstauskunft, max. 100
  redirectUris: string[]      // 1–5, exakter Vergleich
  createdAt: string
  lastGrantAt: string | null  // für das Aufräumen unbenutzter Clients
}

interface OAuthGrant {
  grantId: string             // UUID, bleibt über alle Erneuerungen gleich
  userId: string
  clientId: string
  scope: ('mcp:read' | 'mcp:write')[]
  createdAt: string
  lastUsedAt: string | null
  revokedAt: string | null
  accessHash: string          // SHA-256, aktuelles Access-Token
  accessExpiresAt: string
  refreshHash: string         // SHA-256, aktuelles Refresh-Token
  refreshExpiresAt: string
  previousRefreshHashes: string[]   // die letzten 3, für Wiederverwendungs-Erkennung
}
```

Access- und Refresh-Token haben den Präfix `slo_` bzw. `slr_`, danach 43 Zeichen base64url (256 Bit). Manuelle Tokens haben
128 Hex-Zeichen ohne Präfix. Der Präfix lenkt die Prüfung ohne Datei-Suche auf den richtigen Speicher.

## Token-Prüfung

```
Bearer-Wert ──▶ beginnt mit "slo_"? ──ja──▶ OAuthService.validateAccess(hash)
                       │                      → Grant gefunden, nicht widerrufen, nicht abgelaufen, Nutzer aktiv
                       └─nein──▶ McpTokenService.validateToken (unverändert)
```

Beide liefern `McpTokenContext`. Der Kontext wird um zwei Felder erweitert:

```ts
interface McpTokenContext {
  userId: string
  tokenId: string          // bei OAuth: grantId
  tokenName: string        // bei OAuth: Client-Name
  scope?: ('mcp:read' | 'mcp:write')[]   // nur bei OAuth gesetzt; fehlt = volle Rechte des Nutzers (manuelles Token)
}
```

**Stolperstein Sitzungsbindung:** `mcpRoutes.ts` vergleicht `session.tokenContext.tokenId !== tokenContext.tokenId`, und
der Rate-Limiter arbeitet mit `tokenId`. Würde man die Hash-ID des Access-Tokens nehmen, bekäme eine laufende MCP-Sitzung
nach jeder Erneuerung ein 403. Darum ist `tokenId` bei OAuth die **`grantId`**. An den beiden Stellen ändert sich nichts.

## Scope-Durchsetzung

`tool-handlers.ts` ruft bei fünf schreibenden Werkzeugen `checkWriteAccess(vaultId, userId)`. Davor kommt eine Prüfung
`requireScope(ctx, 'mcp:write')`. Das ist ein kleiner Helfer in `mcp/scope.ts`, der bei fehlendem Scope `ACCESS_DENIED` wirft
(`error-codes.ts`). Heute erreicht der Nutzer die Handler über `let currentUserId` in `backend/src/index.ts`, das `onAuthenticated` bei jeder
Anfrage überschreibt. Das ist bei gleichzeitigen Aufrufen verschiedener Nutzer unsicher (Befund Phase 0). Ein Scope im selben Muster
wäre es auch. Darum bekommt `McpServerFactory.createServer(ctx)` den `McpTokenContext` der Sitzung, und `getUserId`/`scope` lesen
daraus. Das behebt den bestehenden Fehler mit.

## Redirect-URI-Regeln

```ts
function isAllowedRedirectUri(raw: string): boolean
// new URL(raw) muss parsen; kein Fragment; keine Userinfo;
// https:  → erlaubt
// http:   → nur Host localhost, 127.0.0.1, [::1]
// andere Schemata → abgelehnt (auch private App-Schemata in v1)
```

Der Vergleich beim Authorize ist ein **exakter String-Vergleich** mit den registrierten Werten. Nur bei Loopback-Hosts
darf der Port abweichen (RFC 8252). Das ist die eine bewusste Lockerung und steht im Test.

## Zustimmungsseite

SPA-Route `/oauth/authorize`. Ablauf im Frontend:

1. Seite lädt, ruft `GET /api/v1/oauth/authorize/request?…` (Sitzung nötig). Der Server prüft die Anfrage und liefert
   Client-Name, Redirect-Host, geforderte Scopes oder einen Fehler.
2. Keine Sitzung → Login, die Anfrage-ID bleibt in `sessionStorage` (10 Minuten, einmalig), danach weiter.
3. Nutzer wählt „Lesen“ oder „Lesen und Schreiben“ und drückt „Erlauben“ oder „Ablehnen“.
4. `POST /api/v1/oauth/authorize/decision` liefert `{ redirectTo }`, das Frontend setzt `window.location`.

Der Server erzeugt die Weiterleitung selbst. Das Frontend baut nie eine Redirect-URL aus Nutzereingaben.

Der `authorization_endpoint` ist direkt die SPA-Seite `<issuer>/connect`. Es gibt keinen Backend-Redirect. Alle OAuth-API-Routen
liegen unter `/api/v1/oauth/*`, damit nginx (`location /api/`) nichts Neues braucht. Nur die `.well-known`-Pfade liegen an der Wurzel.

## Issuer und URLs

Neue Einstellung `oauthIssuerUrl` in den Konto-Einstellungen des Admins (neben `mailBaseUrl`, gleiche Validierung). Alle
URLs in den Metadaten entstehen daraus. Die MCP-`resource` ist `<issuer>/api/v1/mcp`. Hinter Proxy oder mit zwei Domains
gilt nur der konfigurierte Wert; eine zweite Domain braucht eine zweite Verbindung.

## Rate-Limits

| Route | Grenze |
|---|---|
| `POST /oauth/register` | 10 / Stunde / IP, 200 Clients gesamt |
| `GET /oauth/authorize/request` | Standard (Sitzung) |
| `POST /api/v1/oauth/authorize/decision` | `EXPENSIVE_ROUTE_RULES`, 30 / Stunde / Nutzer |
| `POST /oauth/token` | 60 / Minute / IP+Client, in der Ausnahmeliste |
| `POST /oauth/revoke` | 60 / Minute / IP |

Alle über `SlidingWindowRateLimiter`.

## Aufräumen

`CleanupJob` bekommt zwei Schritte: unbenutzte Clients nach 7 Tagen entfernen, widerrufene oder abgelaufene Freigaben
(Refresh abgelaufen) nach 30 Tagen entfernen. Pro Datei isoliert, wie bisher.

## Frontend

- `components/oauth/ConnectPage.tsx` (Zustimmung), `useFocusTrap` ist hier nicht nötig (Seite, kein Dialog)
- `McpTokensPage.tsx`: Abschnitt „Verbundene Apps“ in einer `SettingSection`, Widerruf mit `ConfirmModal`
- `apiClient`: `getOAuthRequest`, `decideOAuth`, `listMcpGrants`, `revokeMcpGrant` (`IApiClient` erweitern)
- i18n-Keys `oauth.*` in `de.ts` und `en.ts`
- axe-Test für `ConnectPage`

## Feature-Toggle und Verdrahtung

`featureRegistry.register({ name: 'mcp-oauth', … hot, default on })` in `backend/src/index.ts`. Die Routen nutzen
`createFeatureGuard('mcp-oauth')`, die Metadaten antworten bei „aus“ **oder ohne `oauthIssuerUrl`** mit 404. „Default an“
heißt also: auf einer frischen Installation passiert nichts, bis der Admin die Issuer-URL setzt. Die UI („Verbundene Apps“)
erscheint nur bei erfüllter Voraussetzung.

`onChange`-Listener des Feature-Toggle-Dienstes: bei `mcp-oauth` → aus ruft `OAuthService.revokeAll()`. Dasselbe beim
Ändern von `oauthIssuerUrl`. Beides schreibt einen Audit-Eintrag mit der Zahl der widerrufenen Freigaben. Verdrahtung im Composition Root. Der
`/.well-known/oauth-*`-Pfad braucht in `frontend/nginx.conf` die schon vorhandene `location /.well-known/`, und eine neue
`location /oauth/`. Die Origin-Callback in `backend/src/index.ts` lässt die Metadaten-Pfade wie `mcp.json` durch.

## Entschieden gegen

- **Eigene Token-Datei für OAuth-Tokens in `TokenStore`:** Die Erneuerung würde pro Stunde eine neue Token-Datei und einen
  Eintrag im Nutzerindex erzeugen. Eine Freigabe mit wechselnden Hashes ist einfacher.
- **JWT:** Widerruf wäre nur mit Sperrliste möglich. Opake Tokens passen zum Rest.
- **Client-Secret:** claude.ai und andere Endnutzer-Clients sind öffentliche Clients. Ein Secret böte keinen Schutz.
- **Vault-Auswahl:** Entschieden: der Scope gilt für den Nutzer, nicht pro Vault. Das passt zu den manuellen Tokens.
  Wer später eine Auswahl will, ergänzt `vaultIds?` am Freigabe-Datensatz, ohne den Ablauf zu ändern.

## Entschieden

- Feature standardmäßig an, aber ohne `oauthIssuerUrl` wirkungslos.
- Scope gilt für den Nutzer (alle seine Vaults).
- Abschalten des Features oder Ändern der Issuer-URL widerruft alle Freigaben.

## Offene Fragen

1. Tut claude.ai mit rotierenden Refresh-Tokens zuverlässig? Vor dem Bau gegen einen echten Client prüfen (Phase 0.2).

## Abweichungen bei der Umsetzung

- **Pfade der Verbundene-Apps-Liste:** `GET /api/v1/oauth/grants` und `DELETE /api/v1/oauth/grants/:grantId` (Teil von `oauthRoutes.ts`),
  nicht `/users/me/mcp-grants` in einer eigenen Datei. Die Antwort trägt `available`, damit die Seite den Abschnitt nur zeigt, solange OAuth
  nutzbar ist oder noch Freigaben bestehen.
- **Kein `pending-request.ts`:** Die Anfrage wartet im Frontend (`oauth/pendingConnect.ts`, `sessionStorage`, 10 Minuten) und wird beim
  Entscheiden vom Server komplett neu geprüft. Das braucht keinen Serverzustand.
- **`.well-known/mcp.json` unverändert:** Clients finden OAuth über `oauth-protected-resource`, nicht über `mcp.json`.
- **Gnadenfrist bei Refresh-Wiederverwendung:** Ein rotiertes Refresh-Token binnen 10 s liefert `invalid_grant`, widerruft aber nicht
  (Client-Wiederholung). Neues Feld `lastRotatedAt` an der Freigabe.
- **Antwort mit `iss` (RFC 9207):** Weiterleitungen tragen `iss`, die Metadaten melden `authorization_response_iss_parameter_supported`.
- **`onToggled`-Hook** an `createAdminFeatureRoutes` (der Feature-Toggle-Dienst hat keine Listener-API): `mcp-oauth` aus → `revokeAll()`.
- **`createServer(ctx)`** bindet Nutzer und Scope pro Sitzung und behebt nebenbei den prozessweiten `currentUserId`.
