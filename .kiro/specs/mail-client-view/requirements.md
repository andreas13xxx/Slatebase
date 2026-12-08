# Mail-Client-Ansicht und OAuth-Anmeldung -- Anforderungen

Erweitert `mail-import`. Ziel: Mails wie in Outlook ansehen und per Klick einzeln importieren. Konten per Google-/Microsoft-Anmeldung (OAuth) hinzufügen, ohne Passwort.

## Begriffe

- **Konto**: eine bestehende `MailImportConfig` (IMAP-Zugang einer Vault). Ein Konto kann Passwort- oder OAuth-Zugang haben.
- **Ansicht**: neuer Tab im Hauptbereich, drei Spalten: Ordnerbaum | Mailliste | Lesebereich.

## Anforderungen

### A. Mail-Ansicht (Feature `mail-import`, kein neuer Schalter)

1. Die Ansicht zeigt alle Konten der aktiven Vault; eine Konto-Auswahl oben links.
2. Pro Konto: Ordnerbaum (vorhandener `listMailboxTree`), nur auswählbare Ordner anklickbar, Ungelesen-Zähler pro Ordner.
3. Klick auf Ordner: Mailliste, neueste zuerst, seitenweise (50 pro Seite, Nachladen beim Scrollen). Spalten: Absender, Betreff, Datum, Anhang-Symbol, ungelesen fett, "importiert"-Marke.
4. Klick auf Mail: Lesebereich mit Kopfzeilen (Von, An, Datum, Betreff), Text, Anhangsliste. Rein lesend: Es wird **nichts** als gelesen markiert.
5. HTML-Mails werden bereinigt angezeigt: kein Skript, keine Fremdbilder (Tracking), Hinweis "Bilder laden" pro Mail. Sonst Klartext.
6. Suche im Ordner (Betreff/Absender) per IMAP-Suche.
7. Tastatur: Pfeile in Baum und Liste, Enter öffnet. Drei Spalten bei < 768 px werden zu Liste -> Detail mit Zurück-Knopf. `useFocusTrap` nicht nötig (kein Dialog); axe-Test Pflicht.
8. Nur Besitzer der Vault sehen die Ansicht (wie die Einstellungen heute).

### B. Import per Klick

1. Knopf "Importieren" im Lesebereich; Mehrfachauswahl in der Liste (Strg/Umschalt) mit Knopf "Auswahl importieren".
2. Import nutzt dieselbe Umwandlung und denselben Schreibweg wie der Poll-Import (`convertMailToMarkdown`, `MailNoteWriter`): Zielordner des Kontos, Anhänge, Link-Index, Aktivität (`origin: mail-import`).
3. Eine Mail wird nicht doppelt importiert: Merke pro Konto die importierten `Message-ID`s (Datei im `.slatebase/`-Bereich, begrenzt auf 20 000). Bereits importiert = Marke in der Liste, Knopf zeigt "Erneut importieren" und braucht Bestätigung.
4. Option "Auf dem Server als gelesen markieren" (Standard: aus), pro Import.
5. Ergebnis pro Mail: Pfad der Notiz, Klick öffnet sie. Fehler pro Mail einzeln, ein Fehler stoppt den Rest nicht.
6. Größenlimit wie heute (`MAX_MESSAGE_SIZE_BYTES`).

### C. Konto per OAuth hinzufügen

1. Knopf "Mit Google anmelden" und "Mit Microsoft anmelden" im Dialog "Konto hinzufügen"; Passwort-Formular bleibt als Weg "Anderer Anbieter".
2. Ablauf: Authorization Code + PKCE S256, Weiterleitung im selben Fenster, Rückkehr auf eine feste Callback-Seite im SPA, Server tauscht den Code.
3. Zugriff nur auf Mail: Google `https://mail.google.com/` (IMAP verlangt diesen Bereich), Microsoft `IMAP.AccessAsUser.All offline_access`. Dazu `openid email` für die Adresse.
4. Anbieter-Zugangsdaten (Client-ID, Client-Secret) setzt jede Vault-Besitzerin bzw. jeder Vault-Besitzer für den eigenen Vault in den Einstellungen (eigene OAuth-App je Vault, Admin-Einträge entfallen ersatzlos); Secret verschlüsselt (`ModuleSecretStore`, Vault des Nutzers, Modul `mail-oauth`). Ohne Eintrag ist der jeweilige Knopf deaktiviert und nennt den Grund. Schreibe in die Doku, wie man die App bei Google/Microsoft anlegt und welche Redirect-URI einzutragen ist.
5. Refresh-Token verschlüsselt im `ModuleSecretStore` (wie das Passwort heute). Access-Token nur im Speicher, wird 60 s vor Ablauf erneuert. Wird der Refresh-Token widerrufen: Konto zeigt "Neu anmelden", nie stilles Löschen; nur `invalid_grant` gilt als widerrufen, andere Fehler sind "unbekannt".
6. IMAP-Anmeldung per XOAUTH2 (imapflow `auth: { user, accessToken }`). Server und Port werden vom Anbieter fest vorgegeben (Gmail `imap.gmail.com:993`, Outlook `outlook.office365.com:993`).
7. Benutzername = die vom Anbieter gemeldete Adresse. Zweites Konto mit gleicher Adresse in derselben Vault wird abgelehnt.
8. Poll-Import und Ansicht funktionieren für OAuth-Konten genauso.

### D. Sicherheit

1. `state` zufällig, einmalig, 10 min gültig, an Nutzer und Vault gebunden; PKCE-Verifier nur auf dem Server.
2. Redirect-URI wird aus der Admin-Einstellung "Öffentliche Adresse" (wie bei MCP-OAuth `resolveOAuthIssuer`) gebildet, nie aus einem Header.
3. Mail-HTML nie ungefiltert rendern (DOMPurify, Allowlist, `sandbox`-iframe ohne `allow-scripts`, Links `rel="noopener noreferrer"`, `target="_blank"`).
4. Keine Tokens, Passwörter oder Mail-Inhalte in Logs. Antworten enthalten nie Tokens.
5. Neue Routen: Zod-Schemas, Rate-Limits in `EXPENSIVE_ROUTE_RULES` (Mail-Liste/Lesen: IMAP-Verbindung pro Aufruf ist teuer; OAuth-Start/Callback).
6. Pfad-Parameter (Ordnerpfad) sind Daten für IMAP, nie Dateipfade; UID nur ganze Zahl.
7. Vault-Zugriff über dieselbe Middleware wie die bestehenden Mail-Routen.

### E. Nicht-Ziele

- Mails senden, löschen, verschieben, beantworten.
- Offline-Cache der Mails (Ansicht holt live vom Server).
- Weitere Anbieter (Yahoo, GMX); gehen weiter per Passwort.
- Gemeinsame Postfächer über mehrere Vaults.

## Bekannte Grenzen (vorab)

- Google stuft `mail.google.com` als eingeschränkt ein. Für eine eigene App im Modus "Testen" (bis 100 Testnutzer) geht es ohne Prüfung; Refresh-Token laufen dort nach 7 Tagen ab. Für Dauerbetrieb braucht der Betreiber eine "Intern"-App (Workspace) oder die Google-Prüfung. Das steht in der Doku und in der Fehlermeldung "Neu anmelden".
- Microsoft: persönliche Konten brauchen eine App mit "Konten in jedem Verzeichnis und persönliche Konten".
