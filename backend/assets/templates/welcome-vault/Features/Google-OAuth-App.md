---
tags: [features]
---

# Eigene Google-OAuth-App anlegen

Damit du dich in **Kalender** und **Mail-Import** mit Google anmelden kannst, nutzt jeder Vault eine OAuth-App, die **du selbst** bei Google anlegst. Slatebase liefert keine mit, und auch der Server-Administrator trägt keine für dich ein: Client-ID und Client-Secret gehören zu deinem Vault, und nur du als Besitzerin oder Besitzer siehst und änderst sie.

Diese Anleitung führt dich einmal durch alle Schritte. Sie gilt für den Kalender und für den Mail-Import; du kannst **eine** App für beides verwenden.

> [!warning] Google ändert seine Konsole
> Menünamen und die Reihenfolge der Schritte in der Google Cloud Console ändern sich gelegentlich. Die Namen in dieser Anleitung sind deshalb vorsichtig gehalten („etwa …“). Weicht deine Konsole ab, gilt die Dokumentation von Google: [Using OAuth 2.0 for web server applications](https://developers.google.com/identity/protocols/oauth2/web-server). Teile dieser Anleitung, die nicht gegen die aktuelle Konsole geprüft wurden, sind mit **(nicht geprüft)** gekennzeichnet.

---

## Was du brauchst

- Ein Google-Konto (ein normales genügt)
- Der Slatebase-Server ist unter einer **HTTPS-Adresse** erreichbar, und der Administrator hat sie als **öffentliche Basis-Adresse** eingetragen (Server-Konfiguration → *E-Mail* → Adresse für Links). Ohne sie zeigt Slatebase keine Weiterleitungs-Adresse, und eine Anmeldung ist nicht möglich.
- Du bist **Besitzerin oder Besitzer** des Vaults

---

## Schritt 1: Weiterleitungs-Adresse notieren

1. Einstellungen (`Ctrl+,`) → **Integrationen → Kalender** oder **Mail-Import**
2. Kopiere im Abschnitt **Google-OAuth-App** die **Weiterleitungs-Adresse** (Knopf *Kopieren*)

Für jedes Feature gibt es eine eigene Adresse:

| Feature | Weiterleitungs-Adresse endet auf |
|---------|----------------------------------|
| Kalender | `/calendar-oauth/callback` |
| Mail-Import | `/mail-oauth/callback` |

Willst du eine App für beides, trägst du **beide** Adressen ein (Schritt 5).

---

## Schritt 2: Projekt anlegen

1. Öffne die [Google Cloud Console](https://console.cloud.google.com/) und melde dich an
2. Lege ein neues Projekt an (etwa *Slatebase*) und wähle es aus

---

## Schritt 3: APIs aktivieren

Aktiviere im Projekt die API für jedes Feature, das du nutzt (etwa *APIs & Dienste → Bibliothek*):

| Feature | API |
|---------|-----|
| Kalender | **Google Calendar API** |
| Mail-Import | **Gmail API** |

---

## Schritt 4: Zustimmungsbildschirm einrichten

Bevor Google eine Client-ID ausgibt, verlangt es einen Zustimmungsbildschirm (etwa *APIs & Dienste → OAuth-Zustimmungsbildschirm*; neuere Konsolen nennen den Bereich *Google Auth Platform*). **(nicht geprüft: genaue Feldnamen)**

1. Gib der App einen Namen (zum Beispiel *Slatebase*) sowie deine E-Mail-Adresse als Support- und Kontaktadresse an
2. Zielgruppe / Nutzertyp:
   - **Extern** funktioniert für jedes Google-Konto. Solange die App im Status *Testing* ist, **trage deine Google-Adresse als Testnutzer ein**, sonst verweigert Google die Anmeldung.
   - **Intern** gibt es nur innerhalb einer Google-Workspace-Organisation und braucht keine Testnutzer.
3. Fragt Google nach den Daten, auf die die App zugreift (den *Scopes*), sind das die, die Slatebase anfordert:

| Feature | Scopes |
|---------|--------|
| Kalender | `https://www.googleapis.com/auth/calendar.readonly` (nur lesen), `openid`, `email` |
| Mail-Import | `https://mail.google.com/` (nötig für den IMAP-Zugriff auf Gmail), `openid`, `email` |

> [!note] Testmodus und die 7 Tage
> Eine *externe* App im Status *Testing* funktioniert für bis zu 100 namentlich eingetragene Testnutzer, aber Google lässt ihre Refresh-Tokens nach **7 Tagen** ablaufen. Das Konto zeigt dann **Neu anmelden**. Für den Dauerbetrieb machst du die App *intern* (Google Workspace) oder durchläufst die Prüfung durch Google. Der Gmail-Scope gehört zu den *eingeschränkten* (restricted) Scopes von Google, die Prüfung ist daher aufwendig. **(nicht geprüft: aktuelle Prüfregeln)**

---

## Schritt 5: OAuth-Client-ID erstellen

1. Erstelle Anmeldedaten vom Typ **OAuth-Client-ID** (etwa *APIs & Dienste → Anmeldedaten → Anmeldedaten erstellen*)
2. Anwendungstyp: **Webanwendung**
3. Trage unter **Autorisierte Weiterleitungs-URIs** die Adresse(n) aus Schritt 1 **genau so** ein, wie Slatebase sie zeigt (mit `https://`, ohne zusätzlichen Schrägstrich am Ende)
4. Erstelle den Client. Google zeigt nun die **Client-ID** und das **Client-Secret**. Kopiere beides.

> [!tip] Eine App, zwei Features
> Trage beide Weiterleitungs-Adressen im selben Client ein und gib dieselbe Client-ID und dasselbe Secret im Kalender und im Mail-Import ein. Jeder Vault speichert seine eigene Kopie.

---

## Schritt 6: Zugangsdaten in Slatebase eintragen

1. Einstellungen → **Integrationen → Kalender** (oder **Mail-Import**) → Abschnitt **Google-OAuth-App**
2. Füge **Client-ID** und **Client-Secret** ein
3. **Speichern**

Das Secret wird verschlüsselt gespeichert und nie wieder angezeigt. Das Feld bleibt danach leer, und die Zeile *Client-Secret gesetzt* bestätigt es. Lässt du das Feld bei späteren Speichervorgängen leer, bleibt das gespeicherte Secret erhalten.

Solange nicht beides gesetzt ist, bleiben die Anmelde-Knöpfe deaktiviert und nennen den Grund.

---

## Schritt 7: Anmelden

- **Kalender:** Klicke auf **Google-Konto verbinden**
- **Mail-Import:** Klicke auf **Mit Google anmelden**

Melde dich bei Google an und erlaube den Zugriff. Google warnt im Testmodus womöglich, dass die App nicht verifiziert ist; du hast sie selbst angelegt, du kannst fortfahren. Du kehrst zu Slatebase zurück, und das Konto ist verbunden.

---

## Wenn etwas nicht klappt

| Meldung bei Google | Übliche Ursache |
|--------------------|-----------------|
| `redirect_uri_mismatch` | Die Weiterleitungs-Adresse im Google-Client weicht von der in Slatebase angezeigten ab. Kopiere sie noch einmal, Zeichen für Zeichen. |
| Zugriff blockiert / App nicht verifiziert | Deine Adresse steht nicht in der Testnutzer-Liste der App (Schritt 4), oder die App ist nicht veröffentlicht. |
| Nach einigen Tagen *Neu anmelden* | App im Status *Testing*: Google lässt die Tokens nach 7 Tagen ablaufen (Schritt 4). |

---

## Siehe auch

- [[Fortgeschritten/Integrationen/Kalender]] — die Kalender-Ansicht
- [[Fortgeschritten/Integrationen/Mail-Import]] — Mails importieren und lesen
- [[Admin/Server-Konfiguration]] — die öffentliche Basis-Adresse
