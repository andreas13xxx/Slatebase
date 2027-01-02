# WhatsApp

Slatebase kann ein Telefon wie bei WhatsApp Web verbinden, die Chats mitlesen, in einem Tab anzeigen und als
Markdown-Notizen in einen eigenen Vault schreiben. Der Schalter `whatsapp` ist **an** (Voreinstellung) und braucht für
eine Änderung einen Neustart (cold); ein Admin schaltet ihn unter Admin → Funktionen aus. Ohne Telefon-Verbindung
passiert nichts: es wird nichts gestartet, bis jemand in den Einstellungen verbindet.

## Wichtig vorab

- **Inoffiziell.** Für private Nummern gibt es keine offizielle Schnittstelle. Slatebase nutzt die Bibliothek
  [Baileys](https://github.com/WhiskeySockets/Baileys), die das WhatsApp-Web-Protokoll nachbaut. Das verstößt
  gegen die Regeln von WhatsApp. **WhatsApp kann die Nummer sperren.** Die Einstellungen sagen das vor dem
  Verbinden.
- **Senden nur auf deinen Klick.** Das Modul schickt nie von selbst etwas. Eine Nachricht geht nur ab, wenn du im
  Chat-Tab auf „Senden“ drückst: Text oder eine Datei (Bild, Video, Audio, Dokument, bis 25 MB), auch als
  Antwort auf eine Nachricht, und nur in einen Chat, der schon gespeichert ist (nicht an beliebige Nummern).
  Höchstens 20 pro Minute. Es markiert keinen Chat als gelesen und schaltet dich nicht
  dauerhaft „online“ (`markOnlineOnConnect: false`). Nur solange du einen Chat ansiehst, geht die Verbindung für „zuletzt online“ auf „available“ und fällt nach 2 Minuten ohne Anfrage zurück (sonst schweigt das Telefon nicht mehr bei neuen Nachrichten). Die Zustellbestätigungen, die das Protokoll beim Empfang selbst
  verschickt, bleiben. Wer viel oder automatisch sendet, riskiert die Sperre am meisten.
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
Chats, Medien und den Import-Merker; Notizen im Vault bleiben. Geht das nur bei offener Verbindung: war sie zu, kann
WhatsApp nicht benachrichtigt werden, und die Einstellungen sagen, dass du das Gerät auf dem Telefon selbst entfernen musst.

## Dateien senden, antworten, alte Medien laden

- **Datei senden:** im Chat auf die Dateiauswahl klicken, der Text im Feld wird zur Bildunterschrift. Bilder, Videos
  und Audio gehen als solche, alles andere als Dokument. Der Typ kommt aus derselben Liste wie beim Empfang
  (`image/svg+xml` wird also ein Dokument, kein Bild); der Dateiname wird von Pfaden und Steuerzeichen befreit.
  Vorschaubilder erzeugt Baileys nur, wenn die optionalen Pakete `sharp` oder `jimp` da sind; ohne sie geht die Datei
  ohne Vorschau raus.
- **Nachrichtenmenü:** Jede Nachricht hat unten rechts einen Dreipunkt-Knopf. Das Menü (Pfeiltasten, Enter, Esc)
  enthält „Antworten“, „Importieren“ und, wenn das Medium nur auf dem Telefon liegt, „Medium laden“. Die Blase ist
  so breit wie ihr Inhalt (höchstens 70 %). In Gruppen steht bei der letzten eingehenden Nachricht eines Absenders
  ein Avatar; das Bild gibt es nur, wenn mit dem Absender auch ein Chat gespeichert ist, sonst Initiale und Farbe. Die Farbe kommt aus dem Anzeigenamen (sonst aus der ID); ist eine `@lid`-ID noch nicht einer Nummer zugeordnet, kann dieselbe Person kurzzeitig ohne Bild und als zwei Folgen erscheinen. Ein Rechtsklick auf die Nachricht öffnet dasselbe Menü an der Mausposition (Links und Textauswahl behalten das Browser-Menü).
- **Emoji-Reaktionen:** Oben im Nachrichtenmenü steht eine Leiste mit sechs Schnell-Emojis (👍 ❤️ 😂 😮 😢 🙏) und
  „Mehr“ (dasselbe Emoji-Feld wie im Nachrichtenfeld). Ein Klick sendet die Reaktion; derselbe Emoji noch einmal nimmt
  sie zurück. Eine Person hat je Nachricht eine Reaktion, eine neue ersetzt die alte. Unter der Blase stehen kleine Chips
  je Emoji mit Anzahl (Tooltip und Screenreader-Text nennen die Namen, die eigene Reaktion ist hervorgehoben). Fremde
  Reaktionen und Reaktionen vom Telefon kommen live (`messages.upsert` mit `reactionMessage` und `messages.reaction`).
  Eine Reaktion zählt nicht als Nachricht: kein Ungelesen, keine Vorschau in der Chatliste, kein Import in den Vault.
  Senden geht nur bei offener Verbindung (sonst ist die Leiste gesperrt und nennt den Grund) und höchstens 10 Reaktionen
  je Minute und Nutzer (danach `429` mit Grund; die Route selbst lässt 20 je Minute zu). Der Schlüssel der Zielnachricht trägt die Original-Adresse der Nachricht
  (`origin.chat`, bei Gruppen `origin.sender`), nicht die gespeicherte Nummer. Eine Reaktion, deren Nachricht noch nicht
  gespeichert ist (die Ereignisse können in beliebiger Reihenfolge kommen), wartet bis zu 60 Sekunden (höchstens 200 je
  Chat, nur im Speicher) und wird beim Speichern der Nachricht übernommen; danach wird sie verworfen. Bekannte Grenzen:
  bereits bestehende Reaktionen in der Verlaufs-Synchronisation (`WAMessage.reactions`) beim Koppeln werden nicht
  gelesen; eine spät eintreffende ältere eigene Reaktion kann eine zurückgenommene wieder zeigen (kein Grabstein);
  ob WhatsApp eine Reaktion mit LID-Adresse annimmt, ist nur gegen die Baileys-Typen geprüft, nicht mit einem echten
  Konto. Als Reaktion gilt genau ein Emoji (ein Graphem); Ziffern, `#` und `*` nur als Keycap. Die Schreibweise mit und
  ohne U+FE0F (❤) zählt als dieselbe Reaktion. Reaktionen von LID und Nummer derselben Person werden zu einer. Bei Live-Updates wird nur die neueste Seite der Nachrichten neu gelesen;
  die Reaktion auf eine weit zurückliegende, nachgeladene Nachricht erscheint nach erneutem Öffnen des Chats.
- **Antworten:** „Antworten“ an einer Nachricht zitiert sie. Zitiert wird der gespeicherte Text (oder `[image]`
  usw.), höchstens 200 Zeichen.
- **Alte Medien laden:** Medien, die beim Eintreffen nicht geladen wurden (Verlauf beim Verbinden, fehlgeschlagener
  Download, voller Speicher), haben im Chat eine Schaltfläche „Medium laden“. Der Server hält dafür nur den
  Verweis bereit (Medienschlüssel und Pfad, nie im Client sichtbar). WhatsApp-Links laufen ab; dann bittet der
  Server das Telefon, die Datei neu hochzuladen, das klappt nur, wenn es online ist. Sonst kommt „nicht mehr
  abrufbar“.

Route: `PUT /api/v1/whatsapp/chats/:chatId/messages/:messageId/reaction`, Body `{ "emoji": "👍" }`; der leere Text
(`""`) nimmt die Reaktion zurück. Nur Emoji, höchstens 32 Zeichen; `204` bei Erfolg, `400` ungültig, `404` Chat (`CHAT_NOT_FOUND`) oder
Nachricht (`MESSAGE_NOT_FOUND`) unbekannt, `409` nicht verbunden, `429` zu schnell. Gleiche Anmeldung und Besitzprüfung wie die anderen Routen
(alles gehört dem angemeldeten Nutzer).

## Medien und ihre Sicherheit

Der Absender bestimmt, welchen Typ ein Medium angibt (`image/svg+xml`, `text/html` …). Slatebase vertraut dem nicht:

- Nur eine kurze Liste (JPEG, PNG, GIF, WebP, OGG, MP3, M4A, AAC, MP4, WebM) wird inline gezeigt. Die Endung
  kommt aus dieser Liste, nicht aus dem Dateinamen.
- PDF und alles andere wird als Download ausgeliefert (`application/octet-stream`). Endungen wie `html`, `svg`,
  `js`, `exe` werden nie übernommen (`.bin`).
- Die Auslieferung hat `X-Content-Type-Options: nosniff` und `Content-Security-Policy: default-src 'none'; sandbox`.
- Der Dateiname ist `<Nachrichten-ID>.<Endung>` (Zeichen gefiltert); ein Routenparameter kann den Ordner nicht verlassen.

**Vorschaubilder:** Bilder und Videos tragen bei WhatsApp ein kleines JPEG mit (`jpegThumbnail`, etwa 100 px). Slatebase
speichert es neben dem Medium als `<Nachrichten-ID>.thb` (höchstens 64 KB; ein größeres, leeres oder nicht-JPEG-Bild
wird verworfen) und zählt es zur Quota. Es kommt mit der Nachricht und braucht keinen Download, also auch bei Videos des
Verlaufs, zu großen oder wegen voller Quota nicht gespeicherten Videos. Die Nachricht trägt dafür `thumb: true`. Die Route
`GET /api/v1/whatsapp/chats/:chatId/messages/:messageId/thumb` liefert es immer als `image/jpeg` (Magic-Bytes `FFD8`
werden beim Speichern und Ausliefern geprüft) mit `nosniff`, gleicher Anmeldung und Besitzerprüfung wie das Medium;
ohne Vorschau antwortet sie mit 404. Im Chat und im Medienpanel erscheint ein Video mit Vorschau und Play-Symbol; das
ganze Video wird erst beim Klick geladen. Nicht jede Nachricht hat ein Vorschaubild (alte oder weitergeleitete oft nicht);
Nachrichten, die vor dieser Funktion gespeichert wurden, haben zunächst keins, weil es damals verworfen wurde (siehe
„Vorschauen nachladen“ unten). Beim Zusammenführen
zweier Chats ziehen die Vorschaubilder mit um, das Merkmal `thumb` bleibt erhalten. Ein Standbild per `ffmpeg` gibt es
nicht. Der Import in den Vault legt das Vorschaubild nicht ab.

Die Antwort trägt `Cache-Control: private, no-store` wie das Medium; der Browser hebt Vorschaubilder nicht auf. Das Bild
wird auch für eine bekannte Nachricht ohne Vorschau gespeichert, wenn sie noch einmal mit Vorschaubild ankommt (zweiter
Verlauf, Nachladen); hat sie schon eins, entsteht keine zweite Datei, und es gibt nie ein Vorschaubild ohne gespeicherte
Nachricht. Ist das Bild nicht ladbar, zeigt der Chat `[Bild]` oder `[Video]`, das Medienpanel holt ersatzweise das Medium.
**Einmal-ansehen-Medien** (`viewOnce`) bekommen kein Vorschaubild; ihr Medium wird wie bisher behandelt.

**Vorschauen nachladen:** Der Knopf „Vorschauen nachladen“ im Chat-Kopf fragt das Telefon über Baileys
(`fetchMessageHistory`, „On-Demand-Verlauf“) nach den älteren Nachrichten des Chats. Die Antwort kommt später als
Verlaufspaket und enthält die Vorschaubilder; die schon gespeicherten Nachrichten bekommen sie nachträglich, es entstehen
keine doppelten Nachrichten. Ein Durchlauf schickt höchstens 10 Anfragen zu je 50 Nachrichten, jeweils ab der ältesten
eben erhaltenen Nachricht, und endet, wenn nichts mehr fehlt, WhatsApp nichts Älteres mehr liefert oder das Telefon
60 Sekunden lang nicht antwortet. Die Oberfläche nennt den Grund („WhatsApp liefert keinen Verlauf mehr“, „Das Telefon hat
nicht geantwortet“, „Verbindung beendet“, oder den Fehler der Anfrage). Die Routen: `POST` und `GET`
`/api/v1/whatsapp/chats/:chatId/previews/reload` (Start beziehungsweise Stand). **Grenzen:** WhatsApp hält nur begrenzt
alten Verlauf auf dem Telefon vor und liefert ihn nur, solange das Telefon online ist; sehr alte Nachrichten bleiben ohne
Vorschau. Die neueste Nachricht eines Chats kann nicht als Anker dienen (die Antwort enthält nur Älteres). Das Nachladen
braucht eine offene Verbindung. **Schutz des Kontos:** WhatsApp nennt keine Grenze für solche Anfragen, darum läuft je
Konto nur ein Durchlauf gleichzeitig (ein zweiter Chat bekommt „Es läuft schon ein Nachladen“), nach einem Durchlauf ruht
der Chat 10 Minuten (die Oberfläche nennt die Restzeit), und vor jeder Folgeanfrage liegt eine Pause von 5 Sekunden. Nur
die Antwort auf eine On-Demand-Anfrage (Verlaufspaket ohne Fortschritt und ohne „latest“-Kennzeichen) schaltet einen
Durchlauf weiter, nicht der normale Verlauf nach der Anmeldung. Ein Vorschaubild im Browser aus dem schon gespeicherten Video zu erzeugen (Canvas) gibt es
bewusst nicht.

## Live-Ansicht, Ungelesen und automatischer Import

- Neue Nachrichten und Änderungen der Verbindung kommen sofort im Tab an: der Server meldet sie über die
  bestehende Echtzeit-Verbindung (`whatsapp:update`, nur an den eigenen Nutzer). Es wird nichts nachgeladen, was
  nicht neu ist.
- **Ungelesen:** Live eingetroffene fremde Nachrichten zählen als ungelesen, bis du den Chat im Tab öffnest. Der
  Verlauf, den WhatsApp beim Verbinden nachliefert, und eigene Nachrichten zählen nicht. Das „gelesen“ gilt nur in
  Slatebase; WhatsApp bekommt keine Lesebestätigung.
- **Chatliste filtern:** Über der Liste stehen Filter: Alle, Ungelesen, Favoriten (am Handy angepinnte Chats),
  Gruppen und Einzelchats. Der Filter wirkt zusammen mit der Suche; ist nichts übrig, steht der Grund da („Keine
  ungelesenen Chats“). Die Wahl merkt sich der Browser (`localStorage`, Schlüssel `slatebase.whatsapp.chatFilter`).
- **Chat-Menü:** Jeder Chat hat einen Drei-Punkte-Knopf (auch per Rechtsklick, Menü-Taste oder Umschalt+F10) mit
  „Als gelesen markieren“ und „In den Vault importieren“. Anpinnen geht nur am Handy; Slatebase ändert das nicht.
- **Automatisch importieren** (Einstellung, aus): Neue Nachrichten werden etwa 30 Sekunden nach dem Eintreffen
  gesammelt in den Ziel-Vault geschrieben. Schlägt das fehl, steht der Grund im Verbindungsstatus.

## Was gespeichert wird

| Was | Wo | Hinweis |
|---|---|---|
| Einstellungen | `data/whatsapp/config/<userId>.json` | inkl. Ziel-Vault |
| Login-Schlüssel | `data/whatsapp/auth/<userId>/` | je Schlüssel eine verschlüsselte Datei, Modus 0600 |
| Chats und Nachrichten | `data/whatsapp/chats/<userId>/` | höchstens 20 000 Nachrichten je Chat, 2 000 Chats; ist die Grenze erreicht, steht das im Chat-Tab, und Nachrichten neuer Chats werden verworfen |
| Reaktionen | in der Chatdatei, je Änderung eine Zeile `{"p":"<Nachrichten-ID>","r":{"sender","emoji","ts"}}` | `sender` ist `me` oder die Absender-ID; leeres `emoji` = zurückgenommen; beim Lesen auf die Nachricht gefaltet, beim Kürzen und Zusammenführen in die Nachricht übernommen |
| Bearbeitungen, Löschungen | in der Chatdatei, je Änderung eine Zeile `{"p":"<Nachrichten-ID>","c":{"text":"…"}}` (bearbeitet, neuer Text) oder `{"p":…,"c":{"del":true}}` (für alle gelöscht) | Kommen als `protocolMessage` (`MESSAGE_EDIT`, `REVOKE`) in `messages.upsert`. Die Nachricht bekommt `edited`/`deleted`; bei „gelöscht" liefert die API keinen Text, die Datei behält ihn, spätere Importe überspringen die Nachricht. Schon importierte Notizen bleiben, wie sie waren (auch mit altem Text). Wer darf ändern: eine Bearbeitung nur der Absender der Originalnachricht; ein Löschen in einem Einzelchat ebenso, in einer Gruppe zählt das Löschen jedes Mitglieds (Admin-Löschen; es wird nur ein Merker gesetzt). Kommt die Änderung vor der Nachricht an (etwa während das Medium noch lädt), wird sie bis zu 5 Minuten gemerkt (höchstens 200 je Chat) und beim Speichern angewendet. Eine gelöschte Nachricht liefert weder Medium noch Vorschaubild, wird nicht zitiert und bekommt keine Reaktion; in der Chatliste steht „Nachricht gelöscht". Bei zitierten Antworten wird nur die Nachricht selbst übernommen; der Zitattext wird nicht gespeichert |
| Medien | `data/whatsapp/media/<userId>/` | je Chat ein Ordner, Quota 1 GB |
| Was schon importiert ist | `data/whatsapp/imported/<userId>/<vaultId>/` | eine ID je Zeile; je Ziel-Vault getrennt, ein neuer Ziel-Vault bekommt also alles von Anfang an |

**Eine Person, ein Chat:** WhatsApp kennt dieselbe Person unter der Telefonnummer (`…@s.whatsapp.net`) und unter einer
LID (`…@lid`). Slatebase speichert beides unter der Nummer. Die Zuordnung kommt aus den Nachrichten
(`remoteJidAlt`, `participantAlt`), aus den Kontakten, aus dem Verlauf und aus `lid-mapping.update`; sie liegt in
`data/whatsapp/chats/<userId>/aliases.json`. Ältere Chats, die als zwei Chats gespeichert waren, werden beim Laden
zusammengeführt (Nachrichten nach ID ohne Dubletten, dazu Medien, Profilbild und Import-Merker). Vorher kopiert
Slatebase die alten Chatdateien nach `data/whatsapp/chats/<userId>.backup-<Zeit>/`. Dieses Backup wird beim Löschen der
Daten des Nutzers mit entfernt; wer die Zusammenführung rückgängig machen will, stellt `chats.json` und `messages/`
von dort wieder her. Ein LID-Kontakt, dessen Nummer WhatsApp nicht preisgibt, bleibt ein Chat unter der LID. Wird ein Zusammenführen
unterbrochen, setzt Slatebase es beim nächsten Start fort. Bekannte Grenze: alte Gruppennachrichten behalten die
Absender-ID, unter der sie gespeichert wurden (LID oder Nummer); neue tragen die Nummer.

Medien (Bilder, Sprachnachrichten, Videos, Dokumente, Sticker) werden bei **neuen** Nachrichten sofort geladen
und unter `data/whatsapp/media/<userId>/` abgelegt: höchstens 25 MB je Datei und 1 GB je Nutzer. Ist der Platz
voll, wird die Nachricht gespeichert, das Medium nicht (der Status sagt es). Medien des Verlaufs, den WhatsApp
beim Verbinden nachliefert, und zu große Dateien bleiben zunächst Platzhalter wie `[Bild]` und lassen sich bei Bedarf
einzeln nachladen (siehe oben). Die Daten unter `data/whatsapp/` liegen außerhalb der Vaults und reisen nicht per
Git-Sync; nur die importierten Notizen liegen im Vault (und erscheinen im Activity-Log mit dem Ursprung „WhatsApp“).

## Zustellstatus (Häkchen)

Eigene Nachrichten zeigen neben der Uhrzeit den Stand: Uhr (wird gesendet), ein graues Häkchen (gesendet), zwei graue (zugestellt), zwei blaue (gelesen; bei Sprach- und Videonachrichten „abgespielt"), rotes Ausrufezeichen (nicht zugestellt, der Grund steht im Tooltip). Der Stand steht auch als Tooltip und für Screenreader in Worten; die Farbe ist nie die einzige Information. Auch vom Telefon gesendete Nachrichten bekommen ihn.

- **Nur nach oben:** ein Stand geht nie zurück (gelesen bleibt gelesen). Ein Fehler ersetzt nur „wird gesendet" und „gesendet"; ein späterer besserer Stand ersetzt den Fehler wieder.
- **Gespeichert** als Patch-Zeile je Änderung in der Chatdatei: `{"p":"<Nachrichten-ID>","st":{"s":"read"}}` (`s`: `pending`, `sent`, `delivered`, `read`, `played`, `error`; bei `error` optional `e` mit dem Grund, höchstens 120 Zeichen). Neue Nachrichten tragen `status` gleich im Datensatz. Alte Dateien lesen sich unverändert; Zusammenführen zweier Chats (LID/Nummer) und Kürzen nehmen den weitesten Stand mit. Das Backend liest die Chatdatei höchstens einmal je Chat dafür, nicht je Ereignis; Ereignisse werden 0,5 s gesammelt und je Chat in einem Schreibvorgang gespeichert, mit einem Live-Update.
- **Lesebestätigungen aus:** Wer sie in seinem WhatsApp ausschaltet, schickt keine. Der Stand bleibt dann „zugestellt". Das ist richtig; es wird nichts geraten.
- **Stand vor Nachricht:** Kommt ein Stand, bevor die Nachricht gespeichert ist, wird er bis zu 60 Sekunden (höchstens 200 je Chat) gehalten und alle 2 Sekunden erneut versucht. Ein späteres „wird gesendet" ersetzt einen Fehler nicht; erst „gesendet" oder besser tut das.
- **Gruppen:** WhatsApp meldet je Mitglied. „Zugestellt" gilt ab der ersten Zustellung. „Gelesen" gilt erst, wenn alle Mitglieder gelesen haben (Mitgliederzahl aus den Gruppendaten, ohne das eigene Konto, 10 Minuten gemerkt). Fehlt die Liste (nicht abrufbar), zählt der beste Stand: ein Leser genügt. Wer was gelesen hat, wird nicht gespeichert; die Leser einer Nachricht werden nur im Arbeitsspeicher gezählt (die letzten 2 000 Gruppen-Nachrichten). Nach einem Neustart zählt eine halb gelesene Gruppen-Nachricht neu und kann auf „zugestellt" stehen bleiben. „Abgespielt" gibt es in Gruppen nicht. Das Konto des Nutzers selbst (auch ein Zweitgerät) zählt nicht als Leser, LID und Nummer eines Mitglieds sind ein Leser. Nur die Quittungen der Mitglieder setzen „zugestellt"/„gelesen"; ein `messages.update` für eine Gruppe darf nur „gesendet", „wird gesendet" oder „Fehler" setzen. Eine eigene Gruppen-Nachricht, die aus dem Verlauf oder vom Telefon kommt, übernimmt ihren Stand (auch „gelesen") ohne Zählung. Ändert sich die Mitgliederzahl innerhalb der 10 Minuten, kann „gelesen" zu früh oder nie erscheinen.
- **Verlauf:** Nachrichten aus dem Verlaufs-Abgleich tragen einen Stand nur, wenn WhatsApp ihn mitschickt; ein Fehler wird daraus nie übernommen.

## Chatnamen

Der Name eines Chats kommt aus dem Adressbuch, dem Anzeigenamen des Absenders oder dem Gruppenbetreff und wird nachgetragen, sobald er ankommt. Ein Adressbuchname wird nicht durch einen Anzeigenamen ersetzt. Der Chat merkt sich, woher sein Name kam (`nameKind`: `book` oder `push`): ein Anzeigenamen-Wechsel wird übernommen, auch nach einem Neustart, der Name aus dem Chat-Datensatz von WhatsApp füllt nur einen noch unbenannten Chat und ersetzt nie einen vorhandenen Namen. Ein Klick auf den Namen im Chatkopf öffnet die Kontaktinfo (Bild, Name samt Herkunft, Nummer, Info-Text; der Info-Text braucht eine offene Verbindung). Ein Name, der nur unter der LID oder nur unter der Nummer bekannt ist, gilt für beide. Ist kein Name bekannt, zeigt die Liste die Nummer lesbar (`+49 151 2345678`), bei einer reinen LID „Unbekannter Kontakt“ und bei einer Gruppe ohne Betreff „Unbekannte Gruppe“.

## Zuletzt online, Profilbilder, Zurücksetzen

- **Zuletzt online:** Unter dem Namen im Chatkopf steht „online“ oder „zul. online heute um 12:48“. WhatsApp schickt die Anwesenheit nur an einen Client, der selbst „online“ ist, und unter der LID der Person, nicht unter der Nummer: der Server geht dafür kurz auf „available“ und abonniert Nummer und LID (`GET /whatsapp/chats/:id/presence`, die erste Antwort ist meist leer, der Client fragt nach 3 s noch einmal, danach alle 30 s). Versteckt die Person die Angabe, bleibt die Zeile leer.
- **Profilbilder:** Ein Chat ohne Bild antwortet mit `204`, nicht mit `404` (keine roten Einträge in der Browser-Konsole). Bilder und „hat keins“-Marken gelten einen Tag. Meldet WhatsApp ein geändertes oder entferntes Bild (`contacts.update` mit `imgUrl`), wird das gespeicherte Bild verworfen, und offene Clients laden es neu (SSE `whatsapp:update`, `kind: 'avatar'`).
- **Angepinnt:** Die Anheftungen liefert WhatsApp nur mit dem Einstellungs-Abgleich; eine Anheftung vor ihrem Chat wartet im Speicher. Der Abgleich wird deshalb neu angefordert: bei jedem Serverstart und ein zweites Mal, sobald der Verlauf einer neuen Verknüpfung gespeichert ist (vorher gibt es die Chats noch nicht).
- **HD-Kopien:** Ein Foto oder Video, das in HD gesendet wird, geht zweimal ein: die normale Nachricht und kurz danach eine HD-Kopie mit Verweis auf sie (`messageAssociation`, `HD_IMAGE_DUAL_UPLOAD`/`HD_VIDEO_DUAL_UPLOAD`). Das Telefon zeigt eine Nachricht. Die Kopie wird deshalb nicht als eigene Nachricht gespeichert; ihr Vorschaubild (die normale Nachricht hat oft keins) geht auf die normale Nachricht. Eine von einer älteren Version gespeicherte Kopie wird beim nächsten Eintreffen entfernt.
- **Nachrichten löschen** (Menü der Nachricht, `DELETE /whatsapp/chats/:chatId/messages/:messageId?scope=me|everyone`): „Für mich löschen“ entfernt die Nachricht nur aus Slatebase (Grabstein in der Chatdatei, damit eine erneute Lieferung sie nicht zurückbringt; Medium und Vorschau werden freigegeben; sie fehlt auch im Import). „Für alle löschen“ geht nur bei eigenen Nachrichten und nur solange WhatsApp es erlaubt; WhatsApp meldet eine Ablehnung nicht zurück.
- **Alles zurücksetzen** (Einstellungen → WhatsApp, `POST /whatsapp/reset`): wie „Abmelden und alles löschen“, startet danach aber sofort eine neue Verknüpfung (neuer QR-Code), damit WhatsApp den Verlauf neu schickt. Die Einstellungen bleiben. Notizen im Vault bleiben.

## Notizen im Vault

`[[` und `![[` im importierten Text (Nachricht, Bildunterschrift, Dateiname, Absendername, Chatname) bekommen einen Backslash (`\[\[`), damit eine Nachricht keine Vault-Datei verlinken oder einbetten kann. `#Tags` bleiben unverändert. Die Einbettung der vom Import selbst kopierten Medien ist davon ausgenommen. Steht im Text schon ein `\[[x]]`, wird daraus `\\[\[x]]`: sicher, aber mit einem sichtbaren Backslash mehr.

`<Zielordner>/<Chatname>/YYYY-MM-DD.md`, eine Datei je Tag (in der eingestellten Zeitzone). Der Ordnername eines
Chats wird beim ersten Import festgelegt und bleibt, auch wenn der Chat später umbenannt wird; zwei Chats mit
gleichem Namen bekommen verschiedene Ordner (der zweite mit der Nummer). Medien liegen in
`<Zielordner>/<Chatname>/attachments/` und sind eingebettet (`![[…]]`, Bilder und Videos klein mit `|240`, Dokumente als Link):

```
# Anna – 2026-03-10

- **13:00** Anna: Hallo
- **13:01** Ich: Hallo zurück
  zweite Zeile derselben Nachricht
```

Im Chat-Tab lässt sich auch eine einzelne Nachricht importieren (Knopf „Importieren“ an der Nachricht, mit Medium) oder
der ganze offene Chat (Knopf im Kopf). Eine einzeln gewählte Nachricht wird ans Ende der Tagesnotiz gehängt und kann
dort außerhalb der Zeitfolge stehen. Der Knopf „Medien“ zeigt Vorschauen der Bilder und Videos der geladenen
Nachrichten (bei Videos mit Vorschaubild auch ohne geladenes Video); ein Klick springt zur Nachricht.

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

## Grenzen

- Kein Weiterleiten, kein Bearbeiten oder Löschen, keine Sprachnachrichten-Aufnahme. Keine Gruppenmitglieder-Namen aus dem Adressbuch (es
  zählt der Anzeigename, den jemand selbst gesetzt hat, sonst die Nummer).
- Eine Nachricht, die WhatsApp erst später entschlüsseln lässt, kann fehlen, bis der Absender sie erneut sendet.
- Ein Schlüsselspeicher mit Tausenden Dateien (viele Chats/Gruppen) ist langsamer beim Start; ein
  Server-Neustart verbindet alle Nutzer nacheinander.
