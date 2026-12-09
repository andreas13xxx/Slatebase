---
tags: [features]
---

# Schlüsselbund

Der Schlüsselbund speichert benannte Geheimnisse eines Vaults, zum Beispiel API-Schlüssel oder Tokens. Plugins lesen sie von hier, statt sie im Klartext in ihre Einstellungen zu schreiben.

---

## Wo liegen die Werte?

- **Verschlüsselt auf dem Server** (AES-256-GCM), nicht im Vault
- **Nicht** in Git-Sync und nicht auf anderen Geräten
- Alle **aktiven Plugins** des Vaults können alle Einträge lesen

> [!warning] Nur Plugins vertrauen, die du kennst
> Jedes aktive Plugin im Vault sieht alle Einträge. Installiere keine Plugins, denen du den Schlüssel nicht geben würdest.

---

## Einträge verwalten

Öffne **Einstellungen → Vault → Schlüsselbund**.

- **Hinzufügen:** Namen und Wert eingeben. Namen bestehen aus Kleinbuchstaben, Ziffern und einzelnen Bindestrichen.
- **Ansehen:** Werte sind verdeckt, bis du sie anzeigen lässt.
- **Ersetzen:** neuen Wert für denselben Namen speichern.
- **Löschen:** mit Bestätigung.

Grenzen: 200 Einträge pro Vault, 10 KB pro Wert.

---

## Wer darf was?

| Recht | Kann |
|-------|------|
| Lesezugriff | nur die Namen sehen |
| Schreibzugriff | Werte lesen, ändern, löschen |

Laufende Plugins sehen Änderungen sofort.

---

> [!todo] Übung
> Lege den Eintrag `test-schluessel` an, zeige den Wert und lösche ihn wieder.

---

## Verwandte Features

- [[Fortgeschritten/Obsidian Plugins]] — Plugins im Vault
- [[Features/Einstellungen]] — Wo der Schlüsselbund liegt
- [[Features/Vault-Verwaltung]] — Vaults teilen und Rechte
