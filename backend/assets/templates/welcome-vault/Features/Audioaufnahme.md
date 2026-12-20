---
tags: [features]
---

# Audioaufnahme

Die Audioaufnahme speichert, was das Mikrofon hört, als Audiodatei im Vault und fügt ein abspielbares [[Features/Embeds|Embed]] in die geöffnete Notiz ein. Sie arbeitet wie das Kern-Plugin **Audioaufnahme** von Obsidian, auch die Befehls-IDs sind gleich (`audio-recorder:start`, `audio-recorder:stop`). Es wird nichts transkribiert, und es ist keine Server-Funktion nötig.

---

## Voraussetzungen

- Ein Vault mit Schreibrecht ist ausgewählt
- Mikrofonzugriff im Browser und eine sichere Verbindung (HTTPS). Ohne HTTPS gibt der Browser das Mikrofon nicht frei
- Eine Notiz im Bearbeitungsmodus, wenn das Embed eingefügt werden soll. Ohne offene Notiz wird die Datei trotzdem gespeichert

---

## Aufnehmen

1. Öffne die [[Features/Command Palette]] (`Strg+P`) und wähle **Audioaufnahme: Aufnahme starten**
2. Erlaube den Mikrofonzugriff, wenn der Browser fragt
3. Ein Panel zeigt die laufende Zeit
4. Wähle **Audioaufnahme: Aufnahme beenden** oder klicke im Panel auf **Aufnahme beenden**
5. Die Datei wird gespeichert und `![[Recording 20261220201500.webm]]` an der Cursorposition eingefügt

---

## Dateiname und Ordner

Die Datei heißt wie in Obsidian: `Recording JJJJMMTThhmmss.webm`, in deiner lokalen Zeit. Safari und iOS nehmen stattdessen als `.m4a` auf. Sie landet im Anhänge-Ordner des Vaults (siehe [[Features/Vorlagen und Daily Notes]]).

---

## Eine vorzeitig beendete Aufnahme wird trotzdem gespeichert

Slatebase behält das Audio, statt es zu verwerfen, wenn:

- das Mikrofon weggenommen wird (Headset abgezogen, Anruf auf einem Mobilgerät)
- du die Seite schließt oder neu lädst

Der Hinweis sagt dann, dass die Aufnahme unterbrochen und gespeichert wurde. Beim Schließen der Seite gilt „nach Möglichkeit“: Der Browser kann den Upload abbrechen. Schlägt der Upload fehl, wird die Aufnahme stattdessen auf dein Gerät heruntergeladen.

> [!warning] Mobile Browser
> iOS und Android können eine Aufnahme pausieren, wenn der Bildschirm ausgeht oder du die App wechselst. Lass die Seite geöffnet und den Bildschirm an, solange du aufnimmst.

---

> [!todo] Übung
> Nimm in einer neuen Notiz zehn Sekunden auf, beende die Aufnahme und spiele das Embed ab. Starte dann eine zweite Aufnahme und lade die Seite neu. Prüfe, ob die zweite Datei im Anhänge-Ordner liegt.

---

## Verwandte Features

- [[Features/Diktieren]] — Sprache in Text statt in eine Datei umwandeln
- [[Features/Embeds]] — Wie die Aufnahme als Embed abgespielt wird
- [[Features/Command Palette]] — Beide Befehle der Aufnahme werden von hier ausgelöst
