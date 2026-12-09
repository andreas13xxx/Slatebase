# Plugin-Compat Coupling Inventory

Inventory of how `frontend/src/plugins/compat/` — the Obsidian plugin-compatibility
layer — is coupled into the rest of the frontend. This is a research document (AP14c):
**nothing here is implemented.** It exists so a future decoupling effort has a real map
to work from instead of starting with a guess.

Companion to [PLUGIN-COMPAT.md](PLUGIN-COMPAT.md) (what the layer emulates); this file
only covers *where the layer sits in the app*.

## Stand der Zahlen

Die erste Fassung (Commit `8e61aee`/`df9f4ab9`) zählte 29.543 LOC und 26 externe
Importeure. Neu gezählt am 2026-12-09 auf `master` @ `760ab310` (ohne `*.test.*`):

| Größe | Erste Fassung | Stand 2026-12-09 |
|---|---:|---:|
| LOC in `plugins/compat/` (`.ts`/`.tsx`) | 29.543 | 34.897 (81 Dateien) |
| Dateien außerhalb, die aus `plugins/compat/` importieren | 26 | rund 56 |
| `core-commands-app.ts` | 861 | 1.009 |
| `core-commands.ts` | 482 | 482 |
| `core-command-i18n.ts` | 318 | 291 |
| `command-registry.ts` | 310 | 330 |
| `log.ts` / `platform-detection.ts` / `lucide-icons.ts` | 84 / 128 / 485 | 84 / 140 / 517 |

Die Kopplung ist seitdem **gewachsen, nicht kleiner geworden**: Neu hinzugekommene
Importeure sind u. a. die Bases-Oberfläche (`components/bases/*`), Einstellungsseiten
(`KeybindingsSection`, `KeychainSection`, `PagePreviewSection`), `deep-link/useProtocolAction.ts`,
`plugins/appearance/*`, der Properties-Editor und die Slash-Befehle. Die zugrunde liegende
Aufteilung in drei Kategorien (unten) gilt weiter; die frühere Tabelle mit allen 26 Importzeilen
wurde entfernt, weil sie nicht mehr dem Stand entspricht. Ein Neuaufbau geht per
`grep -rl "plugins/compat" frontend/src` (ohne Tests).

Die vorgeschlagene Verschiebung (Abschnitt 4) wurde **nicht** umgesetzt: `core-commands.ts`,
`core-commands-app.ts` und `core-command-i18n.ts` liegen weiter in `plugins/compat/`, und
`frontend/src/commands/` existiert nicht. `App.tsx` mountet `PluginProvider` weiter
unbedingt um die gesamte Vault-Ansicht (aktuell Zeile 1263, Kommentar dazu in Zeile 1245).

## 1. Kategorien

- **(a)** echte Plugin-Integrationsfläche: Kern-Events/-Zustand in die Form bringen, die die
  Plugin-API erwartet, oder von Plugins beigesteuerte UI rendern. Typische Importe:
  `buildTFileFromPath`/`buildPluginMenuItems` (Datei-Explorer, Graph, Suche, Tab-Menü,
  Editor-Menü, Links-Ansicht), `file-view-registry` (TabContent), `embed-registry` und
  `code-block-processor-registry` (ViewMode, Live Preview), `status-bar-registry`,
  `file-explorer-dom-registry` (TreeNode), `PluginContext` (SidePanel, PluginViewPanel,
  PluginManagementPage), `EditorShim` (CodeMirrorEditor).
- **(b)** Slatebase-eigener Code, der nur in `compat/` liegt, weil er dieselbe Registry
  befüllt, die auch Plugins nutzen: `core-commands.ts`, `core-commands-app.ts`,
  `core-command-i18n.ts` (zusammen 1.782 LOC, kein Obsidian-Plugin-Inhalt), eingebunden
  über `CommandPaletteContainer.tsx`.
- **(c)** gemeinsame Primitive ohne Plugin-Bezug, nur historisch dort abgelegt:
  `log.ts` (`warnOnce` u. a.; AGENTS.md führt es als app-weite Konsolen-Konvention),
  `platform-detection.ts` (stützt auch das `Platform`-Global), `lucide-icons.ts`
  (Icon-Auflösung, wird von `TabBar`, `PanelTabBar`, `PluginRibbonIcon`, `pluginIcon.ts`
  genutzt, also von Plugin- und Nicht-Plugin-Icons). Zusammen rund 740 LOC.

Eine Datei kann in mehreren Kategorien importieren.

---

## 2. Findings

**Finding 1 — der Mount-Punkt, nicht der einzelne Import, ist AP8s eigentliches Hindernis.**
`App.tsx` wickelt `PluginProvider` unbedingt um die gesamte Vault-Ansicht. Selbst wenn jeder
einzelne Import sauber wäre, hilft es der Bundle-Größe nicht, den Rest der Compat-Schicht
hinter den Feature-Toggle zu legen, solange `PluginProvider` und alles, was er zum Rendern
eines Vaults braucht (u. a. die Core-Commands), im initialen Bundle liegen muss.

**Finding 2 — `core-commands.ts` / `core-commands-app.ts` / `core-command-i18n.ts` sind der
große, eindeutige (b)-Fall.** Sie existieren nur, um `command-registry.ts` zu befüllen (diese
Registry ist selbst legitim geteilt: Plugins registrieren dieselben `Command`-Objekte). Ein
anderer Fall dieser Größe wurde nicht gefunden.

**Finding 3 — der (c)-Cluster `log.ts`/`platform-detection.ts`/`lucide-icons.ts`** ist weder
Slatebase- noch Plugin-spezifisch, sondern nur falsch abgelegt.

**Finding 4 — `SidebarToolbar.tsx` zeigt eine tiefere Kopplung als eine Importliste:** Es
wandelt Plugin-Ribbon-Icons in dieselbe Form wie eingebaute Toolbar-Buttons und rendert beide
über einen Codepfad („Built-in buttons and plugin ribbon icons are merged into one entry
list …"). `StatusBar.tsx` trennt dagegen eingebaute und Plugin-Items vollständig. Ein Schnitt
bräuchte dort eine echte Schnittstelle, nicht nur „nicht mehr importieren".

---

## 3. Schnittvorschlag (where the boundary should run)

Die ehrliche Grenze ist nicht „der Kern importiert nie aus compat": `command-registry.ts`,
`hover-link-bus.ts`, `plugin-menu-bridge.ts`, `plugin-event-bridge.ts` und die
`*-registry.ts`-Dateien (`file-view`, `embed`, `code-block-processor`, `status-bar`,
`file-explorer-dom`, `ribbon-icon`, `setting-tab`) samt `PluginContext`/`usePluginContext`
sind die **Plugin-API-Oberfläche** — die bewusst dokumentierten Kreuzungspunkte. Das
eigentliche Problem:

1. **(b) gehört nicht auf die andere Seite der Grenze.** `core-commands*.ts` und
   `core-command-i18n.ts` sollten in ein Modul wie `frontend/src/commands/` ziehen, das
   `command-registry.ts` importiert (so wie es ein echtes Plugin täte) — nicht umgekehrt.
   Verhalten bleibt gleich, nur die Seite der Linie ändert sich.
2. **(c) gehört auch nicht nach `plugins/compat/`**, ist aber niedriger priorisiert:
   `log.ts` → z. B. `frontend/src/logging/`, `platform-detection.ts` → `frontend/src/platform/`.
   `lucide-icons.ts` nur dann aufspalten, wenn jemand die Icon-Aliase kennt, die ein
   bestimmtes Plugin braucht — eine Teilung entlang der Nutzung ist ein eigenes kleines Projekt.
3. **Die Registries/Bridges selbst** sind die vorhandene Zwischenschicht. Sie in ein
   eigenes Verzeichnis (z. B. `frontend/src/plugin-api/`) zu legen, ohne Funktionen oder
   Typen zu ändern, würde die Abhängigkeitsrichtung im Dateibaum sichtbar machen:
   `components/`, `editor/`, `commands/` → `plugin-api/` ← `plugins/compat/`.

---

## 4. Kleinste sinnvolle erste Scheibe

**`core-commands.ts`, `core-commands-app.ts` und `core-command-i18n.ts` aus `plugins/compat/`
nach `frontend/src/commands/` verschieben. Sonst nichts.**

- Die eigenen Imports der drei Dateien auf `../plugins/compat/command-registry` umstellen.
- Den externen Importeur `CommandPaletteContainer.tsx` anpassen (Stand 2026-12-09 der einzige
  Aufrufer von `registerCoreAppCommands`; Importe weiterer Aufrufer vorher per grep prüfen).
- `core-commands.test.ts` und `core-commands-app.test.ts` mitziehen; `core-command-i18n.ts`
  hat keinen eigenen Test, seine Labels laufen indirekt durch diese beiden.
- Kein Verhalten ändern, keine neue Abstraktion — nur Dateiverschiebung und Importpfade.

Aufwand: etwa ein halber Tag, überwiegend voller Testlauf plus manuelle Prüfung der Command
Palette (alle Core-Commands gelistet und ausführbar, i18n-Labels korrekt). Der dynamische
Import-Graph des Plugin-Loaders sollte stichprobenartig mitgeprüft werden, da
`core-commands.ts` heute im selben Verzeichnis liegt wie der Plugin-Code.

---

## 5. Ehrliche Gegenrechnung

**Was diese Scheibe nicht bringt:** keine Bundle-Verkleinerung. Core-Commands werden in jeder
Vault-Ansicht gebraucht, unabhängig vom Feature-Toggle `obsidian-plugin-compat`.

**Was sie bringt:**
- Sie ist die Voraussetzung für AP8 (Code-Splitting der Compat-Schicht): Ohne dass die
  ~1.800 LOC unbedingt benötigten Kerncodes aus der bedingten Schicht herauskommen, muss
  `PluginProvider` samt allem Erreichbaren (Finding 1) immer mitgeliefert werden.
- Änderungen an Slatebases eigener Command Palette und an der Obsidian-API-Emulation hören
  auf, dasselbe Paket zu sein — ein dauerhafter Grund weniger, Tooling dafür zu bauen.
- Testbarkeit: `core-commands-app.test.ts` müsste nicht mehr durch den Compat-Modulgraphen
  importieren.

**Was bewusst nicht Teil dieser Scheibe ist:** Finding 1 verlangt eine Produktentscheidung
(wie sieht eine Vault-Ansicht aus, in der Plugins wirklich nicht im Render-Baum sind, statt
nur deaktiviert zu sein) — das gehört zu AP8s Fortsetzung. Finding 3 erfordert das Aufspalten
von `lucide-icons.ts` ohne Wissen, welche Aliase wegen eines bestimmten Plugins existieren;
übereilt kann das ein Plugin-Ribbon-Icon still brechen, ohne dass `git diff` es zeigt. Beides
sind echte Folgekandidaten, hier festgehalten, damit sie nicht neu entdeckt werden müssen.

Fazit der ersten Fassung, weiterhin gültig: Die Core-Commands-Extraktion ist klein, sicher,
verhaltensneutral und entsperrt eine bislang aufgegebene Optimierung — selbst wenn sie für
sich keine Bytes spart.
