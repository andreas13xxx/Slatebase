/**
 * CompatibilityAnalyzer — Static analysis of Obsidian plugin bundles.
 *
 * Determines browser compatibility through a multi-layered approach:
 * 1. **Manifest-based check** (primary): `isDesktopOnly` from manifest.json
 *    - `isDesktopOnly: true` → immediately classified as 'unsupported'
 *    - `isDesktopOnly: false` or absent → proceed to deeper analysis
 * 2. **Node.js API detection**: Scans for require('fs'), require('net'), etc.
 *    - Presence of a Node builtin without a real browser shim (i.e. anything
 *      but `path`/`buffer`) → 'partial': the plugin sandbox's own require()
 *      protects against a hard crash, but the functionality genuinely isn't
 *      there, and static analysis can't tell "referenced" from "depended on".
 * 3. **Obsidian API pattern matching**: Classifies API accesses against
 *    Slatebase shim coverage. A method in `SUPPORTED_METHODS` is 'supported'
 *    (real, Obsidian-equivalent implementation). Anything else defaults to
 *    'partial': every namespace this can detect is Proxy-wrapped and never
 *    throws for an unrecognized member, so an unimplemented method is by
 *    construction a safe, always-warning no-op, not a crash risk. Only
 *    `UNSUPPORTED_METHODS` (an explicit, currently-empty escape hatch) or
 *    `isDesktopOnly` produce 'unsupported'.
 *
 * Rationale: Plugins that work on Obsidian Mobile (iOS/Android WebView)
 * are very likely browser-compatible, since Mobile also lacks Node.js access.
 * `isDesktopOnly: false` (or absent) is the strongest signal that a plugin
 * avoids platform-specific APIs.
 */

import type { PluginManifestData } from './types';

// ─── Interfaces ────────────────────────────────────────────────────────────────

/**
 * ICompatibilityAnalyzer — Interface for static compatibility analysis.
 */
export interface ICompatibilityAnalyzer {
  analyze(bundleSource: string, manifest?: PluginManifestData): CompatibilityReport;
}

/**
 * CompatibilityReport — Result of a static compatibility analysis.
 */
export interface CompatibilityReport {
  level: 'full' | 'partial' | 'unsupported' | 'unknown';
  apiCalls: ApiCallClassification[];
  lifecycleCritical: ApiCallClassification[];
  /** Node.js modules detected in the bundle (e.g. 'fs', 'child_process') */
  nodeModules: string[];
  /** Whether the plugin declares itself as desktop-only in manifest.json */
  isDesktopOnly: boolean;
  /** Human-readable reasons for the determined level */
  reasons: string[];
}

/**
 * ApiCallClassification — A single detected API call with its classification.
 */
export interface ApiCallClassification {
  method: string;
  classification: 'supported' | 'partial' | 'unsupported';
}

// ─── Node.js Module Detection ──────────────────────────────────────────────────

/**
 * Node.js built-in modules that indicate desktop-only functionality.
 * Plugins importing these cannot run in a browser environment.
 */
const NODE_BUILTIN_MODULES: ReadonlySet<string> = new Set([
  'fs', 'path', 'os', 'child_process', 'net', 'tls', 'http', 'https',
  'crypto', 'stream', 'dgram', 'dns', 'cluster', 'worker_threads',
  'vm', 'v8', 'perf_hooks', 'readline', 'zlib', 'buffer',
  'electron', 'original-fs',
]);

/**
 * Node builtins the plugin sandbox's require() shim (plugin-loader.ts) hands
 * a real, working implementation to (`window.__slatebasePath`, `window.Buffer`)
 * — not a warn-and-no-op stub. Referencing these carries no actual risk, so
 * they're excluded from the `nodeModule.*` partial signal below.
 */
const NODE_MODULES_WITH_REAL_SHIM: ReadonlySet<string> = new Set(['path', 'buffer']);

/**
 * Patterns to detect Node.js module usage in bundle source code.
 * Covers CommonJS require() and ESM import patterns.
 */
const NODE_REQUIRE_PATTERNS: readonly RegExp[] = [
  // require('fs'), require("path"), require('child_process')
  /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  // require("node:fs"), require('node:path')
  /require\s*\(\s*['"]node:([^'"]+)['"]\s*\)/g,
  // import ... from 'fs', import ... from "electron"
  /(?:import|from)\s+['"]([^'"]+)['"]/g,
  // import('fs'), import("electron")
  /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
];

/**
 * Detect Node.js built-in module usage in bundle source.
 * Returns the set of detected module names.
 */
function detectNodeModules(bundleSource: string): Set<string> {
  const detected = new Set<string>();

  for (const pattern of NODE_REQUIRE_PATTERNS) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(bundleSource)) !== null) {
      const moduleName = match[1];
      if (!moduleName) continue;

      // Strip 'node:' prefix if present
      const cleanName = moduleName.startsWith('node:') ? moduleName.slice(5) : moduleName;

      if (NODE_BUILTIN_MODULES.has(cleanName)) {
        detected.add(cleanName);
      }
    }
  }

  return detected;
}

// ─── Classification Lookup Tables ──────────────────────────────────────────────

/** API methods that are fully emulated in Slatebase shims. */
const SUPPORTED_METHODS: ReadonlySet<string> = new Set([
  // Vault methods
  'vault.read',
  'vault.modify',
  'vault.create',
  'vault.createFolder',
  'vault.delete',
  'vault.rename',
  'vault.trash',
  'vault.getAbstractFileByPath',
  'vault.getAbstractFileByPathInsensitive',
  'vault.getFileByPath',
  'vault.getFolderByPath',
  'vault.getMarkdownFiles',
  'vault.getFiles',
  'vault.getAllLoadedFiles',
  'vault.getAllFolders',
  'vault.getRoot',
  'vault.getName',
  'vault.getConfig',
  'vault.cachedRead',
  'vault.adapter',
  'vault.config',
  'vault.configDir',
  'vault.getAvailablePathForAttachments',
  'vault.createBinary',
  'vault.readBinary',
  'vault.modifyBinary',
  'vault.process',
  'vault.append',
  'vault.appendBinary',
  'vault.exists',
  'vault.getAvailablePath',
  'vault.getResourcePath',
  'vault.on',
  'vault.off',
  'vault.offref',
  'vault.trigger',
  // Workspace methods
  'workspace.getActiveFile',
  'workspace.activeEditor',
  'workspace.on',
  'workspace.off',
  'workspace.offref',
  'workspace.getLeaf',
  'workspace.getLeavesOfType',
  'workspace.getActiveViewOfType',
  'workspace.getMostRecentLeaf',
  'workspace.revealLeaf',
  'workspace.detachLeavesOfType',
  'workspace.getActiveLeaf',
  'workspace.setActiveLeaf',
  'workspace.getRightLeaf',
  'workspace.getLeftLeaf',
  'workspace.openLinkText',
  'workspace.getUnpinnedLeaf',
  'workspace.iterateAllLeaves',
  'workspace.iterateRootLeaves',
  'workspace.getActiveFileView',
  'workspace.activeLeaf',
  'workspace.layoutReady',
  'workspace.trigger',
  'workspace.onLayoutReady',
  'workspace.registerHoverLinkSource',
  'workspace.unregisterHoverLinkSource',
  'workspace.hoverLinkSources',
  'workspace.containerEl',
  'workspace.updateOptions',
  // Deprecated aliases from the pre-refactor Workspace API, kept as thin
  // wrappers over their modern equivalents (iterateAllLeaves, the
  // 'layout-change' event).
  'workspace.iterateLeaves',
  'workspace.onLayoutChange',
  // Split panes are real as of the Split Panes feature: createLeafBySplit /
  // splitActiveLeaf / getLeaf('split') split the active pane into a genuine
  // new pane (see pane-split-bridge), and rootSplit / getLayout() mirror the
  // pane tree (pane-layout.ts). getGroupLeaves reads real linked-view groups.
  // The remaining layout APIs have no object model in Slatebase (no popout
  // windows) — they degrade to a plain tab or an inert stub and log it.
  'workspace.createLeafBySplit',
  'workspace.splitActiveLeaf',
  'workspace.getLayout',
  'workspace.rootSplit',
  'workspace.getGroupLeaves',
  'workspace.openPopoutLeaf',
  'workspace.leftSplit',
  'workspace.rightSplit',
  'workspace.floatingSplit',
  'workspace.getLeafById',
  'workspace.createLeafInParent',
  'workspace.ensureSideLeaf',
  'workspace.leftRibbon',
  'workspace.rightRibbon',
  'workspace.editorSuggest',
  'workspace.requestSaveLayout',
  'workspace.getLastOpenFiles',
  // No CM5 editor instances and no OS-level obsidian:// URI delivery in a web
  // app — these degrade to a no-op/inert stub and log a console message
  // explaining the substitution.
  'workspace.iterateCodeMirrors',
  'workspace.protocolHandlers',
  'workspace.protocolHandler',
  // MetadataCache methods
  'metadataCache.getFileCache',
  'metadataCache.getCache',
  'metadataCache.getFirstLinkpathDest',
  'metadataCache.resolvedLinks',
  'metadataCache.fileToLinktext',
  'metadataCache.getTags',
  'metadataCache.blockCache',
  'metadataCache.unresolvedLinks',
  'metadataCache.getBacklinksForFile',
  'metadataCache.isUserIgnored',
  'metadataCache.on',
  'metadataCache.off',
  'metadataCache.offref',
  'metadataCache.trigger',
  // Plugins
  'plugins.getPlugin',
  'plugins.plugins',
  'plugins.enabledPlugins',
  'plugins.manifests',
  'plugins.getPluginFolder',
  'plugins.enablePlugin',
  'plugins.disablePlugin',
  'plugins.loadManifests',
  'plugins.requestSaveConfig',
  'plugins.enablePluginAndSave',
  'plugins.disablePluginAndSave',
  // FileManager methods
  'fileManager.renameFile',
  'fileManager.processFrontMatter',
  'fileManager.generateMarkdownLink',
  'fileManager.getNewFileParent',
  'fileManager.createNewMarkdownFile',
  'fileManager.createNewFile',
  'fileManager.createNewNote',
  'fileManager.promptForFileDeletion',
  'fileManager.promptForFolderDeletion',
  'fileManager.createNewFolder',
  'fileManager.createAndOpenMarkdownFile',
  'fileManager.trashFile',
  'fileManager.promptForDeletion',
  'fileManager.getAvailablePathForAttachment',
  // Hands over to the File Explorer's inline rename.
  'fileManager.promptForFileRename',
  // Real implementation (VaultShim.copy(), vault-shim.ts) — was missing from
  // this positive list, causing plugins that use it to be misclassified.
  'vault.copy',
  // Lifecycle methods — fully supported by the PluginLoader
  'onload',
  'onunload',
  'Plugin.registerEvent',
  // Bases plugin API (since 1.10.0) — registerBasesView, the Value hierarchy,
  // BasesView/QueryController/BasesEntry are now functional: a plugin-registered
  // Bases view type is actually mounted and fed real query data (see
  // bases-view-registry.ts / bases-query-controller.ts / BasesPluginViewHost.tsx).
  'obsidian.Bases',
]);

/**
 * `obsidian.Bases` and `obsidian.Cli` are synthetic keys (not `app.*` calls —
 * see BASES_USAGE_PATTERN/CLI_USAGE_PATTERN below). `obsidian.Bases` is now in
 * `SUPPORTED_METHODS`: the Bases plugin API (registerBasesView, the Value
 * hierarchy, BasesView/QueryController/BasesEntry) is functionally implemented
 * (bases-view-registry.ts / bases-query-controller.ts / BasesPluginViewHost.tsx),
 * so a plugin that only touches Bases is no longer flagged `partial`.
 * `obsidian.Cli` (the desktop CLI `registerCliHandler`, since 1.12.2) stays a
 * no-op — no CLI exists in a web app — and classifies as `partial` via
 * `classifyMethod()`'s default; its reason text in `analyze()` is keyed off
 * the method name directly, not a separate lookup table.
 */

/**
 * Explicit escape hatch for API surfaces known to bypass the Proxy safety
 * net and genuinely throw instead of degrading gracefully — checked in
 * `classifyMethod()` before the default. Every `app.{vault,workspace,
 * metadataCache,plugins,fileManager}.*` access that isn't in
 * `SUPPORTED_METHODS` is, by construction, caught by that namespace's
 * `wrapWithProxy()` (see shims/*.ts): it warns once and returns a no-op,
 * never throws. So this set is empty unless/until a specific shim regression
 * reintroduces an unprotected gap — it exists so such a case can be flagged
 * as `unsupported` (red) without weakening the default for everything else.
 */
export const UNSUPPORTED_METHODS: ReadonlySet<string> = new Set([]);

/**
 * Lifecycle-critical methods — if any of these are classified as unsupported,
 * the overall level becomes 'unsupported'.
 */
const LIFECYCLE_CRITICAL_METHODS: ReadonlySet<string> = new Set([
  'onload',
  'onunload',
  'Plugin.registerEvent',
  'vault.read',
  'vault.modify',
]);

/** Maximum analysis time in milliseconds (10 seconds). */
const ANALYSIS_TIMEOUT_MS = 10_000;

// ─── Regex Patterns for API Detection ──────────────────────────────────────────

/**
 * Pattern to detect Obsidian API accesses in source code.
 * Matches patterns like:
 * - this.app.vault.read
 * - this.app.workspace.getActiveFile
 * - this.app.metadataCache.getFileCache
 * - this.app.plugins.getPlugin
 * - app.vault.read (variable reference)
 * - .app.vault.read (chained access)
 *
 * Captures the namespace (vault/workspace/metadataCache/plugins) and method name.
 */
const API_ACCESS_PATTERN = /(?:this\.app|\.app|app)\.(vault|workspace|metadataCache|plugins|fileManager)\.(\w+)/g;

/**
 * Pattern to detect lifecycle methods (onload, onunload).
 */
const LIFECYCLE_PATTERN = /(?:async\s+)?onload\s*\(|(?:async\s+)?onunload\s*\(/g;

/**
 * Pattern to detect Plugin.registerEvent usage.
 */
const REGISTER_EVENT_PATTERN = /\.registerEvent\s*\(/g;

/**
 * Detects references to Obsidian's Bases feature (database/formula-query
 * views over vault properties, since 1.10.0) — either registering a custom
 * Bases view type, or importing/extending any of the Bases/Value classes.
 * Not an `app.*` chain, so it can't go through API_ACCESS_PATTERN.
 */
const BASES_USAGE_PATTERN = /\bregisterBasesView\s*\(|\bBases(View|Entry|EntryGroup|QueryResult|ViewConfig|ViewRegistration)\b|\bQueryController\b|\bFormulaContext\b/;

/**
 * Detects references to Obsidian's desktop CLI extension API (since 1.12.2).
 */
const CLI_USAGE_PATTERN = /\bregisterCliHandler\s*\(|\bCliFlag\b|\bCliData\b|\bCliHandler\b/;

// ─── Implementation ────────────────────────────────────────────────────────────

/**
 * Classify a detected API method call.
 *
 * Default for anything not explicitly known is `partial`, not `unsupported`:
 * every namespace this regex can detect (vault/workspace/metadataCache/
 * plugins/fileManager) is Proxy-wrapped (see shims/*.ts `wrapWithProxy()`),
 * so an unrecognized method is architecturally guaranteed to warn once and
 * return a no-op rather than throw — exactly the "deliberately unimplemented,
 * safe, always warns" definition of yellow. `UNSUPPORTED_METHODS` is checked
 * first as an explicit override for the rare case a shim doesn't hold that
 * guarantee.
 */
function classifyMethod(method: string): 'supported' | 'partial' | 'unsupported' {
  if (SUPPORTED_METHODS.has(method)) {
    return 'supported';
  }
  if (UNSUPPORTED_METHODS.has(method)) {
    return 'unsupported';
  }
  return 'partial';
}

/**
 * Detect API accesses in bundle source code using regex pattern matching.
 * Returns deduplicated list of method strings (e.g. "vault.read").
 */
function detectApiCalls(bundleSource: string): Set<string> {
  const detected = new Set<string>();

  // Detect namespace.method patterns
  let match: RegExpExecArray | null;
  API_ACCESS_PATTERN.lastIndex = 0;
  while ((match = API_ACCESS_PATTERN.exec(bundleSource)) !== null) {
    const namespace = match[1];
    const method = match[2];
    if (namespace && method) {
      detected.add(`${namespace}.${method}`);
    }
  }

  // Detect lifecycle methods
  LIFECYCLE_PATTERN.lastIndex = 0;
  if (LIFECYCLE_PATTERN.test(bundleSource)) {
    detected.add('onload');
    detected.add('onunload');
  }

  // Detect registerEvent
  REGISTER_EVENT_PATTERN.lastIndex = 0;
  if (REGISTER_EVENT_PATTERN.test(bundleSource)) {
    detected.add('Plugin.registerEvent');
  }

  // Detect Bases / CLI usage (not app.* chains, see the patterns' own docs)
  if (BASES_USAGE_PATTERN.test(bundleSource)) {
    detected.add('obsidian.Bases');
  }
  if (CLI_USAGE_PATTERN.test(bundleSource)) {
    detected.add('obsidian.Cli');
  }

  return detected;
}

/**
 * Determine if the bundle source appears to be obfuscated.
 * Heuristics:
 * - Very long lines with no meaningful whitespace
 * - High ratio of non-alphanumeric characters
 * - No recognizable Obsidian API patterns despite large file size
 */
function isLikelyObfuscated(bundleSource: string): boolean {
  // Empty bundles → unknown
  if (bundleSource.trim().length === 0) {
    return true;
  }

  // Large file with no detectable API patterns is suspicious
  // but we don't mark it as obfuscated just for being large —
  // only if it has characteristics of obfuscated code
  const lines = bundleSource.split('\n');
  const avgLineLength = bundleSource.length / Math.max(lines.length, 1);

  // Obfuscation heuristic: very few lines (< 5) with very long average (> 5000 chars)
  // and a high ratio of punctuation
  if (lines.length < 5 && avgLineLength > 5000) {
    const alphanumericCount = (bundleSource.match(/[a-zA-Z0-9]/g) ?? []).length;
    const ratio = alphanumericCount / bundleSource.length;
    // Normal code has >60% alphanumeric; heavily obfuscated is often <40%
    if (ratio < 0.4) {
      return true;
    }
  }

  return false;
}

/**
 * Calculate the overall compatibility level from classified API calls.
 *
 * Rules:
 * - `full`: all detected calls are 'supported'
 * - `partial`: at least one 'partial' or 'unsupported', but no lifecycle-critical method is 'unsupported'
 * - `unsupported`: at least one lifecycle-critical method is 'unsupported'
 * - `unknown`: analysis failed (obfuscated code, empty bundle, timeout)
 */
export function calculateLevel(apiCalls: ApiCallClassification[]): 'full' | 'partial' | 'unsupported' {
  if (apiCalls.length === 0) {
    return 'full';
  }

  let hasPartialOrUnsupported = false;
  let hasUnsupportedLifecycleCritical = false;

  for (const call of apiCalls) {
    if (call.classification === 'partial' || call.classification === 'unsupported') {
      hasPartialOrUnsupported = true;
    }
    if (call.classification === 'unsupported' && LIFECYCLE_CRITICAL_METHODS.has(call.method)) {
      hasUnsupportedLifecycleCritical = true;
    }
  }

  if (hasUnsupportedLifecycleCritical) {
    return 'unsupported';
  }
  if (hasPartialOrUnsupported) {
    return 'partial';
  }
  return 'full';
}

/**
 * CompatibilityAnalyzer — Analyzes plugin bundles for Obsidian API compatibility.
 *
 * Performs a multi-layered analysis:
 * 1. Manifest check: `isDesktopOnly: true` → immediately 'unsupported'
 * 2. Node.js module detection: presence of Node.js imports → 'unsupported'
 * 3. Obsidian API pattern matching: classifies API accesses against shim coverage
 *
 * The key insight: plugins that run on Obsidian Mobile (isDesktopOnly: false)
 * are highly likely to be browser-compatible, since Mobile uses a WebView
 * without Node.js access — the same constraint as Slatebase.
 */
export class CompatibilityAnalyzer implements ICompatibilityAnalyzer {
  /**
   * Analyze a plugin bundle source for browser compatibility.
   *
   * @param bundleSource - The raw JavaScript source code of the plugin bundle
   * @param manifest - Optional plugin manifest for isDesktopOnly check
   * @returns CompatibilityReport with level, detected API calls, Node.js modules, and reasons
   */
  analyze(bundleSource: string, manifest?: PluginManifestData): CompatibilityReport {
    const startTime = performance.now();
    const reasons: string[] = [];
    const desktopOnly = manifest?.isDesktopOnly === true;

    // ── Layer 1: Manifest-based gate ────────────────────────────────────────
    if (desktopOnly) {
      reasons.push(
        'Plugin declares "isDesktopOnly": true in manifest.json — ' +
        'uses Node.js or Electron APIs that are not available in a browser environment'
      );
      return {
        level: 'unsupported',
        apiCalls: [],
        lifecycleCritical: [],
        nodeModules: [],
        isDesktopOnly: true,
        reasons,
      };
    }

    // ── Layer 2: Handle empty/obfuscated bundles ────────────────────────────
    if (isLikelyObfuscated(bundleSource)) {
      reasons.push('Bundle appears to be empty or heavily obfuscated — cannot determine compatibility');
      return {
        level: 'unknown',
        apiCalls: [],
        lifecycleCritical: [],
        nodeModules: [],
        isDesktopOnly: false,
        reasons,
      };
    }

    try {
      // ── Layer 3: Node.js module detection ───────────────────────────────────
      const nodeModules = detectNodeModules(bundleSource);

      if (performance.now() - startTime > ANALYSIS_TIMEOUT_MS) {
        reasons.push('Analysis timed out');
        return { level: 'unknown', apiCalls: [], lifecycleCritical: [], nodeModules: [...nodeModules], isDesktopOnly: false, reasons };
      }

      // Modules the require() shim hands a real implementation to (path, buffer)
      // carry no risk and are excluded below — everything else the sandbox's
      // require() only gives a warn-and-no-op stub, since there is no real
      // filesystem/process/Electron access in a browser.
      const riskyNodeModules = [...nodeModules].filter(m => !NODE_MODULES_WITH_REAL_SHIM.has(m)).sort();

      if (nodeModules.size > 0) {
        const moduleList = [...nodeModules].sort().join(', ');
        // If the plugin does NOT declare isDesktopOnly, the Node.js imports may
        // still be optional (try/catch, bundler shims, or dead code) — the
        // manifest declaration remains the strongest signal (if it runs on
        // Obsidian Mobile, it can run here). But a mere reference is enough to
        // warrant a yellow badge below: unlike Obsidian's own API surface, the
        // sandbox can't tell "referenced" from "actually depended on" here.
        reasons.push(
          `Plugin bundle references Node.js modules: ${moduleList} — ` +
          'these may be optional/bundler-generated since the plugin is not marked as desktop-only'
        );
        // Do NOT return 'unsupported' — proceed to API pattern analysis
      }

      // ── Layer 4: Obsidian API pattern matching ──────────────────────────────
      const detectedMethods = detectApiCalls(bundleSource);

      if (performance.now() - startTime > ANALYSIS_TIMEOUT_MS) {
        reasons.push('Analysis timed out');
        return { level: 'unknown', apiCalls: [], lifecycleCritical: [], nodeModules: [], isDesktopOnly: false, reasons };
      }

      // Classify each detected method
      const apiCalls: ApiCallClassification[] = [];
      for (const method of detectedMethods) {
        apiCalls.push({
          method,
          classification: classifyMethod(method),
        });
      }

      // Synthetic markers for risky Node module references (not `app.*` calls,
      // so detectApiCalls() above can't see them) — same precedent as the
      // obsidian.Bases/obsidian.Cli markers. Always 'partial': the sandbox's
      // require() now hands back a safe warn-and-no-op stub (never throws), so
      // this never escalates to 'unsupported' on its own — only isDesktopOnly does.
      for (const moduleName of riskyNodeModules) {
        apiCalls.push({ method: `nodeModule.${moduleName}`, classification: 'partial' });
      }

      if (performance.now() - startTime > ANALYSIS_TIMEOUT_MS) {
        reasons.push('Analysis timed out');
        return { level: 'unknown', apiCalls: [], lifecycleCritical: [], nodeModules: [], isDesktopOnly: false, reasons };
      }

      // Extract lifecycle-critical calls
      const lifecycleCritical = apiCalls.filter(call => LIFECYCLE_CRITICAL_METHODS.has(call.method));

      // Calculate overall compatibility level
      const level = calculateLevel(apiCalls);

      // Build human-readable reasons
      if (level === 'full') {
        if (!desktopOnly) {
          reasons.push('Plugin is mobile-compatible (isDesktopOnly is not set or false) — strong indicator for browser compatibility');
        }
        if (apiCalls.length === 0) {
          reasons.push('No Obsidian API accesses detected — plugin likely uses only standard DOM/Web APIs');
        } else {
          reasons.push('All detected Obsidian API accesses are fully emulated by Slatebase shims');
        }
      } else if (level === 'partial') {
        const unsupportedCalls = apiCalls.filter(c => c.classification === 'unsupported').map(c => c.method);
        const partialCalls = apiCalls.filter(c => c.classification === 'partial' && !c.method.startsWith('nodeModule.')).map(c => c.method);
        if (unsupportedCalls.length > 0) {
          reasons.push(`Unsupported API methods detected: ${unsupportedCalls.join(', ')} — these are likely to break at runtime`);
        }
        if (riskyNodeModules.length > 0) {
          reasons.push(
            `Plugin depends on Node.js modules with no browser equivalent: ${riskyNodeModules.join(', ')} — ` +
            'Slatebase returns a safe no-op and logs a console warning on first use, so the plugin still loads but this functionality won\'t work'
          );
        }
        if (partialCalls.length > 0) {
          reasons.push(`API methods without a real implementation detected: ${partialCalls.join(', ')} — Slatebase returns a safe no-op and logs a console warning on first use, so the plugin still loads but this functionality won't work`);
        }
        if (partialCalls.includes('obsidian.Cli')) {
          reasons.push('Plugin registers a desktop CLI handler — Slatebase is a web app with no CLI, so this handler is unreachable');
        }
        if (!desktopOnly) {
          reasons.push('Plugin is mobile-compatible — core functionality likely works despite unsupported methods');
        }
      }

      return { level, apiCalls, lifecycleCritical, nodeModules: [...nodeModules], isDesktopOnly: false, reasons };
    } catch {
      // Analysis failure → unknown
      return {
        level: 'unknown',
        apiCalls: [],
        lifecycleCritical: [],
        nodeModules: [],
        isDesktopOnly: false,
        reasons: ['Analysis failed due to an unexpected error'],
      };
    }
  }
}
