# Implementierungsplan — Slatebase Ausstehende Features

Dieses Dokument listet die **offene** Arbeit. Umgesetzte Features stehen in
`.kiro/steering/product.md`, die dabei getroffenen Entscheidungen in `.kiro/steering/`
und in der jeweiligen Spec unter `.kiro/specs/<feature>/`.

**Bereits ausgeliefert (nicht mehr im Backlog unten):** **Bases** inkl. Karten-/Kanban-View,
`registerBasesView()`-Plugin-API und MCP-`query_base` — der Rest sind bewusst zurückgestellte
Grenzen, siehe „Ausgelieferte Features mit zurückgestellten Resten" unten. **Workspaces &
Split-Panes** (Phasen 0–5 auf `master`) inklusive gespeicherter, benannter Workspace-Layouts (`workspaces.json`). **Voice
Transcription** ist ausgeliefert (Feature-Toggle `voice-transcription`, siehe `product.md`).

**Strategie:** Features mit vorhandener Spec direkt umsetzen, komplexe Features erst
vollständig spezifizieren. Kleinere, thematisch verwandte Features werden zu gemeinsamen
Specs gebündelt statt einzeln spezifiziert.

## Umsetzungsreihenfolge

| Prio | Feature | Track | Aufwand | Spec-Stand |
|------|---------|-------|---------|------------|
| 1 | Obsidian Themes | B | ✅ ausgeliefert | Specs `obsidian-themes*`, `obsidian-builtin-theme`, `obsidian-style-settings` |
| 2 | Public Sharing | C | ✅ ausgeliefert | Spec `public-share-links` (Toggle `public-shares`) |
| 3 | Responsive/Mobile | F/G | ~24–34h | Vollständig (Req + Design + Tasks); **Umgesetzt, Geräteprüfung offen** (Phasen 1–6 gebaut, Abschluss in `responsive-mobile/status.md`; Task 24 nicht erledigt; Folgespec `responsive-mobile-content/` für Tabellen, Einstellungen, Chat, Graph, Bases) |
| 4 | Echte E2E-Test-Suite | F | ~30–45h | Req + Design vollständig |
| 5 | Server-Side Plugins | B | ~48–68h | Tasks vorhanden |
| 6 | Fremdformat-Importer | I | ~20–30h | Keine Spec |
| 7 | Semantische Suche / AI-Embeddings | E | ~38–58h | Keine Spec |
| 8 | Collaborative Editing | D | ~68–88h | Nur Requirements |
| — | ~~Obsidian-Feature-Gaps (Aliases, Workspaces, Web Viewer, Unique Note, Bases List, Multi-Cursor)~~ | — | ✅ ausgeliefert | `obsidian-feature-gaps/requirements.md` (Map-View bewusst entfernt; Format Converter, Audio Recorder siehe Abschnitt „Stand des Obsidian-Abgleichs“) |

**Summe:** ~262–367h.

> **Zurückgestellte Reste ausgelieferter Features** (nicht in der Summe oben, siehe eigenen
> Abschnitt unten): Bases — nur noch kleine Reste (`map` beim Einbetten; Tabellen-Zeilenhöhe und Listen-Optionen sind seit 2026-11-14 umgesetzt, Objekt-Typ ebenfalls); Lambdas, Regexp, custom `summaries`, `file.embeds`, Cards-Optionen, `groupOrder` und Einbettung mit eigenem Ansichtstyp + Live-Update sind in `bases-obsidian-parity` umgesetzt.

## Abhängigkeiten

```
Track B (Plugins):    Obsidian Themes → Server-Side Plugins
Track C (Sharing):    Public Sharing (unabhängig)
Track D (Editor):     Collaborative Editing (braucht Realtime + CM6, beide vorhanden)
Track E (AI):         Semantische Suche (unabhängig). Voice Transcription: ausgeliefert
Track F (Qualität):   Responsive/Mobile; E2E-Test-Suite (unabhängig, parallel möglich)
Track G (Layout):     Workspaces & Split-Panes: ausgeliefert (Phasen 0–5)
Track H (Daten):      Bases: ausgeliefert
Track I (Onboarding): Fremdformat-Importer (unabhängig)
```

---

## Prio 1 — Obsidian Themes (Track B)

Scope: ~15–20h. Vorarbeit: Spec erstellen (CSS-Variable-Mapping, Theme-Loader, Theme-Store).

- Obsidians ~200 `--color-*` Tokens auf Slatebase Design Tokens mappen
- Theme-Loader: CSS-Datei aus dem Plugin-Verzeichnis laden und geschopt injizieren
- Theme-Auswahl in Settings (Dark/Light-Varianten), Vorschau ohne Speichern
- Community-Theme-Erkennung aus `.obsidian/themes/` beim Import

---

## Prio 2 — Public Sharing (Track C)

Scope: ~4h Design + ~15–20h Implementierung.

- Öffentliche Share-Links für einzelne Dateien oder ganze Vaults (ohne Login)
- Token-basierter Zugang, Read-Only-Rendering (ViewMode ohne Editor/Sidebar)
- Optionale Ablaufzeit (1h, 24h, 7d, 30d, unbegrenzt), optionaler Passwortschutz
- Feature-Toggle `public-sharing` (cold, default: false)
- Audit-Log für Erstellung und Zugriff; Verwaltung + Widerruf pro Vault

Teilt die Read-Only-Rendering-Basis (`.view-mode`) mit dem PDF-Export.

---

## Prio 3 — Responsive/Mobile (Track F/G)

Scope: ~4h Design + ~20–30h Implementierung. **Spec:** `.kiro/specs/responsive-mobile/`
(Requirements + Design + Tasks, basierend auf einem Ist-Zustands-Audit).

- Breakpoints: Mobile (<768px), Tablet (768–1024px), Desktop (>1024px)
- Sidebar als Overlay/Drawer, Touch-Interaktionen, Canvas Pinch-to-Zoom
- Optional: PWA-Manifest (nur Installation, kein Offline-Anspruch)

**Stand 2026-11-14:** Phasen 1–6 sind umgesetzt (Drawer, Canvas-Touch, 44-px-Handles, Manifest samt maskierbarem Icon, Service Worker nur für eine Offline-Seite) und die Folgespec `responsive-mobile-content/` (Tabellen als Scroll oder Karten, Einstellungen und Chat als Master-Detail, Graph, Bases). **Nichts davon wurde auf einem Gerät oder in einer Geräteemulation angesehen** (Task 24). Auflistung der PRs und Grenzen: `.kiro/specs/responsive-mobile/status.md` und `known-limitations.md`.

**Sequenzierung:** Split-Panes (Workspaces, Track G) sind bereits ausgeliefert. Das macht
Responsive/Mobile anspruchsvoller, weil ein bestehendes Split-Pane-Layout responsive zu machen
schwerer ist als ein Single-Pane-Layout — die Responsive-Spec muss das Pane-Layout von Anfang an
mitdenken.

---

## Prio 4 — Echte E2E-Test-Suite (Track F)

Scope: ~30–45h. **Spec:** `.kiro/specs/e2e-testing/` (Requirements + Design vollständig).

Playwright ist als Dependency/Config vorhanden, aber der einzige Spec
(`demo-recording.spec.ts`) hat keine Assertions (nur GIF-Aufnahme fürs Marketing) und
läuft nicht in CI — es gibt aktuell keinen Test, der Frontend und Backend als reales,
über HTTP verbundenes System prüft.

- Zwei Stufen: schneller Dev-Stack-Lauf bei jedem Push/PR, Docker-Stack-Lauf
  (`docker-compose.dev.yml`, echte Container/Nginx) nightly + vor Releases
- Testdaten-Isolation über ein dediziertes Datenverzeichnis pro Lauf, Seed per API im
  `globalSetup` statt eingecheckter Fixtures
- Page-Object-Modell + schrittweise `data-testid`-Einführung statt fragiler CSS-Selektoren
- Zwei-Browser-Kontext-Tests für Realtime/SSE-Szenarien
- 4 Phasen: Fundament (Login) → Kern-Workflow → Realtime/Sharing → Admin + Docker-Stufe

**Empfehlung:** reine Qualitätsinfrastruktur ohne Abhängigkeiten — je früher etabliert,
desto mehr profitieren die großen Features darunter von Regressionsschutz.

---

## Prio 5 — Server-Side Plugins (Track B)

Scope: ~8h Design + ~40–60h Implementierung. **Spec:** `.kiro/specs/server-side-plugins/`
(Task-Liste in 7 Phasen: Plugin-Klassifikation → Server-Side Sandbox (vm) → Runtime
Manager → API & Logs → Settings-Bridge → Frontend-Integration → Sicherheit & Hardening).

**Sicherheits-Nachsorge:** Diese Spec ist auch der richtige Ort für echte
Plugin-Sandbox-Isolation (Worker/VM statt Proxy-basierter Soft-Isolation) und den
Per-User-Rate-Limiter für `/proxy`/`/shares`/`/search` — beide im Fix-Backlog von
`SECURITY-AUDIT.md` vermerkt, bewusst hier statt in einem eigenen Nachfolge-Pass.

**Blockiert:** Shell Commands und andere Node.js-basierte Plugins.

---

## Prio 6 — Fremdformat-Importer (Track I)

Scope: ~20–30h. Keine Spec.

- Notion-Export (ZIP mit HTML/Markdown + CSV-Datenbanken) → Markdown + Frontmatter
- Evernote (`.enex`) → Markdown, generisches HTML → Markdown
- Mapping-Report nach Import (was wurde wie übersetzt, was ist fehlgeschlagen)

**Kein Ersatz durch das Obsidian-Importer-Plugin:** Das Community-Plugin deckt
Notion/Evernote/HTML zwar ab, läuft aber hinter dem experimentellen
`obsidian-plugin-compat`-Toggle und erfordert manuelle Installation — für die Zielgruppe
(neue Nutzer beim Onboarding) zu viel Reibung. Außerdem fehlt der Mapping-Report.

---

## Prio 7 — Semantische Suche / AI-Embeddings (Track E)

Scope: ~8h Design + ~30–50h Implementierung.

**Vorarbeit (zwingend):**

- Embedding-Provider entscheiden (Ollama lokal vs. OpenAI extern)
- Vector-Store wählen (In-Memory/hnswlib vs. SQLite-FTS vs. Qdrant)
- Design-Dokument mit Chunking-Strategie, Pipeline, Query-Flow, MCP-Integration

Optionales Feature hinter Feature-Toggle `semantic-search`, lokal-first (Ollama) als Standard.

---

## Prio 8 — Collaborative Editing (Track D)

Scope: ~8h Design + ~60–80h Implementierung. **Spec:**
`.kiro/specs/collaborative-editing/` (nur Requirements).

**Vorarbeit (zwingend):** Technologie-Entscheidung (OT vs. CRDT/Yjs),
WebSocket-Integration, Cursor-Presence-Protokoll, Netzwerk-Resilienz.

Technisch anspruchsvollstes und riskantestes Feature im Backlog — bewusst zuletzt.

---

## Ausgelieferte Features mit zurückgestellten Resten

Diese Features sind auf `master` ausgeliefert (siehe `product.md`); hier stehen nur die
bewusst zurückgestellten Reste, damit sie nicht aus dem Blick geraten.

### Workspaces & Split-Panes (Track G) — ausgeliefert (Phasen 0–5)

Spec: `.kiro/specs/split-panes/` (+ `slash-commands/`). Umgesetzt: Pane-Baum-Reducer,
Rendering/Resize, Splits + Tab-Drag + Kanten-Split, Persistenz/Migration pro Vault,
Plugin-Workspace-Shim (`createLeafBySplit`/`splitActiveLeaf`/`getLeaf('split')` erzeugen echte
Panes). **Früher zurückgestellt, inzwischen erledigt:** Keyboard-Pane-Fokus und „in Split öffnen" per Modifikator sind
inzwischen ebenfalls vorhanden (`pane-focus-direction.ts`, `openInSplitBridge.ts`), ebenso
gespeicherte, benannte Workspace-Layouts samt Switcher (Spec `workspaces/`, vault-weit in
`.obsidian/workspaces.json`). Nichts mehr offen.

### Bases (Track H) — ausgeliefert

Spec: `.kiro/specs/bases/` (+ `bases-plugin-api/`, `bases-expression-language/`). Umgesetzt:
`.base`-Parser/Serializer im echten Obsidian-Format, Query-Engine auf dem Link-Index,
Ausdrucks-Engine für Filter und Formeln (in `shared-contracts/`), editierbare Tabellen-View,
Karten-/Kanban-View inkl. Drag zwischen Spalten, Feature-Toggle `bases` (cold/default-aus),
Plugin-API `registerBasesView()`, MCP-Werkzeug `query_base`, Welcome-Vault-Guides DE/EN.
**Umgesetzt (Spec `bases-feature-completion`, R1–R7):** Kandidaten-Obergrenze auf 5000 angehoben
mit konservativem Prädikat-Pushdown (Property-Gleichheit/`file.hasTag`/`file.inFolder` vor der
Kappung) + sichtbarem `truncated`-Hinweis; Property-Typ Liste/Skalar (beobachtet + Registry);
`summaries`-Aggregation (Tabelle, Kanban-Header, MCP); `file.size`/`file.backlinks`; `![[file.base]]`-Embed + `bases:add-item`; sortierbare Formelspalten (clientseitig); Welcome-Vault-
Guides + Beispiele DE/EN erweitert. Danach: Inline-```` ```base ````-Codeblock in Notizen (Live Preview + Reading View), `bases:insert` fügt ihn ein. Spec `bases-embed-this-and-views`: `![[x.base#Ansicht]]` (benannte Ansicht, unbekannter Name = sichtbarer Fehler) und `this` (einbettende Notiz) in Filtern/Formeln. Bewusst offen: echte `cards`/`list`/`map`-Ansichten in der Einbettung (nur Tabelle), Aktualisierung der Einbettung bei `vault:change`, `this` in Plugin-Ansichten und im MCP-Werkzeug.
**Umgesetzt (Spec `bases-obsidian-parity`):** Lambdas (`map`/`filter`/`reduce`), Regexp-Literale, ~50 weitere Funktionen/Methoden, custom `summaries`-Formeln über `values`, `file.embeds` (getrennte Embed-Markierung im Link-Index), `groupOrder`, `type: kanban`, Cards-Raster mit `image`/`imageFit`/`imageAspectRatio`/`cardSize`, Einbettung mit echtem Ansichtstyp (außer `map`) und Live-Update bei `vault:change`.
**Nachgetragen (2026-11-13):** `this` im MCP-Tool `query_base` (optionaler Parameter `thisPath`, Antwort mit `thisPath`/`thisFound`) und CSV-Export der Tabelle (Befehl `bases:export-csv`, RFC 4180, UTF-8 mit BOM, Zellen mit führendem `=`/`+`/`@`/`-` werden gegen Tabellenkalkulations-Formeln entschärft).
**Umgesetzt (2026-11-14):** Tabellen-Zeilenhöhe und Listen-Optionen, nach zwei in Obsidian erzeugten `.base`-Dateien. Der Objekt-Typ (`file.properties`) ist umgesetzt.
Plugin-Views laufen nur im Browser (Architekturgrenze, kein Serverpfad).

---

## Stand des Obsidian-Abgleichs (2026-11-13, gegen den Code geprüft)

Ergebnis eines Abgleichs von Doku, Specs und Code (nicht nur der Doku). Erledigt, obwohl
früher als offen geführt: Aliases, Workspaces, Unique Note, Random Note, Outgoing Links,
Web Viewer (Tab + Lesemodus-Embed), Bases `list`/`map`, Multi-Cursor, Query-Embeds,
Themes + Theme-Store, Public Shares, Passkeys. `obsidian.d.ts` (Paket 1.14.4) enthält keine
API, die Slatebase (Emulation 1.15.1) nicht abdeckt.

**Tatsächlich offen:**

| Lücke | Stand |
|-------|-------|
| ~~Responsive/Mobile (Prio 3)~~ | **Gebaut, nicht auf Geräten geprüft** (`useBreakpoint`, Drawer, Touch-Canvas, Tabellen/Einstellungen/Chat/Graph/Bases schmal, PWA mit Offline-Seite). Offen: Task 24, Details in `responsive-mobile/known-limitations.md` |
| ~~Deep-Links / URL-Schema~~ | **Umgesetzt** (Spec `.kiro/specs/deep-links/`, PR #369): `/open?vault=…&file=…[#Anker]`, `workspace:copy-url`, Tab-Menü, Öffnen inkl. Login und Anker-Sprung. „Link kopieren“ auch im Tab- und Explorer-Kontextmenü. Offen: manueller Browser-Test |
| ~~Graph-Zeitraffer (`graph:animate`)~~ | **Umgesetzt**: Abspielleiste im Vollgraph (Erstellungsdatum aus dem Verzeichnisbaum, Knoten werden nur ausgeblendet, Layout bleibt). Nicht im Browser geprüft |
| ~~Slides / Präsentationsmodus~~ | **Umgesetzt** (`slides:start`): `---` trennt Folien, Vollbild, Pfeiltasten/Leertaste, Esc. Nicht im Browser geprüft |
| Format Converter / Fremdformat-Importer | Prio 6 |
| Audio Recorder (ohne Transkription) | Aus `editor/dictation/dictation-recorder.ts` ableitbar (O3) |
| Vim-Modus | Nur gewarnter Stub |
| ~~`![](url)`-Embed in Live Preview~~ | **Umgesetzt**: `WebEmbedWidget` in `widget-decorations.ts` (gleicher `EmbeddedWebFrame`, gleiches Opt-in `webEmbedEnabled`) |
| Bases-Reste | Erledigt: Zeilenhöhe, Listen-Optionen, CSV-Export, `this` im MCP-Tool. Erledigt 2026-11-17 (Abgleich gegen Code und `obsidian.md/help/bases/*`): `html()`/`icon()`/`image()` werden dargestellt (HTML über DOMPurify), Dauer als eigener Typ (Monate/Jahre nach Kalender, `date - date` ist eine Dauer und zählt in Rechnungen weiter als Millisekunden), `date.millisecond`, `file.file`, Limit/Kopieren/CSV in der Werkzeugleiste („Ergebnisse"), Zusammenfassung und Anzeigename je Spalte, Ansichten umsortieren, Spaltenbreite (`columnSize`) und Spalten per Ziehen. Offen dazu: der Schlüssel `columnSize` ist nicht durch eine in Obsidian erzeugte `.base` belegt, und die Textform einer Dauer (`9d`, `1d 2h 5m`) ist eine eigene Festlegung. Weiter erledigt 2026-11-17: Kopfklick sortiert wie bisher nach genau einer Spalte, Umschalt+Klick erweitert stattdessen die bestehende Mehrfach-Sortierung, statt sie zu verwerfen; `map` (und jeder andere Plugin-Ansichtstyp) rendert jetzt auch beim Einbetten (`![[x.base]]`) über die Plugin-View, wenn der volle `IApiClient` vorliegt (Lesemodus), sonst wie bisher die Tabelle; `this` wird jetzt auch an Plugin-Ansichten durchgereicht (Formelspalten UND Filter); neue Seitenleisten-Ansicht „Base" (rechtes Panel, hinter `bases`) pinnt eine `.base`-Datei, `this` darin ist die im Hauptbereich offene Notiz (Obsidians dokumentierte Semantik für eine Base in der Seitenleiste). **Kein Gap, sondern Absicht**: Objekt-Literale (`{...}`) — Obsidians Doku kennt keine Literal-Syntax für den Objekt-Typ, nur `file.properties` als Quelle; eine erfundene `{...}`-Syntax wäre keine Obsidian-Kompatibilität, siehe `bases-object-type`-Spec, die das bereits bewusst auf dokumentierte Teile beschränkt |
| Server-Side Plugins / Semantische Suche / Collaborative Editing / E2E-Suite | Prio 4–8, 39 Tasks `server-side-plugins` offen |

**Seit dem Abgleich erledigt:** Template-Datumsformate `{{date:FORMAT}}`/`{{time:FORMAT}}`
(Moment-Formate wie in Obsidian), eine gemeinsame Implementierung in
`shared-contracts/src/template-placeholders.ts` für `TemplateService` und „Vorlage einfügen".

**Bases-Reste, Stand der Prüfung (2026-11-14, gegen `obsidian.md/help/bases/*` gelesen):**
- *Zeilenhöhe* (Tabelle: short/medium/tall/extra tall) und *Listen-Optionen* (Markierung Aufzählung/Nummern/keine, Eigenschaften einrücken,
  Trennzeichen): Die Doku nennt die Optionen, aber keinen YAML-Schlüssel. Belegt durch zwei in Obsidian erzeugte `.base`-Dateien und
  umgesetzt: `rowHeight` (`medium`/`tall`/`extra`, ohne Schlüssel = kurz), `markers` (`number`/`none`, ohne Schlüssel = Aufzählungszeichen),
  `indentProperties: true`, `separator` (Text). Doku-Standards: Trennzeichen Komma, Seitenverhältnis 1:1. Durch eine Galerie-`.base` und Angaben aus Obsidian belegt (2026-11-15): Standards kurz, Aufzählung, Einrücken aus, Kartengröße 200 (50–800), Seitenverhältnis 1 (0,25–2,5), Anpassung „Ausfüllen" (Schlüssel fehlt; `contain` = Einpassen), Bild-Eigenschaft leer. Slatebase schreibt Standardwerte nie, es
  entfernt den Schlüssel. Das Panel „Anzeige" gibt es für Tabelle, Liste und Galerie.
- *Objekt-Typ*: Spec `.kiro/specs/bases-object-type/` (nur dokumentierte Teile: `file.properties`, `keys()`/`values()`/`isEmpty()`, Punkt-/Klammerzugriff).

---

## Bewusst nicht implementierte Features

| Idee | Grund |
|------|-------|
| Mehrere native Fenster / OS-Fensterverwaltung | Browser-App-Architektur schließt das aus. Tabs + ausgelieferte Split-Panes decken den Bedarf innerhalb eines Browser-Fensters ab. |
| Native Mobile-Apps (iOS/Android) | Bewusst web-only. Responsive/Mobile (Prio 3) deckt den Mobile-Anwendungsfall ohne zweite Codebasis ab. |
| Generisches HTML-Rendering | XSS-Risiko. Eine enge Allowlist für Inline-Tags plus `<center>`-Blöcke ist umgesetzt (`plugins/inline-html.ts`); alles außerhalb bleibt literaler Text. Volles HTML-Rendering bleibt verworfen. |
| Offline-Modus (volles PWA-Offline) | Self-Hosted = Server nötig. Vault-Sync mit Obsidian-Desktop deckt Offline ab. (Ein reines PWA-Installations-Manifest ohne Offline-Anspruch ist als Option in Prio 3 vorgesehen.) |
| AI-Agent im Editor | MCP deckt AI-Zugang ab. Ein eingebauter Copilot wäre ein eigenes Produkt. |
| Multi-Sprachen/RTL | Spezieller Use-Case. Bei konkretem Bedarf im Rahmen der responsive-mobile- oder einer eigenen i18n-Spec aufgreifen. |
