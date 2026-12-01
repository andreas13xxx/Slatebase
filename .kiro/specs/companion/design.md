# Design Document: Companion

## Überblick

Rein clientseitiges Feature mit einem kleinen Backend-Anteil (Feature-Toggle, Zod-Validierung des Einstellungsfelds; Einstellungen pro Nutzer und Vault). Das Wesen läuft in einer festen Overlay-Ebene und wird von einem Zustandsautomaten gesteuert.

```
Ereignisse ──► CompanionController ──► Zustandsautomat ──► Overlay (Wesen + Bubble)
 vault:change    (Singleton, rAF)       idle/walk/sleep…     CSS-Sprite, transform
 Editor/Tabs         ▲                        ▲
 Zeiger              │                        │
 Timer ──► ReminderScheduler           Settings (vaultSettingsStore.companion)
```

## Dateien (neu)

```
frontend/src/companion/
├── index.ts                    -- Barrel
├── types.ts                    -- CompanionSettings, CompanionState, CreatureDef
├── defaults.ts                 -- DEFAULT_COMPANION_SETTINGS (name 'Slay', enabled true, …)
├── creatures/
│   ├── index.ts                -- Registry: id -> CreatureDef
│   ├── cat.ts, ghost.ts        -- Sprite-Sheet-Metadaten (Frames, FPS pro Zustand)
├── state-machine.ts            -- reine Funktion: (state, event, ctx) -> state (testbar ohne DOM)
├── movement.ts                 -- reine Geometrie: Ziel wählen, Schritt, Ruhezonen, Meidebereiche
├── zones.ts                    -- Ruhezonen aus DOM-Rects (Statusleiste, Fensterränder) + Meidebereiche (Cursor-Rect)
├── reminders.ts                -- ReminderScheduler: aktive-Zeit-Zähler, Ruhezeiten, Snooze
├── exercises.ts                -- Dehn-/Entspannungsübungen (Schlüssel -> i18n)
├── wordCounter.ts              -- Tageszähler (localStorage, nur Zahlen)
├── companionController.ts      -- Singleton: verdrahtet Ereignisse, Takt, Zustände
├── CompanionOverlay.tsx        -- Ebene + Wesen + Bubble (nur Rendering)
├── CompanionBubble.tsx         -- Sprechblase, Buttons Später / Erledigt / Aus für heute
├── companion.css               -- Tokens, Sprite-Animation, reduced-motion
└── *.test.ts(x)
frontend/src/hooks/useCompanionSettings.ts      -- Wrapper um vaultSettingsStore.companion
frontend/src/components/settings/CompanionSection.tsx
backend/src/preferences/validation.ts           -- + companionSettingsSchema (in saveVaultSettingsSchema)
backend/src/preferences/types.ts                -- + CompanionSettings in UserVaultSettings
```

## Einstellungen

```ts
interface CompanionSettings {
  enabled: boolean            // true
  creature: 'cat' | 'ghost'   // 'cat'
  name: string                // 'Slay', 1–30 Zeichen
  size: 'small' | 'medium' | 'large'   // 'medium'
  speed: 'slow' | 'normal' | 'fast'    // 'normal'
  whileTyping: 'hide' | 'shrink' | 'none' // 'shrink'
  followPointer: boolean      // true
  reminders: {
    break:  { enabled: boolean; everyMinutes: number }     // true, 50 (10–180)
    stretch:{ enabled: boolean; exercises: string[] }      // true, alle
    daily:  { enabled: boolean; time: string }             // true, '10:00'
    snoozeMinutes: number                                  // 10 (1–60)
    quietHours: { enabled: boolean; from: string; to: string } // true, '22:00'–'07:00'
  }
  wordGoal: { enabled: boolean; perDay: number; show: 'never'|'onClick'|'bubble' } // false, 500
}
```

- Ablage: `data/users/<id>-preferences.json`, Feld `vaultSettings[vaultId].companion` (pro Nutzer **und** Vault, wie Zoom oder Rechtschreibsprache; die Konfiguration von Git-Sync und Mail-Import ist ebenfalls vault-spezifisch).
- Frontend: `vaultSettingsStore` bekommt das Feld `companion`; der Hook `useCompanionSettings` führt Teiländerungen eine Ebene tief zusammen, normalisiert und schreibt das Objekt als Ganzes. Debounce 800 ms, SSE-Echo-Schutz (`originId`) — bestehende Mechanik.
- Backend-Zod (`companionSettingsSchema`): Enums, `name` getrimmt + keine Steuerzeichen, Zeitformat `^([01]\d|2[0-3]):[0-5]\d$`, Zahlenbereiche; jedes Feld hat einen Standard, damit Werte älterer Versionen weiter lesbar sind. Das Feld wird beim Lesen der Datei erneut bereinigt (`sanitizeCompanion`).
- `*Patch`-Typen buchstabieren `| undefined` aus (`exactOptionalPropertyTypes`).

## Feature-Toggle

`featureRegistry.register({ name: 'companion', description: 'Virtuelles Wesen (Companion) mit Erinnerungen', defaultEnabled: true, type: 'hot' })` in `backend/src/index.ts`. Frontend liest `useFeatureContext().isEnabled('companion')`. `hot`, weil kein Backend-Dienst startet.

## Overlay und Bewegung

- `CompanionOverlay` wird in `App.tsx` **innerhalb** der Provider gerendert (braucht Feature-, Tab-, Auth-Kontext), aber außerhalb von `AppContent`-Layout-Containern, per Portal an `document.body`.
- Ebene: `position: fixed; inset: 0; pointer-events: none; z-index: var(--z-companion)`. Der Wert liegt **über** Seitenleisten und Statusleiste, **unter** Modals, Menüs und Tooltips (Token in `index.css` ergänzen, Reihenfolge gegen vorhandene `z-index`-Werte prüfen).
- Wesen: ein `<div>` mit `transform: translate3d(x, y, 0)`, Sprite per `background-position` + `steps()`; `pointer-events: auto` nur in Zuständen `idle`/`sleep` (Ziehen, Klick-Menü). In `walk`/`play` ist es durchlässig.
- Bewegung: ein `requestAnimationFrame`-Takt (max. 30 fps, pausiert bei `document.hidden`). Geschwindigkeit in px/s nach Tempo-Einstellung.
- **Ruhezonen** (`zones.ts`): Fensterränder (innere 8 px), obere Kante der Statusleiste, leere Flächen am Rand des Editors (`.cm-editor`-Seitenränder, wenn „Lesbare Zeilenlänge" Platz lässt). Kandidaten werden aus `getBoundingClientRect()` berechnet und bei Layoutwechsel (ResizeObserver auf `.app`) neu gebaut.
- **Meidebereich**: Rechteck um `view.coordsAtPos(head)` des aktiven Editors (±160 px × ±100 px), plus Auswahlrechteck. Das Wesen betritt es nie im Ruhezustand und verlässt es innerhalb 1 s, wenn getippt wird.
- Während `walk` darf das Wesen den Editor queren (durchlässig, halbtransparent 0.7 über dem Editor-Rect), bleibt aber nie darin stehen.
- Ziehen per Pointer Events (`setPointerCapture`), Ablegen → Fallen (kurze Animation) → nächster Zustand.
- Fensteränderung: `resize` → Position klemmen.

## Zustandsautomat

Reine Funktion in `state-machine.ts`, ohne DOM, deterministisch testbar (Zufall als injizierter `rng`).

| Von | Ereignis | Nach |
|---|---|---|
| beliebig | `typing` | `idle` (leise/klein), Cursor meiden |
| `idle` | `idleTimeout(5 min)` | `sleep` |
| `sleep` | `input` | `idle` |
| `idle` | `tick` (Zufall) | `walk` zu Ruhezone |
| `walk` | Ziel erreicht | `idle` |
| `idle` | `pointerMoved` + Zufall | `play` |
| beliebig | `noteSaved` | `happy` (1,5 s) → vorheriger Zustand |
| beliebig | `noteCreated` | `walk` → `inspect` (3 s) |
| beliebig | `reminderDue` | `walk` zu Ruhezone nahe Mitte-unten → `remind` |
| `remind` | Antwort / Zeitablauf | `idle` |

`remind` hat Vorrang vor allem außer `typing` (Bubble erscheint, Wesen verlässt Cursor).

## Ereignisquellen (nur Bestehendes)

| Ereignis | Quelle |
|---|---|
| `noteSaved`, `noteCreated` | `onRealtimeVaultChange` in `state/realtimeVaultBridge.ts` (plus lokales Echo: Bridge liefert Ereignisse des eigenen Clients nicht, siehe Hinweis unten) |
| `typing`, `input` | `keydown`/`input` im Dokument (capture, passiv); Editor-Textänderung über denselben 300-ms-Poll wie `useWordStats` |
| Wörterzuwachs | `useWordStats`-Wert des aktiven Editors, Differenz je Poll, Block-Einfügungen über 500 Wörter ignoriert |
| `pointerMoved` | `pointermove` auf `window` (passiv, gedrosselt auf 100 ms) |
| Tab-Wechsel | `NavigationHistoryProvider`-Beobachtung von `activeTabId` (nur lesen) |

Hinweis: `vault:change` schließt den Auslöser aus (`publishVaultChange` excludes the writer). Für den eigenen Speichervorgang braucht es daher einen lokalen Auslöser: Hook im `saveTab`-Action-Creator (`state/tabActions.ts`) ruft `companionController.notify('noteSaved')` über einen schmalen Bridge-Hook (Muster `state/fileOpBridge.ts`), damit die Aktion nicht direkt an Companion koppelt.

## Erinnerungen

- `ReminderScheduler` zählt **aktive** Zeit (Sekunden mit Eingabe in den letzten 60 s). Pausen-Zähler startet nach jeder Pause oder Snooze neu.
- Daily: einmal pro Tag nach `time`, nur wenn `dailyNoteService` meldet, dass die Datei fehlt (Prüfung über `directoryTree` im Vault, kein Extra-Request).
- Ruhezeiten: Vergleich in lokaler Zeit; über Mitternacht (`from > to`) korrekt.
- Persistenz kleiner Laufzeitzustände (`snoozedUntil`, `offToday`, `dailyShownOn`) in `localStorage` (Schlüssel `slatebase:companion:runtime`), nur Daten, nie Text.
- Bubble: `role="status"`; Buttons mit Tastaturbedienung; erscheint neben dem Wesen, bleibt im Fenster (Clamping wie `hover-preview-position.ts`).

## Einstellungsbereich „Integrationen"

Änderungen:

- `state/settingsState.ts`: `SettingsCategory = 'account' | 'vault' | 'integrations' | 'administration'`; `IntegrationsSection = 'companion' | 'git-sync' | 'mail-import'`; `SettingsSection` entsprechend erweitern, `git-sync`/`mail-import` aus `VaultSection` entfernen.
- `state/settingsRegistry.ts`: Abschnitte umhängen (`category: 'integrations'`), neuen Abschnitt `companion` (`requiresVault: true`, `feature: 'companion'`); `getCategories()` gibt `['account','vault','integrations', (+'administration')]` zurück.
- `state/settingsLabels.ts` (`CATEGORY_LABELS`/`SECTION_LABELS`), `SettingsContent.tsx` (Abschnitt → Komponente), `SettingsNavList.tsx` (Gruppe).
- `state/settingsPersistence.ts`: `validate`-Schritt bildet gespeicherte `{category:'vault', section:'git-sync'|'mail-import'}` auf `integrations` ab, damit ein offener Tab nach dem Update nicht ins Leere zeigt.
- Alle Aufrufer, die `NAVIGATE` mit `vault/git-sync` oder `vault/mail-import` senden (grep: `'git-sync'`, `'mail-import'` in `frontend/src`), umstellen; Hinweistexte in `de.ts`/`en.ts` anpassen.
- i18n: `settings.categories.integrations`, `settings.sections.companion`, `settings.companion.*`.
- Suche der Einstellungen (`SettingsSearch`) findet den neuen Abschnitt über sein Label.

## Barrierefreiheit

Wesen `aria-hidden`; Bubble in `aria-live="polite"`-Region; Fokus bleibt im Editor; `prefers-reduced-motion`: keine Bewegung, nur Wechsel zwischen Standbildern; `*.a11y.test.tsx` für Bubble und `CompanionSection`.

## Sicherheit und Datenschutz

Keine neuen Endpunkte außer der bestehenden `PATCH /users/me/ui-settings` (Zod-Erweiterung). Keine Netzwerkzugriffe, keine Notizinhalte in Settings oder `localStorage`. Sprite-Bilder sind statische App-Assets (SVG/PNG), kein Vault-Input im MVP (Eigene Wesen erst in Optional K, dann mit Größen-/Typprüfung und ohne SVG-Skripte).

## Teststrategie

- `state-machine.test.ts`: Übergangstabelle mit festem `rng`.
- `movement.test.ts`: Ruhezonen, Meidebereich, Klemmen bei Resize.
- `reminders.test.ts`: Aktive Zeit, Ruhezeit über Mitternacht, Snooze, „Aus für heute", Tageswechsel (Fake-Timer).
- `wordCounter.test.ts`: Zuwachs, großes Einfügen, Mitternacht.
- Settings: Registry-/Persistenz-Migration (`vault/git-sync` → `integrations/git-sync`), Zod-Grenzfälle, Route-Test (Feld wird nicht verworfen).
- `CompanionOverlay.test.tsx`: Feature aus → nichts gerendert; `pointer-events` je Zustand; a11y.

## Risiken

| Risiko | Gegenmaßnahme |
|---|---|
| Wesen verdeckt Text | Meidebereich, Ruhezonen, Tipp-Modus, Aus-Schalter |
| Klicks werden verschluckt | `pointer-events: none` außer im Ruhezustand |
| CPU-Last | 30 fps Deckel, Pause bei verborgenem Tab, CSS statt JS-Frames |
| Layout-Lesen im Takt | Zonen nur bei Layoutwechsel neu berechnen, nicht pro Frame |
| Alter Deep-Link auf `vault/git-sync` | Abbildung in `settingsPersistence` |
