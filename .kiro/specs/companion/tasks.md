# Implementation Plan: Companion

## Overview

Eingebautes Frontend-Feature mit kleinem Backend-Anteil. MVP in vier Phasen, jede einzeln grün (tsc, Lint, betroffene Tests) und einzeln committbar. Danach optionale Erweiterungen A–L, jede für sich lieferbar.

## Tasks

### MVP

- [x] 1. Hauptbereich „Integrationen" (Umbau der Einstellungen)
  - [x] 1.1 `SettingsCategory` um `integrations` erweitern; `IntegrationsSection`; `git-sync`/`mail-import` aus `VaultSection` entfernen (`settingsState.ts`)
  - [x] 1.2 `settingsRegistry.ts`: Abschnitte umhängen, `companion` ergänzen (`requiresVault: true`, `feature: 'companion'`), Kategorie-Reihenfolge
  - [x] 1.3 `settingsLabels.ts`, `SettingsContent.tsx`, `SettingsNavList.tsx` anpassen; Platzhalter-Abschnitt `CompanionSection` (nur Überschrift, wird in Phase 3 gefüllt)
  - [x] 1.4 `settingsPersistence.ts`: Alt-Zustand `vault/git-sync|mail-import` → `integrations/...` abbilden
  - [x] 1.5 Alle `NAVIGATE`-Aufrufer und Hinweistexte auf den neuen Ort umstellen (grep `'git-sync'`, `'mail-import'`)
  - [x] 1.6 i18n-Schlüssel in `de.ts` und `en.ts`
  - [x] 1.7 Tests: Registry (Kategorien, Gates), Persistenz-Migration, Navigation, bestehende Settings-Tests nachziehen
  - _Requirements: 8.1–8.7_

- [x] 2. Einstellungsfeld und Feature-Toggle
  - [x] 2.1 Backend: `featureRegistry.register({ name: 'companion', …, defaultEnabled: true, type: 'hot' })`
  - [x] 2.2 Backend: `CompanionSettings` in `preferences/types.ts` (Teil von `UserVaultSettings`); Zod-Schema in `validation.ts`, Bereinigung in `preferences-store.ts`; Route lässt das Feld durch (Route-Test, siehe Lehre „Route kopiert Felder einzeln")
  - [x] 2.3 Frontend: `vaultSettingsStore` um `companion` erweitern (Defaults, Cache, normalisieren); `useCompanionSettings`
  - [x] 2.4 Tests: Zod-Grenzwerte, Patch nur geänderter Felder, SSE-Echo
  - _Requirements: 1.1–1.3, 7.1–7.4_

- [x] 3. Wesen, Zustandsautomat, Bewegung
  - [x] 3.1 `types.ts`, `defaults.ts`, `creatures/` (Katze, Gespenst als SVG-Sprite-Sheets, Zustände idle/walk/sleep/play/inspect/happy/remind)
  - [x] 3.2 `state-machine.ts` (rein) + Tests
  - [x] 3.3 `zones.ts`, `movement.ts` (Ruhezonen, Meidebereich, Klemmen) + Tests
  - [x] 3.4 `companionController.ts` (rAF-Takt 30 fps, Pause bei `document.hidden`, Ereignisse: Eingabe, Zeiger, Tabs, `realtimeVaultBridge`, Speicher-Hook über schmale Bridge)
  - [x] 3.5 `CompanionOverlay.tsx` + `companion.css` (fixed Ebene, `pointer-events` je Zustand, Ziehen, reduced-motion, z-index-Token); Einbindung in `App.tsx` per Portal
  - [x] 3.6 Tipp-Verhalten (ausblenden/verkleinern/nichts), Touch-Standard aus
  - [x] 3.7 Befehl „Companion ein/aus" (Kommandopalette, `core-commands-app.ts`/Hotkey-Eintrag, i18n)
  - [x] 3.8 Tests: Overlay (Feature aus → nichts; `pointer-events`), a11y
  - _Requirements: 2.1–2.8, 3.1, 3.4, 4.1–4.7, 9.1, 9.3–9.5_

- [x] 4. Erinnerungen, Wörter zählen, Einstellungsseite
  - [x] 4.1 `reminders.ts` (aktive Zeit, Ruhezeiten, Snooze, „Aus für heute") + Tests mit Fake-Timern
  - [x] 4.2 `exercises.ts` (mind. 8 Übungen DE/EN)
  - [x] 4.3 `CompanionBubble.tsx` (Später / Erledigt / Aus für heute, Tastatur, `aria-live`) + a11y-Test
  - [x] 4.4 Daily-Erinnerung: Prüfung über `directoryTree`, Klick öffnet/erstellt über `dailyNoteService`
  - [x] 4.5 `wordCounter.ts` (Tageszuwachs, Block-Einfügungen ignorieren, Mitternacht) + Tests; Tagesziel-Feier einmal pro Tag
  - [x] 4.6 `CompanionSection.tsx` mit `settings/ui`-Bausteinen: Allgemein (an/aus, Wesen, Name, Größe, Tempo, Beim Tippen, Zeiger folgen), Erinnerungen, Wörter, Zurücksetzen; i18n; a11y-Test
  - [x] 4.7 Doku: `product.md` (Feature-Zeile), `structure.md` (Dateien, Hauptbereich), `README`/`docs`, `lessons-learned.md` (neue Erkenntnisse), `AGENTS.md` (Hinweis Einstellungsort)
  - [ ] 4.8 Vor dem Push: `npx tsc --noEmit` (Backend), `npm run build`, `npm run test:coverage`, `npx eslint . --quiet` (Frontend), Diff gegen `master` lesen
  - _Requirements: 3.2–3.3, 5.1–5.6, 6.1–6.4, 7.4, 9.2, 10.1–10.3_

### Optional (je Abschnitt einzeln lieferbar)

- [x] A. Weitere Wesen: Hund, Eule, Axolotl; Vorschau in `CompanionSection`
- [x] B. Eigene Erinnerungen (Text, Uhrzeit, Wiederholung; max. 20; Zod + UI)
- [x] C. Aufgaben-Erinnerung (`- [ ]` aus Daily nennen; Klick springt zur Zeile über `anchorJumpBridge`)
- [x] D. Stimmung und Pflege (Füttern, Streicheln; Stimmung kontoweit, nie Strafe)
- [x] E. Serien und Erfolge (Abzeichen in den Einstellungen)
- [x] F. Fokus-Modus (Pomodoro; Wesen schläft in der Arbeitsphase)
- [x] G. Notiz des Tages (`slatebase:open-random-note`)
- [x] H. Echte Ziele für `inspect` (Explorer-Eintrag, Graph-Knoten)
- [x] I. Töne (Standard aus, Lautstärke)
- [x] J. Mehrere Wesen und kleine Plugin-API
- [x] K. Eigene Wesen aus der Vault (`.obsidian/companion/<id>/`, Größen- und Typprüfung, kein Skript-SVG)
- [x] L. Zustand zwischen Geräten synchronisieren

### Abweichungen der optionalen Features vom Entwurf

- **C (Aufgaben):** Der Klick öffnet die Tagesnotiz und springt zur Überschrift über der ersten offenen Aufgabe (`anchorJumpBridge` kennt nur Überschriften und Blöcke, keine Zeilen). Ohne Überschrift wird die Notiz nur geöffnet.
- **D/E (Stimmung, Serien):** Stimmung, Serien und Abzeichen liegen im Einstellungsfeld `progress` und gelten damit pro Nutzer und Vault wie alle Companion-Einstellungen, nicht kontoweit. Die Stimmung fällt nie unter 30 und driftet täglich zum Ruhewert 60.
- **H (inspect):** Ziel ist der Graph-Knoten (`[data-node-id]`) oder die Explorer-Zeile (`[data-path]`) der aktiven Notiz; ist keins sichtbar, bleibt es beim Ruheplatz.
- **I (Töne):** Synthese über Web Audio, keine Audiodateien.
- **J (mehrere Wesen, API):** Bis zu zwei Nebenwesen ohne Pflichten (kein Sprechen, keine Erinnerungen, nicht anklickbar). Plugin-API: `window.slatebaseCompanion.say(text)`.
- **K (eigene Wesen):** Eine SVG unter `.obsidian/companion/<id>/creature.svg`, eingegeben per Ordnername (der Verzeichnisbaum zeigt Punktordner nicht). Geprüft (64-KB-Grenze, kein Skript, keine Verweise nach außen) und nur als `<img>` mit Data-URL angezeigt.
- **L (Sync):** Fortschritt und Stimmung wandern mit den Einstellungen. Zusätzlich merkt `doneToday` (Datum und Schlüssel), welche Erinnerungen heute schon erledigt wurden, damit ein zweites Gerät sie nicht wiederholt. Schlummern wird nicht geteilt.
- **Pflege-Menü, Denkblasen, Profilansichten:** Rechtsklick-Menü am Wesen (Füttern mit Cooldown-Hinweis, Streicheln, Fokus-Sitzung mit Phase/Restzeit, Ausschalten; Tastaturweg über den Palettenbefehl `slatebase:companion-menu`). Reaktionen als Denkblase (`CompanionThought`, `role=status`, ohne Buttons und Fokus, verschwindet nach 6 s; Hunger und Träume höchstens alle 10-20 Minuten, nie beim Tippen, in der Fokus-Arbeitsphase oder über einer Sprechblase). Streicheln auch durch Überfahren mit der Maus (Wegschwelle, 10-s-Cooldown). Profilansichten für Hund, Eule, Axolotl und Gespenst beim Laufen; das Einrollen zum Schlafen bleibt der Katze. Der Schalter `care.enabled` steht unter Pflege und Erfolge.
