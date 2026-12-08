# Kalender-Erweiterung — Design

## Backend `backend/src/calendar/`
- `types.ts` — `CalendarAccount`, `CalendarInfo`, `CalendarEvent` (id, calendarId, title, start, end, allDay, location, description, htmlLink).
- `providers/calendar-provider.ts` — `ICalendarProvider { listCalendars(token); listEvents(token, calendarId, from, to) }`.
- `providers/google-provider.ts` — Google Calendar API v3 mit festem Host `www.googleapis.com` (Kalender-ID per `encodeURIComponent` im Pfad, `.`/`..` abgelehnt). Nicht `guarded-fetch.ts`: das sendet bewusst nie Zugangsdaten, hier ist der Bearer-Token nötig.
- `oauth/` — Muster von `mail-import/oauth/` (State-Store mit PKCE, Provider-Settings-Store, `CalendarOAuthService` mit Refresh unter Mutex, `invalid_grant` → `needsReauth`).
- `account-store.ts` — `KeyedJsonFileStore`, Schlüssel = vaultId, Limit je Vault. Tokens im `ModuleSecretStore` (Modul `calendar`). `deleteAllForVault` bei Vault-Löschung.
- `event-cache.ts` — Speicher-Cache je Konto+Kalender+Zeitfenster, TTL 2 min, Abruf zusammenlegen.
- `calendar-service.ts` — Konten, Kalenderliste, Ereignisse im Fenster (max. 400 Tage).
- Routen `api/calendarRoutes.ts` unter `/vaults/:vaultId/calendar`: `accounts` (CRUD), `oauth/start`, `oauth/callback`, `calendars`, `events?from&to&calendarIds`. Alle Routen nur für den Besitzer (Ausnahmen-Tabelle der Vault-Autorisierung); Feature-Guard.

## Frontend `frontend/src/components/calendar/`
- `calendarMath.ts` (rein): Wochenstart Montag, Monatsraster, Jahresraster, Ereignis-Platzierung (Überlappung, Spalten).
- `CalendarView.tsx` Container; `DayView`, `WeekView`, `MonthView`, `YearView`; `QuickNavigator` (Mini-Monat + Datumssprung); `EventPopover`; `CalendarSidebar` (Konten, Kalender-Schalter).
- `calendarState` als Reducer im Container; Abruf mit AbortController und `cancelled`-Guard.
- Tab-Route `__view::calendar`; Command `calendar:open`; Einstellungen unter Integrationen (`CalendarSection.tsx`, `feature: 'calendar'`).
- OAuth-Callback-Seite wie `MailOAuthCallbackPage`.

## Entscheidungen
- Anbieter-Schnittstelle trennt Anbieter von Ansicht; Ansicht kennt nur `CalendarEvent`.
- Nur Lesen, daher Scope `calendar.readonly`.
- Ereignisse werden nicht in den Vault geschrieben (Phase 1).
