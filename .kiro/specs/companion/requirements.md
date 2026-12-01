# Requirements Document

## Introduction

**Companion** ist ein virtuelles Wesen (Standardname **Slay**), das im Browserfenster von Slatebase lebt. Es bewegt sich frei über das ganze Fenster, reagiert animiert auf das Geschehen in der Vault (schlafen, spielen, Notizen untersuchen, mit dem Mauszeiger spielen, ...) und übernimmt kleine Helfer-Aufgaben (Pausen- und Dehnerinnerung, Wörter zählen, Daily-Erinnerung). Es darf nichts Wichtiges verdecken oder stören. Alles ist konfigurierbar.

Companion ist ein **eingebautes Feature**, kein Obsidian-Plugin: Es braucht Vault-Ereignisse (Realtime, Editor, Tabs), die der Plugin-Compat-Layer nur eingeschränkt liefert.

Die Einstellungen von Companion stehen in einem **neuen Hauptbereich „Integrationen"** zusammen mit Git-Sync und Mail-Import (beide ziehen aus „Vault" dorthin um).

## Glossary

- **Companion**: Das Feature als Ganzes (Feature-Toggle `companion`)
- **Wesen**: Die gewählte Figur (Katze, Gespenst, ...); Standardname **Slay**
- **Overlay**: Die Ebene über der App, auf der das Wesen läuft
- **Ruhezone**: Bereich, in dem das Wesen stehen oder schlafen darf (Fensterränder, Statusleiste, leere Flächen) — nie über Text, den die Person gerade bearbeitet
- **Erinnerung**: Zeit- oder ereignisgesteuerter Hinweis (Pause, Dehnen, Daily, eigener Text)
- **Zustand**: Ein Eintrag des Zustandsautomaten (z. B. `idle`, `walk`, `sleep`, `play`, `inspect`, `remind`)

## Requirements

### Requirement 1: Feature-Toggle, Standard an

**User Story:** Als Admin möchte ich Companion ein- und ausschalten können, als Nutzer möchte ich es sofort nutzen können.

#### Acceptance Criteria

1. THE Backend SHALL ein Feature `companion` mit `defaultEnabled: true` und Typ `hot` registrieren
2. WHEN das Feature ausgeschaltet ist, THE Frontend SHALL kein Overlay rendern, keine Timer starten und den Einstellungsabschnitt als deaktiviert kennzeichnen (`FeatureDisabledHint`)
3. THE Nutzer SHALL Companion zusätzlich persönlich je Vault ein- und ausschalten können (Einstellung `enabled`, Standard `true`)

### Requirement 2: Freie Bewegung über das ganze Fenster

**User Story:** Als Nutzer möchte ich, dass sich das Wesen frei im ganzen Browserfenster bewegt, ohne dass es mich bei der Arbeit stört.

#### Acceptance Criteria

1. THE Overlay SHALL das gesamte Fenster abdecken (`position: fixed; inset: 0`), UND SHALL für Mausereignisse durchlässig sein (`pointer-events: none`), außer auf dem Wesen selbst im Ruhezustand
2. WHILE das Wesen läuft, springt oder spielt, SHALL es Mausereignisse durchlassen, damit ein Klick darunter nie verschluckt wird
3. THE Wesen SHALL sich nur innerhalb des sichtbaren Fensters bewegen und bei Größenänderung des Fensters in den sichtbaren Bereich zurückkehren
4. THE Wesen SHALL zum Stehen, Schlafen und Warten nur Ruhezonen wählen, UND SHALL einen Bereich um den Textcursor und die Auswahl des Editors meiden
5. WHEN die Person tippt, SHALL das Wesen innerhalb von 1 s den Cursorbereich verlassen oder sich verkleinern und still werden (Einstellung „Beim Tippen": ausblenden / verkleinern / nichts)
6. THE Wesen SHALL von modalen Dialogen und Menüs überdeckt werden (z-index unter Modals, über der Seitenleiste)
7. THE Person SHALL das Wesen mit der Maus ziehen können (Ruhezustand); beim Loslassen fällt es an die Stelle und läuft von dort weiter
8. THE Overlay SHALL auf Touch-Geräten (< 768 px) standardmäßig aus sein und nie Gesten des Editors blockieren

### Requirement 3: Wesen auswählen, Name konfigurierbar

**User Story:** Als Nutzer möchte ich mein Wesen wählen und benennen.

#### Acceptance Criteria

1. THE Einstellungen SHALL mindestens die Wesen **Katze** und **Gespenst** anbieten (MVP), weitere sind als Sprite-Paket nachrüstbar
2. THE Einstellungen SHALL einen Namen erlauben; Standard `Slay`, 1–30 Zeichen, getrimmt, ohne Steuerzeichen; leer fällt auf `Slay` zurück
3. THE Name SHALL in Sprechblasen, Erinnerungen und im Tooltip erscheinen
4. THE Einstellungen SHALL Größe (klein/mittel/groß) und Tempo (langsam/normal/schnell) anbieten

### Requirement 4: Animierte Reaktion auf die Vault

**User Story:** Als Nutzer möchte ich, dass das Wesen zum Geschehen in meiner Vault passt.

#### Acceptance Criteria

1. THE Zustandsautomat SHALL mindestens diese Zustände kennen: `idle`, `walk`, `sleep`, `play`, `inspect`, `happy`, `remind`
2. WHEN länger als 5 min keine Eingabe erfolgt ist, SHALL das Wesen einschlafen; bei der nächsten Eingabe wacht es auf
3. WHEN eine Notiz gespeichert wird, SHALL das Wesen kurz `happy` zeigen
4. WHEN eine neue Notiz entsteht, SHALL das Wesen zu einer Ruhezone in der Nähe laufen und `inspect` zeigen
5. WHILE der Mauszeiger sich im Fenster bewegt und das Wesen `idle` ist, SHALL es mit niedriger Wahrscheinlichkeit dem Zeiger folgen oder danach „greifen" (`play`); es folgt dem Zeiger nie in den Editor
6. THE Ereignisquellen SHALL die bestehenden Bridges nutzen (`realtimeVaultBridge`, Tab-Aktivierung, Editor-Updates), UND SHALL keine zweite Ereignisleitung neben ihnen bauen
7. THE Animationen SHALL `prefers-reduced-motion` beachten: dann nur Standbilder mit Zustandswechsel, keine Bewegung

### Requirement 5: Erinnerungen

**User Story:** Als Nutzer möchte ich vom Wesen an Pausen, Dehnübungen und die Daily erinnert werden.

#### Acceptance Criteria

1. THE Wesen SHALL eine **Pausen-Erinnerung** liefern: Intervall einstellbar (Standard 50 min Arbeitszeit), nur aktive Zeit zählt
2. THE Wesen SHALL **Dehn-/Entspannungsübungen** vorschlagen (Liste eingebaut, pro Übung an/aus, DE/EN)
3. THE Wesen SHALL an die **Daily Note** erinnern, wenn die Notiz des Tages fehlt; Uhrzeit einstellbar, Standard 10:00; Klick auf die Sprechblase öffnet/erstellt sie über den bestehenden `dailyNoteService`
4. THE Erinnerungen SHALL einzeln ein- und ausschaltbar sein, UND SHALL Ruhezeiten (Standard 22:00–07:00) respektieren
5. THE Sprechblase SHALL „Später" (Snooze, einstellbar), „Erledigt" und „Aus für heute" anbieten
6. THE Erinnerung SHALL nie den Fokus aus dem Editor nehmen und nie ein modales Fenster öffnen

### Requirement 6: Wörter zählen

**User Story:** Als Nutzer möchte ich, dass das Wesen meine Wörter zählt.

#### Acceptance Criteria

1. THE Wesen SHALL die im Tagesverlauf geschriebenen Wörter zählen (Zuwachs im aktiven Editor, kein Zählen von Löschen oder Einfügen großer Blöcke über 500 Wörter am Stück)
2. THE Einstellungen SHALL ein Tagesziel (Standard aus) und die Anzeige erlauben: nie / bei Klick / in der Sprechblase beim Erreichen
3. WHEN das Ziel erreicht ist, SHALL das Wesen genau einmal pro Tag feiern (`happy`)
4. THE Tageszähler SHALL lokal pro Nutzer und Tag gespeichert werden und nach Mitternacht (lokale Zeit) zurückgesetzt werden

### Requirement 7: Konfiguration

**User Story:** Als Nutzer möchte ich alles einstellen können, und die Einstellungen sollen mir folgen.

#### Acceptance Criteria

1. THE Einstellungen SHALL pro Nutzer **und Vault** gespeichert werden (`vaultSettingsStore`, Feld `companion`), wie die Konfiguration von Git-Sync und Mail-Import vault-spezifisch ist; localStorage nur als Cache (Projektregel)
2. THE Feld `companion` SHALL als Ganzes geschrieben werden; der Patch lässt andere Vault-Einstellungen unberührt und aktualisiert über SSE `preferences:change` andere Sitzungen (bestehender Mechanismus)
3. THE Backend SHALL das Feld `companion` per Zod validieren (Längen, Enums, Zeitformat `HH:mm`, Zahlenbereiche); unbekannte Felder werden verworfen, fehlende Felder bekommen ihren Standard
4. THE Einstellungen SHALL einen Knopf „Zurücksetzen" haben

### Requirement 8: Neuer Hauptbereich „Integrationen"

**User Story:** Als Nutzer möchte ich Companion, Git-Sync und Mail-Import in einem gemeinsamen Hauptbereich finden.

#### Acceptance Criteria

1. THE Einstellungen SHALL eine neue Kategorie `integrations` (Anzeige „Integrationen") mit den Abschnitten `companion`, `git-sync`, `mail-import` bekommen
2. THE Abschnitte `git-sync` und `mail-import` SHALL aus der Kategorie `vault` in `integrations` umziehen; ihre Gates (`feature`, `requiresVault`) bleiben unverändert
3. THE Abschnitt `companion` SHALL `requiresVault: true` haben (vault-spezifisch wie Git-Sync und Mail-Import) und `feature: 'companion'` tragen
4. WHEN gespeicherter Navigationszustand (`sessionStorage`) oder ein Deep-Link noch `vault/git-sync` oder `vault/mail-import` nennt, SHALL er auf `integrations/...` abgebildet werden
5. THE Kategorie SHALL für alle Nutzer sichtbar sein; Abschnitte ohne passenden Vault oder ohne Feature erscheinen wie bisher deaktiviert
6. THE Befehle der Kommandopalette und Hinweise, die auf den alten Ort verweisen, SHALL angepasst werden
7. THE Texte SHALL in `de.ts` und `en.ts` stehen (identische Struktur)

### Requirement 9: Barrierefreiheit und Leistung

**User Story:** Als Nutzer möchte ich, dass Companion weder Screenreader noch Rechner belastet.

#### Acceptance Criteria

1. THE Wesen SHALL `aria-hidden="true"` tragen; Erinnerungen SHALL zusätzlich in einer `role="status" aria-live="polite"`-Region stehen
2. THE Erinnerungsbubble SHALL per Tastatur bedienbar sein (Tab, Enter, Escape)
3. THE Animation SHALL über `requestAnimationFrame` oder CSS laufen und pausieren, wenn der Tab verborgen ist (`visibilitychange`)
4. THE Overlay SHALL höchstens ein DOM-Element für das Wesen und eines für die Bubble besitzen
5. THE Tastatur SHALL eine Funktion „Companion ein/aus" als Befehl anbieten (Kommandopalette, konfigurierbarer Hotkey)

### Requirement 10: Datenschutz

**User Story:** Als Nutzer möchte ich, dass Companion keine Notizinhalte verschickt.

#### Acceptance Criteria

1. THE Companion SHALL keine Notizinhalte an externe Dienste senden und keine neue Netzwerkverbindung öffnen
2. THE Wörterzähler SHALL nur Zahlen speichern, nie Text
3. THE Sprechblasen SHALL Notiztitel nur lokal im Browser anzeigen

## Optionale Erweiterungen (nach dem MVP)

Jede optionale Erweiterung ist ein eigener, einzeln lieferbarer Abschnitt in `tasks.md`.

### Optional A: Weitere Wesen

Hund, Eule, Axolotl als Sprite-Pakete; Auswahlvorschau in den Einstellungen.

### Optional B: Eigene Erinnerungen

Eigener Text, Uhrzeit oder Wiederholung (täglich, Wochentage), max. 20 Stück.

### Optional C: Aufgaben-Erinnerung

Offene `- [ ]`-Aufgaben der Daily Note in der Sprechblase nennen; Klick springt zur Zeile.

### Optional D: Stimmung und Pflege

Füttern und Streicheln per Klick; Stimmung 0–100, sinkt bei langer Abwesenheit, steigt bei Schreiben und Pflege. Kein Tod, keine Strafe.

### Optional E: Serien und Erfolge

„7 Tage in Folge geschrieben", Wörter-Meilensteine; kleine Abzeichen in den Einstellungen.

### Optional F: Fokus-Modus

Pomodoro-Timer (Arbeit/Pause); Wesen schläft während der Arbeit und weckt zur Pause.

### Optional G: Notiz des Tages

Das Wesen „findet" eine zufällige alte Notiz und bietet an, sie zu öffnen (nutzt `slatebase:open-random-note`).

### Optional H: Untersuchen echter Dinge

`inspect` läuft zu einem konkreten Ort: dem Dateiexplorer-Eintrag der neuen Notiz oder einem Graph-Knoten.

### Optional I: Töne

Leises Miauen u. Ä.; standardmäßig aus, Lautstärke einstellbar.

### Optional J: Mehrere Wesen und Plugin-API

Mehrere Wesen gleichzeitig; Plugins können über eine kleine API Zustände auslösen.

### Optional K: Eigene Wesen

Sprite-Sheet als Vault-Datei (`.obsidian/companion/<id>/`) laden; Größen- und Formatprüfung, nur Bilder.

### Optional L: Zwischen Geräten

Zustand (Stimmung, Serien) kontoweit synchronisieren; im MVP bleibt Tageszähler lokal.
