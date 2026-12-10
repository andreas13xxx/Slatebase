---
tags: [features]
---

# Suche und Ersetzen

Slatebase bietet eine leistungsfähige Suche, mit der du Inhalte über den gesamten Vault oder sogar über mehrere Vaults hinweg findest und ersetzen kannst.

![[Screenshots/suche-ergebnisse.png]]

*Suchergebnisse mit Kontext-Zeilen*

---

## Suchpanel öffnen

- **Tastenkürzel:** `Ctrl+Shift+F` (Vault-weite Suche)
- **Über Command Palette:** `Ctrl+P` → "Suche"
- **Über Sidebar:** Klick auf das Lupen-Symbol

Die Suche liegt in der linken Seitenleiste, direkt neben dem Datei-Explorer, wie in Obsidian. Du kannst den Tab auch in die rechte Leiste ziehen.

---

## Volltextsuche

Gib einfach einen Suchbegriff ein. Die Suche durchsucht den gesamten Text aller Textdateien im aktiven Vault.

**Funktionen:**
- Live-Ergebnisse während der Eingabe
- Jeder Treffer ist markiert, auch wenn mehrere Suchbegriffe in einer Zeile stehen
- Klick auf ein Ergebnis öffnet die Datei an der passenden Stelle
- Akzente sind egal: `cafe` findet „Café“, `strasse` findet „Straße“

### Mehrere Begriffe, OR und Klammern

Die Suche versteht dieselbe Logik wie Obsidian:

| Eingabe | Findet |
|---------|--------|
| `treffen arbeit` | Dateien, die **beide** Wörter enthalten, egal wo |
| `"star wars"` | Genau diese Wortfolge |
| `treffen OR termin` | Dateien mit einem der beiden Wörter |
| `treffen (arbeit OR verein)` | „treffen“ und dazu „arbeit“ oder „verein“ |
| `treffen -abgesagt` | „treffen“, aber nicht „abgesagt“ |
| `-entwurf` | Alle Dateien **ohne** „entwurf“ |
| `/\d{4}-\d{2}-\d{2}/` | Ein regulärer Ausdruck zwischen Schrägstrichen |

`OR` muss großgeschrieben sein. Leerzeichen bindet stärker als `OR`: `a b OR c` heißt `(a b) OR c`.

### Ergebnisse anpassen

Unter dem Suchfeld liegt eine Leiste mit diesen Werkzeugen:

| Werkzeug | Wirkung |
|----------|---------|
| Sortierung | Nach Dateiname, Änderungsdatum oder Erstelldatum, jeweils auf- oder absteigend |
| Ergebnisse einklappen | Zeigt nur die Dateinamen; ein Klick klappt eine Datei wieder auf |
| Mehr Kontext anzeigen | Zeigt die Zeilen vor und nach jedem Treffer |
| Suchbegriffe erklären | Zeigt in Worten, wie die Suche deine Eingabe versteht |
| Suchergebnisse kopieren | Kopiert die Dateien als Liste von Wikilinks, z. B. `- [[Projekte/Plan]]` |

---

## Regex-Suche

Aktiviere den Regex-Modus (Button mit `.*` Symbol) für musterbasierte Suche:

| Pattern | Findet |
|---------|--------|
| `#todo` | Alle Todo-Tags |
| `\d{4}-\d{2}-\d{2}` | Datumsangaben (YYYY-MM-DD) |
| `^## ` | Alle H2-Überschriften |
| `\[\[.*?\]\]` | Alle Wikilinks |
| `> \[!warning\]` | Alle Warning-Callouts |

> [!tip] Regex-Referenz
> Slatebase verwendet JavaScript-Regex. Häufig gebraucht:
> - `.` — beliebiges Zeichen
> - `*` — 0 oder mehr Wiederholungen
> - `+` — 1 oder mehr Wiederholungen
> - `\d` — Ziffer, `\w` — Wort-Zeichen
> - `^` — Zeilenanfang, `$` — Zeilenende

---

## Multi-Vault-Suche

Wenn du mehrere Vaults hast, kannst du die Suche auf alle Vaults ausdehnen:

1. Öffne das Suchpanel
2. Wähle im Auswahlfeld „Alle Vaults“
3. Ergebnisse werden nach Vault gruppiert angezeigt

Operatoren und die Logik oben gelten in jedem Vault.

Nützlich, um verstreute Informationen zu finden oder Duplikate aufzuspüren.

---

## Suchoperatoren

Neben einfachem Text kannst du strukturierte **Operatoren** verwenden, um die Suche gezielt einzuschränken. Operatoren werden direkt ins Suchfeld geschrieben. Dateien, die schon an Pfad, Name, Tag oder Eigenschaft scheitern, liest die Suche gar nicht erst.

### Verfügbare Operatoren

| Operator | Beispiel | Beschreibung |
|----------|----------|--------------|
| `path:<text>` | `path:projekte` | Pfad enthält den Text |
| `path:<muster>` | `path:Projekte/**` | Pfad passt zum Muster (`*`, `**`, `?`) |
| `path:/<regex>/` | `path:/^Daily/` | Pfad passt zum regulären Ausdruck |
| `file:<name>` | `file:meeting` | Dateiname enthält den Text |
| `file:( … )` | `file:(daily OR weekly)` | Unter-Suche im Dateinamen |
| `tag:<tag>` | `tag:todo` | Dateien mit dem Tag, auch verschachtelte (`#todo/heute`) |
| `property:<key>` | `property:status` | Nur Dateien mit der Eigenschaft |
| `property:<key>=<wert>` | `property:status=aktiv` | Eigenschaft mit bestimmtem Wert |
| `-path:<muster>` | `-path:Archiv/**` | Pfad ausschließen |
| `-tag:<tag>` | `-tag:erledigt` | Tag ausschließen |
| `-property:<key>` | `-property:draft` | Eigenschaft ausschließen |
| `[<key>]` | `[status]` | Kurzform für `property:<key>` |
| `[<key>:<wert>]` | `[status:aktiv]` | Kurzform für `property:<key>=<wert>` |
| `line:( … )` | `line:(mehl eier)` | Die Unter-Suche passt in derselben Zeile |
| `section:( … )` | `section:(mehl eier)` | … unter derselben Überschrift |
| `block:( … )` | `block:(mehl eier)` | … im selben Absatz |
| `content:( … )` | `content:(mehl eier)` | … irgendwo im Dateiinhalt |
| `task:<text>` | `task:einkaufen` | Text in einer Aufgabe (`- [ ]` oder `- [x]`) |
| `task-todo:<text>` | `task-todo:einkaufen` | Text in einer offenen Aufgabe |
| `task-done:<text>` | `task-done:einkaufen` | Text in einer erledigten Aufgabe |
| `match-case:<text>` | `match-case:API` | Begriff mit Groß-/Kleinschreibung suchen |
| `ignore-case:<text>` | `ignore-case:api` | Begriff ohne Beachtung der Groß-/Kleinschreibung suchen |

Ein vorangestelltes `-` schließt Dateien auch bei den Textoperatoren aus, zum Beispiel `-content:entwurf`. In den Klammern steht eine ganze Unter-Suche, mit OR und Wortfolgen: `line:("Vollkorn mehl" (eier OR milch))`.

### Suchergebnisse in eine Notiz einbetten

Ein Codeblock mit der Sprache `query` zeigt die Treffer einer Suche live in der Notiz an. Der Inhalt ist eine normale Suchanfrage, auch mit Operatoren:

````
```query
task-todo:einkaufen path:Haushalt/**
```
````

Die Ergebnisse aktualisieren sich, wenn sich der Vault ändert. Ein Klick auf einen Dateinamen öffnet die Notiz.

### Kombination

Operatoren lassen sich frei kombinieren: mit Leerzeichen (UND), `OR` und Klammern.

```
tag:projekt path:Arbeit/** meeting
```

Findet Dateien, die den Tag `#projekt` haben UND im Ordner `Arbeit/` liegen UND den Text "meeting" enthalten. Mit `tag:projekt (meeting OR besprechung)` reicht eines der beiden Wörter.

### Werte mit Leerzeichen

Verwende Anführungszeichen für Werte mit Leerzeichen:

```
property:status="in Arbeit" path:"Mein Ordner/**"
```

### Reiner Operator-Modus

Wenn du nur Operatoren ohne Freitext eingibst, zeigt Slatebase eine Dateiliste aller passenden Dateien (ohne Text-Snippets):

```
tag:meeting -tag:archiviert
```

> [!tip] Autocomplete
> Tippe `tag:` oder `property:` und warte — ein Dropdown zeigt dir passende Vorschläge aus deinem Vault. Navigation mit Pfeiltasten, Auswahl mit Enter.

> [!tip] Operatoren-Hilfe
> Klicke auf das `?`-Symbol neben dem Suchfeld für eine Schnellreferenz aller unterstützten Operatoren.

---

## Ersetzen

### Einzelnes Ersetzen

1. Öffne das Suchpanel
2. Gib den Suchbegriff ein
3. Klappe das Ersetzen-Feld auf (Pfeil-Button oder `Ctrl+H`)
4. Gib den Ersetzungstext ein
5. Klicke bei einem Treffer auf "Ersetzen"

### Batch-Ersetzen (Alle ersetzen)

1. Gleiche Schritte wie oben
2. Klicke auf "Alle ersetzen"
3. Slatebase ersetzt in allen gefundenen Dateien des Vaults (atomar pro Datei)

Ersetzt wird der Suchbegriff: ein Wort, eine Wortfolge in Anführungszeichen oder mehrere einfache Wörter als Wortfolge. Operatoren wie `path:` oder `tag:` grenzen nur die Dateien ein. Eine Suche mit `OR`, Ausschluss (`-`) oder `/Regex/` lässt sich nicht ersetzen; dafür gibt es den Regex-Schalter.

> [!warning] Batch-Ersetzen
> "Alle ersetzen" ändert bis zu 100 Dateien gleichzeitig. Die Änderungen sind sofort gespeichert. Prüfe vorher die Treffer-Liste, ob alle Ergebnisse wirklich ersetzt werden sollen.

### Ersetzen mit Regex

Im Regex-Modus kannst du Capture Groups im Ersetzungstext verwenden:

| Suche | Ersetzen | Ergebnis |
|-------|----------|----------|
| `(\d{4})-(\d{2})-(\d{2})` | `$3.$2.$1` | `2024-06-15` → `15.06.2024` |
| `#(todo)` | `#erledigt` | `#todo` → `#erledigt` |

---

## Praktisches Beispiel

**Szenario:** Du möchtest alle Vorkommen von "Projekt Alpha" in "Projekt Beta" umbenennen.

1. `Ctrl+Shift+F` — Suchpanel öffnen
2. Suchbegriff: `"Projekt Alpha"` (mit Anführungszeichen findet die Suche genau die Wortfolge)
3. Ersetzen-Feld aufklappen: `Projekt Beta`
4. Treffer prüfen (Anzahl und Kontext)
5. "Alle ersetzen" klicken

Alle Dateien werden atomar aktualisiert — entweder alle Änderungen greifen oder keine.

---

> [!tip] Suche als Übersicht
> Nutze die Suche nicht nur zum Finden, sondern auch als Übersicht. Zum Beispiel: `> [!todo]` zeigt dir alle offenen Aufgaben im gesamten Vault.

> [!todo] Übung
> 1. Öffne das Suchpanel mit `Ctrl+Shift+F`
> 2. Suche nach `Übung` — du solltest Treffer in allen Guide-Dateien finden
> 3. Aktiviere Regex und suche nach `^# ` (alle H1-Überschriften)
> 4. Schalte „Mehr Kontext anzeigen“ ein und beobachte die Zeilen um die Treffer
> 5. Suche nach `Übung OR Aufgabe` und lass dir die Suche mit „Suchbegriffe erklären“ erklären

---

## Verwandte Features

- [[Features/Tags und Properties]] — Strukturierte Suche über Tags
- [[Features/Wikilinks]] — Links als Alternative zur Suche
- [[Fortgeschritten/Regex Suche]] — Erweiterte Regex-Patterns
- [[Features/Context Panel]] — Schneller Überblick ohne Suche
