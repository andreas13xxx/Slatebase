# OAuth für den MCP-Server — Requirements

## Kontext

Der MCP-Endpoint (`/api/v1/mcp`) akzeptiert heute nur manuell angelegte Bearer-Tokens (`McpTokenService`, SHA-256-Hash,
max. 10 pro Nutzer). Ein Client wie claude.ai kann sich damit nicht selbst verbinden: Der Nutzer muss ein Token erzeugen und
von Hand einfügen. Das Remote-MCP-Protokoll sieht dafür **OAuth 2.1 mit PKCE** vor. Der Client entdeckt den Server über
Metadaten, registriert sich selbst, schickt den Nutzer zur Zustimmung in den Browser und holt sich danach ein Token.

Diese Spec macht Slatebase zum **OAuth-Autorisierungsserver für den eigenen MCP-Endpoint**. Das Ergebnis ist weiterhin ein
Token, das auf einen Nutzer zeigt. Alle bestehenden Zugriffsprüfungen (`checkReadAccess`, `checkWriteAccess`) bleiben.

Betrieb: ein Prozess, JSON-Dateien, kein SQL. Der Server muss für den Client per **HTTPS öffentlich erreichbar** sein.

## Entschieden

| Punkt | Entscheidung |
|---|---|
| Rolle | Slatebase ist Autorisierungs- **und** Resource-Server in einem. Kein externer IdP |
| Flow | Authorization Code mit **PKCE (S256, Pflicht)**. Keine anderen Grants (kein Implicit, kein Password, kein Client Credentials) |
| Client-Anlage | **Dynamic Client Registration** (RFC 7591), nur öffentliche Clients (`token_endpoint_auth_method: none`) |
| Anmeldung des Nutzers | Bestehende Slatebase-Sitzung (Passwort oder Passkey). OAuth ersetzt den Login nicht |
| Token | Kurzlebiges Access-Token (1 h) und rotierendes Refresh-Token (30 d), beide nur als Hash gespeichert |
| Rechte | Scope `mcp:read` und `mcp:write`. Der Nutzer wählt bei der Zustimmung |
| Bestehende Tokens | Manuelle Tokens bleiben unverändert gültig |
| Feature-Toggle | `mcp-oauth`, hot, **standardmäßig an**. Abhängig von `mcp`. Wirksam erst, wenn `oauthIssuerUrl` gesetzt ist (wie bei Passkeys: ohne Voraussetzung keine Routen, keine UI) |
| Reichweite | Der Scope gilt für den **Nutzer**, also für alle Vaults, auf die er Zugriff hat. Keine Vault-Auswahl |
| Abschalten | Wird `mcp-oauth` ausgeschaltet, werden **alle Freigaben widerrufen** |

## Nicht-Ziele

- OIDC-Login bei Slatebase (eigene Spec)
- Slatebase als Client für fremde OAuth-Dienste (Mail, GitHub)
- Vault-genaue Freigabe pro Grant (v1: Scope gilt für alle Vaults des Nutzers)
- Client-Authentifizierung mit Secret, JWT-Access-Tokens, Token Introspection, Device Flow
- Automatische Auswertung von `Host` oder `X-Forwarded-Host` für Issuer- oder Redirect-URLs

## Anforderungen

### 1. Entdeckung

1.1 `GET /.well-known/oauth-protected-resource` liefert (RFC 9728) `resource` (die MCP-URL) und `authorization_servers`.
1.2 `GET /.well-known/oauth-authorization-server` liefert (RFC 8414) `issuer`, `authorization_endpoint`, `token_endpoint`,
    `registration_endpoint`, `revocation_endpoint`, `response_types_supported: ["code"]`,
    `grant_types_supported: ["authorization_code","refresh_token"]`, `code_challenge_methods_supported: ["S256"]`,
    `token_endpoint_auth_methods_supported: ["none"]`, `scopes_supported: ["mcp:read","mcp:write","offline_access"]`.
    `authorization_servers` enthält genau einen Eintrag.
1.3 Eine MCP-Anfrage ohne oder mit ungültigem Token bekommt `401` (nie `200`) mit
    `WWW-Authenticate: Bearer resource_metadata="<URL der Protected-Resource-Metadaten>", scope="mcp:read mcp:write"`.
1.3a Die Protected-Resource-Metadaten sind auch unter `/.well-known/oauth-protected-resource/api/v1/mcp` erreichbar (Pfad-Suffix-Fallback von Claude).
1.4 Beide Metadaten-Routen sind öffentlich und CORS-offen (wie `.well-known/mcp.json`). Ist `mcp` oder `mcp-oauth` aus: 404.
1.5 `.well-known/mcp.json` nennt zusätzlich den Typ `oauth`.
1.6 Der Issuer kommt aus einer Admin-Einstellung (`oauthIssuerUrl`, HTTPS oder `localhost`), **nie** aus dem Request-Header.
    Ohne Wert ist OAuth nicht nutzbar, und die Admin-Seite zeigt einen Hinweis.

### 2. Client-Registrierung

2.1 `POST /api/v1/oauth/register` legt einen öffentlichen Client an. Pflicht: `redirect_uris` (1–5), `client_name` (max. 100 Zeichen).
2.2 Erlaubte Redirect-URIs: `https://…`, oder `http://localhost|127.0.0.1|[::1]:<port>/…`. Kein Fragment, kein `javascript:`,
    keine Platzhalter. Ablehnung mit `invalid_redirect_uri`.
2.3 Die Route ist ohne Anmeldung offen und deshalb streng begrenzt: Rate-Limit pro IP, höchstens 200 Clients insgesamt,
    ein Client ohne jede Freigabe wird nach 7 Tagen entfernt.
2.3a Registriert ein Client mit gleichem `client_name` und gleichen `redirect_uris` erneut (Claude tut das bei jeder neuen Verbindung), kommt der vorhandene Client zurück. Es entsteht kein neuer.
2.4 Der Client-Name ist **unbestätigte Selbstauskunft**. Die Zustimmungsseite sagt das und zeigt die Redirect-Domain mit an.

### 3. Zustimmung

3.1 `GET /oauth/authorize` prüft `client_id`, `redirect_uri` (genau gleich wie registriert), `response_type=code`,
    `code_challenge` mit `code_challenge_method=S256`, `scope`, `state`, `resource`.
3.2 Fehler bei `client_id` oder `redirect_uri` führen **nie** zu einer Weiterleitung, sondern zu einer Fehlerseite.
    Alle anderen Fehler gehen als Fehlerparameter an die Redirect-URI zurück.
3.3 `resource` ist optional (Claude sendet ihn nicht). Fehlt er, gilt die kanonische MCP-URL. Ist er gesetzt, muss er genau diese URL sein (RFC 8707), sonst `invalid_target`. Das Token gilt nur dafür.
3.4 Ist der Nutzer nicht angemeldet, geht er zur Login-Seite und danach zurück zur Zustimmung. Die Anfrage wird dafür kurz
    zwischengespeichert (wie `pendingDeepLink`, 10 Minuten, einmalig).
3.5 Die Zustimmungsseite zeigt Client-Name, Redirect-Domain, den angemeldeten Nutzer, die Rechte (Lesen / Lesen und Schreiben)
    und die Knöpfe „Erlauben“ und „Ablehnen“. Schreiben ist nie vorausgewählt.
3.6 Die Entscheidung ist ein `POST` mit Sitzung und CSRF-Token. Ein bloßes Aufrufen der URL erteilt nichts.
3.7 Der Code ist einmalig, 60 Sekunden gültig, 256 Bit, gebunden an Client, Redirect-URI, Nutzer, Scope und `code_challenge`.
    Er liegt nur im Speicher (wie `SseTicketStore`).
3.8 Die Seite ist gegen Clickjacking geschützt (`frame-ancestors 'none'` gilt bereits).

### 4. Token

4.1 `POST /api/v1/oauth/token` (Body `application/x-www-form-urlencoded`) mit `grant_type=authorization_code`: prüft Code, `redirect_uri`, `code_verifier` (S256) und `client_id`.
    Erfolg liefert `access_token`, `refresh_token`, `token_type: Bearer`, `expires_in`, `scope`.
4.2 Ein zweiter Einlöseversuch desselben Codes schlägt fehl **und** widerruft die daraus entstandene Freigabe.
4.3 `grant_type=refresh_token`: liefert ein neues Paar. Das alte Refresh-Token wird ungültig (Rotation).
4.4 Wird ein bereits benutztes Refresh-Token erneut vorgelegt, ist die ganze Freigabe widerrufen (Diebstahlerkennung).
4.5 Tokens sind 256 Bit zufällig, nur als SHA-256-Hash gespeichert, mit Präfix zur Unterscheidung von manuellen Tokens.
4.6 Ein ungültiges oder abgelaufenes Refresh-Token liefert `invalid_grant`. Antworten tragen `Cache-Control: no-store`. Fehler folgen RFC 6749 (`invalid_grant`, `invalid_client`, `invalid_request` …).
4.7 `POST /api/v1/oauth/revoke` (RFC 7009) widerruft ein Access- oder Refresh-Token und antwortet immer `200`.
4.8 Die Token-Route hat ein eigenes Rate-Limit pro IP und Client und steht in der Ausnahmeliste des zentralen Schreib-Limits.

### 5. Nutzung am MCP-Endpoint

5.1 Ein OAuth-Access-Token wird wie ein manuelles Token geprüft: Hash, nicht widerrufen, nicht abgelaufen, Nutzer aktiv.
5.2 Scope `mcp:read` erlaubt nur lesende Werkzeuge. Schreibende (`write_file`, `delete_file`, `move_file`, `rename_file`,
    `create_directory`) liefern den Fehlercode `ACCESS_DENIED`. Der Scope wirkt **zusätzlich** zu `checkWriteAccess`.
5.3 MCP-Sitzungen und Rate-Limit hängen an der **Freigabe-ID**, nicht an der Token-ID. Sonst bricht eine laufende Sitzung
    stündlich beim Erneuern des Access-Tokens ab (Sitzungsprüfung vergleicht `tokenId`).
5.4 Löschen oder Sperren des Nutzers widerruft alle Freigaben (wie `invalidateAllForUser` für manuelle Tokens).

### 6. Verwaltung

6.1 Die Seite „MCP-Tokens“ zeigt zusätzlich „Verbundene Apps“: Client-Name, Redirect-Domain, Scope, erteilt am, zuletzt benutzt.
6.2 Der Nutzer kann jede Freigabe widerrufen. Danach schlagen Access- und Refresh-Token sofort fehl.
6.3 Manuelle Tokens und Freigaben zählen getrennt. Das Limit von 10 gilt nur für manuelle Tokens; Freigaben sind auf
    20 pro Nutzer begrenzt.
6.4 Der Admin sieht und widerruft Freigaben nicht einzeln fremd. Schaltet er `mcp-oauth` aus, werden alle Freigaben
    widerrufen. Die Admin-Seite warnt davor und nennt die Anzahl. Wieder einschalten stellt nichts wieder her.
6.5 Die Einstellung `oauthIssuerUrl` zu ändern oder zu leeren widerruft ebenfalls alle Freigaben, weil `resource` und
    Issuer nicht mehr zu den Tokens passen.

### 7. Sicherheit und Audit

7.1 Audit-Einträge: `OAUTH_CLIENT_REGISTERED`, `OAUTH_GRANT_APPROVED`, `OAUTH_GRANT_DENIED`, `OAUTH_GRANT_REVOKED`,
    `OAUTH_REFRESH_REUSE_DETECTED`. Keine Tokens, Codes oder Verifier im Log.
7.2 Registrierung und Zustimmungs-`POST` stehen in `EXPENSIVE_ROUTE_RULES` (`auth/session-write-rate-limit.ts`).
7.3 Alle Datei-Writes laufen über `shared/json-file-store.ts`. Ein Lesefehler gilt nicht als „Freigabe weg“
    (nur ENOENT oder Schema-Verstoß).
7.4 Zustimmung, Token- und Registrierungsroute prüfen `Content-Type` und begrenzen die Body-Größe (16 KB).
7.5 Die Zustimmungsseite lässt kein Roh-HTML des Client-Namens zu (React-Textknoten, Länge gekürzt).
7.6 `Origin` an `/oauth/authorize` (POST) muss in `allowedOrigins` stehen.
