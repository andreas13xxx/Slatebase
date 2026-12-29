# Slatebase — Lessons Learned & Konventionen

Kompakte Referenz für nicht-offensichtliche Erkenntnisse aus der Entwicklung. Grundregeln (Naming, CSS, Security) leben in `quality.md`/`tech.md`/`structure.md` — hier stehen nur die Gotchas.

## Architektur-Patterns

- **Keine Insellösungen:** Fixes und Features generisch umsetzen, nicht nur den gemeldeten Fall. Beispiel: Wenn `this.tags` bei Dataview nicht funktioniert, die ganze MetadataCache-Pipeline (Frontmatter, Tags, Links) korrekt machen. Vor dem Fix fragen: "Welche ähnlichen Fälle gibt es noch, löst mein Ansatz die alle?"
- **Module-Level Bridge:** `Set<Callback>` für Cross-Provider-Events (`onX()`/`dispatchX()`) — z.B. `state/realtimeVaultBridge.ts`, `state/fileOpBridge.ts`, `plugins/compat/tab-view-bridge.ts`
- **Atomare Writes:** `<target>.${crypto.randomBytes(8).toString('hex')}.tmp` → `rename()` — nie direkt die Zieldatei überschreiben
- **Validierung ZWEI Schichten:** Zod (Controller) + Business-Validierung. Bei Änderungen IMMER beide prüfen.
- **Action Creators:** Standalone async (kein Hook), nehmen `dispatch` + `apiClient`

## Frontend State

Provider-Hierarchie:
```
AuthProvider → I18nBridge → FeatureProvider → RealtimeBridge → AppProvider → SearchProvider → TabProvider → NavigationHistoryProvider → LeftPanelProvider → RightPanelProvider → AppContent
```

- `vaultTrees: Record<string, DirectoryTree | null>` (Multi-Vault), Expanded-Paths: `${vaultId}::${path}`
- `useTranslation()` Fallback-Deutsch ohne Provider (Tests brauchen keinen Wrapper)
- Module-Level Singletons (`apiClient`, `dailyNoteService`): Bleiben in `App.tsx` — Race-Condition-frei dank synchronem Token-Restore
- `AppPage`-Typ nur in `App.tsx` definieren und exportieren — nie lokal duplizieren
- **Vault-Wechsel-Race**: `TREE_LOADED` (legacy) schreibt in `vaultTrees[state.selectedVaultId]` zum Dispatch-Zeitpunkt — bei schnellem Wechsel A→B landet A's Baum unter B. `VAULT_TREE_LOADED` (Payload trägt `vaultId`) ist sicher. Jeder `fetchVaultTree()`-Call in einem Effekt, der bei Vault-Wechsel neu feuert, braucht einen `cancelled`-Guard (siehe `useWorkspaceRestore.ts`/`App.tsx`).
- **localStorage-Token-Zugriff**: Immer `getStoredAuthToken()`/`getStoredCsrfToken()` aus `state/authContext.ts` nutzen, nie `localStorage.getItem('slatebase_token'/'slatebase_csrf')` direkt (auch nicht in `plugins/compat/**`). Konstanten `STORAGE_KEY_TOKEN`/`STORAGE_KEY_CSRF` sind exportiert, falls ein String-Template (z.B. in `plugin-loader.ts`) interpolieren muss.

## Realtime (SSE)

- Events: `chat:message`, `chat:unread`, `presence:update/init`, `vault:change`, `sync:conflict`, `notification:toast`, `server:shutdown`, `preferences:change` (ui-settings/vault-settings writes, trägt `originId` aus `X-Client-Id`, damit der schreibende Tab sein Echo überspringt — siehe `userSettingsStore.ts`/`vaultSettingsStore.ts`), `plugin-settings:change`, `whatsapp:update` (nur an den eigenen Nutzer: `target: { kind: 'users', userIds: [userId] }`)
- SSE immer aktiv wenn authentifiziert (kein Feature-Toggle)
- **SSE-/MCP-Endpoint als HTTP-Intercept**: `/api/v1/events` (und MCP) MUSS im `createHttpServer`-Callback abgefangen werden, BEVOR der Request an Hono gelangt — `@hono/node-server` finalisiert die Response nach Handler-Return und bricht offene Streams.
- **SSE-Auth**: Einmal-Ticket via `POST /auth/sse-ticket` (30s TTL). Session-Token nie in URL.
- **`mcpRoutes.ts` braucht manuelles CORS**: Der Intercept umgeht Hono samt `cors()`-Middleware inkl. OPTIONS-Preflight — sonst scheitert jeder Cross-Origin-MCP-Client schon am Preflight.
- **`.well-known/mcp.json` ist absichtlich CORS-offen** (öffentliche Discovery-Metadaten; Origin-Callback in `backend/src/index.ts`). `frontend/nginx.conf` braucht eine explizite `location /.well-known/` zum Backend, sonst fängt der SPA-Fallback sie ab.
- Reconnect: Exponential Backoff 1s→60s (×2, ±500ms Jitter), 5 Fehler → `disconnected`
- Tree nur refreshen wenn `vaultTrees[id] !== undefined`; Tab nur reloaden wenn `editBuffer === null`
- EventBus NIE monkey-patchen — `eventBus.subscribe(type, cb)` verwenden
- **„Der Client filtert das schon raus“ ist kein Zugriffsschutz**: `vault:change` ging per Broadcast an jeden Nutzer (auch für fremde private Vaults). Jede Publikation zielt jetzt über `getUsersWithAccess(vaultId)` auf `{ kind: 'users', userIds }`; Broadcast nur ohne verdrahtetes `accessControl` (Tests). Regel: Neue Realtime-Event-Quelle → derselbe Access-Control-Service wie der REST-Pfad der Ressource.

## Git-Sync: ein dritter Schreibpfad, diesmal ohne eigenen Code

- **Git schreibt Dateien selbst**: Ein Pull löschte/änderte Dateien vorbei an Papierkorb, Dateiversionen, Aktivitätsleiste und Link-Index. Jeder Weg, der Vault-Dateien ändert (auch ein externes Programm), braucht dieselbe Nebenwirkungs-Liste (Papierkorb/Version, `recordActivity`, `linkIndexHook`).
- **Nach dem Merge zurücklesen statt vorher abfangen**: `git show <preMergeHead>:<pfad>` liefert den alten Inhalt auch für gelöschte Dateien; `git diff --name-status -z -M` liefert die Liste samt Umbenennungen (`-z`: keine gequoteten Umlaute). Binärdaten: `execFile` mit `encoding: 'buffer'` (`showFileAt()` neben `run()`).
- **Papierkorb-Eintrag für eine schon gelöschte Datei = Kopieren**: `TrashService.addFromContent()` schreibt atomar im selben Layout wie `moveToTrash()`, damit `restore()` unverändert funktioniert.
- **Review-Funde**: (1) Git meldet Umbenennung mit Änderung als `R` — der neue Pfad bekommt eine Version des alten Inhalts. (2) Das 60-s-Zusammenfassen von `note.edited` kennt nur Vault+Pfad; `origin: 'git-sync'` fasst nie zusammen. (3) Remote-Pfade sind nicht vertrauenswürdig (landen als `originalPath` im Papierkorb, den `restore()` beschreibt): `validateFilePath()` ist falsch (URL-decodiert), also eigene Prüfung auf `..`/absolut/NUL — VOR dem Filter für versteckte Pfade, sonst verschwindet `../x` still.
- **Obergrenze für Einzel-Ereignisse**: Ab 500 berührten Dateien nur `sync.completed` (Zeitleiste-Flut). Papierkorb/Versionen laufen trotzdem weiter.

## Asynchrone Races im UI

- **Mehrere unabhängige „fetch-then-dispatch"-Handler brauchen einen Sequenz-Guard**: Im FileExplorer überschrieb eine ältere Tree-Antwort eine neuere (gelöschte Datei taucht wieder auf). `vaultTreeRequestSeq` ist bewusst **modul-scoped statt `useRef`** (Ref-Zugriff aus render-time-Closures verstößt gegen die Compiler-Regeln von `eslint-plugin-react-hooks`).
- **Aufräumen vor dem Round-Trip, nicht im `.then()`**: Tab-IDs sind deterministisch (`vaultId::filePath`); legt man dieselbe Datei neu an (Daily Note), reaktiviert `OPEN_TAB` einen alten Tab mit veraltetem Inhalt. Tabs schließen/Favoriten entfernen deshalb synchron beim Delete-Auslösen.
- **Ein Debounce-Timer ist kein Speicher — beim Abräumen flushen, nicht verwerfen**: Die Auto-Save-Debounce (1,5 s) ging bei Unmount, **Tab-Wechsel** (Komponente bleibt gemountet, nur `tabId` ändert sich — Timer feuert gegen `onSave` des NEUEN Tabs) und Seitenverlassen (`pagehide`, `visibilitychange`) verloren. `flushPendingSave()` in `EditMode.tsx` deckt alle drei ab; `onSaveRef` hält beim Tab-Wechsel noch den Callback des ausgehenden Tabs. Merkregel: Jeder Timer, der einen Schreibvorgang trägt, braucht auf jedem Weg aus seinem Gültigkeitsbereich eine Flush-Entscheidung.
- **`useLayoutEffect` statt `useEffect` bei Modul-Top-Level-State, den Plugins einmalig lesen**: `ObsidianLocaleSync` schreibt `localStorage("language")`, das Plugins (Excalidraw) einmalig bei Bundle-Evaluation lesen. React garantiert keine Reihenfolge zwischen zwei Passive-Effects (gegen `PluginProvider`s Effect) — nur Layout-Effects laufen vor Passive-Effects desselben Commits.

## Workspace State Persistence

- `initializeWorkspace()` MUSS vor dem ersten React-Render laufen (Module-Level in App.tsx)
- Tab-Persist `isRestoringRef`-Guard (sonst überschreibt erster Render mit `[]`)
- `OPEN_TAB` setzt nur `loading: true` — danach `fetchFileContent()` + `TAB_CONTENT_LOADED`
- Expanded Vaults: `fetchVaultTree()` explizit beim Restore (nicht nur bei User-Click)
- Logout: `clearWorkspace()` + `beforeunload` → `flushWorkspace()`
- Vault-Löschung: workspaceStore `expandedVaults`/`expandedPaths`/`tabs` bereinigen
- **Cross-Tab-Sync über das `storage`-Event**: Ein lange offener Tab mit veraltetem In-Memory-State überschreibt sonst den neueren Stand eines anderen Tabs (geschlossener Tab taucht wieder auf). Der Listener übernimmt eingehenden State nur, wenn **kein** eigener Debounce-Write ansteht.

## User Preferences & Store-Sync-Pattern

- Frontend-Stores (`recentFilesStore`, `favoritesStore`, `keybindingsStore`): Module-Level State + localStorage Cache + Backend-Sync
- Lifecycle: `initialize(apiClient)` bei Login/App-Mount, `disconnect()` bei Session-Expiry
- Merge: Server gewinnt bei Konflikten. Debounced Sync (2s, `syncInProgress` Flag)
- Keybindings: `matchesShortcut(commandId, event)` — `Mod` = plattformabhängig

## Multi-User & Vault-Besitz

- Lösch-Kette: Freigaben → Vault → Account
- Transfer: nur an EINEN, vorher ALLE Freigaben widerrufen
- Rate-Limiting: Composite Key `username:ip` (verhindert Account-Lockout)
- SessionStore: Sekundärer Index `Map<userId, Set<sessionId>>` für O(1) `findByUserId`

## Logging-Severity als Vertrag

- `plugins/compat/log.ts`: `debug*` = bewusster Kompatibilitäts-Kompromiss (erwartet), `warn*` = echte Lücke (Plugin wollte etwas, das wir nicht können, oder abgelehnter Input). `console.error` bleibt an der Aufrufstelle für Exceptions.
- **„Bewusst nicht implementiert“ ist ein Grund für die Log-Stufe, kein Grund für Stille**: Ein stummer Stub ist von „funktioniert“ nicht unterscheidbar. `debug`, wenn dem Plugin kein Weg fehlt (CM5 neben CM6-Pfad); `warn`, wenn Plugin-Code dadurch nicht läuft (`onNodeInserted`).
- **Fehlschlag als Rückgabewert, nicht nur als Log**: `executeCommand()` gibt `boolean` zurück — `false` plus Warnung statt `undefined`.
- **`*Once`-Varianten mit explizitem Key für Render-/Event-Pfade** (pro Tastendruck/Proxy-Request/Property-Zugriff), auch außerhalb des Compat-Layers (z.B. SSE-Parse-Fehler in `useEventSource`).

## Link-Index: Ordner sind kein Sonderfall, MCP ist kein zweiter Schreibpfad

- **Ordner-Löschen/Verschieben ≠ Datei mit anderem Pfad**: `removeSubtree()` matcht per Präfix (`ordner/`), `renameDirectory()` liest den Ordner nach Umbenennung/Verschiebung komplett neu ein. Der Subtree-Präfix darf NICHT durch `normalizeLinkPath()` laufen (hängt `.md` ans letzte Segment).
- **Der Index wird beim Start unverändert geladen**: `pruneMissingFiles()` räumt verschwundene Dateien einmalig auf — aber nur, wenn der Verzeichnis-Scan überhaupt Dateien findet (leerer Scan bei nicht-leerem Index = „kurzzeitig nicht lesbar“, nicht „alles gelöscht“).
- **Jeder zweite Eintrittspunkt zu einer Schreiboperation braucht dieselbe Nebenwirkungs-Liste**: MCP (`tool-handlers.ts`: `write_file`/`delete_file`/`move_file`/`rename_file`) und Mail-Import (`MailNoteWriter`) umgingen `linkIndexHook` und `recordActivity`; Folge war kein Fehler, sondern lautlos fehlende Funktion. Bei JEDEM neuen Schreibpfad prüfen: `linkIndexHook`, (feature-gated) `recordActivity`, `vault:change`.
- **`onFileRenamed()` muss awaited werden**: Die Link-Migration fragt den Index nach den *neuen* Pfaden und fand sonst die Datei nicht.

## Navigation & Verlinkung

- **`PluginProvider` sitzt INNERHALB von `AppContent`s JSX, nicht darüber**: `usePluginContext()` am Anfang von `AppContent` crasht. Code, der `commandRegistry` braucht (z. B. Tastenkombinations-Handler für `workspace:*`), gehört in eine Komponente innerhalb des Providers (`CommandPaletteContainer.tsx`). Nach Änderungen an Hook-Platzierung in `AppContent` die volle Suite laufen lassen, nicht nur `tsc`.
- **`react-hooks/refs` verbietet Ref-Mutation während des Renders** (`ref.current = x` im Funktionskörper ist ein ESLint-Fehler). Entweder im `useEffect` zuweisen oder einen abgeleiteten stabilen Wert (ID statt Array) als Dependency nutzen.
- **Vor dem Raten eines CSS-Klassennamens den Markup-Code lesen** (`tree-node--directory`, nicht `--folder`): ein falscher Selector scheitert lautlos (`querySelector` → `null`).
- **Vor neuer Infrastruktur prüfen, ob sie existiert** (z.B. `recentFilesStore.ts` statt neuer „zuletzt besucht“-Quelle) — erst grep, dann bauen.
- **Gleichnamige lokale Duplikate**: `ViewMode.tsx` hatte eine eigene `resolveWikilinkTarget()`, unabhängig von `plugins/link-resolver.ts`. Vor Änderung an einer gemeinsamen Funktion ALLE Importeure grep'en und nach lokalen Schatten suchen.
- **Zentraler Beobachtungspunkt statt verteilter Aufrufe bei Cross-Cutting-Concerns**: `NavigationHistoryProvider` beobachtet nur `tabState.activeTabId` statt sieben Auslöser zu verdrahten.

## Activity Timeline — Ausbau (git-sync-Einzel-Event, Mail-Import-Hook, Origin, Heatmap)

- **git-sync = EIN `sync.completed`-Event**, nicht N Datei-Edits: nur bei `pulledFiles > 0` (Push bildet bereits lokale Events ab); `path = '/'` — der Ordner-Filter muss `path === '/'`-Events durchlassen.
- **Ein neuer `ActivityEventType` ist ein Mehrdateien-Vertrag**: Backend `activity/types.ts`, Frontend `types.ts`, `ACTIVITY_EVENT_META` (Record; fehlender Eintrag → `undefined.lane` erst beim ersten Event), `ALL_LANES` der View und die `EVENT_TYPES`-Allowlist in `activityRoutes.ts` zusammen anfassen.
- **Die Heatmap braucht einen eigenen Fetch** (festes Fenster, eigener `cancelled`-Guard; `loadActivityHeatmap`), unabhängig vom Range-Switcher.
- **Voller Test-Lauf unter Last kann Infrastruktur-Fehler zeigen** (`[vitest-pool-runner]: Timeout waiting for worker to respond`) — betroffene Dateien isoliert nachlaufen lassen, bevor man sie als Regression behandelt.

## Obsidian-Parity 1.6→1.9.10 (Footnotes-View, Properties in Hover-Preview, `tag`-Entfall)

- **Eine neue Built-in-Panel-View ist ein Mehrdateien-Vertrag**: ID in `panelState.ts` (`BuiltinPanelViewId` + `isBuiltinViewId()`), `panelContext.ts` (`RIGHT_DEFAULT_VIEW_IDS`), `case` in `SidePanel.tsx` `renderView`, `PanelTabBar.tsx` (`TAB_ICONS` + `getTabConfig`, beides `Record<BuiltinPanelViewId, …>` → Compile-Fehler bei fehlendem Key), i18n `sidePanel.tabs.<id>` in de.ts UND en.ts. Dokument-abgeleitete Daten zusätzlich über `documentPanelData.ts` (State, Action, Reducer, RESET, Parse in beiden Effekten) und `SidePanelDocumentProps`/`documentPanelProps` in `App.tsx`. Vorlage: die zuletzt hinzugefügte View (`activity`).
- **Fußnoten dokumentweit parsen** (`extractFootnotes.ts`, Regex-Port des MDAST-Passes von `plugins/footnote/plugin.ts`): synchron, dependency-frei; Fenced-Code überspringen; Anker `fnref-<id>`.
- **Hover-Preview als Editier-Host**: `HoverPreviewProperties` schreibt via `applyFrontmatterChange()` + `apiClient.saveFile()`. Guards: (1) Editieren NUR wenn der Preview-Content **nicht abgeschnitten** ist (`MAX_PREVIEW_CHARS`, sonst gekürzte Notiz zurückgespeichert); (2) Popover per `onMouseEnter={keepOpen}` offen halten. Dieselbe `PropertiesEditor`-Komponente wiederverwenden.
- **Obsidian 1.9.10 entfernte `tag`/`alias`/`cssclass`** (nur `tags`/`aliases`/`cssclasses`): Slatebases eigener Index (`link-index-service.ts`, `plugins/tag/extract.ts`) liest kein `tag` mehr. Der Plugin-Compat-Layer (`metadata-parser`, `obsidian-api-extensions`, `fallback-shims`, `install-globals`) bleibt BEWUSST lenient (`fm['tags'] ?? fm['tag']`) — Toleranz für Dritt-Plugins, berührt Slatebases eigene Features nicht.

## Obsidian Plugin Compat

### Gotchas

#### Lifecycle & Isolation
- Pro Plugin pro Vault eine AppShim (Vault-Wechsel: unload → neu → load)
- `pluginSystemVaultIdRef` + `isCurrentContext()`-Check vor jedem async Schritt
- `cleanupPluginRegistrations(pluginId)` entfernt Commands, Settings, Views, Ribbon-Icons
- Plugin-Deaktivierung → `window.location.reload()` (LiveSync kann nicht re-init innerhalb derselben Session)
- **`window.location.reload()` beendet die Funktion nicht**: Folge-Fetches (z.B. `apiClient.loadRegistry()`) werden mitten im Flug abgebrochen (Firefox: `NetworkError when attempting to fetch resource`, wirkt wie fehlgeschlagenes Deaktivieren). Nach `setPluginEnabled(id, false)` keine weiteren Fetches auslösen.
- **Reload ≠ aus- und wieder einschalten**: `setPluginEnabled(id, false)` persistiert `inactive` vor dem Reload; ein direkt folgendes `…(id, true)` verpufft. `reloadPlugin(pluginId)` in `plugin-context.ts` deaktiviert mit `notifyStatusChange=false` (Status bleibt `active`) und reloaded.
- `loading` Status nie persistent speichern — `persistToBackend()` normalisiert zu `active`
- **`async onload()`/`async onunload()`** sind nicht vorgesehen, aber verbreitet; `Component.load()/unload()` lassen das Promise fallen. `async-lifecycle.ts` hängt an jeder Lifecycle-Aufrufstelle (`install-globals.ts`, `fallback-shims.ts`, `plugin-loader.ts`) einen Rejection-Handler mit Plugin-Label an; beim Unload wird das Promise per `WeakMap` geparkt, damit `PluginLoader.deactivatePlugin()` es VOR dem Sandbox-Cleanup abwartet (max. 3 s — ein hängender Teardown darf den Vault-Wechsel nicht blockieren).
- **`Promise.race` bricht den Verlierer nicht ab**: Timeout-Timer danach explizit `clearTimeout`en.

#### DOM & CSS
- DOM-Prototype-Extensions MÜSSEN synchron in `setting-tab.ts` registriert werden (vor Bundle-Evaluation); Custom Icon Registry (`window.__obsidianCustomIcons`) ebenfalls
- CSS-Scoping `body`-Selektor: `body` durch Scope-Selector ersetzen (nicht als Descendant prefixen)
- `Node.prototype.createEl` auf `document` → Document-Guard (`nodeType === 9` → skip `appendChild`)
- `Element.prototype.doc`/`.win`: Obsidian-Getter für ownerDocument/defaultView
- Settings-Container braucht `data-plugin-id={pluginId}` für CSS-Scope
- Plugin CSS wird NICHT automatisch geladen — `CssInjector` explizit in `plugin-context.ts`
- **`createEl`/`createDiv` String-Argument** setzt die CSS-Klasse, NICHT textContent. Beide Stellen fixen: `setting-tab.ts` (synchron) UND `obsidian-api-extensions.ts` (async re-register)
- **`--text-faint` Dark Mode**: `#484f58` ist zu dunkel; mindestens `#7a8088`.
- **CSS-Scoping braucht ZWEI Formen pro Regel**: `[data-plugin-id] sel` (Descendant) und die Self-Form `sel[data-plugin-id]` (für Plugin-UI in geteiltem Workspace-DOM ohne geschopten Ancestor). `scopeSingleSelector()` emittiert beide (`splitLeadingCompound()`).
- **Host-Marker-Klassen (`theme-dark`/`is-mobile`/`mod-macos`) nicht in den Scope falten**: Sie sitzen auf `<body>`; richtig ist ein Prefix *vor* dem Scope (`body.theme-dark [data-plugin-id="x"] .panel`) auf **jeder** erzeugten Alternative (sonst greift Dark-Mode-CSS auch im Light-Mode). Liste zentral in `OBSIDIAN_HOST_BODY_CLASSES` (`body-classes.ts`).
- **Klassennamen additiv vergeben**: Wo Obsidian einen Namen hat, gehören beide aufs Element (`toolbar-btn toolbar-btn--plugin side-dock-ribbon-action`, `status-bar__plugin-item status-bar-item`).
- **`data-plugin-id` beim Erzeugen setzen, nicht beim Einhängen**: in BEIDEN `createEl`-Einstiegspunkten in `install-globals.ts` (global + `HTMLElement.prototype`).
- **Portale gebündelter Frameworks unter `<body>` erreicht kein `createEl`** (Excalidraws React-Kontextmenü): `body-portal-tagger.ts` ordnet neue `<body>`-Kinder per Klasse zu (Hauptklasse genau eines Plugin-Stylesheets, nie eine Klasse aus Slatebases eigenem CSS). Plugin-Ansichten sind dazu eine eigene Ebene (`isolation: isolate`), sonst liegt ihr internes `z-index` (Canvas `2`) über dem eigenen Portal.
- **Slatebase-Klassen nie mit generischen Namen** (`.context-menu`, `.btn`, `.form-field`): Plugin-UI trägt dieselben Namen und erbt dann unser globales CSS. Eigene Menüklassen heißen `sb-context-menu*`.
- **Ambienter Plugin-Kontext überlebt kein `await`**: `withPluginContext(id, fn)` ist nur für synchrone Verschachtelung korrekt. Bei bekannter pluginId stattdessen `scopeForPlugin(obj, id, ['on', 'onLayoutReady'])` (bindet ID per Closure, wrappt Callbacks); im `EventSystem` wird die pluginId bei `on()` gespeichert und bei `trigger()` wiederhergestellt.
- **Lucide-Icons**: `setIcon(el, 'chevron-down')` muss für jeden Lucide-Namen gehen; `lucide-icons.ts` nutzt die Dynamic-Import-Map von `lucide-react`. Obsidian-Namen mit `-glyph`-Suffix treffen meist nach Strippen; sonst `EXPLICIT_ALIASES`. Bewusst NICHT gemappt: `logo-crystal`, `switch` (lieber leer als irreführend).

#### Shim-Spezifika
- **Plugin-Basis-Stubs (`registerEditorExtension`, `registerMarkdownCodeBlockProcessor`, …) und Fallback-Klassen in `fallback-shims.ts` sind `warnNoOp`**, auch wenn `plugin-context.ts` sie je Instanz überschreibt.
- **„Wir haben das nicht“ vor dem Dokumentieren prüfen**: Mehrere No-Op-Begründungen waren überholt. Bei jedem Stub zuerst suchen, ob es das Ziel schon gibt.
- **`obsidian://` ist `/obsidian?action=…` mit Rückfrage**: Ein Link darf nie von selbst Plugin-Code starten (`protocol-handlers.ts`, `deep-link/protocolAction.ts`, `useProtocolAction`); Handler läuft erst nach Bestätigung, nur wenn ein Plugin ihn registriert hat.
- **Bases-Plugin-Ansicht bekommt typisierte Werte** (`bases-query-controller.ts` `toTypedValue`, `bases-value-factory.ts`): `DurationValue.data` bleibt Länge in ms.
- `requestUrl` Response: MUSS `{ status, headers, text, json, arrayBuffer }` haben
- `loadData()` gibt `null` bei Plugins ohne `data.json` — Plugin-Bug wenn sie das nicht abfangen
- `modalEl` ist Fenster-Element (nicht `containerEl`)
- Notice: `noticeEl`, `messageEl`, `setMessage(msg): this`, `hide()` nötig (LiveSync)
- `Workspace.viewStateReceivers`: echter Array mit funktionierendem `.remove()`; Einträge werden nie aufgerufen
- `VaultShim.create()` = create-or-get; `getName()` gibt `"${name}-${vaultId}"` (verhindert IndexedDB-Kollision); `getAbstractFileByPath("")`/`"/"` geben den Root-TFolder zurück (Dataview PrefixIndex)
- `process`-Shim im Bundle-Wrapper: `{ platform: 'linux', env: {} }`
- **VaultAdapterShim** (`vault-adapter-shim.ts`) implementiert `DataAdapter` (exists, read, write, list, stat, mkdir, remove, rename) für Plugins, die `app.vault.adapter` direkt nutzen.
- **MetadataCacheShim**: `getFileCache()` nie `null` für existierende Dateien (Dataview überspringt sonst die Datei); On-Demand-Parsing via `populateFromContent(path, content)` nach `VaultShim.read()`; CRLF VOR Frontmatter-/Tag-Parsing normalisieren; Code-Fence-Tracking mit Fence-Länge (nicht simples Toggle).
- **syntaxTree-Wrapper**: Lezer-`InlineCode`-Nodes inkludieren Backticks, Obsidians nicht — Wrapper auf `window.__codemirrorLanguage.syntaxTree` korrigiert die Ranges per Proxy.
- **`MarkdownView.containerEl` MUSS echtes, eingehängtes DOM sein** (Plugins suchen darin `.markdown-source-view`). `CodeMirrorEditor` markiert den Parent des Wrappers und meldet dessen Parent als containerEl (`setActiveEditorContainerEl`); Marker NICHT auf `.cm-editor-wrapper` selbst (`overflow: hidden` schneidet Toolbars ab). `activeLeaf.view.containerEl` als Getter, nicht als Snapshot.
- **Zweiter Versuch für DOM-abhängige Plugin-UI**: Plugins bauen UI in `onload`/`onLayoutReady` vor dem CM6-Mount. `WorkspaceShim` feuert per `setEditorContainerMountedListener()` `layout-change` + `active-leaf-change` erneut, sobald ein Container mountet.
- **`activeLeaf` ist (fast) nie `null`**: ohne offene Datei ein Leaf mit View-Typ `empty` (Excalidraw: `e.view?.getViewType()` ohne `?.` auf `e`). `getOrCreateEmptyLeaf()` statt `null`; echtes `null` nur ohne Leaf-Infrastruktur.
- **`getActiveViewOfType` muss Basisklassen abdecken** (`ItemView` für Canvas/Excalidraw): Check per Identitätsvergleich gegen `window.obsidian`-Globals, nicht `instanceof`.
- **`Plugin.addCommand()` gibt das Command zurück** (Plugins stashen es); auch im Guard-Pfad bei Vault-Wechsel ein Command-förmiges Objekt zurückgeben.
- **`app.commands`/`app.hotkeyManager` gegen die echte Registry**: `commands` ist Getter über die `CommandRegistry` (Plugins migrieren Command-IDs, `findCommand()`); `hotkeyManager.customKeys` MUSS als Objekt existieren (`customKeys[id]`).
- **`onLayoutReady()` synchron aufrufen**: Deferral öffnet ein Zeitfenster, das echtes Obsidian nicht hat (Container wurde zwischenzeitlich ersetzt).
- **View-Lifecycle: `load()` vor `onOpen()`** (Component → View → ItemView); In-Repo-Mocks haben nur `onload()` → Fallback plus eigenes `_loaded`.
- **`workspace.leftRibbon`/`rightRibbon`**: `hide()`/`show()`/`toggle()`/`collapsed` müssen existieren (Editing Toolbar „Workplace Fullscreen“).
- **`app.plugins` an `window.app.plugins` delegieren** (AppShims sind pro Plugin, `window.app` ist eins).
- **`ButtonComponent.setClass()`: eigene Klasse ans ENDE**: Plugins nutzen `[class^=…]`-Selektoren; unser `setting-button`-Hook sortiert nach der Plugin-Klasse ein.
- **Ein Proxy, der Funktionen mit `.bind()` zurückgibt, zerstört `constructor.prototype`** (monkey-around auf `app.metadataCache.constructor.prototype`, Advanced Canvas/Smart Connections). `constructor` wird nicht gebunden (Test `shims/proxy-constructor.test.ts`). Nur Methoden binden, nie die Klasse. Details: `docs/PLUGIN-COMPAT.md`, „Advanced Canvas: Analyse“.
- **Plugins, die einen neuen Dateityp beibringen, schreiben in interne Caches** (`fileCache`, `metadataCache`, `uniqueFileLookup`, `resolvedLinks`): `MetadataCacheShim` stellt sie als veränderbare Objekte bereit und fragt sie in `getFileCache()`/`getCache()` zuerst ab.

#### Proxy & Netzwerk
- Cross-Origin-Requests über `/api/v1/proxy` routen (sandbox.ts `createFetchProxy`/`createXHRProxy`)
- Backend-Proxy strippt nur `Bearer`-Auth (lässt `Basic` für CouchDB durch)
- Body als `Buffer.from(body, 'utf-8')` senden (Node `fetch` überschreibt sonst Content-Type)
- localStorage-Keys: `slatebase_token` / `slatebase_csrf` (NICHT `auth_token`)
- `window.fetch` Override: `__slatebaseProxyFetch` (Cross-Origin → Proxy, Same-Origin → Original)
- `requestUrl` Shim: primär `setting-tab.ts`, Fallback `fallback-shims.ts`

#### Workspace Leaf
- Virtual Path: `__view::{viewType}` — Tab-Deduplication vor OPEN_TAB prüfen
- DOM-Append via ref-Callback mit `key={`plugin-view-${activeTab.id}`}` (verhindert Geister-DOM)
- `getActiveFile()` gibt `null` bei Plugin-Tabs
- `onOpen()`/`onClose()` Exceptions geloggt, blockieren nie Cleanup
- Plugin-View-Tabs `dispatchOpenPluginViewTab` mit `setTimeout(0)` (React braucht State-Commit)
- **TextFileView-basierte Views** (Kanban) werden NICHT als Plugin-View-Tab geöffnet, sondern im File-Tab via `file-view-registry.ts`; NICHT in die `activeViews`-Map (`onViewActivated`), sonst raubt `PluginViewPanel` den `containerEl`.
- **`data-plugin-id`** MUSS auf dem TabContent-Container für Plugin-File-Views stehen (`fileViewMatch.pluginId`), sonst greift das geschopte CSS nicht.
- **`Component._loaded`**: Instance-Property; `_loaded = true` direkt auf der View setzen VOR `onOpen()` (kein `view.load()`, kollidiert bei manchen Plugins mit `onload()`); TextFileView erbt es nicht → im `setViewState` explizit setzen. `addChild()` ruft `child.load()` nur bei `_loaded`.

#### Core Commands (`editor:*`, `workspace:*`, `app:*`, …)
- **Plugins rufen Obsidians Built-in-Commands** (`executeCommandById('editor:toggle-code')`); unbekannte IDs lieferten still `false`. `core-commands.ts` (nur `IEditor`-API) + `core-commands-app.ts` (braucht React-State) registrieren beide Hälften; Split entlang der Kontextgrenze, nicht der ID-Präfixe. `CommandPaletteContainer` registriert die App-Hälfte einmal, hält sie per Ref frisch.
- **Fehlendes Feature ⇒ registrierter No-Op, nicht „nicht registriert“** (Fenster/Split-Panes, `bases:add-item`, `open-with-default-app:*`). Maßgeblich ist die No-Op-Liste in den Dateien.

#### Body-Klassen & Tooltips (unsichtbare Abhängigkeiten der Plugin-UI)
- **`theme-dark`/`theme-light` auf `document.body`**: Plugin-CSS und -JS hängen daran; Slatebase führt `data-theme` am `<html>`. `body-classes.ts` synchronisiert beides; Plattform-Klassen aus `detectPlatform()`.
- **`aria-label` ist Obsidians Tooltip-Mechanismus** (auch `setTooltip()`): `GlobalTooltip` nahe der Wurzel, unabhängig von Vault-/Auth-State.
- **Ein Element, das ein Plugin bekommt und danach befüllt, muss das eingehängte sein**: `Notice.messageEl` muss an die React-Seite durchgereicht werden (`MountedNode` in `ToastNotification.tsx`), Kopieren verliert spätere Mutationen.

#### Klassenhierarchie statt paralleler Shims
- **Eine echte Prototypenkette in `install-globals.ts`**: Component → View → ItemView → FileView → MarkdownView bzw. Modal → SuggestModal → FuzzySuggestModal. Parallele Shim-Module überschreiben einander in Registrierungsreihenfolge.
- **TS2562**: `extends`-Ausdruck darf den eigenen Typparameter nicht referenzieren — auf die bereits typisierte Basisklassen-Variable vereinfachen.
- **TS1294 (`erasableSyntaxOnly`)**: keine Constructor-Parameter-Properties (z.B. in CM6-`ViewPlugin.fromClass`) — explizites Feld + Zuweisung.

#### Event-Deregistrierung
- **`offref()` muss wirklich deregistrieren** (Plugins nutzen es, während sie geladen bleiben): `WeakMap<EventRef, EventSystem>` merkt die Herkunft; `false` bei fremdem Ref.

#### CM6 Stubs → Echte Module
- CM6-Stubs sind durch echte `@codemirror/*`-Module ersetzt; `refreshPluginExtensions()` dispatcht `{selection: view.state.selection}`, damit ViewPlugins, die nur auf `selectionSet` reagieren (Dataview Inline-Rendering), updaten.

### API-Version (`OBSIDIAN_API_VERSION`)

- **`OBSIDIAN_API_VERSION`** (`obsidian-api-extensions.ts`) speist `requireApiVersion()` — erst anheben, wenn die zugehörige API WIRKLICH implementiert ist, und nur bei konkretem Bedarf (Templater verlangt ab 2.25.0 `minAppVersion: 1.13.0`). Der Desktop-CLI-Handler (1.12.2, `registerCliHandler`) ist bewusst nur typisiert/No-op (keine Slatebase-CLI) und wird vom `compatibility-analyzer` als „partial“ markiert.
- **Audit-Quelle**: `obsidianmd/obsidian-api`s `CHANGELOG.md` ist lückenhaft und bricht nach 1.7.2 ab (Stand 2026-08). Für Audits stattdessen `obsidian.d.ts` selbst laden (`raw.githubusercontent.com/obsidianmd/obsidian-api/master/obsidian.d.ts`) und nach `@since X.Y.Z` greppen. Felder aus community-Typings (`obsidian-typings`: `footnoteRefs`/`referenceLinks`/`loadLocalStorage`) im Code-Kommentar als solche nennen.
- **Vor dem Bauen jeden `d.ts`-Diff-Punkt im Code gegenprüfen**: beim Diff 1.14.4 → 1.16.0 war `SettingDefinitionBase.id` schon seit 1.14 gerendert (nur Group/Page fehlten), `trashFile → Promise<boolean>` und `loadPixi` seit 1.15.1 da, und `obsidian` stand per Dependabot schon auf 1.16.0. Eine Plugin-Registrierung mit „bis zum Entladen“-Semantik (`registerPropertyType`) ist ein In-Memory-Overlay mit Aufräumen in `cleanupPluginRegistrations`, nie in Nutzerdateien (`.obsidian/types.json`) schreiben; ein Nutzerwert schlägt das Plugin.
- **Nicht jede getaggte API gehört implementiert**: `@since 1.10.x` „Bases“ war ein eigenständiges Feature (umgesetzt via `registerBasesView()`, Analyzer stuft Bases-Plugins als `supported` ein), kein API-Lückenschluss.
- **`Scope`/`Keymap` brauchen echten Dispatch**: `Scope.handleKey(evt)` matcht Modifier+Key (rückwärts, zuletzt registriert zuerst); `Keymap.pushScope`/`popScope` verwalten einen MODUL-LEVEL Stack; ein globaler `keydown`-Listener in `install-globals.ts` dispatcht. `app.keymap` MUSS existieren (`readonly keymap = new Keymap()` auf `AppShim`, auch im Proxy-`emulatedProperties`-Set), sonst crasht `app.keymap.pushScope(this.scope)` (Kanban, Excalidraw, Suggest-Modals).
- **`Plugin.onExternalSettingsChange`** ist Full-Stack: SSE-Event `plugin-settings:change` (`{vaultId, pluginId}`) von `PluginService.saveSettings()` → `pluginSettingsChangeBridge.ts` → `plugin-context.ts`. Loop-Prevention: `settings-manager.ts` merkt eigene Writes 2 s (`wasRecentSettingsWrite()`).
- **`ensureSideLeaf`** matcht über `view.getViewType()`, nicht den Registrierungs-Key; `isDeferred` ist immer `false`/`loadIfDeferred()` No-Op (Views werden eager erstellt).
- **Ein Persistenz-Schema, das ein Feld wegwirft, ist eine stille Falle**: `_registry.json` hat kein `manifest`-Feld (Zod strippt es) → Plugins sahen `version: "0.0.0"` (Excalidraw-Dialog). Fix: `hydrateManifests()` aus `GET /plugins`; `manifest.json` bleibt einzige Wahrheit, kein zweiter Snapshot.

### Audit gegen `obsidian.d.ts`

Die vollständige Fundliste steht in `docs/PLUGIN-COMPAT.md` (Abschnitt „Klassen-Abgleich gegen die offizielle Obsidian-API"); hier nur die generalisierbaren Erkenntnisse.

- **„Vollständig“ auf Klassenebene beweist nichts über einzelne Methoden**: `obsidian` (offizielles npm-Paket mit `obsidian.d.ts`) ist `devDependency`; Methoden werden mechanisch dagegen geprüft. Peer-Dependency-Konflikt (`@codemirror/state`/`view`) über `overrides` in `package.json` lösen, NICHT `--legacy-peer-deps` global (warf beiläufig `@testing-library/dom` aus dem Baum).
- **Das Proxy-Sicherheitsnetz deckt nur `App`/`Vault`/`VaultAdapter`/`Workspace`/`MetadataCache`/`FileManager`**: `Setting`, `Modal`, `Menu`, `PluginSettingTab` und `*Component`-Klassen sind plain ES-Klassen — eine fehlende Methode wirft einen ungefangenen `TypeError`. Vor „fehlt, aber sicher“ per `grep "new Proxy" plugins/compat/` verifizieren.
- **Bereits erhobene, aber verworfene Backend-Daten sind der häufigste „fehlende“-API-Fund** (`TFile.stat.ctime`/`mtime` kamen aus `Date.now()`, obwohl der Scan `fs.stat()` aufrief). `ctime` ← `birthtimeMs`, Fallback `mtimeMs`.
- **Asymmetrische Hook-Abdeckung**: `VaultShim.onFileRead` hatte kein Schreib-Gegenstück → `getFileCache()` nach `vault.modify()/create()` stale. Neuer `onFileWrite`-Hook → `MetadataCacheShim.refreshFileCache()`. Bei jedem Read/Write-Hook-Paar prüfen, dass beide Seiten existieren.
- **Copy-Paste-Komponenten vervielfachen Bugs** (`ColorComponent`, `SearchComponent`, `MomentFormatComponent`, `ExtraButtonComponent` je dreifach inkl. `Setting.add*()`/`SettingGroup.add*()`): Inline-Varianten auf die echte Klasse delegieren lassen.
- **Programmatisches Schließen/Aktualisieren braucht ein Handle**: `showToast()` gibt die ID zurück, `updateToastMessage(id, msg)`/`dismissToast(id)` (wie `EventRef`/`offref()`).

### Reale Plugin-Bundles

Aus dem Härten gegen echte Community-Plugin-Bundles statt gegen die API-Doku.

- **ES5-Downlevel-Bundles rufen den Parent-Konstruktor als Funktion auf** (`_super.call(this, …)` statt `super(…)` → „class constructor cannot be invoked without 'new'“). Jede Basisklasse, die Plugins erweitern, muss beide Formen vertragen: `new.target` unterscheidet; `new`/`super()` delegiert per `Reflect.construct`, `.call()`/`.apply()` baut intern eine echte Instanz und kopiert deren Felder auf das `this` des Kindes.
- **Synchrone API + asynchrone Wahrheit = veraltete Antwort**: `getAbstractFileByPath()`/`exists()`/`getFileByPath()` sind synchron und cache-only (Templater legt Datei an und schlägt sie im selben Tick nach). `create`/`delete`/`rename`/`createFolder` patchen den lokalen Snapshot sofort (NEUER Baum statt In-place-Mutation).
- **Asynchron nachgereichtes DOM verliert gegen eingefrorene vDOM-Bäume**: `getIcon()` füllt per Dynamic Import nach; Excalidraws Top-Level `ICONS = { Foo: getIconAsJSX(…) }` snapshottet vorher → leere Icons. Fix: `preloadAllBuiltInIcons()` vor dem ersten Bundle (Scan des Bundle-Texts verfehlt berechnete Lookup-Tabellen, Iconize).
- **Garantien der Original-API gehören zum Kontrakt**: `getIcon()` gibt für jede in `getIconIds()` gelistete Id nie `null` zurück (Iconize dereferenziert ohne Check) → Fallback-Icon statt `null` cachen.
- **Positionelles DOM ist ein Vertrag**: `ItemView.containerEl` hat genau zwei Kinder (Header `children[0]`, `contentEl` `children[1]`; day-planner). Header-Actions IN den Header. Gilt in `install-globals.ts` UND `view-registry.ts`.
- **Ein Kompatibilitäts-Badge, das bei jeder Abweichung warnt, warnt bei nichts**: harmlose Degradation (Split → Tab) gilt als unterstützt und erklärt die Substitution zur Laufzeit in der Konsole; Vor-Installation-Warnung nur für echte Brüche.
- **Node-Globals auf Modul-Top-Level**: `Buffer` (obsidian-git/isomorphic-git) und `path` müssen vor Bundle-Evaluation stehen. `browser-path-shim.ts` ist ein reiner String-Transformer ohne Dateisystem.
- **Fremder Code im React-Baum braucht eine Error Boundary** (`PluginProvider` ist in eine ErrorBoundary gehüllt).
- **EPERM/EACCES beim atomaren Write ist unter Windows Normalbetrieb** (OneDrive, Virenscanner): Retry, dann Ziel unlinken und nochmal, zur Not direkt schreiben. Auf der Leseseite: „Fehler beim Lesen“ ≠ „existiert nicht“ (siehe „Häufige Stolperfallen“).
- **Ein fehlendes optionales Asset ist kein Fehlerfall**: `styles.css` fehlt → leere, erfolgreiche Response statt 404.

### Markdown*-Klassenkette

- **Die Vererbungskette IST der Kontrakt**: `MarkdownView extends TextFileView` (nicht `FileView`) — Plugins prüfen `instanceof TextFileView` (Kanban, obsidian-tasks); ein fehlender Zwischenschritt ist ein stiller Bruch.
- **Lazy-Getter auf dem Prototype für per-Instanz-Sub-Objekte**: `currentMode`/`previewMode` sind volle Klassen-Instanzen (`Object.defineProperty(MV.prototype, …)` mit Lazy-Create), kein Plain-Object-Stub.
- **`registerMarkdownRendererGlobal()` darf die Klasse nicht ERSETZEN, nur `.render`/`.renderMarkdown` PATCHEN** (MarkdownPreviewView braucht die instanziierbare Klasse per `extends`).
- **Leere Zwischenklassen (`EditableFileView`) als eigene Klasse registrieren**, nicht als Alias — sonst bricht `class MyView extends EditableFileView`.

### EditorSuggest & AbstractInputSuggest

- **EditorSuggest braucht einen eigenen Trigger-Loop, nicht die CM6-Autocompletion**: Obsidian zeigt nur den EINEN gewinnenden Suggest, Plugins liefern opake `T[]` und rendern selbst, `onTrigger` bekommt `(cursor, editor, file)`. Eigener `ViewPlugin` + eigenes Popover-DOM; die `registerPluginCompletionSource`-Bridge bleibt parallel.
- **CM6-Keymap `Prec.highest`, nicht der Scope-Stack**: fängt Keys bei `isOpen()` ab, fällt sonst durch (`return false`), kein Race mit React-Re-Renders.
- **Generation-Counter statt AbortController** als Stale-Guard für async `getSuggestions()`.
- **Die EditorSuggest-Extension global einmalig** unter `__editor-suggest__` (`registerPluginExtension`) beim ersten `registerEditorSuggest`; `isEditorSuggestExtensionRegistered()`/`resetEditorSuggestExtensionState()` (Vault-Wechsel).
- **Basisklassen-Änderung → alle Subklassen durchgreppen** (`AbstractInputSuggest` überschreibt `open()`/`close()` der `PopoverSuggest`-Basis komplett).
- **`AbstractInputSuggest` = EditorSuggest ohne CM6**: gleiche Popover-Struktur (`InputSuggestPopover`), Anker via `getBoundingClientRect()`; kein zentraler Manager nötig. `this.suggestEl` MUSS auf das echte gerenderte Popover zeigen (`this.suggestEl = this._popover.element`), nicht auf das ungenutzte Basis-Div.

### Declarative Settings (1.13+)

- **Templater v2.23+** nutzt `getSettingDefinitions()` statt `display()`. Leeres Settings-Panel = deklarative API nicht implementiert.
- `PluginSettingTab.getSettingDefinitions()` non-empty → Framework rendert automatisch (`declarative-settings-renderer.ts`, dynamisch importiert); `PluginManagementPage.openSettings()` prüft das zuerst, sonst `display()`.
- `getControlValue(key)`/`setControlValue(key, value)` für Custom Storage überschreibbar; `update()` rendert neu (`visible`/`disabled`-Prädikate).
- Item-Typen: `group`, `list`, `page` (Sub-Navigation ersetzt `containerEl`-Inhalt + Zurück-Button; `page()` Factory → `SettingPage`), Controls (toggle/text/number/dropdown/folder/file/slider/color/secret). `SettingTab` ist Alias für `PluginSettingTab`.

### Globale Prototype-Extensions

Alle in `global-extensions.ts`, als Side-Effect in `setting-tab.ts` importiert (synchron, vor Plugin-Load). Fehlende Patches → stiller TypeError in Plugins.

- `Array.prototype.remove(target)` (kritischster Patch), `.first()`/`.last()` (Calendar)
- `Element.prototype.find()`/`.findAll()`, `HTMLElement.prototype.isShown()` (`offsetParent !== null || getClientRects().length > 0`)
- `createSvg()`, `fish()`/`fishAll()`, `Object.isEmpty()`/`Object.each()`, `Math.clamp()`/`Math.square()`, `String.prototype.contains()`, `Node.prototype.insertAfter()`/`indexOf()`

### Vault & MetadataCache

- **`TAbstractFile.vault`**: jedes `TFile`/`TFolder` trägt `.vault` (Dataview: `file.vault.read(file)`); Module-Level `activeVaultShimRef` in `vault-shim.ts`.
- **`MetadataCache.unresolvedLinks`**: Getter über alle Links, die `resolveWikilinkTarget()` nicht auflöst (Dataview, Backlinks).
- **Typ-Deklaration ≠ Implementierung**: Vor dem Abhaken eines `CachedMetadata`-Felds den Producer prüfen (`parseMetadata()` in `metadata-parser.ts`, `parseContentToMetadata()` delegiert). `sections`/`listItems` sind Best-effort-CommonMark; `ListItemCache.parent` = Zeilennummer des Eltern-Listenelements, `-1` für Top-Level.
- `changed`-Event: `trigger('changed', file, '', metadata)` (3 Args; Rohtext als 2. Parameter). Per-File `resolve` wird in `updateFileCache()` nach `changed` emittiert.

### Utility-Funktionen & Events

- Auf `window.obsidian`: `arrayBufferToBase64`/`base64ToArrayBuffer`/`hexToArrayBuffer`/`arrayBufferToHex`, `parseFrontMatterAliases`, `setTooltip`/`displayTooltip` (`aria-label` + `title`), `stripHeading`/`stripHeadingForLink`.
- Workspace-Events: `resize` (window-Listener), `editor-change` (MutationObserver auf `.cm-content` + `input`).

### YAML-Frontmatter, Editor-Shim, Suggest-Timing

- **Ein handgestrickter Parser bricht lautlos an neuen Fällen**: Der Frontmatter-Parser (`file-manager-shim.ts`, `metadata-parser.ts`, `parseYaml`/`stringifyYaml`) verwarf verschachtelte Objekte/Arrays (Day Planner `planner: { log: [...] }`). Echte `yaml`-Bibliothek an allen drei Stellen.
- **Ein immer-truthy No-Op im Gap-Proxy verschiebt den Crash nur**: `editor.containerEl`/`coordsAtPos()`/`cursorCoords()` fehlten; der Rückgabewert `undefined` wurde als DOM-Element behandelt (Editing Toolbar). Bei DOM-Gettern ein echtes (ggf. leeres) Objekt liefern.
- **CM6 verbietet Layout-Reads während `ViewPlugin.update()`** (`coordsAtPos()` im Popover-Rendering): `await Promise.resolve()` vor dem Rendering, auch bei synchronem `getSuggestions()`.

### LiveSync

- `noticeEl.isShown()` patchen (`this.noticeEl.isShown = () => this._shown`); `adapter.mkdir()` = No-Op (Backend mkdir recursive bei saveFile)
- `readBinary` URL: `GET /vaults/:vaultId/files?path=...&raw=true`
- `WorkspaceShim.containerEl`: verstecktes Off-Screen-div (nicht `document.body`)
- Proxy-Timeout 30s + Buffering: OneShot-Sync OK, Long-Poll potenziell zu kurz
- "Plugin initialisation was cancelled by a module": normal bei unkonfiguriertem Plugin
- **`onunload()` ist `async` und rejectet real** (`KeyedNoticeManager has been disposed`) — Praxisfall hinter `async-lifecycle.ts`; darf weder als uncaught Rejection entkommen noch den Unload überleben.

## Obsidian Markdown Plugins

- Pattern: `syntax.ts` → `mdast-util.ts` → `plugin.ts`
- Callouts: Transformer (kein Token, transformiert `blockquote`); Block Refs: Transformer + Serializer (`^block-id`); Breaks: reiner Transformer (soft→hard); Embeds: 3 Typen (image/pdf/note), Pipe-Separator
- `extractPlainText()` bei neuen Inline-Nodes erweitern
- `preserve-table-code-escapes.ts`: Inline-Code in GFM-Tabellen vor Pipe-Unescaping schützen
- **„Live Preview rendert es" heißt nicht „der Lesemodus auch"**: `==highlight==` war nur im CM6-Editor dekoriert (remarkGfm kennt `==` nicht). Bei JEDEM neuen Inline-Syntaxelement beide Pfade prüfen: CM6-Dekorator in `editor/live-preview/inline-decorations.ts` UND Remark-Plugin in `plugins/`. Gemeinsame Daten in einem Modul (`plugins/highlight-colors.ts`: Emoji→Farbe→CSS-Klasse), das beide Pfade und die `==`-Autocomplete importieren.

## Bases: eingebaute vs. Plugin-View-Typen

- **`table`, `cards`, `kanban` und `list` sind eingebaute View-Typen, alles andere gehört Plugins** (`BUILT_IN_VIEW_TYPES` in `shared-contracts/src/bases/types.ts`). Tests, die einen Platzhalter für „fremden Typ“ brauchen, nehmen einen garantiert nicht eingebauten (`gallery`).
- **Jede View mit `groupBy` braucht die Gruppen-Property in der Abfrage**, auch ohne Spalte: `buildQuerySpec` fügt sie hinzu (sonst „Ohne …“ für alle Karten/Gruppen). Neue View-Typen, die eine nicht als Spalte gelistete Eigenschaft brauchen, nehmen sie selbst in die Query auf.

## Bases: echtes Obsidian-Format statt erfundenem Schema

- **Bei „Obsidian-kompatibel“ das echte Dateiformat gegen die Doku prüfen** (help.obsidian.md/bases/syntax), nicht ein plausibles eigenes erfinden: Filter und Formeln sind Strings in einer Ausdruckssprache (`'status != "done"'`, `file.hasTag("book")`), `not` ist Gruppen-Operator, `groupBy` ein Objekt `{property, direction}`, plus `summaries`/View-`limit`. `real-format-fixture.test.ts` parst das kanonische Doku-Beispiel als Drift-Wächter. Der Parser akzeptiert nur dieses Format (altes Schema → Migrationshinweis; einzige Ausnahme: `sort: - column:` als ältere Schreibweise von `property`); mitgelieferte Welcome-Vault-`.base`-Beispiele mitmigrieren.
- **Filter und Formeln teilen EINE Engine** (`bases/formula/`; `evaluateCondition()` → kaputt = `false`, `evaluateFormula()` → sichtbarer Fehlerwert). Sie lebt in `shared-contracts/src/bases/`, damit MCP (`query_base`) und Frontend identisch rechnen. Das Backend hält eine KOPIE (`file:` + `install-links`), das Frontend einen Symlink — nach Änderungen `build` im Paket, im Backend zusätzlich neu installieren.
- **Filter laufen CLIENTSEITIG**: Das Backend liefert Kandidaten-Zeilen inkl. Datei-Metadaten (`ext`/`folder`/`tags`/`links`); `buildQuerySpec` fragt auch die NUR im Filter referenzierten Properties mit an. Ein View-`limit` darf nie ans Backend (Cut vor dem Filtern) — `filterRows` wendet es nach dem Filtern an; Grenze: Backend-Kandidatenlimit 5000, davor schiebt `prefilter.ts` nur sicher notwendige Bedingungen (Property-Gleichheit, Existenz, `file.hasTag`, `file.inFolder`) ans Backend, ein Treffer auf die Grenze setzt `truncated`.
- **`file.*`-Prädikate sind Methoden auf einem Pseudo-Objekt** (`file.hasTag(...)`/`inFolder`/`hasLink`): Evaluator leitet an `FormulaContext.fileApi` um; ohne `fileApi` → `false`.
- **`date - date` liefert Millisekunden** (Obsidian-Semantik); Tage via `days(a, b)`. Bei Operator-Änderungen eigene Beispiel-`.base`-Dateien mitmigrieren.
- **Eine Regex ist kein Ausdrucks-Parser**: Regex-Spaltenerkennung machte aus `title.contains("x")` die Spalte `title.contains` → jede Zeile still weg. Referenzen über den AST sammeln (`collectExpressionRefs`); ein still `false` werdender Filter braucht für JEDE Syntaxform einen Test.
- **Engine-Eigenheiten wie Obsidian**: `-` gehört nicht in Bezeichner (`note["due-date"]`); `||`/`&&` geben den Operandenwert zurück; fehlende Property ist mit `<`/`>` nicht vergleichbar; Methoden auf Literalen erlaubt (`"a,b".split(",")`); Epoch-Zahlen/Datums-Strings (`file.mtime`) verhalten sich wie Daten; `formula.x` auch in Filtern auflösbar.
- **Namens-Tabellen nie mit `table[name]` nachschlagen**: Methoden-/Funktions-Tabellen sind Plain Objects; `toString`, `constructor`, `valueOf` aus einer Formel trafen `Object.prototype` (falscher Wert oder TypeError statt „Unknown method"). `ownEntry(table, name)` (`formula/functions.ts`) prüft eigene Schlüssel.
- **Der Index liefert Text, Obsidian rechnet mit YAML-Typen**: `done: false` kam als `"false"` (wahr), `price: 10` als `"10"` (keine Zahlenmethoden). `typedScalar` (`formula/functions.ts`) gibt `true`/`false` und rundlaufende Dezimalzahlen ihren Typ zurück; beim Zurückschreiben einer Zelle behält `typedLike` den Typ, den die Notiz hatte.
- **Kopieren/Export aus den Daten, nicht aus dem DOM**: Ein DOM-Export verliert eingeklappte Gruppen, nimmt Summenzeilen als Daten und geht nur in der Tabelle. `viewToMatrix` (`components/bases/base-export.ts`) baut die Zeilen aus `displayRows`.
- **Einzelwert oder Liste entscheidet `listKeys`**: Die Werte selbst sind `string[]`, aber der Index merkt sich pro Notiz, welche Schlüssel als YAML-Liste geschrieben sind, und liefert sie (plus in der Property-Type-Registry als list/tags deklarierte) als `listKeys` mit. Nur ohne diese Info greift die statische Liste `LIST_KEYS` (`tags`, `aliases`, `cssclasses`, `file.tags`, `file.links`); sonst gilt eine Ein-Element-Liste als Einzelwert.

## Frontmatter-Writer: null ≠ undefined, und Escaping ist kein Nice-to-have

- **`null` = bewusst leer, `undefined` = Abwesenheit**: nur `undefined` überspringt die Zeile, `null` schreibt `key:` (`serializeFrontmatter()`/`FrontmatterWidget.commitData()`).
- **`applyFrontmatterChange()`**: `location.to` zeigt schon auf den Zeilenumbruch VOR dem schließenden `---` — kein zusätzliches `\n` (Block wuchs sonst bei jedem Speichern).
- **Doppelt gequotete YAML-Strings brauchen Escapes für `\n`/`\r`/`\t`**, nicht nur `\`/`"` — sonst wird der ganze Block ungültiges YAML und der Properties-Editor verliert ALLE Properties der Datei.
- **Natives `<input type="date">` feuert `change` pro Segment**: lokaler Draft, Commit erst bei Blur/Enter (`DatePropertyControl.tsx`), sonst wird der Properties-Editor mitten in der Eingabe neu aufgebaut.
- **React feuert beim Unmount kein `blur`**: Jeder Commit schreibt den Frontmatter-Block neu und verwirft das `FrontmatterWidget` — offene Drafts gingen verloren (auch bei Tab-Wechsel/Verlassen von Live Preview). `useCommitOnUnmount()` committet im Cleanup (Text-, Number-, Date-Control, Key-Umbenennung in `PropertiesEditor.tsx`). Details: (1) Flush-Funktion und „offen?“-Flag aus **Refs** lesen (State wäre nach explizitem Commit noch auf „offen“ → Doppel-Commit), (2) Commit per `queueMicrotask` (Unmount läuft oft mitten in CM6-Update/React-Commit).

## Raw-HTML: Allowlist statt Alles-oder-Nichts

- **Enge Allowlist** (`plugins/inline-html.ts`): erlaubte Tags → erlaubte Attribute, alles andere (inkl. `on*`, `script`, `iframe`) bleibt literaler Text.
- **Eine Allowlist, zwei Renderpfade** (Live Preview + Reading View importieren dasselbe Modul); CM6 wickelt `<font>` in ein gestyltes `<span>`, ViewMode rendert das semantische Element.
- **Inline-Tags vs. HTML-Blocks**: Lezer liefert `<font>` als getrennte `HTMLTag`-Nodes (Paarbildung in `inline-decorations.ts`), `<center>…</center>` als **einen** opaken `HTMLBlock`-Node (Zeilen-CSS-Klasse, Tag-Zeilen versteckt).

## CodeMirror 6 (Live Preview)

- Compartments für dynamische Rekonfiguration (Theme, Plugin-Extensions, Read-Only)
- EditorView in `useRef` (nie `useState`). `onContentChange` in Ref speichern.
- Per-Tab-State via Module-Level-Map (CM6 ist Source of Truth, nicht React)
- Compartment-Stale bei Remount: Immer `EditorState.create()` mit frischen Extensions (History geht verloren)
- `.tab-content--edit`: `display: flex; flex-direction: column; overflow: hidden`
- `lineWrapping` MUSS in Extensions sein. `max-width` auf Wrapper (nicht `.cm-content`)
- Block-Widgets NICHT `block: true` (bricht Height-Map bei dynamischen Höhen)
- Deferred Cursor-Reveal: Erst nach erstem `tr.selection`-Event
- `syntaxTree(tr.state) !== syntaxTree(tr.startState)` im StateField prüfen (Lezer parsed async)
- Link-Click: Capture-Phase `mousedown` auf `view.dom`, `preventDefault` + `stopPropagation`
- Callout Fold: Toggle-Set (invertiert Default aus Markdown-Marker)
- **Widget-DOM blurren, BEVOR die View zerstört wird**: `commitFocusedWidgetEdit()` (`CodeMirrorEditor.tsx`) ruft `.blur()` im Tab-Wechsel- *und* Unmount-Pfad vor `saveCurrentState()`/`destroy()` (Property-Inputs committen auf Blur).
- Feature-Toggle `live-preview`: `featureRegistry.register(...)` in index.ts

## Mathe & Medien im Editor

- **Micromark `flow`-Tokenizer arbeitet zeilenweise**: Block-Mathe (`$$\n…\n$$`) als MDAST-Transformer (Paragraph mit gesamtem Text `$$…$$` → `MathBlockNode`), nicht als flow-Token (`effects.consume` auf Newline wirft Assertion-Fehler). Inline-Mathe als text-Tokenizer funktioniert.
- **Einzeiliges `$$content$$` kollidiert mit dem Inline-Tokenizer** (wird `$` + MathInline + `$`); unkritisch, da Obsidian `$$`-Blöcke auf eigenen Zeilen vorsieht. Der Live-Preview-`BLOCK_MATH_REGEX` deckt beide Varianten ab.
- `remarkMath` kombiniert micromark-Text-Tokenizer UND MDAST-Transformer: `plugin.ts` füllt `data.micromarkExtensions` und liefert eine Transformer-Funktion zurück.

## Rechtschreibprüfung

- **Ein Hunspell-Wörterbuch ist ohne passende Compound-Engine unbrauchbar für Deutsch**: `dictionary-de` setzt `COMPOUNDBEGIN/MIDDLE/END` voraus, nspell kann nur `COMPOUNDRULE` → fast jedes Kompositum wäre rot. Fix: rekursives Zerlegen mit Fugenlauten (`compound.ts`; 15/15 Komposita erkannt, 0/9 Tippfehler akzeptiert). Bei Wörterbuch-Paketen die `.aff`-Direktiven gegen die Engine prüfen.
- **Generischer Ersatz nativen Verhaltens schaltet versteckte Browser-Funktionen mit ab**: Das eigene Kontextmenü (`preventDefault()` bei jedem Rechtsklick) machte native Rechtschreibvorschläge unerreichbar. Beim Ersetzen nativer Mechanismen (Kontextmenü, Drag&Drop, Kürzel) inventarisieren, was mitverschwindet.
- **`"exports"` in package.json sperrt Deep Imports reiner Datendateien** (`dictionary-de@3`, Top-Level-await mit `node:fs`): Dateien per Vite-Plugin als statische Assets ausliefern (siehe `tech.md`, Abschnitt Rechtschreibprüfung).
- **Neue statische Asset-Typen brauchen einen nginx-Eintrag** (`.aff`/`.dic` kommen sonst als `application/octet-stream`, ungzippt; kein `immutable` ohne Content-Hash).
- **`linter()` mit `markClass` ersetzt das Lint-Styling nicht, es ergänzt es**: die severity-Klasse bringt eine SVG-Wellenlinie (`background-image`) mit. Compound-Selektor `.cm-lintRange.cm-spellError` mit `backgroundImage: 'none'` + `text-decoration: underline wavy var(--danger)` (folgt dem Dark-Mode-Token).
- **Ein Kontextmenü darf nicht auf eine asynchrone Antwort warten**: sofort mit Platzhalter öffnen, Items bei Ankunft ersetzen, veraltete Antworten per Request-Token verwerfen (`suggestionRequestRef` in `CodeMirrorEditor.tsx`).
- **Datenlizenz separat prüfen**: Deutsche Hunspell-Wörterbücher sind `GPL-2.0 OR GPL-3.0` (für AGPL-Slatebase ok, für MIT-Projekte ein Blocker); Lizenzdateien liegen unter `dictionaries/<lang>.license.txt`.

## Obsidian Canvas

- Parser/Serializer Frontend-only. Manuelle Validierung + `_unknown`-Passthrough (Forward-Compat, Round-Trip) — bewusst KEIN Zod, siehe „Dateiformat-Parser: manuelle Validierung statt Zod" unten.
- `.canvas-node { user-select: none }` — Formularfelder brauchen explizit `user-select: text`
- Wheel-Handler: `target.closest('.canvas-node')` → abort (Node scrollt statt zu zoomen)
- Kontextmenü: Capture-Phase + `window blur` (cross-origin iframes)
- Editor-Fokus: `requestAnimationFrame` nach Kontextmenü-Entry
- File-Node: Zwei Aktionen (Inhalt bearbeiten vs. Pfad ändern) — nie verwechseln
- Link-Nodes: min 300×220, iframe nur wenn selektiert `pointer-events: auto`

## Dateiformat-Parser: manuelle Validierung statt Zod

Gilt für die Frontend-Parser Obsidian-kompatibler Dateiformate (`canvas/parser.ts`, `bases/parser.ts`): Validierung von Hand (`isObject`/`isString`-Guards + `extractUnknown()`), **nicht** Zod — bewusst:

- Zod ist Konvention für Backend-Controller (Request verwerfen bei Fehler); ein Dateiformat-Parser soll nichts verwerfen und round-trip-fest bleiben.
- Forward-Compat verlangt, unbekannte Felder zu BEWAHREN (`_unknown`, beim Serialisieren zurückschreiben) — `.passthrough()` spart dabei kaum Code.
- Teilerfolg mit pfadgenauen Fehlern (`nodes[2].text`): nicht-fatale Fehler als `errors`-Liste neben erfolgreichem `document`; nur unparsebares JSON/YAML oder Nicht-Objekt-Root scheitert hart.
- Für einen NEUEN Frontend-Dateiformat-Parser den Canvas/Bases-Weg kopieren. Laufen Spec und Code auseinander, zuerst prüfen, ob der Code recht hat.
- Ausnahme: Die Bases-**Backend-Query-Route** (`basesRoutes.ts`) bleibt Zod-validiert (Controller-Request).

## Editor-Toolbar → Plugin-Ökosystem

- Die native Formatierungsleiste in `EditMode.tsx` ist entfernt; Formatierung läuft über die Command Palette (Ctrl+P) oder eine Obsidian-kompatible Plugin-Toolbar (Editing Toolbar). `formatting.ts`/`EditorFormattingAction` bleiben für die Command Palette.
- `livePreviewMode` ist Pflicht-Prop von `EditMode` (Tab-Modus ist einzige Quelle; localStorage-Key `slatebase_editor_live_preview` entfällt).
- `.edit-mode-editor-area` ist `flex-direction: column` (bei `row` quetscht sich eine Plugin-Toolbar daneben).

## Kontextmenüs

- **Synthetische `TFile`/`TFolder`-Objekte brauchen echten Parent UND echtes Prototype** (`Object.setPrototypeOf()` gegen die `obsidian.TFile`/`TFolder`-Globals, Parent aus dem Pfad; Muster wie in `vault-shim.ts`): sonst brechen `instanceof TFile` und `.parent` (Excalidraws „New drawing“, `plugin-event-bridge.ts`).
- **Vollständige API ≠ vollständige UI**: `Menu`/`MenuItem` konnten `setSubmenu()`/`setChecked()`, aber `ContextMenu.tsx` rendert beides nicht. Die Klassen-Abgleich-Tabelle in `docs/PLUGIN-COMPAT.md` prüft nur die Shim-API — die konsumierende UI-Komponente separat prüfen.

## Bookmarks, Statusleiste & CSS-Snippets

- **Modul-Level-Singleton-Stores in Tests: Store-API nutzen, nicht `localStorage` direkt schreiben**: `useStatusBar.ts`/`useStatusBarItemVisibility.ts`/`favoritesStore.ts` cachen ihren Wert im Modul-Scope (kein Reset zwischen `it()`-Blöcken außer `vi.resetModules()`). `localStorage.setItem` nach dem ersten Read wird ignoriert → Test besteht isoliert, scheitert in der Datei. Zustand über `toggle()`/`setLabel()` ändern oder am Ende zurücksetzen.
- **`useMemo`-Deps müssen JEDEN internen Re-Render-Auslöser enthalten**: Ein interner Zähler-State, der nicht im Dependency-Array des `useMemo` steht, erzwingt zwar Re-Render, aber `useMemo` liefert den alten Wert (`FavoritesView.tsx`). Nur ein DOM-Assertion-Test fängt das, kein Store-Test.
- **`path` als Primärschlüssel bricht, sobald Datensätze ihn teilen oder er leer sein kann**: Heading-/Block-Bookmarks teilen den Pfad mit Datei-Bookmarks, Such-Bookmarks haben `''`. Eigenes generiertes `id`-Feld; die rückwärtskompatible `add()`/`remove()`-API filtert weiter `path` UND `type==='file'`.
- **`exactOptionalPropertyTypes: true` (nur Backend) verlangt `| undefined` explizit** bei Feldern, die Zod-`.optional()`-Output aufnehmen (`id?: string | undefined` in `backend/src/preferences/types.ts`).
- **Test-Dateien werden von `tsc -b`/`npm run build` NICHT geprüft** (`tsconfig.app.json` schließt `*.test.ts(x)` aus): Nach Erweiterung eines viel-gemockten Interfaces (z.B. `CoreAppCommandHandlers`) Test-Mock-Objekte MANUELL nachziehen.
- **Nutzer-CSS-Snippets brauchen ANDERE Scoping-Regeln als Plugin-CSS**: `SnippetInjector` (`plugins/appearance/snippet-injector.ts`) ist bewusst NICHT auf `css-injector.ts` aufgesetzt (der scoped zwingend auf `[data-plugin-id]`; Snippets sollen global wirken).
- **Bei parallelen Sessions auf denselben Dateien** erst prüfen, ob ein vorhandener Event-/Context-Mechanismus die Wirkung erzielt (`slatebase:reveal-file`-CustomEvent + `SidebarPanelContext`-`SET_ACTIVE_VIEW`), bevor man eine dirty Datei anfasst.
- **CM6-Zustand für UI außerhalb des Editor-Baums: Polling statt Extension-Pipeline**: `useWordStats`/`useCursorPosition` pollen `getActiveEditorView()` (100–300 ms, Wertevergleich) statt einen `updateListener` in `CodeMirrorEditor.tsx` einzuhängen (`onContentChange` feuert nur bei `docChanged`).

## Settings-UI

- **Verschachtelte Flex-Container ohne `min-width:0` clippen breiten Inhalt lautlos**: `overflow-x:auto` im Tabellen-Wrapper wirkte nie, weil jeder Vorfahre (`.settings-panel-content`, jede `SettingSection`-Karte) Flexbox' `min-width:auto` hatte. `min-width: 0` auf JEDEN Flex-Container in der Kette.
- **Ein Screenshot beweist nicht, dass ein Scrollcontainer funktioniert**: „abgeschnitten“ und „in scrollbarer Box, nicht gescrollt“ sehen gleich aus; `page.evaluate()` mit `scrollWidth` vs. `clientWidth` pro Element der Kette zeigt die Ebene.
- **`MarkdownPreviewRenderer` muss in die ECHTE Post-Processor-Registry delegieren** (`registerPostProcessorReal(processor, pluginId, sortOrder)`; `code-block-processor-registry.ts`): zwei Module, die dieselbe Domäne verwalten, teilen einen Store.

## CSS

- **`:root[data-theme="dark"]` schlägt `:root` per Spezifität** und bricht Overrides per Ladereihenfolge (Snippets): `:root:where([data-theme="dark"])` (Spezifität 0), analog im `prefers-color-scheme`-Block.
- **Scroll-Chaining braucht `overscroll-behavior` auf `html`/`body`**: `html`/`body` `height:100%; overflow:hidden`, `overscroll-behavior: contain` auf die Hauptinhaltsregion, `none` auf `body` (sonst federt die ganze App mit).

## Accessibility (WCAG 2.1 AA)

- **`useFocusTrap` statt manueller Escape-/Fokus-Logik** (`hooks/useFocusTrap.ts`: Tab-Zirkulation, Escape, Fokus-Rückgabe): Neue Dialoge MÜSSEN den Hook nutzen.
- **`eslint-plugin-jsx-a11y` unter ESLint 10 heißt `eslint-plugin-jsx-a11y-x`** (Namespace `jsx-a11y-x/rule-name`; das Original hat `eslint ^3–^9` als Peer).
- **Farbkontrast-Token-Kaskade**: Bei Token-Änderung (`--text-muted`) auch `obsidian-compat.css` prüfen (`--text-faint`, `--text-accent` mappen auf dieselben Werte).
- **`vitest-axe`** (nicht `jest-axe`): registriert `toHaveNoViolations()` über `vitest-axe/extend-expect` in `test-setup.ts`.
- **`aria-hidden="true"`** auf rein dekorativen/redundanten Widgets (Canvas-Minimap, Lucide-Icons neben Text).
- **Resize-Handles (`role="separator"`) brauchen ALLE vier Attribute**: `aria-valuenow`, `aria-valuemin`, `aria-valuemax`, `aria-orientation` (`useResize` liefert min/max).
- **Akzeptierte Abweichungen dokumentieren** (z.B. Border-Tokens unter 3:1 bewusst; `docs/ACCESSIBILITY-AUDIT.md`, „Akzeptierte Abweichungen“), sonst gelten sie beim nächsten Audit als Bug.

## Security

- **`validateContentName()` reicht nicht allein für Rename-Sicherheit**: `path.join(dir, '.')`/`'..'` sind valide Operationen, die den Vault verlassen. `renameContent` prüft ZUSÄTZLICH per Prefix-Check das *Ergebnis*. Regel: Fließt User-Input in `path.join`, braucht das Ergebnis einen Boundary-Check, nicht nur der Input eine Validierung.
- **CSP für Plugin-Bundles**: `blob:` in `script-src` (Blob + `createObjectURL` + `import(url)`, kein `eval`), dazu bewusst `'unsafe-eval'`/`'wasm-unsafe-eval'`, weil Templater (WASM), Excalidraw und Kanban `eval`/`new Function`/WebAssembly nutzen (trust-on-install; Install-Scanner warnt). `unsafe-inline` nur in `style-src`. Entscheidung in `docs/SECURITY-AUDIT.md`. Annahmen zur CSP gegen echte Drittanbieter-Plugins unter live ausgelieferter CSP prüfen.
- **`npm audit --omit=dev` in CI statt blankem `npm audit`** (Dev-Dependencies haben transitive High-Advisories ohne Fix und gelangen nie in den Container).
- **`hasEvalUsage` im Plugin-Registry persistieren**, nicht nur im transienten Install-Response (Warnung sonst nach Refresh weg).
- **Startup-Warnungen für fehlende Secrets auf `warn`-Level** (was fehlt, was ohne passiert, wie setzen).
- **`Content-Disposition: attachment` schützt nur Top-Level-Navigation** (Raw-File-Endpoint für SVG/HTML), nicht `<img>`/`<iframe>`/`<object>`-Einbettung. Bei Security-Fixes an Datei-Endpoints den tatsächlichen Konsum-Kontext durchdenken.
- **Hand-gebautes Markdown→HTML vor `dangerouslySetInnerHTML`**: `&`/`<`/`>`-Escaping reicht nicht — URLs brauchen Schema-Allowlist (http/https/mailto, sonst `#`) UND Anführungszeichen-Escaping für `href`/`src`/`alt` (`PluginDetailPanel.tsx`).
- **Fremdbestimmte IDs aus Dateiinhalten auf den Lookup-Key normalisieren**: `manifest.json` ist Upstream-/Angreifer-kontrolliert; `loadManifest()` überschreibt `id` mit dem Verzeichnisnamen. Der Key entscheidet, nicht die Selbstauskunft der Datei.
- **„Fehler beim Lesen“ ist nicht „existiert nicht“**: Der SessionStore deindizierte Token nach fehlgeschlagenem Read (Windows EPERM/EBUSY, Read mitten im nicht-atomaren Write → kaputtes JSON) — Session unwiederbringlich weg bis Neustart. Nur ENOENT oder „parst, verletzt aber das Schema“ beweist Abwesenheit. Jeden Fehlerpfad bei Filesystem-Persistenz danach klassifizieren.
- **Nur ein 401 beweist, dass die Session tot ist**: Session-Probe beim Start ist dreiwertig (`alive`/`dead`/`unknown`); bei 5xx/429/abgelehntem `fetch` (Reload nach Plugin-Toggle, Backend startet neu) mit Retries warten und Session behalten.
- **Gleichzeitige 401er teilen sich EINEN Probe** (In-Flight-Probe), sonst lawiniert ein Ausrutscher in einen Logout. Muster: erst geteilter Klärungsschritt, dann Teardown.
- **CSRF-Fehler (403 `CSRF_INVALID`) und tote Session sind clientseitig nicht unterscheidbar**: vor jedem Teardown den Server fragen.
- **Ein periodischer Cleanup muss jemand starten**: SessionStore-`cleanup()` hatte keinen Aufrufer (verwaiste Sessions verlangsamten `findByUserId()`). Sweep am Composition Root (`startCleanup()`/`stopCleanup()`, `timer.unref()`), nicht am `ISessionStore`-Interface.
- **Generischer Store + in-place-mutierender Caller = Corruption-Falle**: `readJsonFile()` (`shared/json-file-store.ts`) liefert bei Miss `structuredClone(defaultValue)`, nie die geteilte Referenz.
- **`KeyedMutex` sperrt einen Key, nicht eine Datei**: Bei Operationen über mehrere Dateien (Move + Index, `TrashService`) die GESAMTE Methode umschließen, nicht nur den Index-Write.

## Docker & Dev

- Production: `tsc`-Build, `SLATEBASE_HOST=0.0.0.0`
- Templates in `assets/` (nicht `data/`) — Volume-Mount überschreibt nicht
- Healthcheck: 401 = healthy, `start_period: 10s`
- Git-Proxy: `git -c http.proxy="" push`
- Node.js v24, `tsx watch` Dev

## i18n

- `TranslationShape` (rekursiver Mapped Type) für neue Sprachen
- `en.ts` importiert `type { de }` direkt
- Keine hartcodierten deutschen Strings — `t('section.key')` verwenden

## Häufige Stolperfallen

1. `.js`-Extension vergessen → Runtime-Error
2. Singleton `apiClient` verwenden — nie `new ApiClient()` in Komponenten
3. `vite.config.ts`: `defineConfig` aus `vitest/config` (nicht `vite`)
4. Vault-IDs: deterministisch (SHA-256, 12 Hex), nicht random
5. Hono: spezifische Routes VOR parametrisierten registrieren (`/users/search` VOR `/users/me`)
6. Client ≠ Server Filesystem (Export braucht Download-Endpoint)
7. `showDirectoryPicker`: nur Chromium, JSZip-Fallback
8. Debounced API-Calls: IMMER AbortController (Race Conditions)
9. `Ctrl+Shift+F`: `e.preventDefault()` für Browser-Suche
10. DropZone: interne Drags (Explorer-Node, Tab, Toolbar-Button) am `dataTransfer.types`-Eintrag `'Files'` erkennen und ignorieren — `stopPropagation()` allein verhindert nur den Drop, nicht das Overlay. Zusätzlich `drop`/`dragend` in der Capture-Phase auf `window` als Notausgang, sonst bleibt der Rahmen hängen
11. Image Paste: nur `image/*` MIME-Typen abfangen, Text-Paste NICHT intercepten
12. `EventSource` existiert nicht in jsdom — Mock in `test-setup.ts`
13. Command Palette (Ctrl+P): lebt in `CommandPaletteContainer`. Editor-Commands via CustomEvent `slatebase:editor-command`
14. Link-Index v2: Tags + Properties. v1→v2 Auto-Migration. `.slatebase/link-index.json`
15. GraphNode: `id` (unique) + `type` ('file'|'tag'|'property') + optionales `path`
16. Tag-Extraction: CSS Hex-Farben (`#fff`) als Tags — bekannter Edge-Case
17. `extractErrorMessage(err, fallback)` aus `utils/error.ts` — nie inline `err as { message }`
18. `X-Request-Id`: Middleware generiert UUID, Incoming reused (max 128 Zeichen)
19. `PublicUserInfo`-Erweiterungen: `toPublicInfo()` + Login-Response + Mocks synchron halten
20. `checkSessionAlive()`: Tests MÜSSEN diese Methode mocken (`mockResolvedValue(true)`)
21. Favorites-Store: Counter-State erzwingt Re-Render (Store ist kein React-State)
22. Status Bar: `useSyncExternalStore` (nicht `useState`) — Subscriber-Pattern
23. `setState`-Updater nie für Seiteneffekte (React 19: Updater kann im Render laufen)
24. Frontmatter-Tags: `extractFrontmatterTags(properties)` nach `extractProperties()` aufrufen
25. CRLF normalisieren BEVOR Frontmatter-Parsing (JS `.` matcht kein `\r`)
26. Binary-Upload: Multipart an `/upload` mit `targetDir` + `file`. Kein Base64-in-saveFile.
27. `tsc --noEmit` ≠ `tsc -b`: Prod-Build (`tsc -b`) strenger. Immer `npm run build` als Validierung.
28. Plugin-Event-Bridge: `markPluginWrite(path)` → Events 500ms ignorieren (Loop-Prevention)
29. Welcome Vault v2: eigene Route, eigenes Rate-Limit (3/h), Namens-Deduplication `(2)`–`(99)`
30. Dataview `this.file.links` existiert NICHT — `this.file.outlinks` (ausgehend) / `this.file.inlinks` (eingehend)
31. Dataview-Worker bekommt `metadata` vom MetadataCache und parst Tags/Frontmatter NICHT selbst — MetadataCache MUSS diese Felder liefern.
32. Dataview PrefixIndex nutzt `vault.getAbstractFileByPath("/")` — muss `TFolder` mit `children` zurückgeben, sonst sind alle `FROM ""`-Queries leer.
- **Kanban Plugin File-View**: TabContent rendert Plugin-File-Views VOR dem Edit-Mode-Branch; `fileViewMatch`-Check MUSS `mode !== 'edit'` enthalten, sonst ist Edit-Mode unerreichbar. Container braucht `data-plugin-id={pluginId}` UND `.tab-content--plugin-file-view { flex: 1; overflow: auto; min-height: 0 }`.
- **Kanban MarkdownDomRenderer / `TextFileView.addChild`**: Preact-Lifecycle (`load()` → `onload()` → `render()`) funktioniert nur mit `_loaded = true` auf der Parent-View UND einem `addChild`, das `_loaded` prüft und `child.load()` aufruft — `TextFileView.addChild` in `setting-tab.ts` darf kein No-Op sein.
- **Verwaiste Extraktionen**: Vor neuem State/Logik per Grep prüfen, ob Action-Creator/Hook/Component schon existiert (`featureActions.ts`, `TabBar.tsx` waren ungenutzt, Call-Sites reimplementierten inline). `npx --yes knip` findet solche Leichen.
- **Bulk-Rename via `replace_all` kollidiert bei Substring-Namen** (`IPluginStore` → `IInstalledPluginStore` traf `IPluginStoreService`/`IPluginStoreCache`): vorher mit `\bName\b` greppen.
- **Pro-Element-Fanout gegen ein rate-limitiertes API ist fast nie richtig**: erst prüfen, ob der Upstream einen aggregierten Feed anbietet (Plugin-Store: CDN-Datei, siehe `tech.md`).
- **Coverage-Provider v8 scannt „all files“ — `include` explizit setzen** (sonst gitignoretes `data/`, `scripts/` → lokale und CI-Zahlen driften). Schwellen sind Regressions-Baseline (Messstand minus Puffer).
- **Vitest 4 excludet `dist/` nicht mehr per Default**: `test.exclude` muss in beiden Configs `dist/**` listen (Frontend: `exclude` in `vite.config.ts` ersetzt die Defaults komplett); sonst verdoppelt ein lokaler Build die Testdateien.
- **`@vitest/coverage-v8` v4**: Branch-/Function-Zahlen brechen bei gleichen Tests ein (AST-aware Remapping). Nach einem Coverage-Provider-Major neu baselinen; Statements/Lines stabil + Branches/Functions eingebrochen = Messverfahren geändert.
- **Vault-Template-Assets per `.gitattributes` auf LF pinnen** (`text eol=lf`; `backend/assets/templates/**` wird byte-für-byte ausgeliefert und von Plugin-Regexes geparst, Excalidraws `DRAWING_REG` braucht `\n`; `core.autocrlf=true` schleust CRLF ein).
- **Reducer-State doppelt gehalten = doppelt pflegen**: `mustChangePassword` im `AuthState` UND `user`; `PASSWORD_CHANGED` setzte nur das flache Flag. Beide im selben Case aktualisieren oder Redundanz auflösen.
- **Zwei Injection-Stellen für dasselbe Feld = die zeitlich letzte gewinnt, still** (`Plugin.scope` in `plugin-context.ts` vs. `plugin-loader.ts` vor `onload()`): die tatsächlich wirksame Stelle fixen.

33. Frontend `plugins/tag/extract.ts` ist bewusst ein Port von `backend/link-index/tag-extractor.ts`: Es sagt voraus, was der Indexer speichert, und muss dessen Regeln spiegeln (von Hand synchron halten).
34. StatusBar: Plugin-Items per Diff in den DOM synchronisieren, nie per `innerHTML = ''` neu aufbauen — sonst reißt man Elemente weg, die ein Plugin in-place mutiert (Flackern).
35. Slash-Menü: bei Auswahl zuerst den `/…`-Trigger-Text löschen, dann die Aktion ausführen; Einträge, deren Core-Command nicht auflöst, ausfiltern (nie ein stummer No-Op).
36. Timeline: Eine unlesbare Tagesdatei wird übersprungen; ein Lesefehler gilt nie als „Datei fehlt" (sonst überschreibt der Import vorhandene Tage).

## Companion (virtuelles Wesen)

- **Ein Zustandsautomat mit gespeicherten Folgezuständen braucht Ausnahmen für jeden „unterwegs“ feuernden Auslöser**: `sleepy` überschrieb `walk → remind` — Erinnerung kam nie an. Wer einen Zustand mit `after` überschreibt, prüft vorher, ob der laufende Weg wichtiger ist. Gefunden hat es ein Test mit gefälschter Zeit, nicht der Typcheck.
- **Mausbewegung ist „Eingabe“ für den Schlaf, aber kein Weckruf** (`notifyPointer`).
- **`vault:change` schließt den Auslöser aus**: Für die eigene Speicher-Aktion (`noteSaved`) ersetzt ein Bridge-Aufruf im Action Creator (`saveTab` → `notifyCompanion`) das SSE-Echo.
- **Eine Ebene über der App regelt ihr Klickverhalten pro Zustand**: Schicht `pointer-events: none`, das Wesen nimmt Eingaben nur in Ruhezuständen an; Pointer-Capture beim Ziehen nur, wenn das Element `interactive` (`pointer-events: auto`) bleibt.
- **Native Zahlen-/Zeitfelder in Einstellungen brauchen einen lokalen Entwurf** (`change` feuert pro Ziffer/Segment): `DraftInput` in `CompanionSection.tsx` committet bei Blur/Enter/Unmount.

## MCP OAuth (Slatebase als Autorisierungsserver)

- **Ein Prozess-weites „aktueller Nutzer“ ist kein Sitzungs-Kontext**: Ein `let currentUserId` in `index.ts` ließ gleichzeitige Sitzungen mit falscher `userId` laufen. `McpServerFactory.createServer(ctx)` bindet Nutzer und Scope pro Server. Identität und Rechte gehören an das Objekt, das die Sitzung bedient.
- **Token-Erneuerung darf die Sitzungsbindung nicht brechen**: `mcpRoutes.ts` vergleicht `session.tokenContext.tokenId`, der Rate-Limiter zählt pro `tokenId`. Bei OAuth ist `tokenId` die **`grantId`** (bleibt über Erneuerungen gleich; Hashes wechseln).
- **„Zuletzt benutzt“ und Rotation dürfen sich nicht überschreiben** (gleiche Freigabe-Datei): Änderungen unter Lock pro Freigabe, Freigabe unter dem Lock neu lesen (`OAuthService.recordUsage`).
- **Wiederverwendungs-Erkennung braucht Gnadenfrist**: rotiertes Refresh-Token binnen 10 s → `invalid_grant` ohne Widerruf; später widerruft es die ganze Freigabe.
- **Fehler bei `client_id`/`redirect_uri` nie per Weiterleitung beantworten** (offener Redirector); die Zustimmungsseite folgt nur http(s)-Adressen (`isHttpUrl`).
- **Der Client sendet nicht, was die Spec „verlangt“** (Claude: kein `resource`, neuer Client pro Verbindung): gegen die Doku des echten Clients prüfen, nicht nur gegen die RFC.
- **Ein 401 mit `WWW-Authenticate` muss ein echtes 401 sein**; der Header wird im rohen Node-Handler gesetzt, nicht in Hono.
- **Zustand, der bei jeder Anfrage gelesen wird, gehört in den Speicher** (`OAuthStore`); eine beim Start unlesbare Datei wird übersprungen, nicht als „widerrufen“ gewertet.
- **Admin-Schalter für „Ausgegebenes“ brauchen einen Widerruf-Haken**: `mcp-oauth` ausschalten oder Issuer ändern macht alle Freigaben unbrauchbar (`onToggled` in `createAdminFeatureRoutes`, `onOAuthIssuerChanged` bei `PUT /admin/account-settings`); die Seite warnt vorher.
