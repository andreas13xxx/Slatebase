# WhatsApp

Slatebase kann ein Telefon wie bei WhatsApp Web verbinden, die Chats mitlesen, in einem Tab anzeigen und als
Markdown-Notizen in einen eigenen Vault schreiben. Der Schalter `whatsapp` ist **aus** und braucht einen
Neustart (cold); ein Admin schaltet ihn unter Admin → Funktionen ein.

## Wichtig vorab

- **Inoffiziell.** Für private Nummern gibt es keine offizielle Schnittstelle. Slatebase nutzt die Bibliothek
  [Baileys](https://github.com/WhiskeySockets/Baileys), die das WhatsApp-Web-Protokoll nachbaut. Das verstößt
  gegen die Regeln von WhatsApp. **WhatsApp kann die Nummer sperren.** Die Einstellungen sagen das vor dem
  Verbinden.
- **Nur lesen.** Das Modul sendet keine Nachrichten und markiert keinen Chat als gelesen. Es schaltet dich auch
  nicht „online“ (`markOnlineOnConnect: false`). Die Zustellbestätigungen, die das Protokoll beim Empfang selbst
  verschickt, bleiben.
- **Der Login-Schlüssel ist ein Zugang zu deinem WhatsApp.** Er liegt verschlüsselt auf dem Server
  (siehe „Sicherheit“). Wer den Server und den Modul-Schlüssel hat, hat auch ihn.

## Einrichten

1. Einstellungen → Integrationen → **WhatsApp**.
2. **Ziel-Vault** wählen (nur eigene Vaults) und den Zielordner prüfen.
3. **Telefon verbinden.** Es erscheint ein QR-Code. Auf dem Telefon: WhatsApp → Einstellungen → Verknüpfte
   Geräte → Gerät hinzufügen → Code scannen.
4. Nach dem Verbinden lädt WhatsApp den Verlauf nach. Der Fortschritt steht in den Einstellungen.
5. **Chats ansehen** öffnet den Tab, **In den Vault importieren** schreibt die Notizen.

Die Verbindung bleibt nach einem Neustart des Servers bestehen. **Trennen** schließt die Verbindung und behält
den Login. **Abmelden und alles löschen** meldet das Gerät bei WhatsApp ab und löscht Schlüssel, gespeicherte
Chats und den Import-Merker; Notizen im Vault bleiben.

## Was gespeichert wird

| Was | Wo | Hinweis |
|---|---|---|
| Einstellungen | `data/whatsapp/config/<userId>.json` | inkl. Ziel-Vault |
| Login-Schlüssel | `data/whatsapp/auth/<userId>/` | je Schlüssel eine verschlüsselte Datei, Modus 0600 |
| Chats und Nachrichten | `data/whatsapp/chats/<userId>/` | höchstens 20 000 Nachrichten je Chat, 2 000 Chats |
| Was schon importiert ist | `data/whatsapp/imported/<userId>/` | eine ID je Zeile |

Medien (Bilder, Sprachnachrichten, Dokumente) werden **nicht** heruntergeladen. In Ansicht und Notiz steht ein
Platzhalter wie `[Bild]`. Die Daten unter `data/whatsapp/` liegen außerhalb der Vaults und reisen nicht per
Git-Sync; nur die importierten Notizen liegen im Vault (und erscheinen im Activity-Log mit dem Ursprung „WhatsApp“).

## Notizen im Vault

`<Zielordner>/<Chatname>/YYYY-MM-DD.md`, eine Datei je Tag (in der eingestellten Zeitzone):

```
# Anna – 2026-03-10

- **13:00** Anna: Hallo
- **13:01** Ich: Hallo zurück
  zweite Zeile derselben Nachricht
```

Der Import hängt nur ans Ende an. Text, den du selbst in die Notiz geschrieben hast, bleibt. Ein zweiter Import
fügt nur neue Nachrichten hinzu. Fällt das Schreiben einer Notiz aus, bleiben bereits geschriebene Tage
erhalten und die Nachrichten des fehlgeschlagenen Tages werden beim nächsten Import erneut versucht (in dem
seltenen Fall, dass die Datei schon geschrieben, der Merker aber nicht, kann eine Nachricht doppelt stehen).

## Sicherheit

- Schlüssel: AES-256-GCM mit dem Modul-Schlüssel (`SLATEBASE_MODULE_SECRET_KEY` oder `data/.module-secret-key`),
  wie der Modul-Secret-Store. Eine Datei, die sich nicht entschlüsseln lässt, gilt als fehlend und wird
  gewarnt; bei den Zugangsdaten heißt das: neu verbinden.
- Der QR-Text steht nur im Status der Anfrage (`Cache-Control: no-store`) und im Speicher, nie auf der Platte.
- Baileys-Logs enthalten private Daten. Ein Adapter reicht nur den Text von Warnungen und Fehlern weiter.
- Die Routen liegen auf Nutzer-Ebene (`/api/v1/whatsapp/*`, siehe `VAULT-ROUTE-AUTHORIZATION.md`). Der Ziel-Vault
  muss dem Nutzer gehören; das wird bei jedem Import geprüft.
- Wird ein Nutzer gelöscht, werden Schlüssel, Chats, Merker und Einstellungen entfernt. War seine Verbindung
  zu dem Zeitpunkt nicht offen, kann WhatsApp nicht benachrichtigt werden: das Gerät bleibt dann in der Liste
  der verknüpften Geräte auf dem Telefon, bis es dort entfernt wird.

## Grenzen (Schritt 1)

- Kein Senden, keine Medien, keine Gruppenmitglieder-Namen aus dem Adressbuch (es zählt der Anzeigename, den
  jemand selbst gesetzt hat, sonst die Nummer).
- Eine Nachricht, die WhatsApp erst später entschlüsseln lässt, kann fehlen, bis der Absender sie erneut sendet.
- Ein Schlüsselspeicher mit Tausenden Dateien (viele Chats/Gruppen) ist langsamer beim Start; ein
  Server-Neustart verbindet alle Nutzer nacheinander.
