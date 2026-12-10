---
tags: [features]
---

# Chat-Videoanrufe

Im [[Features/Chat|Chat]] kannst du einen anderen Nutzer per Video anrufen. Bild und Ton gehen **direkt von Browser zu Browser** (WebRTC). Der Server vermittelt nur die Signale zum Verbindungsaufbau und speichert nichts.

> [!warning] Nur im gleichen Netzwerk
> Es gibt keinen STUN- oder TURN-Server. Ein Anruf klappt deshalb nur, wenn beide Personen im selben Netzwerk sind (zum Beispiel im Büro-WLAN oder VPN). Über getrennte Heimnetze kommt keine Verbindung zustande.

> [!tip] Feature-Toggle
> Videoanrufe hängen vom Feature-Toggle `chat-video` ab. Es ist standardmäßig **aus**. Ein Administrator schaltet es unter [[Admin/Feature-Toggles]] ein. Außerdem muss `chat` an sein.

---

## Voraussetzungen

- Eine Konversation mit genau **zwei** Personen (kein Gruppenanruf)
- HTTPS oder `localhost`, sonst gibt der Browser die Kamera nicht frei
- Erlaubnis für Kamera und Mikrofon im Browser
- Beide Personen sind in Slatebase angemeldet

---

## Anrufen und annehmen

1. Öffne eine Zwei-Personen-Konversation im Chat.
2. Klicke auf das Kamera-Symbol.
3. Die andere Person sieht auf jeder Seite von Slatebase ein Anruffenster.
4. Sie klickt auf **Annehmen** oder **Ablehnen**.

Während des Gesprächs kannst du das Mikrofon stummschalten, die Kamera ausschalten und auflegen.

---

## Bekannte Grenzen

- Hat die andere Person zwei Tabs offen, klingeln beide.
- Der Klingelton ertönt erst, wenn auf der Seite einmal geklickt oder getippt wurde (Browser-Regel).
- Es gibt keine Gruppenanrufe.
- Signale, die älter als 30 Sekunden sind, werden verworfen.

---

> [!todo] Übung
> Bitte einen Kollegen im selben Netzwerk, den Anruf anzunehmen. Probiere Stummschalten und Kamera aus.

---

## Verwandte Features

- [[Features/Chat]] — Konversationen und Nachrichten
- [[Admin/Feature-Toggles]] — `chat-video` einschalten
