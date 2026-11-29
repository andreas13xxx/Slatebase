# OAuth für den MCP-Server — Tasks

Jede Phase wird einzeln grün (tsc, `npm run lint`, `npm run build`, betroffene Tests) committet; Doku direkt nach der Phase.

## Phase 0 — Klärung

- [x] 0.1 (siehe `phase0-findings.md`) Aktuelle MCP-Spezifikation zur Autorisierung lesen (Metadaten, `resource`, Registrierung) und gegen dieses Design abgleichen
- [x] 0.2 Verhalten von claude.ai prüfen: welche Metadaten-Pfade, welche Redirect-URI, ob Refresh-Rotation klappt
- [x] 0.3 `tool-handlers.ts`: wie kommt der Nutzer in die Handler (`onAuthenticated`)? Pro Sitzung oder pro Aufruf?
- [x] 0.4 `auth/middleware.ts`: Bypass-Liste für `/api/v1/oauth/*` und `.well-known`, CSRF-Ausnahmen (nur `/oauth/token`, `/register`, `/revoke`)
- [x] 0.5 `account/origin.ts` und `mailBaseUrl`: Validierung für `oauthIssuerUrl` wiederverwenden
- [x] 0.6 `auth/session-write-rate-limit.ts`: `EXPENSIVE_ROUTE_RULES` und Ausnahmeliste ansehen

## Phase 1 — Metadaten und 401-Header

- [ ] 1.1 Toggle `mcp-oauth` (hot, Default an), Einstellung `oauthIssuerUrl` (Admin-UI neben `mailBaseUrl`); ohne URL 404 und keine UI
- [ ] 1.2 `oauthMetadataRoutes.ts`: beide `.well-known`-Routen, CORS offen, 404 bei „aus“
- [ ] 1.3 `mcpRoutes.ts`: `WWW-Authenticate` mit `resource_metadata` bei 401
- [ ] 1.4 `mcp.json` um Typ `oauth` ergänzen; CORS-Ausnahme für die neuen `.well-known`-Pfade; Pfad-Suffix-Route
- [ ] 1.5 Tests (Metadaten bei an/aus, Header, Issuer ohne Wert, kein Host-Header-Einfluss)

## Phase 2 — Clients und Zustimmung

- [ ] 2.1 `types`, `errors`, `validation` (inkl. `isAllowedRedirectUri`), `client-store`
- [ ] 2.2 `POST /api/v1/oauth/register` mit Rate-Limit, Client-Obergrenze, Audit
- [ ] 2.3 `code-store`, `pending-request`, `beginAuthorization`, `decide`
- [ ] 2.4 Routen `/api/v1/oauth/authorize/request` und `/decision`; SPA-Seite `/connect` ist der `authorization_endpoint`
- [ ] 2.5 Tests: Redirect-URI-Fälle (fremde, Fragment, `javascript:`, Loopback-Port), fehlendes PKCE, falsches `resource`,
      Fehlerseite statt Weiterleitung bei schlechter `client_id`, Code einmalig und 60 s
- [ ] 2.6 Doku DE/EN

## Phase 3 — Token

- [ ] 3.1 `grant-store` mit In-Memory-Index (Start-Aufbau), Hash statt Klartext
- [ ] 3.2 `exchangeCode` (PKCE-Prüfung, einmalig, Widerruf bei Doppeleinlösung)
- [ ] 3.3 `refresh` mit Rotation und Wiederverwendungs-Erkennung (`previousRefreshHashes`)
- [ ] 3.4 `POST /api/v1/oauth/token`, `POST /api/v1/oauth/revoke`, eigenes Limit, Eintrag in der Ausnahmeliste
- [ ] 3.5 Tests: falscher Verifier, falscher Client, abgelaufener Code, doppelte Einlösung, Refresh-Reuse, Revoke
      (Access und Refresh), `Cache-Control: no-store`, ENOENT gegen Lesefehler

## Phase 4 — MCP-Endpoint

- [ ] 4.1 Kombinierter Validator (Präfix `slo_`), `McpTokenContext.scope`, `tokenId = grantId`
- [ ] 4.2 `createServer(ctx)`: Kontext pro Sitzung statt `currentUserId` (behebt bestehenden Race); `requireScope` in den fünf schreibenden Werkzeugen, Kontext bis in die Handler durchreichen
- [ ] 4.3 Nutzer löschen/sperren → alle Freigaben des Nutzers widerrufen
- [ ] 4.3a Toggle aus oder `oauthIssuerUrl` geändert → `revokeAll()` per `onChange`, Audit mit Anzahl, Warnung in der Admin-UI
- [ ] 4.4 Tests: Lese-Scope blockt Schreiben, Sitzung überlebt Token-Erneuerung, Rate-Limit pro Freigabe,
      manuelles Token unverändert, widerrufene Freigabe → 401
- [ ] 4.5 Ende-zu-Ende-Test gegen einen echten MCP-Client (SDK) mit Browser-Schritt simuliert

## Phase 5 — Frontend

- [ ] 5.1 `IApiClient` erweitern, `ConnectPage` (Zustimmung, Login-Rückkehr über `sessionStorage`)
- [ ] 5.2 `McpTokensPage`: „Verbundene Apps“, Widerruf mit Bestätigung
- [ ] 5.3 i18n DE/EN, axe-Test, Lint auf `react-refresh/only-export-components` beachten (Helfer in `.ts`)
- [ ] 5.4 Doku DE/EN, `product.md`, `structure.md`, `lessons-learned.md`

## Phase 6 — Aufräumen und Härtung

- [ ] 6.1 `CleanupJob`: unbenutzte Clients (7 Tage), alte Freigaben (30 Tage)
- [ ] 6.2 `SECURITY-AUDIT.md` ergänzen (Redirect-Prüfung, offene Registrierung, Token-Rotation)
- [ ] 6.3 Echtes Verbinden mit claude.ai über eine öffentliche Test-Domain, danach Widerruf prüfen
