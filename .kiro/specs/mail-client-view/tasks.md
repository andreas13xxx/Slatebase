# Mail-Client-Ansicht und OAuth -- Aufgaben

Je Phase: lint + tsc + Tests grün, Review, ein Commit. Danach Doku (`PRODUCT`-Zeile, `docs`, Steering-Struktur).

## Phase 1 -- Lesen im Backend

- [x] 1.1 `MailCredentialResolver` einführen, alle Aufrufer (Engine, Baum-Route) darauf umstellen. Verhalten unverändert.
- [x] 1.2 `ImapClient.listMessages` / `readMessage` (read-only, kein `\Seen`), Typen `MailSummary`, `MailDetail`; Tests mit Fake-Client.
- [x] 1.3 Routen Liste, Detail, Anhang; Zod, Rate-Limits, Tests (400er, 404, 502, Pfadparameter-Härtung).

## Phase 2 -- Import per Klick

- [x] 2.1 `ImportedMessageStore` + Poll-Engine trägt dort ein.
- [x] 2.2 `importMessages` + Route `/import`; Tests (Duplikat, Teilfehler, `markSeen`, Größenlimit, Hooks Link-Index/Aktivität).

## Phase 3 -- Ansicht im Frontend

- [x] 3.1 `IApiClient`, Tab `__view::mail`, Befehl `mail:open`, i18n.
- [x] 3.2 Ordnerbaum, Mailliste (Paginierung, Suche), Lesebereich, `MailHtmlFrame` (Sicherheitstests: Skript, Fremdbild, `javascript:`-Link).
- [x] 3.3 Import-Knöpfe, Mehrfachauswahl, "importiert"-Marke, Ergebnis-Toasts.
- [x] 3.4 Schmale Ansicht (Liste -> Detail), Tastatur, axe-Test.

## Phase 4 -- OAuth

- [x] 4.1 Anbieter-Beschreibung, State-Store, Token-Austausch, Refresh mit Mutex, `invalid_grant`-Behandlung; Tests mit gefälschtem Token-Endpunkt.
- [x] 4.2 imapflow XOAUTH2 im `ImapClient`; Resolver liefert Access-Token.
- [x] 4.3 Admin-Einstellung für Client-ID/-Secret (Backend + Server-Konfiguration-UI).
- [x] 4.4 Routen `providers`, `start`, `complete`; Callback-Seite; `AddMailAccountDialog`.
- [x] 4.5 "Neu anmelden"-Zustand in Einstellungen und Ansicht.

## Phase 5 -- Abschluss

- [x] 5.1 Doku: Einrichtung bei Google und Microsoft (Schritt für Schritt, Redirect-URI, Testmodus-Grenze).
- [x] 5.2 `SECURITY-AUDIT.md` ergänzen, Steering (`product.md`, `structure.md`) nachziehen.
- [ ] 5.3 Echt-Test: ein Google-Konto und ein Passwort-Konto durch die Ansicht. (Nur der Betreiber kann das: braucht eigene Google-/Microsoft-App.)

## Abweichungen von der Spec (bewusst)

- **Nur Besitzer:** Alle neuen Mail-Routen (Liste, Lesen, Anhang, Klick-Import, OAuth-Start) sind `owner`-Routen (Anforderung A.8 / D.7); eine Nutzerin mit Schreibrecht darf das Postfach nicht durchsuchen. Dazu der Ordnerbaum (`mailbox-tree`, früher Befund F1). Die übrigen Konfigurations-Routen blieben unverändert.
- **Ordnerbaum:** Pfeiltasten nur in der Mailliste; der Baum nutzt Tab/Enter. Ungelesen-Zähler pro Ordner fehlen (nicht billig über IMAP).
- **Mehr laden:** Knopf statt Nachladen beim Scrollen (barrierefreier, weniger IMAP-Verbindungen).
- **Neue OAuth-Konten starten mit abgeschaltetem Abruf** (`enabled: false`), damit nach der Anmeldung nicht sofort ungelesene Mails als Notizen landen.
- **Aufgabe 1.1:** Der Resolver wurde erst in Phase 4 in die Engine eingebaut (Phase 1 nutzte ihn nur für die neuen Routen).
- **HTML-Bereinigung** läuft im Client (DOMPurify) plus iframe-Sandbox und CSP, nicht im Server.
