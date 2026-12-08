# Kalender-Erweiterung — Anforderungen

Feature-Toggle `calendar` (hot, Standard: an). Konten gehören dem Vault, genau wie Mail-Konten. Der Kalender ist privat: Nur der Vault-Besitzer verbindet, entfernt und liest Konten, Kalender und Ereignisse (wie die Mail-Ansicht). Mitnutzer sehen nichts davon.

## R1 Konten verbinden
- R1.1 Pro Vault mehrere Kalender-Konten. Anbieter-Schnittstelle `ICalendarProvider`, erster Anbieter: Google Calendar. Weitere (Microsoft, CalDAV) später ohne Umbau.
- R1.2 Anmeldung per OAuth 2.0 (Code + PKCE), nur Lesezugriff (`calendar.readonly`).
- R1.3 Jeder Vault-Besitzer legt eine eigene Google-OAuth-App an und trägt Client-ID und Secret vault-spezifisch in den Kalender-Einstellungen ein (nur Besitzer; Secret verschlüsselt unter (Vault, `calendar-oauth`, `google`), nie in Antworten). Admin-Zugangsdaten entfallen ersatzlos; der Admin legt nur die öffentliche Basis-Adresse fest, aus der die Redirect-URI entsteht.
- R1.4 Abgelaufene Anmeldung zeigt „Erneut anmelden". Ein Lesefehler heißt „unbekannt", nie „Konto weg".
- R1.5 Tokens verschlüsselt in `ModuleSecretStore` (Modul `calendar`, Schlüsselraum pro Vault).
- R1.6 Wird der Vault gelöscht, werden Konten und Tokens mit gelöscht.

## R2 Kalender-Ansicht
- R2.1 Eigener Tab `__view::calendar`, Befehl in der Command Palette.
- R2.2 Tagesansicht, Wochenansicht, Monatsansicht, Jahresansicht.
- R2.3 Navigation: zurück, vor, „Heute", Tastatur (←/→, T, D/W/M/Y).
- R2.4 Schnellnavigator: Mini-Monat in der Seitenleiste, Klick springt zum Tag; Eingabe „Datum springen".
- R2.5 Kalender pro Konto ein-/ausblenden, Farbe je Kalender.
- R2.6 Ereignis anklicken zeigt Details (Titel, Zeit, Ort, Beschreibung, Link zu Google).
- R2.7 Ganztägige und mehrtägige Ereignisse, Zeitzone des Nutzers.
- R2.8 Lade- und Fehlerzustand nennen den konkreten Grund.

## R3 Qualität
- R3.1 Nur lesen in Phase 1. Schreiben ist nicht Teil davon.
- R3.2 Zod an jeder Route, Rate-Limit-Regel für Konto-Anlage und Sync.
- R3.3 Barrierefrei: Tastatur, `role="grid"`, axe-Test.
- R3.4 DE/EN i18n, Design-Tokens, Dark Mode.
- R3.5 Docs in Welcome-Vault (DE/EN).
