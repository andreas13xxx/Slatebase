/// <reference types="vitest" />
import { defineConfig, type Plugin } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const CONFIG_DIR = fileURLToPath(new URL('.', import.meta.url))

/**
 * The CodeMirror/Lezer packages the editor and the plugin globals
 * (`plugins/compat/install-globals.ts`) import statically. Only these share a
 * vendor chunk. Language packages (`@codemirror/lang-*`, `legacy-modes`, the
 * other `@lezer/*` grammars) stay out of it: `@codemirror/language-data`
 * loads them with `import()` when a code block needs one, and grouping them
 * here would pull every grammar into the startup download.
 */
const CODEMIRROR_CORE =
  /\/node_modules\/(?:@codemirror\/(?:state|view|language|commands|autocomplete|search|lint|lang-markdown)|@lezer\/(?:common|lr|highlight|markdown))\//

const LUCIDE_ICON_MODULE = /\/node_modules\/lucide-react\/dist\/esm\/icons\/([^/]+\.mjs)$/

/** Moment locales that load lazily; German ships with the app (`utils/momentLocales.ts`). */
const LAZY_MOMENT_LOCALE = /\/node_modules\/moment\/dist\/locale\/(?!de\.js$)[^/]+\.js$/

/**
 * Moment's ES-module build. Every `import 'moment'` — the app's and
 * `shared-contracts`' — resolves to this one file, which is also the file the
 * locale modules (`moment/dist/locale/*.js`) import as `../moment`. One
 * instance, so a loaded locale is visible everywhere; without the alias the
 * bundle carried up to three copies of Moment.
 */
const MOMENT_ESM = [
  path.join(CONFIG_DIR, 'node_modules/moment/dist/moment.js'),
  path.join(CONFIG_DIR, '../node_modules/moment/dist/moment.js'),
].find((candidate) => existsSync(candidate))

let staticLucideIcons: Set<string> | null = null

/**
 * File names (`chevron-down.mjs`) of the Lucide icons Slatebase's own UI
 * imports statically from `lucide-react`.
 *
 * The plugin layer (`plugins/compat/lucide-icons.ts`) can reach every icon
 * through lucide's per-icon `import()` map. All icons the UI does not use go
 * into one lazy chunk, so preloading them for plugins is one request instead
 * of ~2000, and none of them is part of the startup download. The icons the UI
 * does use must stay out of that chunk, or the UI's static import would make
 * the whole chunk load at startup again. A name this scan misses is therefore
 * only a size regression, never a missing icon.
 */
function findStaticLucideIcons(): Set<string> {
  if (staticLucideIcons) return staticLucideIcons
  const barrelPath = [
    path.join(CONFIG_DIR, 'node_modules/lucide-react/dist/esm/lucide-react.mjs'),
    path.join(CONFIG_DIR, '../node_modules/lucide-react/dist/esm/lucide-react.mjs'),
  ].find((candidate) => existsSync(candidate))
  const used = new Set<string>()
  if (!barrelPath) return (staticLucideIcons = used)

  const exportToFile = new Map<string, string>()
  for (const match of readFileSync(barrelPath, 'utf8').matchAll(/export \{([^}]*)\} from '\.\/icons\/([^']+\.mjs)'/g)) {
    for (const spec of (match[1] ?? '').split(',')) {
      const exported = spec.trim().split(/\s+as\s+/).pop()
      if (exported && match[2]) exportToFile.set(exported, match[2])
    }
  }

  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        visit(full)
      } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
        const source = readFileSync(full, 'utf8')
        for (const match of source.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]lucide-react['"]/g)) {
          for (const spec of (match[1] ?? '').split(',')) {
            const trimmed = spec.trim()
            if (!trimmed || trimmed.startsWith('type ')) continue
            const file = exportToFile.get(trimmed.split(/\s+as\s+/)[0] ?? '')
            if (file) used.add(file)
          }
        }
      }
    }
  }
  visit(path.join(CONFIG_DIR, 'src'))
  return (staticLucideIcons = used)
}

/**
 * Hunspell dictionaries served to the spellcheck worker, and the npm packages
 * they come from. German is the default (see `<html lang="de">` and
 * DEFAULT_SPELLCHECK_LANGUAGE); the language is switchable per editor.
 */
const SPELLCHECK_DICTIONARIES = [
  { language: 'de', pkg: 'dictionary-de' },
  { language: 'en', pkg: 'dictionary-en' },
] as const

/**
 * Publishes the Hunspell dictionaries at `/dictionaries/<lang>.{aff,dic}`.
 *
 * They cannot simply be imported: `dictionary-de@3`'s entry point reads its
 * data with `node:fs`, which no bundler can follow into the browser, and its
 * `"exports": "./index.js"` blocks a deep import of the raw `.aff`/`.dic`
 * files. Serving them as static assets is the better shape anyway — the
 * German dictionary alone is 1.1 MB, so keeping it out of the JS bundle means
 * the initial page load never pays for it and the browser caches it on its own.
 *
 * The `license` file of each package ships alongside: both German dictionaries
 * are GPL-2.0-or-3.0 (compatible with Slatebase's AGPL-3.0), and the licence
 * has to travel with the distributed data.
 */
function spellcheckDictionaries(): Plugin {
  function resolveFile(pkg: string, file: string): string {
    const candidates = [
      path.join(CONFIG_DIR, 'node_modules', pkg, file),
      path.join(CONFIG_DIR, '..', 'node_modules', pkg, file),
    ]
    const found = candidates.find((candidate) => existsSync(candidate))
    if (!found) {
      throw new Error(`[spellcheck] ${pkg}/${file} not found — run "npm install" in frontend/`)
    }
    return found
  }

  return {
    name: 'slatebase-spellcheck-dictionaries',

    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url ?? '').split('?')[0] ?? ''
        const match = /^\/dictionaries\/([a-z]{2})\.(aff|dic)$/.exec(pathname)
        const entry = match && SPELLCHECK_DICTIONARIES.find((d) => d.language === match[1])
        if (!match || !entry) {
          next()
          return
        }
        res.setHeader('Content-Type', 'text/plain; charset=utf-8')
        res.end(readFileSync(resolveFile(entry.pkg, `index.${match[2]}`)))
      })
    },

    generateBundle() {
      for (const { language, pkg } of SPELLCHECK_DICTIONARIES) {
        for (const extension of ['aff', 'dic'] as const) {
          this.emitFile({
            type: 'asset',
            fileName: `dictionaries/${language}.${extension}`,
            source: readFileSync(resolveFile(pkg, `index.${extension}`)),
          })
        }
        this.emitFile({
          type: 'asset',
          fileName: `dictionaries/${language}.license.txt`,
          source: readFileSync(resolveFile(pkg, 'license')),
        })
      }
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), spellcheckDictionaries()],
  resolve: {
    alias: MOMENT_ESM
      ? [
          { find: /^moment$/, replacement: MOMENT_ESM },
          // `shared-contracts` imports `moment/locale/de.js`, Moment's CommonJS
          // locale, which requires its own CommonJS copy of Moment. The ES
          // locale registers on the one shared instance instead.
          {
            find: /^moment\/locale\/([\w-]+)(?:\.js)?$/,
            replacement: path.join(path.dirname(MOMENT_ESM), 'locale', '$1.js'),
          },
        ]
      : [],
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
  build: {
    rolldownOptions: {
      output: {
        // The CodeMirror core and the UI's icons change far less often than
        // app code, so they get their own chunks and a release only
        // invalidates the browser's cache for the app code that actually
        // changed (AP8).
        //
        // A chunk is downloaded as soon as any module in it is imported
        // statically, so a group must never mix startup code with code that
        // is only reached through `import()`. That is why the CodeMirror
        // language grammars, highlight.js and the Lucide icons the UI does not
        // use are not grouped with what loads at startup. The icon groups also
        // leave their dependencies alone (`includeDependenciesRecursively:
        // false`): otherwise the lazy group captures lucide's shared runtime
        // and every static icon import pulls the whole lazy chunk back in.
        // Icon modules only call `createLucideIcon()`, so their order of
        // evaluation does not matter.
        codeSplitting: {
          groups: [
            {
              name: 'vendor-codemirror',
              test: (id) => CODEMIRROR_CORE.test(id.replace(/\\/g, '/')),
            },
            {
              name: 'vendor-icons',
              test: (id) => {
                const normalized = id.replace(/\\/g, '/')
                if (!normalized.includes('/node_modules/lucide-react/')) return false
                const icon = LUCIDE_ICON_MODULE.exec(normalized)
                return !icon?.[1] || findStaticLucideIcons().has(icon[1])
              },
              includeDependenciesRecursively: false,
            },
            {
              name: 'lucide-icons',
              test: (id) => LUCIDE_ICON_MODULE.test(id.replace(/\\/g, '/')),
              includeDependenciesRecursively: false,
            },
            {
              name: 'moment-locales',
              test: (id) => LAZY_MOMENT_LOCALE.test(id.replace(/\\/g, '/')),
              includeDependenciesRecursively: false,
            },
          ],
        },
      },
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
    // Replaces Vitest's default excludes, so dist/ has to be listed explicitly —
    // Vitest 4 no longer excludes it on its own, and a local build would
    // otherwise leave artifacts for the next run to collect.
    exclude: ['e2e/**', 'node_modules/**', 'dist/**'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      // Otherwise a handful of failing tests (unrelated to coverage) blocks
      // the report entirely, hiding coverage for everything else too.
      reportOnFailure: true,
      // Explicit include, not just exclude — otherwise v8's "all files" scan
      // also sweeps in non-app TS files like scripts/take-screenshots.ts.
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/**/*.test.ts',
        'src/**/*.test.tsx',
        'src/test-setup.ts',
        'src/main.tsx',
      ],
      // Ratcheted up 2026-08-21 after bringing every directory to ≥20% line
      // coverage (was 36/31/34/38). Small safety margin below the measured
      // numbers (48.25/40.54/45.44/49.96) — the point is to catch
      // regressions, not to gate on an aspirational target we're not at yet.
      thresholds: {
        statements: 46,
        branches: 38,
        functions: 43,
        lines: 48,
      },
    },
  },
})
