# Mail-Client-Ansicht und OAuth -- Aufgaben

Je Phase: lint + tsc + Tests grün, Review, ein Commit. Danach Doku (`PRODUCT`-Zeile, `docs`, Steering-Struktur).

## Phase 1 -- Lesen im Backend

- [ ] 1.1 `MailCredentialResolver` einführen, alle Aufrufer (Engine, Baum-Route) darauf umstellen. Verhalten unverändert.
- [ ] 1.2 `ImapClient.listMessages` / `readMessage` (read-only, kein `\Seen`), Typen `MailSummary`, `MailDetail`; Tests mit Fake-Client.
- [ ] 1.3 Routen Liste, Detail, Anhang; Zod, Rate-Limits, Tests (400er, 404, 502, Pfadparameter-Härtung).

## Phase 2 -- Import per Klick

- [ ] 2.1 `ImportedMessageStore` + Poll-Engine trägt dort ein.
- [ ] 2.2 `importMessages` + Route `/import`; Tests (Duplikat, Teilfehler, `markSeen`, Größenlimit, Hooks Link-Index/Aktivität).

## Phase 3 -- Ansicht im Frontend

- [ ] 3.1 `IApiClient`, Tab `__view::mail`, Befehl `mail:open`, i18n.
- [ ] 3.2 Ordnerbaum, Mailliste (Paginierung, Suche), Lesebereich, `MailHtmlFrame` (Sicherheitstests: Skript, Fremdbild, `javascript:`-Link).
- [ ] 3.3 Import-Knöpfe, Mehrfachauswahl, "importiert"-Marke, Ergebnis-Toasts.
- [ ] 3.4 Schmale Ansicht (Liste -> Detail), Tastatur, axe-Test.

## Phase 4 -- OAuth

- [ ] 4.1 Anbieter-Beschreibung, State-Store, Token-Austausch, Refresh mit Mutex, `invalid_grant`-Behandlung; Tests mit gefälschtem Token-Endpunkt.
- [ ] 4.2 imapflow XOAUTH2 im `ImapClient`; Resolver liefert Access-Token.
- [ ] 4.3 Admin-Einstellung für Client-ID/-Secret (Backend + Server-Konfiguration-UI).
- [ ] 4.4 Routen `providers`, `start`, `complete`; Callback-Seite; `AddMailAccountDialog`.
- [ ] 4.5 "Neu anmelden"-Zustand in Einstellungen und Ansicht.

## Phase 5 -- Abschluss

- [ ] 5.1 Doku: Einrichtung bei Google und Microsoft (Schritt für Schritt, Redirect-URI, Testmodus-Grenze).
- [ ] 5.2 `SECURITY-AUDIT.md` ergänzen, Steering (`product.md`, `structure.md`) nachziehen.
- [ ] 5.3 Echt-Test: ein Google-Konto und ein Passwort-Konto durch die Ansicht.
