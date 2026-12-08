# Mail-Client-Ansicht und OAuth -- Entwurf

## Backend

### IMAP-Lesen (`mail-import/imap-client.ts`, erweitert)

Neue Methoden auf `IImapClient` (jeweils eigene kurze Verbindung, danach `logout`; das Poll-Verhalten bleibt unverändert):

- `listMessages(account, mailbox, { before?: uid, limit, query? })` -> `MailSummary[]` + `nextBefore`. Holt per `fetch` nur Umschlag (`envelope`, `flags`, `size`, `bodyStructure` für Anhang-Flag), nie Body. Paginierung über UID absteigend.
- `readMessage(account, mailbox, uid)` -> `source` (Limit `MAX_MESSAGE_SIZE_BYTES`), geparst mit `postal-mime` zu `MailDetail` (Kopfzeilen, `text`, `html`, Anhangsliste mit Name/Größe/Typ). Setzt kein `\Seen`: `fetchOne(..., { source: true }, { uid: true })` auf einem mit `readOnly: true` geöffneten Postfach (`getMailboxLock(path, { readOnly: true })`), damit `BODY.PEEK`.
- `folderStatus`: Ungelesen-Zähler pro Ordner über `STATUS` (in `listMailboxTree` als `unseen` ergänzt, nur wenn billig, sonst weglassen).

`ImapAccountConfig` bekommt eine Zugangsart: `auth: { kind: 'password', password } | { kind: 'oauth', accessToken }`. `connectAccount` wählt `auth: { user, pass }` oder `{ user, accessToken }`.

### Importieren einzelner Mails (`mail-import/import-engine.ts`)

Neue Methode `importMessages(vaultId, configId, folder, uids[], { markSeen })`: gleiche Schritte wie `runOneUnlocked` je Mail (fetch -> `convertMailToMarkdown` -> `noteWriter`), aber für gegebene UIDs aus einem gegebenen Ordner. Unter demselben `KeyedMutex` pro Konto. Ruft `ImportedMessageStore`.

`ImportedMessageStore` (`KeyedJsonFileStore`, `.slatebase/mail-import/<configId>-imported.json`): `{ messageIds: string[] }`, FIFO-begrenzt auf 20 000. Auch der Poll-Import trägt dort ein (eine Stelle, ein Format).

### OAuth (`mail-import/oauth/`)

- `providers.ts`: feste Beschreibung für `google` und `microsoft` (Auth-URL, Token-URL, Scopes, IMAP-Host/Port, Userinfo/ID-Token-Quelle).
- `oauth-state-store.ts`: im Speicher, `state -> { userId, vaultId, provider, codeVerifier, expiresAt }`, einmalig, 10 min (Muster `AuthorizationCodeStore`).
- `mail-oauth-service.ts`: `start(userId, vaultId, provider)` -> Auth-URL; `complete(state, code)` -> Token tauschen (`fetch`, Timeout 10 s), Adresse aus ID-Token lesen (Signatur nicht nötig: Token kommt direkt vom Token-Endpunkt über TLS), Konto anlegen (`configStore.create` mit `authKind: 'oauth'`, `provider`), Refresh-Token ins `ModuleSecretStore` (Schlüssel `<configId>`, Wert JSON `{ kind:'oauth', refreshToken }`, Passwort-Konten bleiben reiner String; Leser prüft beides).
- `getAccessToken(vaultId, configId)`: Cache im Speicher, erneuert 60 s vor Ablauf, ein gleichzeitiger Refresh pro Konto (`KeyedMutex`). `invalid_grant` -> Status `needs-reauth` im `statusStore`, sonst nur Fehler.
- Anbieter-Zugangsdaten: je Vault vom Besitzer gesetzt (`data/mail-import/oauth-apps/<vaultId>.json` als `KeyedJsonFileStore`, Client-Secret im `ModuleSecretStore` unter (Vault, `mail-oauth`, Anbieter)); beim Löschen des Vaults entfernt. Antworten zeigen nie das Secret (nur `secretSet`). Die frühere serverweite Admin-Einstellung (`oauth-providers.json`, Vault `_server`) entfällt ersatzlos und wird nicht mehr gelesen.
- Redirect-URI: `<öffentliche Adresse>/mail-oauth/callback` (SPA-Seite), Adresse über `resolveOAuthIssuer`.

`MailImportConfig` wird erweitert: `authKind: 'password' | 'oauth'` (Standard `password`, alte Dateien bleiben gültig), `provider?: 'google' | 'microsoft'`. `createMailImportConfigSchema` bleibt für Passwort; OAuth-Konten entstehen nur über `complete`.

`MailImportEngine`/`ImapClient`-Aufrufer holen Zugang über einen kleinen `MailCredentialResolver` (`resolve(vaultId, config) -> ImapAccountConfig`), damit Poll, Baum, Liste und Lesen dieselbe Stelle benutzen. Heute liest jeder Aufrufer das Passwort selbst.

### Routen (`api/mailImportRoutes.ts`, plus `api/mailOAuthRoutes.ts`)

Alle unter `/vaults/:vaultId/mail-import/:configId`:

| Methode | Pfad | Zweck |
|---|---|---|
| GET | `/folders/messages?folder=&before=&limit=&q=` | Mailliste |
| GET | `/folders/message?folder=&uid=` | Detail (bereinigtes HTML im Server? nein: roh, Bereinigung im Client) |
| GET | `/folders/message/attachment?folder=&uid=&part=` | Anhang als Download (`Content-Disposition: attachment`) |
| POST | `/import` | `{ folder, uids[] (max 50), markSeen }` -> Ergebnis pro UID |

OAuth:

| Methode | Pfad | Zweck |
|---|---|---|
| GET | `/vaults/:vaultId/mail-oauth/providers` | OAuth-Apps des Vaults (Client-ID, `secretSet`, `configured`) plus Redirect-URI; nur Besitzer |
| POST | `/vaults/:vaultId/mail-oauth/start` | `{ provider }` -> `{ authUrl }` |
| POST | `/mail-oauth/complete` | `{ state, code }` -> Konto (Sitzung + CSRF) |
| PUT | `/vaults/:vaultId/mail-oauth/providers/:provider` | Client-ID/-Secret des Vaults setzen (nur Besitzer) |

`/mail-oauth/callback` ist eine reine SPA-Seite (kein Backend), liest `code`/`state` aus der Adresse, ruft `complete`, entfernt sie aus der Adressleiste.

Rate-Limits: Liste/Detail/Anhang 120/min/User, Import 20/min, OAuth-Start/Complete 10/15 min.

### Fehler

`ImapConnectionError` -> 502 wie heute. Neu: `MailAuthExpiredError` -> 409 `MAIL_REAUTH_REQUIRED`. Anbieter nicht eingerichtet -> 409 `MAIL_OAUTH_NOT_CONFIGURED`.

## Frontend

- Neuer Tab-Typ `__view::mail` (wie Graph, über den vorhandenen Sentinel-Weg in `tabState`), geöffnet per Befehl `mail:open` (Palette, Werkzeugleiste, Link in Einstellungen -> Mail-Import).
- `components/mail/`: `MailView.tsx` (Drei-Spalten-Layout, CSS-Container-Query für schmal), `MailFolderTree.tsx`, `MailMessageList.tsx` (virtualisiert nicht nötig bei 50er-Seiten), `MailReader.tsx`, `MailHtmlFrame.tsx` (DOMPurify + sandbox-iframe, Bilder erst nach Klick), `AddMailAccountDialog.tsx` (Google/Microsoft/Anderer), `mailOAuthCallback` (Seite `/mail-oauth/callback`, vor dem Auth-Gate wie `ResetPasswordPage`; nach Rückkehr wird die Vault aus `sessionStorage` wiederhergestellt).
- Zustand lokal in der Ansicht (`useReducer`), kein globaler Store; Anfragen mit `AbortController` und Sequenz-Guard (Ordner-/Konto-Wechsel während Laden).
- `IApiClient` um die Routen erweitert. i18n DE/EN. Neue Befehle in `core-commands-app.ts` + `core-command-i18n.ts`.
- Einstellungen -> Mail-Import: Knopf "Konto hinzufügen" öffnet denselben Dialog; Statuszeile zeigt "Neu anmelden" bei `needs-reauth`.

## Offene Entscheidung (mit Standard)

- Mail-HTML-Bereinigung im Client mit vorhandenem `dompurify`. Kein neuer Abhängigkeits-Eintrag nötig.
- `jose` o. Ä. nicht nötig; ID-Token wird nur gelesen (Base64-JSON), nicht als Beweis benutzt.
