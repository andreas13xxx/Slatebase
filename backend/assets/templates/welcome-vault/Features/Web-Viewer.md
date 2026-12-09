---
tags: [features]
---

# Web-Viewer

Der Web-Viewer öffnet eine Webseite in einem eigenen Tab, direkt neben deinen Notizen. So liest du eine Quelle, ohne das Programm zu wechseln.

---

## Webseite öffnen

1. Öffne die [[Features/Command Palette|Befehlspalette]] (`Ctrl+P`).
2. Wähle **Web-Viewer: Webseite öffnen**.
3. Gib eine Adresse ein, zum Beispiel `https://example.com`.
4. Bestätige mit `Enter`.

Es sind nur `http`- und `https`-Adressen erlaubt. Bei einer ungültigen Adresse erscheint ein Hinweis.

---

## Sicherheit

Die Seite läuft in einem abgeschotteten Rahmen (Sandbox) und sendet keinen Verweis auf deine Slatebase-Adresse mit (`no-referrer`). Manche Webseiten verbieten das Einbetten. Sie bleiben dann leer.

---

## Webseiten in Notizen einbetten

Optional zeigt Slatebase `![](https://…)` als eingebettete Webseite, in der Leseansicht und in der Live-Vorschau.

> [!warning] Standardmäßig aus
> Beim Lesen lädt der Browser dann fremde Seiten. Das kann Nutzer verfolgbar machen. In einem geteilten Vault laden die Mitleser sie ungefragt mit. Schalte es nur ein, wenn du das willst.

Einschalten: **Einstellungen → Vault → Web-Embeds**. Aus bedeutet: normaler Link. Die Einstellung wirkt pro Vault und gilt ab der nächsten Änderung am Dokument.

---

> [!todo] Übung
> Öffne eine Webseite mit dem Web-Viewer. Schreibe dann `![](https://example.com)` in eine Notiz, schalte Web-Embeds ein und vergleiche.

---

## Verwandte Features

- [[Features/Command Palette]] — Der Befehl wird hierüber ausgelöst
- [[Features/Embeds]] — Andere Einbettungen
- [[Features/Einstellungen]] — Web-Embeds ein- und ausschalten
