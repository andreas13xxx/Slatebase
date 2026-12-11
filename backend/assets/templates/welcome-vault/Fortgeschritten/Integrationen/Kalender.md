---
tags: [features]
---

# Kalender

Die Kalender-Ansicht zeigt deine Google-Kalender direkt in Slatebase: als Tag, Woche, Monat oder Jahr. Sie ist **nur lesend** — Termine anlegen oder ändern geht dort nicht.

> [!note] Privat
> Kalender gehören dem Vault. Nur die Besitzerin oder der Besitzer des Vaults verbindet Konten und sieht die Termine, auch Mitnutzende mit Schreibrecht sehen nichts davon.

---

## Voraussetzungen

- Feature-Toggle `calendar` aktiviert (siehe [[Admin/Feature-Toggles]]; standardmäßig an)
- Eine eigene OAuth-App bei Google, deren Client-ID und Client-Secret unter Einstellungen → Integrationen → Kalender → *Google-OAuth-App* eingetragen sind (Schritt für Schritt: [[Features/Google-OAuth-App]])
- Ein Vault ist ausgewählt

---

## Ein Konto verbinden

1. Einstellungen (`Ctrl+,`) → **Integrationen → Kalender**
2. Klicke auf **Google-Konto verbinden**
3. Melde dich bei Google an und erlaube den **lesenden** Zugriff auf deine Kalender
4. Du kehrst zu Slatebase zurück, das Konto ist verbunden

Läuft die Anmeldung ab, erscheint am Konto **Neu anmelden**. **Entfernen** trennt das Konto; deine Termine bei Google bleiben unverändert.

---

## Die Ansicht

Öffne sie über die Befehlspalette (`Ctrl+P` → *Kalender öffnen*) oder mit der Schaltfläche in den Einstellungen.

| Ansicht | Was du siehst |
|---------|---------------|
| **Tag** | Ein Tag mit Stundenraster, ganztägige Termine oben |
| **Woche** | Sieben Tage nebeneinander, die Woche beginnt am Montag |
| **Monat** | Sechs Wochen, pro Tag die ersten Termine, der Rest unter „+N weitere“ |
| **Jahr** | Zwölf kleine Monate, je belegter der Tag, desto dunkler |

Ein Klick auf einen Tag öffnet die Tagesansicht, ein Klick auf einen Monatsnamen im Jahr den Monat, ein Klick auf einen Termin seine Details.

### Navigieren

- Pfeiltasten **← →** oder die Schaltflächen springen eine Einheit zurück oder vor
- **T** springt zu heute
- **D**, **W**, **M**, **Y** wechseln zu Tag, Woche, Monat, Jahr

### Schnellnavigator

Links zeigt der Schnellnavigator einen kleinen Monat: Ein Klick auf einen Tag springt dorthin, Punkte markieren Tage mit Terminen. Im Feld darunter kannst du ein Datum tippen, z. B. `24.12.`, `24.12.2026`, `2026-12-24`, `heute` oder `morgen`.

Darunter schaltest du einzelne Kalender an oder aus. Das ändert nur die Ansicht.

> [!tip] Wenn etwas nicht lädt
> Fällt ein Konto oder Kalender aus, steht der Grund oben in der Ansicht. Die Termine der anderen Kalender bleiben sichtbar.
