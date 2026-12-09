# Implementierungsplan — Slatebase Ausstehende Features

Dieses Dokument listet die **offene** Arbeit (Stand 2026-12-09, gegen den Code geprüft).
Umgesetzte Features stehen in `.kiro/steering/product.md`, die dabei getroffenen Entscheidungen
in `.kiro/steering/` und, wo noch vorhanden, in der jeweiligen Spec unter `.kiro/specs/<feature>/`.
Specs vollständig umgesetzter Features wurden entfernt; ihr Verlauf steht in der Git-Historie.

**Bereits ausgeliefert (nicht mehr im Backlog):** Obsidian Themes samt Theme-Store, Public Sharing,
Bases (Details unten), Workspaces & Split-Panes inklusive benannter Layouts, Voice Transcription,
Passkeys, Deep-Links, Vim-Modus (`@replit/codemirror-vim`, `vimMode` in `app.json`),
Blockreferenzen, Aliases, Unique/Random Note, Web Viewer, Multi-Cursor, Slides (`slides:start`),
Graph-Zeitraffer (`graph:animate`), Template-Datumsformate.

**Strategie:** Features mit vorhandener Spec direkt umsetzen, komplexe Features erst
vollständig spezifizieren. Kleinere, thematisch verwandte Features werden zu gemeinsamen
Specs gebündelt statt einzeln spezifiziert.

## Offene Arbeit

| Prio | Feature | Track | Aufwand | Stand |
|------|---------|-------|---------|-------|
| 3 | Responsive/Mobile: Geräteprüfung | F/G | klein | Gebaut, **nie auf einem Gerät oder in einer Geräteemulation angesehen** (`responsive-mobile/tasks.md` Task 24; `responsive-mobile-content/` Tasks 0.x und 3.x; Grenzen in `responsive-mobile/known-limitations.md`) |
| 4 | Echte E2E-Test-Suite | F | ~25–40h | **Teilweise:** ein Smoke-Test (`frontend/e2e/smoke.spec.ts`: Login, Datei bearbeiten, speichern, neu laden) läuft in der CI. Offen: Kern-Workflows, Realtime/Sharing, Admin, Docker-Stufe. Spec `e2e-testing/` (Requirements + Design) |
| 5 | Server-Side Plugins | B | ~48–68h | Nicht begonnen (`server-side-plugins/`, 38 offene Tasks; nur Task 0a erledigt) |
| 6 | Fremdformat-Importer | I | ~20–30h | Keine Spec; im Code nur der generische Datei-/Ordner-Import (`backend/src/import/`) |
| 7 | Semantische Suche / AI-Embeddings | E | ~38–58h | Keine Spec, kein Code |
| 8 | Collaborative Editing | D | ~68–88h | Nur Requirements (`collaborative-editing/`) |
| — | Audio Recorder (ohne Transkription) | — | klein | Aus `editor/dictation/dictation-recorder.ts` ableitbar |

**Manuell zu prüfen (gebaut, nicht im Browser/gegen den echten Dienst geprüft):** Deep-Links
(`deep-links/tasks.md` 4.3), Timeline mit Leaflet-Plugin (`timeline/tasks.md` 4.3), Mail-Ansicht mit
echtem Google-/Passwort-Konto (`mail-client-view/tasks.md` 5.3), MCP-OAuth mit claude.ai
(`mcp-oauth/tasks.md` 6.3), Graph-Zeitraffer und Slides.

## Abhängigkeiten

```
Track B (Plugins):    Server-Side Plugins (Themes: ausgeliefert)
Track D (Editor):     Collaborative Editing (braucht Realtime + CM6, beide vorhanden)
Track E (AI):         Semantische Suche (unabhängig)
Track F (Qualität):   Responsive-Geräteprüfung; E2E-Test-Suite (unabhängig, parallel möglich)
Track I (Onboarding): Fremdformat-Importer (unabhängig)
```

---

## Prio 4 — Echte E2E-Test-Suite (Track F)

**Spec:** `.kiro/specs/e2e-testing/`. Ziel: Frontend und Backend als reales, über HTTP verbundenes
System prüfen.

- Zwei Stufen: schneller Dev-Stack-Lauf bei jedem Push/PR (Smoke-Test läuft bereits), Docker-Stack-Lauf
  (`docker-compose.dev.yml`, echte Container/Nginx) nightly + vor Releases
- Testdaten-Isolation über ein dediziertes Datenverzeichnis pro Lauf (vorhanden), Seed per API im
  `globalSetup` statt eingecheckter Fixtures
- Page-Objekt-Modell + schrittweise `data-testid`-Einführung statt fragiler CSS-Selektoren
- Zwei-Browser-Kontext-Tests für Realtime/SSE-Szenarien
- Phasen: Fundament (Login — Smoke-Test) → Kern-Workflow → Realtime/Sharing → Admin + Docker-Stufe

---

## Prio 5 — Server-Side Plugins (Track B)

**Spec:** `.kiro/specs/server-side-plugins/` (Task-Liste in 7 Phasen: Plugin-Klassifikation →
Server-Side Sandbox (vm) → Runtime Manager → API & Logs → Settings-Bridge → Frontend-Integration →
Sicherheit & Hardening). Ein serverseitiger Klassifizierer, eine Sandbox oder ein Runtime Manager
existieren im Code noch nicht.

**Sicherheits-Nachsorge (Phase 0):** Diese Spec ist auch der Ort für echte Plugin-Sandbox-Isolation
(Worker/VM statt Proxy-basierter Soft-Isolation). Der Per-User-Rate-Limiter auf `POST /proxy` ist
umgesetzt (600/min). Offen: Rate-Limiter für `POST /vaults/:vaultId/shares` und die Such-Routen
(`docs/SECURITY-AUDIT.md`).

**Blockiert:** Shell Commands und andere Node.js-basierte Plugins.

---

## Prio 6 — Fremdformat-Importer (Track I)

- Notion-Export (ZIP mit HTML/Markdown + CSV-Datenbanken) → Markdown + Frontmatter
- Evernote (`.enex`) → Markdown, generisches HTML → Markdown
- Mapping-Report nach Import (was wurde wie übersetzt, was ist fehlgeschlagen)

**Kein Ersatz durch das Obsidian-Importer-Plugin:** Das Community-Plugin deckt
Notion/Evernote/HTML zwar ab, läuft aber hinter dem experimentellen Plugin-Compat-Toggle und erfordert
manuelle Installation — für neue Nutzer beim Onboarding zu viel Reibung. Außerdem fehlt der Mapping-Report.

---

## Prio 7 — Semantische Suche / AI-Embeddings (Track E)

**Vorarbeit (zwingend):**

- Embedding-Provider entscheiden (Ollama lokal vs. OpenAI extern)
- Vector-Store wählen (In-Memory/hnswlib vs. SQLite-FTS vs. Qdrant)
- Design-Dokument mit Chunking-Strategie, Pipeline, Query-Flow, MCP-Integration

Optionales Feature hinter Feature-Toggle `semantic-search`, lokal-first (Ollama) als Standard.

---

## Prio 8 — Collaborative Editing (Track D)

**Spec:** `.kiro/specs/collaborative-editing/` (nur Requirements; `design.md` und `tasks.md` sind Platzhalter).

**Vorarbeit (zwingend):** Technologie-Entscheidung (OT vs. CRDT/Yjs), WebSocket-Integration,
Cursor-Presence-Protokoll, Netzwerk-Resilienz. Technisch anspruchsvollstes und riskantestes Feature
im Backlog — bewusst zuletzt.

---

## Bases — ausgeliefert, mit zurückgestellten Resten

Specs: `.kiro/specs/bases/`, `bases-plugin-api/`, `bases-expression-language/`, `bases-object-type/`,
`bases-obsidian-parity/`. Umgesetzt (Details in `product.md`): `.base`-Parser/Serializer im echten
Obsidian-Format, Query-Engine auf dem Link-Index, Ausdrucks-Engine (in `shared-contracts/`) inklusive
Lambdas, Regexp und Objekt-Typ, Tabellen-, Karten-/Galerie-, Listen-, Kanban-View, `summaries`,
Einbetten (`![[x.base#Ansicht]]`, Inline-```` ```base ````-Block, `this`), Plugin-API
`registerBasesView()`, MCP-Werkzeug `query_base` (inklusive `thisPath`), CSV-Export,
Seitenleisten-Ansicht „Base", Feature-Toggle `bases` (cold/default-aus).

**Bewusst zurückgestellt oder offen:**

- Formelspalten editierbar (`bases-expression-language` 6.1, „realistisch offen").
- `bases-object-type` Tasks 0.1/0.2: offene Fragen (verschachtelter Frontmatter-Schlüssel über
  `note.meta`, Zelltext-Format, Reihenfolge von `keys()`/`values()`) an einem echten Obsidian prüfen.
- Der Schlüssel `columnSize` ist nicht durch eine in Obsidian erzeugte `.base` belegt; die Textform
  einer Dauer (`9d`, `1d 2h 5m`) ist eine eigene Festlegung.
- Kandidaten-Obergrenze 5000 mit konservativem Prädikat-Pushdown und sichtbarem `truncated`-Hinweis.
- Plugin-Views laufen nur im Browser (Architekturgrenze, kein Serverpfad).
- **Kein Gap, sondern Absicht:** Objekt-Literale (`{...}`) — Obsidians Doku kennt keine
  Literal-Syntax für den Objekt-Typ, nur `file.properties` als Quelle (siehe `bases-object-type/`).

---

## Bewusst nicht implementierte Features

| Idee | Grund |
|------|-------|
| Mehrere native Fenster / OS-Fensterverwaltung | Browser-App-Architektur schließt das aus. Tabs + Split-Panes decken den Bedarf innerhalb eines Browser-Fensters ab. |
| Native Mobile-Apps (iOS/Android) | Bewusst web-only. Responsive/Mobile deckt den Mobile-Anwendungsfall ohne zweite Codebasis ab. |
| Generisches HTML-Rendering | XSS-Risiko. Eine enge Allowlist für Inline-Tags plus `<center>`-Blöcke ist umgesetzt (`plugins/inline-html.ts`); alles außerhalb bleibt literaler Text. Volles HTML-Rendering bleibt verworfen. |
| Offline-Modus (volles PWA-Offline) | Self-Hosted = Server nötig. Vault-Sync mit Obsidian-Desktop deckt Offline ab. Das PWA-Manifest dient nur der Installation; der Service Worker liefert nur eine Offline-Seite. |
| AI-Agent im Editor | MCP deckt AI-Zugang ab. Ein eingebauter Copilot wäre ein eigenes Produkt. |
| Multi-Sprachen/RTL | Spezieller Use-Case. Bei konkretem Bedarf als eigene i18n-Spec aufgreifen. |
