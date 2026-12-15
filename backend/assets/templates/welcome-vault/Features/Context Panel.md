---
tags: [features]
---

# Context Panel

Das Context Panel ist die rechte Seitenleiste in Slatebase. Es zeigt kontextabhängige Informationen zur aktuell geöffneten Datei — von der Dokument-Gliederung über Verlinkungen bis zu Tags und Properties.

![[Screenshots/context-panel.png]]

*Das Context Panel zeigt Outline, Links und Tags*

---

## Panel öffnen und schließen

- **Automatisch:** Das Panel ist standardmäßig sichtbar
- **Manuell:** Über den Resize-Handle am Rand zuklappen oder aufziehen
- **Tastenkürzel:** Über Command Palette (`Ctrl+P` → "Context Panel")

---

## Verfügbare Ansichten

Das Panel hat mehrere Tabs, zwischen denen du wechseln kannst:

### Outline

Zeigt die Überschriften-Hierarchie der aktuellen Datei:

- H1 → H2 → H3 als verschachtelter Baum
- Klick auf eine Überschrift scrollt im Editor/Viewer dorthin
- Nützlich für die Navigation in langen Dokumenten

### Forward-Links

Alle Wikilinks, die **von** der aktuellen Datei ausgehen:

- Aufgelöste Links (Zieldatei existiert)
- Unresolved Links (Zieldatei existiert noch nicht — gestrichelt dargestellt)
- Klick öffnet die verlinkte Datei

### Backlinks

Alle Dateien, die **auf** die aktuelle Datei verlinken:

- Zeigt den Kontext (die Zeile, in der der Link steht)
- Klick öffnet die verlinkende Datei
- Besonders wertvoll, um zu entdecken, wo eine Notiz referenziert wird
- Aktualisiert sich automatisch, wenn eine andere Datei im Hintergrund gespeichert, umbenannt oder gelöscht wird — auch wenn diese Änderung aus einem anderen Tab, Gerät oder von einem anderen Benutzer kommt. Kein manueller Wechsel des Dokuments nötig, um die Liste aufzufrischen

### Ungelinkte Erwähnungen

Unterhalb der Backlinks listet der Links-Bereich auch **Ungelinkte Erwähnungen** — andere Dateien, die den Namen der aktuellen Datei als reinen Text erwähnen, ohne dass dort ein echter Wikilink darauf verweist:

- Wird über eine vault-weite Suche nach dem Dateinamen gefunden
- Eine Erwähnung, die bereits Teil eines Wikilinks auf diese Datei ist, zählt nicht — nur wirklich ungelinkter Text taucht hier auf
- Jeder Eintrag zeigt die Datei und einen kurzen Ausschnitt der Fundzeile
- Klick auf einen Eintrag öffnet die entsprechende Datei
- Klick auf **Verlinken** neben einem Eintrag macht nur diese eine Fundstelle zu einem echten `[[Wikilink]]`, ohne den Rest der Datei anzufassen

So findest du Erwähnungen, die du geschrieben hast, bevor die Notiz existierte — oder bevor dir klar war, dass dort ein Wikilink sinnvoll wäre.

#### Live-Beispiel

Diese Datei hat bereits echte ungelinkte Erwähnungen in diesem Vault — beim Schreiben wird „Context Panel" oft erwähnt, ohne es jedes Mal zu verlinken. Probier es aus:

1. Lass diese Datei (`Features/Context Panel.md`) geöffnet
2. Scrolle im Links-Bereich nach unten zu **Ungelinkte Erwähnungen**
3. Du siehst Einträge wie `Features/Tags und Properties`, `Features/Wikilinks` und einige `Praxis/`-Übungen — jede erwähnt „Context Panel" als reinen Text
4. Klicke bei einem Eintrag auf **Verlinken** — öffne die Datei danach und prüfe, dass die Erwähnung jetzt ein echter `[[Features/Context Panel]]`-Link ist

### Tags

Alle Tags im gesamten Vault als hierarchische Liste:

- Verschachtelte Tags als aufklappbarer Baum (z.B. `#projekt/` mit Kindern)
- Anzahl der Verwendungen pro Tag
- Klick expandiert den Tag und zeigt verwendende Dateien
- Filterfeld, Sortierung (A–Z, Z–A, Häufigkeit) und Ansicht (Baum oder flache Liste) oben im Tab
- `#Todo` und `#todo` zählen als derselbe Tag

### Properties

Frontmatter-Felder der aktuellen Datei als Schlüssel-Wert-Tabelle:

- Zeigt `tags`, `datum`, `autor` und alle anderen YAML-Felder
- Read-only Ansicht (Bearbeitung im Editor)
- Listen werden kommasepariert angezeigt

### Fußnoten

Listet alle Fußnoten der aktuellen Datei:

- Jeder Eintrag zeigt die Nummer, einen Vorschautext der Definition und — bei mehrfach verwendeten Fußnoten — wie oft sie referenziert wird
- Die Nummerierung folgt der Reihenfolge, in der die Fußnoten im Text **referenziert** werden (nicht der Reihenfolge der Definitionen), genau wie in der gerenderten Fußnotenliste am Ende der Notiz
- Eine Definition, auf die nichts verweist, wird trotzdem gelistet und als „nicht referenziert" markiert — so geht keine Fußnote verloren
- Klick auf einen Eintrag springt zur ersten Verwendungsstelle im Text, ohne dass du deinen Platz in einer langen Notiz verlierst

---

## Splits (Mehrere Abschnitte)

Du kannst mehrere Ansichten gleichzeitig sehen:

1. Ziehe einen Tab in den unteren Bereich des Panels
2. Das Panel teilt sich in zwei Abschnitte (Split-View)
3. Jeder Abschnitt zeigt eine andere Ansicht
4. Der Trennbalken ist per Drag verschiebbar

**Beispiel-Setup:**
- Oben: Outline (Navigation)
- Unten: Backlinks (Kontext)

---

## Tab-Reihenfolge anpassen

Die Tabs im Panel lassen sich per Drag & Drop umsortieren:

1. Klicke auf einen Tab und halte die Maustaste
2. Ziehe ihn an die gewünschte Position
3. Lasse los — die neue Reihenfolge wird gespeichert

Die Reihenfolge bleibt über Sitzungen hinweg erhalten (localStorage).

---

## Praktisches Beispiel

Öffne diese Datei (`Features/Context Panel.md`) und beobachte das Context Panel:

1. **Outline:** Du siehst die Überschriften dieser Datei (Panel öffnen, Splits, etc.)
2. **Forward-Links:** Zeigt die ausgehenden Links (z.B. zu Wikilinks, Tags, Knowledge Graph)
3. **Backlinks:** Zeigt, welche anderen Dateien auf diese Datei verlinken
4. **Ungelinkte Erwähnungen:** Zeigt Dateien, die „Context Panel" als reinen Text erwähnen, ohne Wikilink
5. **Tags:** Du siehst `#features` (aus dem Frontmatter)
6. **Properties:** Zeigt `tags: [features]`

Klicke auf eine Überschrift in der Outline — der Viewer scrollt zur entsprechenden Stelle.

---

> [!tip] Backlinks als Entdeckungstool
> Backlinks zeigen dir Zusammenhänge, die du beim Schreiben nicht bewusst eingeplant hast. Wenn du eine Notiz über "Markdown" schreibst und verschiedene Guides darauf verlinken, siehst du über Backlinks sofort alle Kontexte, in denen Markdown relevant ist.

> [!tip] Split-View nutzen
> Die Split-Ansicht ist ideal für die Kombination:
> - **Outline + Backlinks** — Wo bin ich + Wer verweist auf mich?
> - **Forward-Links + Tags** — Wohin verlinke ich + Wie ist diese Datei kategorisiert?

> [!tip] Properties in der Link-Vorschau bearbeiten
> Wenn du mit der Maus über einen Wikilink fährst, erscheint eine Vorschau der Zielnotiz. Deren Frontmatter-Properties sind dort direkt bearbeitbar — Wert ändern, Property hinzufügen oder entfernen — ohne die Datei öffnen zu müssen. Die Änderung wird sofort in der Zieldatei gespeichert.

> [!todo] Übung
> 1. Öffne das Context Panel (rechte Seite)
> 2. Wechsle zwischen den Tabs (Outline, Links, Tags, Properties)
> 3. Klicke auf einen Forward-Link, um die Zieldatei zu öffnen
> 4. Prüfe die Ungelinkten Erwähnungen — klicke bei einem Eintrag auf „Verlinken" und prüfe, dass daraus ein echter Wikilink wird
> 5. Erstelle einen Split: Ziehe einen Tab in die untere Hälfte

---

## Verwandte Features

- [[Features/Wikilinks]] — Links erstellen, die im Panel erscheinen
- [[Features/Tags und Properties]] — Was in Tags/Properties angezeigt wird
- [[Features/Knowledge Graph]] — Visuelle Alternative zum Panel
- [[Grundlagen/Navigation und Tabs]] — Panel in der Gesamtoberfläche
