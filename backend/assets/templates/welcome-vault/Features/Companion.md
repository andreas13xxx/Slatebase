---
tags: [features]
---

# Companion

Companion ist ein kleines animiertes Wesen (Standardname **Slay**), das im Browserfenster von Slatebase lebt. Es schläft, wenn du lange nichts tust, freut sich über gespeicherte Notizen und erinnert dich an Pausen. Es ist ein eingebautes Feature, kein Plugin.

> [!tip] Feature-Toggle
> Companion hängt vom Feature-Toggle `companion` ab (standardmäßig **an**, siehe [[Admin/Feature-Toggles]]). Unter 768 px Fensterbreite (Smartphone) ist es aus. Außerdem lässt es sich pro Nutzer und Vault ein- und ausschalten.

---

## Was das Wesen macht

- **Schlafen:** Nach 5 Minuten ohne Eingabe rollt es sich in einem Körbchen ein. Die nächste Eingabe weckt es.
- **Freuen:** Speicherst du eine Notiz, zeigt es kurz Freude.
- **Untersuchen:** Entsteht eine neue Notiz, läuft es hin und schaut sie an (im Datei-Explorer oder im Graph).
- **Spielen:** Es folgt dem Mauszeiger, spielt damit und schiebt ein Wollknäuel.
- **Verstecken:** Es versteckt sich hinter Werkzeugleiste, Seitenleisten oder Statusleiste und schaut wieder hervor.

- **Gedankenblasen:** Kleine Blasen ohne Knöpfe zeigen Hunger, Schnurren, Träume, Mahlzeiten oder eine laufende Fokus-Sitzung. Sie erscheinen selten und nie über einer Sprechblase.

---

## Pflegemenü und Streicheln

- **Rechtsklick auf das Wesen** öffnet das Pflegemenü: füttern (mit Hinweis, wann es wieder Hunger hat), streicheln, Fokus-Sitzung starten, ausschalten.
- **Streicheln mit der Maus:** Bewege den Zeiger über das ruhende Wesen.
- Streicheln und das Menü gibt es auch als Befehl in der [[Features/Command Palette|Befehlspalette]].

---

Es liegt in einer Ebene über der App, die Klicks durchlässt. Es steht nie auf dem Bereich, in dem du gerade schreibst. Tippst du, wird es klein oder blendet sich aus (einstellbar). Du kannst es mit der Maus ziehen, wenn es ruht. Bei „Bewegung reduzieren" im Betriebssystem bleibt es stehen und wechselt nur das Bild.

---

## Erinnerungen

Das Wesen zeigt Erinnerungen in einer Sprechblase:

| Erinnerung | Verhalten |
|------------|-----------|
| Pause | Nach einer einstellbaren Arbeitszeit (Standard 50 Min). Nur aktive Zeit zählt. |
| Dehnen / Entspannen | Übungen, einzeln an- und abschaltbar |
| Daily Note fehlt | Zu einer festen Uhrzeit. Ein Klick öffnet oder erstellt die Notiz. |
| Tagesziel Wörter | Optional. Es zählt nur das Wachstum der offenen Notiz. |
| Eigene Erinnerungen | Bis zu 20 eigene Texte |

Mit **Ruhezeiten**, **Schlummern** und **Heute nicht mehr** steuerst du, wann es still bleibt.

---

## Einstellungen

Öffne **Einstellungen → Integrationen → Companion**. Jede Änderung wirkt sofort.

- **Figur:** Katze, Gespenst, Hund, Eule oder Axolotl
- **Name, Größe und Tempo**
- **Beim Tippen:** ausblenden, verkleinern oder nichts tun
- **Seiten-Wesen:** bis zu zwei weitere Figuren
- **Eigene Figur:** eine SVG-Datei unter `.obsidian/companion/<id>/creature.svg`. Sie wird geprüft und nur als Bild gezeigt.
- **Fokus-Sitzungen:** ein Pomodoro-Timer
- **Füttern und Streicheln:** die Laune sinkt nie unter eine Untergrenze
- **Serien und Abzeichen**
- **Töne:** kurze erzeugte Klänge, standardmäßig aus

---

## Datenschutz

Companion speichert nur Zahlen und Daten, **keinen Notiztext**. Es nutzt kein Netzwerk.

---

## Für Plugin-Autoren

Plugins können das Wesen sprechen lassen:

```js
window.slatebaseCompanion.say("Sicherung fertig!");
```

---

> [!todo] Übung
> 1. Öffne **Einstellungen → Integrationen → Companion** und wähle eine andere Figur.
> 2. Gib ihr einen neuen Namen.
> 3. Speichere eine Notiz und sieh dir die Reaktion an.
> 4. Stelle die Pausen-Erinnerung auf 1 Minute und warte ab.

---

## Verwandte Features

- [[Features/Einstellungen]] — Wo die Companion-Einstellungen liegen
- [[Features/Vorlagen und Daily Notes]] — Die Daily-Note-Erinnerung öffnet diese Notiz
- [[Admin/Feature-Toggles]] — Feature serverweit ein- und ausschalten
