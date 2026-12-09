---
tags: [features]
---

# Slash-Befehle

Tippst du im Editor ein `/`, öffnet sich ein Menü am Cursor. Du wählst Überschriften, Listen, Tabellen und mehr, ohne Markdown-Zeichen zu merken.

---

## Benutzen

1. Tippe `/` am Zeilenanfang oder nach einem Leerzeichen.
2. Tippe weiter, um die Liste zu filtern, zum Beispiel `/tab`.
3. Wähle mit `↑` und `↓`, bestätige mit `Enter` oder `Tab`.
4. `Esc` schließt das Menü.

Das `/` selbst wird entfernt, dann läuft die Aktion.

---

## Das Menü

| Eintrag | Ergebnis |
|---------|----------|
| Überschrift 1 bis 3 | Überschrift |
| Aufzählung, Nummerierte Liste, Aufgabenliste | Liste |
| Zitat | Blockzitat |
| Codeblock | Codeblock |
| Callout | Hinweisbox |
| Tabelle | Tabelle |
| Trennlinie | `---` |
| Interner Link | `[[…]]` |
| Vorlage einfügen | Vorlage aus dem Vorlagen-Ordner |
| Datum einfügen, Zeit einfügen | aktuelles Datum, Uhrzeit |

---

## Wann es nicht erscheint

Das Menü bleibt aus **in Code, in Wikilinks und in Formeln**. Ein `/` in `https://…` oder mitten im Wort löst es ebenfalls nicht aus.

---

## Gleiche Befehle wie die Befehlspalette

Die Einträge rufen dieselben Befehle auf wie die [[Features/Command Palette|Befehlspalette]]. Beides verhält sich also gleich.

---

> [!todo] Übung
> Tippe `/` in eine leere Zeile, wähle **Tabelle** und danach in der nächsten Zeile **Datum einfügen**.

---

## Verwandte Features

- [[Features/Command Palette]] — Dieselben Befehle per Suche
- [[Features/Vorlagen und Daily Notes]] — „Vorlage einfügen"
- [[Features/Callouts]] — Der Eintrag „Callout"
