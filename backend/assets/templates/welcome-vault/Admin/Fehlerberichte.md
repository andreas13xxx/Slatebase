---
tags: [admin]
---

# Fehlerberichte

Slatebase kann Fehler und Warnungen der Browser (und Fehler des Servers) in einer Logdatei auf dem Server sammeln. So kannst du — oder ein Bot — sie auswerten und Fixes entwerfen, ohne dass jemand die Browser-Konsole kopieren muss.

> [!warning] Standardmäßig aus
> Die Funktion steht hinter dem Feature-Toggle `error-reporting` (siehe [[Admin/Feature-Toggles]]). Solange sie aus ist, wird nichts gesammelt und nichts gesendet.

## Was gesammelt wird

- `console.error` und `console.warn` des Browsers, nicht abgefangene Fehler, abgewiesene Promises und Fehler, die eine Fehlergrenze der Oberfläche auffängt
- Fehler des Servers (`error`; Warnungen nur auf einer Positivliste, die anfangs leer ist)
- pro Eintrag: Zeit, Art, Meldung, Stack, Seite (nur der Pfad), App-Version, Browser (Name und Hauptversion), Plugin-ID und Benutzer-ID

**Nicht** gesammelt werden Notizinhalte, Notiznamen, Tokens, E-Mail-Adressen, Query-Strings und Antwortkörper. Der Browser säubert jede Meldung, der Server säubert sie ein zweites Mal.

## Was schon im Browser aussortiert wird

Damit die Datei klein bleibt, verwirft der Browser Rauschen, bevor er es sendet:

| Aussortiert | Beispiel |
|---|---|
| Erwartete Antworten | nicht gefunden (404), nicht angemeldet (401), keine Berechtigung (403), Limit erreicht (429) |
| Abgebrochene Anfragen | Tab-Wechsel, Eingabe-Verzögerung (`AbortError`) |
| Netz weg | offline, oder der Server startet gerade neu |
| Fremder Code | Browser-Erweiterungen, `Script error.` ohne Stack |
| Browser-Eigenheiten | `ResizeObserver loop …` |

Fehler mit dem Code `INTERNAL_ERROR`, `VALIDATION_ERROR` und alle 5xx-Antworten bleiben erhalten. Im Zweifel wird gesendet. In der Browser-Konsole zeigt `window.__slatebaseErrorReportStats()`, wie oft jede Regel etwas verworfen hat.

Gleiche Fehler werden zusammengefasst (mit Zähler), und derselbe Fehler wird pro Browser höchstens alle 10 Minuten erneut gemeldet.

## Ansehen

**Admin → Server-Logs** zeigt unter dem Log die Liste der Fehlerberichte: häufigste zuerst, mit Versionen, Plugin und Stack. **Erledigt** merkt sich die neueste Version, in der der Fehler auftrat; er taucht erst wieder auf, wenn eine neuere Version ihn erneut meldet.

## Dateien und Aufbewahrung

Die Dateien liegen unter `data/error-reports/` (nicht im Vault, nicht in Git-Sync): `JJJJ-MM-TT.jsonl` (eine Zeile pro Meldung), `JJJJ-MM-TT.summary.json` (Zusammenzug pro Fehler) und `resolved.json`. Pro Tag werden höchstens 5 MB Zeilen gespeichert; danach wird nur noch gezählt. Alte Dateien löscht der Aufräum-Job nach 14 Tagen (`SLATEBASE_ERROR_REPORTS_RETENTION_DAYS`, 1–90).

## Einen Bot anbinden

Über die MCP-Schnittstelle (nur mit dem Token eines Administrators) gibt es zwei lesende Werkzeuge:

- `list_error_reports` — Zusammenzüge der letzten Tage (`days`, `sinceVersion`, `includeResolved`, `limit`)
- `get_error_report` — bis zu 5 Zeilen mit Stack zu einem Fehler (`fingerprint`)

Ein täglicher Auftrag kann so die neuen Fehler lesen und je Fehler einen **Fix-Entwurf** anlegen, zum Beispiel: „Rufe `list_error_reports` mit `sinceVersion` der letzten Version auf, lies zu den fünf häufigsten `get_error_report` und entwirf pro Fehler einen Fix als Pull-Request-Entwurf. Nichts zusammenführen.“ Die Fixes prüft ein Mensch.
