# Roadmap — Slatebase

Nur **offene** Vorhaben und bewusst zurückgestellte Entscheidungen (Stand 2026-12-09, gegen den Code geprüft).
Ausgelieferte Features stehen in `.kiro/steering/product.md` und `README.md`, ihre Entscheidungen in
`.kiro/steering/` und `.kiro/specs/<feature>/`, der Verlauf in `CHANGELOG.md` und der Git-Historie.

## Offene Vorhaben

| Feature | Aufwand | Stand |
|---------|---------|-------|
| Responsive/Mobile: Geräteprüfung | klein | Gebaut, **nie auf einem Gerät oder in einer Geräteemulation angesehen** (`responsive-mobile/tasks.md` Task 24; `responsive-mobile-content/tasks.md` Tasks 0.x, 3.x; Grenzen: `responsive-mobile/known-limitations.md`) |
| Echte E2E-Test-Suite | ~25–40h | **Teilweise:** ein Smoke-Test (`frontend/e2e/smoke.spec.ts`: Login, Datei bearbeiten, speichern, neu laden) läuft in der CI. Offen: Kern-Workflows, Realtime/Sharing, Admin, Docker-Stufe (Spec `e2e-testing/`) |
| Server-Side Plugins | ~48–68h | Phase 1–7 nicht begonnen (`server-side-plugins/`); Klassifizierer, Sandbox und Runtime Manager existieren nicht |
| Fremdformat-Importer | ~20–30h | Keine Spec; im Code nur der generische Datei-/Ordner-Import (`backend/src/import/`) |
| Semantische Suche / AI-Embeddings | ~38–58h | Keine Spec, kein Code |
| Collaborative Editing | ~68–88h | Nur Requirements (`collaborative-editing/`; `design.md`/`tasks.md` sind Platzhalter) |

Die Vorhaben sind voneinander unabhängig; Collaborative Editing ist das riskanteste und bewusst das letzte.

**Manuell zu prüfen (gebaut, nicht im Browser/gegen den echten Dienst geprüft):** Deep-Links
(`deep-links/tasks.md` 4.3), Timeline mit Leaflet-Plugin (`timeline/tasks.md` 4.3), Mail-Ansicht mit
echtem Google-/Passwort-Konto (`mail-client-view/tasks.md` 5.3), MCP-OAuth-Widerruf
(`mcp-oauth/tasks.md` 6.3).

## Vorarbeit und Begründungen

**E2E-Test-Suite.** Zwei Stufen: schneller Dev-Stack-Lauf bei jedem Push/PR (Smoke-Test läuft bereits),
Docker-Stack-Lauf (`docker-compose.dev.yml`) nightly und vor Releases. Seed per API im `globalSetup`
statt eingecheckter Fixtures, Page-Objekte mit `data-testid` statt CSS-Selektoren, Zwei-Browser-Kontext
für Realtime/SSE.

**Server-Side Plugins.** Blockiert Shell Commands und andere Node.js-basierte Plugins. Die Spec ist
zugleich der Ort für echte Plugin-Sandbox-Isolation (Worker/VM statt Proxy-basierter Soft-Isolation) und
für zwei Rate-Limiter-Nachsorgen (Phase 0, Tasks 0b/0c: `POST /vaults/:vaultId/shares` und die
Such-Routen). Offene Sicherheitsfunde insgesamt: `docs/SECURITY-AUDIT.md`.

**Fremdformat-Importer.** Notion-Export (ZIP mit HTML/Markdown + CSV) und Evernote (`.enex`) → Markdown mit
Frontmatter, generisches HTML → Markdown, Mapping-Report nach dem Import. Das Obsidian-Importer-Plugin
ersetzt das nicht: es läuft hinter dem experimentellen Plugin-Compat-Toggle, braucht manuelle Installation
(zu viel Reibung beim Onboarding) und liefert keinen Mapping-Report.

**Semantische Suche.** Vor der Spec zu entscheiden: Embedding-Provider (Ollama lokal vs. OpenAI extern),
Vector-Store (In-Memory/hnswlib vs. SQLite vs. Qdrant), Chunking, Pipeline, MCP-Integration. Optional
hinter Feature-Toggle `semantic-search`, lokal-first (Ollama) als Standard.

**Collaborative Editing.** Vor der Spec zu entscheiden: OT vs. CRDT/Yjs, WebSocket-Integration,
Cursor-Presence-Protokoll, Netzwerk-Resilienz. Voraussetzungen (Realtime, CM6) sind vorhanden.

## Bases — zurückgestellte Reste

Umgesetzt ist der Rest (siehe `product.md`; Specs `bases/`, `bases-plugin-api/`, `bases-expression-language/`,
`bases-object-type/`, `bases-obsidian-parity/`). Offen oder bewusst zurückgestellt:

- Formelspalten editierbar (`bases-expression-language` 6.1, optional, „realistisch offen").
- `bases-object-type` Tasks 0.1/0.2: offene Fragen (verschachtelter Frontmatter-Schlüssel über `note.meta`,
  Zelltext-Format, Reihenfolge von `keys()`/`values()`) an einem echten Obsidian prüfen.
- Der Schlüssel `columnSize` ist nicht durch eine in Obsidian erzeugte `.base` belegt; die Textform einer
  Dauer (`9d`, `1d 2h 5m`) ist eine eigene Festlegung.
- Kandidaten-Obergrenze 5000 mit konservativem Prädikat-Pushdown und sichtbarem `truncated`-Hinweis.
- Plugin-Views laufen nur im Browser (Architekturgrenze, kein Serverpfad).
- Aus der Bases-Prüfung (PR #695) noch offen: Einfügen und Löschen pro Zelle per Tastatur sowie Mehrfachauswahl (Pfeiltasten, Enter, Esc und Kopieren gibt es); „Ansicht wechseln"
  als Auswahl; Gruppen „Manuell" und „Alle ein/aus";
  Alt+↑/↓ bei Eigenschaften; „Neu" am Ende einer Kanban-Spalte; Datei-/Ordner-/Formel-Felder in
  Plugin-Optionen; `file.links` als Link-Werte; `relative()` nur englisch; `BasesToolbar.tsx` und
  `BasesView.tsx` aufteilen; Links/Backlinks nur bei Bedarf aus dem Backend liefern; `==` auf Text ohne
  Groß-/Kleinschreibung.
- **Absicht, kein Gap:** Objekt-Literale (`{...}`) — Obsidians Doku kennt nur `file.properties` als Quelle
  (siehe `bases-object-type/`).

## Obsidian 1.16 — zurückgestellte Feature-Lücken

Stand 2026-12-13, gegen den Code geprüft. Alles übrige aus dem 1.16-Inventar ist umgesetzt oder entfällt.

| Lücke | Was fehlt | Aufwand | Nutzen | Wann |
|-------|-----------|---------|--------|------|
| Vim, Rest | `.obsidian.vimrc` laden; Einstellung für `nopcre`. Engine (`@replit/codemirror-vim`), Schalter und Plugin-Adapter (`plugins/compat/vim-adapter.ts`) sind da | klein–mittel | gering | auf Nutzerwunsch |
| Slides, Rest | Übergänge, Sprechernotizen, Fragmente, PDF-Export. Obsidians eigenes Slides-Plugin kann das auch nicht, also kein Gap zu Obsidian | – | gering | nicht geplant |
| Plugin „Advanced Slides" | Nicht unterstützt, nur Desktop (`docs/PLUGIN-COMPAT.md`) | groß | gering | nicht geplant |
| Scannen, Zeichnen, Foto einfügen | Fehlt ganz. Der Browser könnte Kamera oder Datei-Upload nutzen | groß | gering–mittel | auf klaren Wunsch |
| Mobile-Funktionen der App | Einzelne Funktionen der Obsidian-Mobile-App | je Punkt | gering | auf klaren Wunsch |

**Bekannte kleine Fehler:** Summe über eine Regex hat einen Randfall; eine sehr schlechte Regex kann den
Browser-Tab einfrieren (das Backend nutzt RE2, das Frontend nicht).

## Bewusst nicht implementiert

| Idee | Grund |
|------|-------|
| Mehrere native Fenster / OS-Fensterverwaltung | Browser-App-Architektur schließt das aus. Tabs + Split-Panes decken den Bedarf innerhalb eines Browser-Fensters ab. |
| Native Mobile-Apps (iOS/Android) | Bewusst web-only. Responsive/Mobile deckt den Mobile-Anwendungsfall ohne zweite Codebasis ab. |
| Generisches HTML-Rendering | XSS-Risiko. Eine enge Allowlist für Inline-Tags plus `<center>`-Blöcke ist umgesetzt (`frontend/src/plugins/inline-html.ts`); alles außerhalb bleibt literaler Text. |
| Offline-Modus (volles PWA-Offline) | Self-Hosted = Server nötig. Vault-Sync mit Obsidian-Desktop deckt Offline ab. Das PWA-Manifest dient nur der Installation; der Service Worker liefert nur eine Offline-Seite. |
| AI-Agent im Editor | MCP deckt AI-Zugang ab. Ein eingebauter Copilot wäre ein eigenes Produkt. |
| Multi-Sprachen/RTL | Spezieller Use-Case. Bei konkretem Bedarf als eigene i18n-Spec aufgreifen. |
