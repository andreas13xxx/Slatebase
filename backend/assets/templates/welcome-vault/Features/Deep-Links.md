---
tags: [features]
---

# Deep Links

Ein Deep Link ist eine Adresse, die direkt eine Notiz in einem Vault öffnet. Du kannst sie weitergeben oder in anderen Programmen speichern.

```
/open?vault=<Vault>&file=<Pfad>
```

Beispiel: `https://dein-server/open?vault=Willkommen&file=Start%20hier.md`

> [!warning] Eine Adresse, kein Zugang
> Ein Deep Link gibt keine Rechte. Wer ihn öffnet, muss angemeldet sein und Zugriff auf den Vault haben.

---

## Link kopieren

- Befehlspalette (`Ctrl+P`): **Link zur aktuellen Datei kopieren**
- Rechtsklick auf einen Tab: **Link kopieren**

Ist kein Dateitab aktiv, verweist der Link nur auf den Vault.

---

## Was beim Öffnen passiert

1. Bist du nicht angemeldet, erscheint zuerst die Anmeldung. Danach geht es weiter.
2. Der Vault wird gewählt. Du kannst die ID oder den genauen Namen angeben.
3. Die Notiz öffnet sich.
4. Steht ein Anker dahinter, springt Slatebase dorthin.

---

## Anker

| Anker | Beispiel | Ziel |
|-------|----------|------|
| Überschrift | `file=Notiz.md%23Abschnitt` | Die Überschrift „Abschnitt" |
| Block | `file=Notiz.md%23%5Eblock-id` | Der Block `^block-id` |

Das `#` wird in einer Adresse als `%23` geschrieben. Der Anker funktioniert in der Leseansicht und im Editor.

---

## obsidian://-Links

Links im Obsidian-Format funktionieren auch, in der Adresszeile und als Klick in einer Notiz. Ein Klick bleibt in Slatebase.

| Link | Wirkung |
|------|---------|
| `obsidian://open?vault=Name&file=Notiz` | Öffnet die Notiz (`.md` darf fehlen) |
| `obsidian://vault/Name/Ordner/Notiz` | Kurzform von `open` |
| `...&paneType=split` | Öffnet die Notiz in einem geteilten Bereich |
| `obsidian://search?vault=Name&query=Text` | Öffnet die Suche mit dem Text |
| `obsidian://choose-vault` | Zeigt die Vault-Auswahl |
| `obsidian://new?...` | Legt eine Notiz an |
| `obsidian://daily?...` | Öffnet die Tagesnotiz oder ergänzt sie |
| `obsidian://unique?...` | Legt eine Zettelkasten-Notiz an |

`new`, `daily` und `unique` schreiben Dateien. Sie fragen dich vorher, was geschehen soll. `search` und `choose-vault` laufen sofort und schreiben nichts.

Jede andere Aktion, etwa von **Advanced URI**, läuft nur, wenn ein aktives Plugin sie kennt. Auch dann fragt Slatebase zuerst nach.

Nicht unterstützt: `path` (Dateipfade auf dem Rechner) und `x-success`/`x-error`.

---

## Wenn etwas nicht klappt

Unbekannter Vault, fehlende Datei und fehlender Zugriff zeigen **dieselbe** Meldung. So verrät ein Link nicht, was in fremden Vaults existiert.

---

> [!todo] Übung
> Kopiere den Link einer Notiz, öffne ihn in einem neuen Tab und prüfe, dass dieselbe Notiz erscheint. Füge danach einen Überschriften-Anker an.

---

## Verwandte Features

- [[Features/Wikilinks]] — Links innerhalb des Vaults
- [[Grundlagen/Navigation und Tabs]] — Tab-Menü
- [[Features/Command Palette]] — Befehl „Link kopieren"
