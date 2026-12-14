import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, waitFor } from '@testing-library/react'
import React from 'react'
import { ViewMode, resolveWikilinkTarget } from './ViewMode'
import { AppContext } from '../state'
import type { AppContextValue } from '../state'
import { FeatureContext, type FeatureContextValue } from '../state/featureContext'
import { initialFeatureState } from '../state/featureState'
import type { DirectoryTree, AppState } from '../types'
import type { IApiClient } from '../api'
import { registerExtension, resetEmbedRegistry } from '../plugins/compat/embed-registry'
import { onFollowedDeepLink, onFollowedProtocolAction } from '../deep-link/obsidianLinkBridge'
import { _reset as resetAppConfig, initialize as initializeAppConfig, setActiveVault } from '../state/vaultAppConfigStore'

describe('ViewMode', () => {
  const defaultProps = {
    content: '',
    vaultId: 'test-vault',
    directoryTree: null,
  }

  /** Creates a mock API client that returns the given content for fetchFileContent. */
  function createMockApiClient(fileContent = '# Embedded\n\nSome content'): IApiClient {
    return {
      fetchFileContent: vi.fn().mockResolvedValue({ content: fileContent, isBinary: false }),
      fetchVaults: vi.fn(),
      fetchAllVaults: vi.fn(),
      fetchVaultTree: vi.fn(),
      createVault: vi.fn(),
      deleteVault: vi.fn(),
      saveFile: vi.fn(),
      importFile: vi.fn(),
      importFolder: vi.fn(),
      deleteContent: vi.fn(),
      renameContent: vi.fn(),
      moveContent: vi.fn(),
      getToken: vi.fn().mockReturnValue(null),
      setToken: vi.fn(),
      getCsrfToken: vi.fn().mockReturnValue(null),
      setCsrfToken: vi.fn(),
      setOnSessionExpired: vi.fn(),
    } as unknown as IApiClient
  }

  /** Wraps a component with AppContext providing a mock apiClient. */
  function renderWithContext(ui: React.ReactElement, apiClient?: IApiClient) {
    const mockContext: AppContextValue = {
      state: { vaults: [], directoryTree: null, loading: false, error: null } as unknown as AppState,
      dispatch: vi.fn(),
      apiClient: apiClient ?? createMockApiClient(),
    }
    return render(
      <AppContext.Provider value={mockContext}>
        {ui}
      </AppContext.Provider>
    )
  }

  describe('base file embed with a view name', () => {
    const tree: DirectoryTree = {
      name: 'root', type: 'directory', path: '',
      children: [{ name: 'Tasks.base', type: 'file', path: 'Tasks.base' }],
    }
    const twoViews = 'views:\n  - type: table\n    name: Alle\n  - type: cards\n    name: Board\n'

    function renderEmbed(content: string) {
      const apiClient = {
        ...createMockApiClient(twoViews),
        queryBase: vi.fn().mockResolvedValue({ rows: [], total: 0 }),
      } as unknown as IApiClient
      return renderWithContext(<ViewMode {...defaultProps} directoryTree={tree} content={content} />, apiClient)
    }

    it('shows the view named after # in the header', async () => {
      const { findByText } = renderEmbed('![[Tasks.base#Board]]')

      expect(await findByText('Tasks.base › Board')).toBeTruthy()
    })

    it('reports an unknown view name', async () => {
      const { findByText } = renderEmbed('![[Tasks.base#Fehlt]]')

      expect(await findByText('Ansicht nicht gefunden: Fehlt')).toBeTruthy()
    })

    it('looks up the note it is rendered for as the host of this.*', async () => {
      const thisBase = 'filters: file.hasLink(this.file)\nviews:\n  - type: table\n    name: Alle\n'
      const queryBase = vi.fn().mockResolvedValue({ rows: [], total: 0 })
      const apiClient = { ...createMockApiClient(thisBase), queryBase } as unknown as IApiClient
      renderWithContext(
        <ViewMode {...defaultProps} directoryTree={tree} sourcePath="Projekte/Plan.md" content="![[Tasks.base]]" />,
        apiClient,
      )

      await waitFor(() => expect(queryBase).toHaveBeenCalledWith('test-vault', expect.objectContaining({ filters: { path: 'Projekte/Plan.md' } })))
    })

    it('uses the embedded note, not the embedding one, as host for a base inside an embedded note', async () => {
      const thisBase = 'filters: file.hasLink(this.file)\nviews:\n  - type: table\n    name: Alle\n'
      const nestedTree: DirectoryTree = {
        name: 'root', type: 'directory', path: '',
        children: [
          { name: 'Tasks.base', type: 'file', path: 'Tasks.base' },
          { name: 'Note B.md', type: 'file', path: 'Note B.md' },
        ],
      }
      const queryBase = vi.fn().mockResolvedValue({ rows: [], total: 0 })
      const apiClient = {
        ...createMockApiClient(),
        fetchFileContent: vi.fn().mockImplementation((_vault: string, path: string) =>
          Promise.resolve({ content: path === 'Note B.md' ? '![[Tasks.base]]' : thisBase, isBinary: false })),
        queryBase,
      } as unknown as IApiClient
      renderWithContext(
        <ViewMode {...defaultProps} directoryTree={nestedTree} sourcePath="Note A.md" content="![[Note B]]" />,
        apiClient,
      )

      await waitFor(() => expect(queryBase).toHaveBeenCalledWith('test-vault', expect.objectContaining({ filters: { path: 'Note B.md' } })))
      expect(queryBase).not.toHaveBeenCalledWith('test-vault', expect.objectContaining({ filters: { path: 'Note A.md' } }))
    })

    it('makes no host lookup without a sourcePath', async () => {
      const thisBase = 'filters: file.hasLink(this.file)\nviews:\n  - type: table\n    name: Alle\n'
      const queryBase = vi.fn().mockResolvedValue({ rows: [], total: 0 })
      const apiClient = { ...createMockApiClient(thisBase), queryBase } as unknown as IApiClient
      renderWithContext(<ViewMode {...defaultProps} directoryTree={tree} content="![[Tasks.base]]" />, apiClient)

      await waitFor(() => expect(queryBase).toHaveBeenCalledTimes(1))
    })

    it('shows the first view without a name', async () => {
      const { findByText } = renderEmbed('![[Tasks.base]]')

      expect(await findByText('Tasks.base')).toBeTruthy()
    })
  })

  describe('inline base code block', () => {
    const baseBlock = '```base\nviews:\n  - type: table\n    name: Table\n```'

    /** Renders with a feature context in which `bases` is on or off. */
    function renderWithBases(enabled: boolean, content: string) {
      const apiClient = { ...createMockApiClient(), queryBase: vi.fn().mockResolvedValue({ rows: [], total: 0 }) } as unknown as IApiClient
      const features: FeatureContextValue = { state: initialFeatureState, dispatch: vi.fn(), isEnabled: (name) => enabled && name === 'bases' }
      return renderWithContext(
        <FeatureContext.Provider value={features}><ViewMode {...defaultProps} content={content} /></FeatureContext.Provider>,
        apiClient,
      )
    }

    it('renders a ```base block as an embedded Base instead of code', () => {
      const { container } = renderWithBases(true, baseBlock)

      expect(container.querySelector('.bases-embed')).not.toBeNull()
      expect(container.querySelector('pre.view-mode-code')).toBeNull()
    })

    it('matches the language case-insensitively', () => {
      const { container } = renderWithBases(true, baseBlock.replace('```base', '```BASE'))

      expect(container.querySelector('.bases-embed')).not.toBeNull()
    })

    it('keeps the YAML visible as code while the bases feature is off', () => {
      const { container } = renderWithBases(false, baseBlock)

      expect(container.querySelector('.bases-embed')).toBeNull()
      expect(container.querySelector('pre.view-mode-code')?.textContent).toContain('type: table')
    })

    it('keeps it as code without any feature context', () => {
      const { container } = render(<ViewMode {...defaultProps} content={baseBlock} />)

      expect(container.querySelector('.bases-embed')).toBeNull()
    })

    it('keeps it as plain code on a public share, which cannot query a Base', () => {
      const { container } = render(<ViewMode {...defaultProps} vaultId="public-share:abc" content={baseBlock} />)

      expect(container.querySelector('.bases-embed')).toBeNull()
      expect(container.querySelector('pre.view-mode-code')).not.toBeNull()
    })
  })

  it('renders an article element with aria-label', () => {
    const { container } = render(<ViewMode {...defaultProps} content="Hello" />)
    const article = container.querySelector('article')
    expect(article).not.toBeNull()
    expect(article?.getAttribute('aria-label')).toBe('Markdown-Ansicht')
  })

  describe('Headings as collapsible sections (Req 5.2)', () => {
    it('renders H1 as details/summary with open attribute', () => {
      const { container } = render(<ViewMode {...defaultProps} content={"# Title\n\nSome content"} />)
      const details = container.querySelector('details')
      expect(details).not.toBeNull()
      expect(details?.hasAttribute('open')).toBe(true)
      const summary = details?.querySelector('summary')
      expect(summary).not.toBeNull()
      const h1 = summary?.querySelector('h1')
      expect(h1?.textContent).toBe('Title')
    })

    it('renders H2 inside H1 section as nested details', () => {
      const { container } = render(
        <ViewMode {...defaultProps} content={"# Title\n\n## Subtitle\n\nContent"} />
      )
      const allDetails = container.querySelectorAll('details')
      expect(allDetails.length).toBe(2)
      // The H2 should be nested inside the H1 section
      const h1Details = allDetails[0]
      const h2Details = h1Details?.querySelector('details')
      expect(h2Details).not.toBeNull()
      expect(h2Details?.querySelector('h2')?.textContent).toBe('Subtitle')
    })

    it('renders same-level headings as sibling sections', () => {
      const { container } = render(
        <ViewMode {...defaultProps} content={"## First\n\nContent 1\n\n## Second\n\nContent 2"} />
      )
      const article = container.querySelector('article')
      const topDetails = article?.querySelectorAll(':scope > details')
      expect(topDetails?.length).toBe(2)
    })
  })

  describe('Text formatting (Req 5.3)', () => {
    it('renders bold text as <strong>', () => {
      const { container } = render(<ViewMode {...defaultProps} content="**bold text**" />)
      const strong = container.querySelector('strong')
      expect(strong?.textContent).toBe('bold text')
    })

    it('renders italic text as <em>', () => {
      const { container } = render(<ViewMode {...defaultProps} content="*italic text*" />)
      const em = container.querySelector('em')
      expect(em?.textContent).toBe('italic text')
    })

    it('renders strikethrough as <del>', () => {
      const { container } = render(<ViewMode {...defaultProps} content="~~deleted~~" />)
      const del = container.querySelector('del')
      expect(del?.textContent).toBe('deleted')
    })

    it('renders inline code as <code>', () => {
      const { container } = render(<ViewMode {...defaultProps} content="`inline code`" />)
      const code = container.querySelector('code.view-mode-inline-code')
      expect(code?.textContent).toBe('inline code')
    })
  })

  describe('Lists (Req 5.4)', () => {
    it('renders unordered list', () => {
      const { container } = render(<ViewMode {...defaultProps} content={"- Item 1\n- Item 2\n- Item 3"} />)
      const ul = container.querySelector('ul')
      expect(ul).not.toBeNull()
      const items = ul?.querySelectorAll('li')
      expect(items?.length).toBe(3)
    })

    it('renders ordered list', () => {
      const { container } = render(<ViewMode {...defaultProps} content={"1. First\n2. Second\n3. Third"} />)
      const ol = container.querySelector('ol')
      expect(ol).not.toBeNull()
      const items = ol?.querySelectorAll('li')
      expect(items?.length).toBe(3)
    })

    it('renders task list with non-interactive checkboxes', () => {
      const { container } = render(
        <ViewMode {...defaultProps} content={"- [x] Done\n- [ ] Not done"} />
      )
      const checkboxes = container.querySelectorAll('input[type="checkbox"]')
      expect(checkboxes.length).toBe(2)
      expect((checkboxes[0] as HTMLInputElement).checked).toBe(true)
      expect((checkboxes[0] as HTMLInputElement).disabled).toBe(true)
      expect((checkboxes[1] as HTMLInputElement).checked).toBe(false)
      expect((checkboxes[1] as HTMLInputElement).disabled).toBe(true)
    })
  })

  describe('Code blocks (Req 5.5)', () => {
    it('renders code block with syntax highlighting for known language', async () => {
      const { container } = render(
        <ViewMode {...defaultProps} content={'```javascript\nconst x = 1;\n```'} />
      )
      // highlight.js loads on the first code block, so the block turns highlighted a moment later
      await waitFor(() => expect(container.querySelector('code.hljs.language-javascript')).not.toBeNull())
      const code = container.querySelector('code.hljs.language-javascript')
      // Should have highlighted HTML (spans with hljs classes)
      expect(code?.innerHTML).toContain('hljs-')
    })

    it('renders code block as plain monospace for unknown language', () => {
      const { container } = render(
        <ViewMode {...defaultProps} content={'```unknownlang123\nsome code\n```'} />
      )
      const pre = container.querySelector('pre.view-mode-code')
      expect(pre).not.toBeNull()
      const code = pre?.querySelector('code')
      expect(code?.textContent).toBe('some code')
      // Should NOT have hljs class
      expect(code?.classList.contains('hljs')).toBe(false)
    })

    it('renders code block without language as plain monospace', () => {
      const { container } = render(
        <ViewMode {...defaultProps} content={'```\nplain code\n```'} />
      )
      const code = container.querySelector('pre.view-mode-code code')
      expect(code?.textContent).toBe('plain code')
    })
  })

  describe('Tables (Req 5.6)', () => {
    it('renders GFM table with thead and tbody', () => {
      const markdown = '| Header 1 | Header 2 |\n| --- | --- |\n| Cell 1 | Cell 2 |'
      const { container } = render(<ViewMode {...defaultProps} content={markdown} />)
      const table = container.querySelector('table')
      expect(table).not.toBeNull()
      const thead = table?.querySelector('thead')
      expect(thead).not.toBeNull()
      const ths = thead?.querySelectorAll('th')
      expect(ths?.length).toBe(2)
      expect(ths?.[0]?.textContent).toBe('Header 1')
      const tbody = table?.querySelector('tbody')
      expect(tbody).not.toBeNull()
      const tds = tbody?.querySelectorAll('td')
      expect(tds?.length).toBe(2)
      expect(tds?.[0]?.textContent).toBe('Cell 1')
    })

    it('keeps a backslash-escaped pipe verbatim inside an inline code span (matches Obsidian, not raw GFM)', () => {
      const markdown =
        '| Syntax | Anzeige |\n' +
        '|--------|---------|\n' +
        '| `[[Start hier\\|Startseite]]` | Startseite |\n'
      const { container } = render(<ViewMode {...defaultProps} content={markdown} />)
      const code = container.querySelector('table code')
      expect(code).not.toBeNull()
      expect(code?.textContent).toBe('[[Start hier\\|Startseite]]')
    })

    it('still unescapes a backslash-escaped pipe in plain (non-code) table cell text', () => {
      const markdown = '| A | B |\n|---|---|\n| x\\|y | z |\n'
      const { container } = render(<ViewMode {...defaultProps} content={markdown} />)
      const tds = container.querySelectorAll('table tbody td')
      expect(tds.length).toBe(2)
      expect(tds[0]?.textContent).toBe('x|y')
    })
  })

  describe('Blockquotes and horizontal rules (Req 5.6)', () => {
    it('renders blockquote', () => {
      const { container } = render(<ViewMode {...defaultProps} content={"> This is a quote"} />)
      const blockquote = container.querySelector('blockquote')
      expect(blockquote).not.toBeNull()
      expect(blockquote?.textContent).toContain('This is a quote')
    })

    it('renders horizontal rule', () => {
      const { container } = render(<ViewMode {...defaultProps} content={"Above\n\n---\n\nBelow"} />)
      const hr = container.querySelector('hr')
      expect(hr).not.toBeNull()
    })
  })

  describe('Footnotes', () => {
    it('renders the marker as a numbered link into the footnote list below the note', () => {
      const { container } = render(
        <ViewMode {...defaultProps} content={'Behauptung[^1].\n\n[^1]: Die Begruendung.\n'} />
      )

      const marker = container.querySelector('sup.view-mode-footnote-ref')
      expect(marker?.getAttribute('id')).toBe('fnref-1')
      expect(marker?.textContent).toBe('1')
      expect(marker?.querySelector('a')?.getAttribute('href')).toBe('#fn-1')

      const entry = container.querySelector('.view-mode-footnotes li')
      expect(entry?.getAttribute('id')).toBe('fn-1')
      expect(entry?.textContent).toContain('Die Begruendung.')
    })

    it('numbers markers by reference order and links each back to its own entry', () => {
      const { container } = render(
        <ViewMode {...defaultProps} content={'Erst[^zwei] dann[^eins].\n\n[^eins]: Eins\n[^zwei]: Zwei\n'} />
      )

      const markers = [...container.querySelectorAll('sup.view-mode-footnote-ref')]
      expect(markers.map((m) => m.textContent)).toEqual(['1', '2'])
      expect(markers.map((m) => m.querySelector('a')?.getAttribute('href'))).toEqual(['#fn-zwei', '#fn-eins'])

      const entries = [...container.querySelectorAll('.view-mode-footnotes li')]
      expect(entries.map((li) => li.getAttribute('id'))).toEqual(['fn-zwei', 'fn-eins'])
    })

    it('gives a referenced footnote a back-link to its marker', () => {
      const { container } = render(
        <ViewMode {...defaultProps} content={'Text[^q].\n\n[^q]: Quelle\n'} />
      )

      expect(container.querySelector('.view-mode-footnote-backref')?.getAttribute('href')).toBe('#fnref-q')
    })

    it('still shows a definition nothing references, without a back-link', () => {
      const { container } = render(
        <ViewMode {...defaultProps} content={'Kein Verweis mehr im Text.\n\n[^weg]: Der Text der Fussnote.\n'} />
      )

      const entry = container.querySelector('.view-mode-footnotes li')
      expect(entry?.textContent).toContain('Der Text der Fussnote.')
      expect(entry?.querySelector('.view-mode-footnote-backref')).toBeNull()
    })

    it('renders no footnote list for a note without footnotes', () => {
      const { container } = render(<ViewMode {...defaultProps} content={'Nur Text.'} />)

      expect(container.querySelector('.view-mode-footnotes')).toBeNull()
    })

    it('scrolls to the footnote entry when the marker is clicked', () => {
      const scrollIntoView = vi.fn()
      Element.prototype.scrollIntoView = scrollIntoView

      const { container } = render(
        <ViewMode {...defaultProps} content={'Text[^1].\n\n[^1]: Begruendung\n'} />
      )
      container.querySelector('sup.view-mode-footnote-ref a')
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))

      expect(scrollIntoView).toHaveBeenCalled()
    })
  })

  describe('Links', () => {
    it('renders external links with target="_blank" and rel="noopener noreferrer"', () => {
      const { container } = render(
        <ViewMode {...defaultProps} content={"[Google](https://google.com)"} />
      )
      const link = container.querySelector('a')
      expect(link?.getAttribute('href')).toBe('https://google.com')
      expect(link?.getAttribute('target')).toBe('_blank')
      expect(link?.getAttribute('rel')).toBe('noopener noreferrer')
      expect(link?.textContent).toBe('Google')
    })

    it('keeps an obsidian:// link in the app instead of letting the browser follow it', () => {
      const deepLink = vi.fn()
      const action = vi.fn()
      const offDeep = onFollowedDeepLink(deepLink)
      const offAction = onFollowedProtocolAction(action)
      const { container } = render(
        <ViewMode {...defaultProps} content={"[Open](obsidian://open?vault=V&file=a) [Graph](obsidian://adv-uri?vault=V&commandid=graph%3Aopen)"} />
      )
      const links = container.querySelectorAll('a.view-mode-link--obsidian')
      expect(links).toHaveLength(2)
      const first = new MouseEvent('click', { bubbles: true, cancelable: true })
      links[0]?.dispatchEvent(first)
      expect(first.defaultPrevented).toBe(true)
      expect(deepLink).toHaveBeenCalledWith({ vault: 'V', path: 'a.md', anchor: null })
      links[1]?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      expect(action).toHaveBeenCalledWith({ action: 'adv-uri', params: { vault: 'V', commandid: 'graph:open' } })
      offDeep()
      offAction()
    })

    it('renders internal links that call onInternalLinkClick', () => {
      const onClick = vi.fn()
      const { container } = render(
        <ViewMode {...defaultProps} content={"[Note](./other.md)"} onInternalLinkClick={onClick} />
      )
      const link = container.querySelector('a.view-mode-link--internal')
      expect(link).not.toBeNull()
      link?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      expect(onClick).toHaveBeenCalledWith('other.md')
    })

    it('resolves ./ and <> links against the folder of the note (sourcePath)', () => {
      const onClick = vi.fn()
      const { container } = render(
        <ViewMode {...defaultProps} sourcePath="docs/Index.md" content={"[N](<./01 Nested objects.md>)"} onInternalLinkClick={onClick} />
      )
      container.querySelector('a.view-mode-link--internal')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      expect(onClick).toHaveBeenCalledWith('docs/01 Nested objects.md')
    })

    it('does not open a note for a pure #anchor link', () => {
      const onClick = vi.fn()
      const { container } = render(
        <ViewMode {...defaultProps} content={"[Top](#section)"} onInternalLinkClick={onClick} />
      )
      container.querySelector('a.view-mode-link--internal')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      expect(onClick).not.toHaveBeenCalled()
    })
  })

  describe('Error handling (Req 5.7)', () => {
    it('renders empty content without crashing', () => {
      const { container } = render(<ViewMode {...defaultProps} content="" />)
      const article = container.querySelector('article')
      expect(article).not.toBeNull()
    })

    it('renders content with mixed valid and complex markdown without crashing', () => {
      const complexMarkdown = `# Title

**Bold** and *italic* and ~~strike~~

- List item
  - Nested

\`\`\`python
def hello():
    print("world")
\`\`\`

| A | B |
|---|---|
| 1 | 2 |

> Quote

---

[Link](https://example.com)
`
      const { container } = render(<ViewMode {...defaultProps} content={complexMarkdown} />)
      const article = container.querySelector('article')
      expect(article).not.toBeNull()
      // Should have rendered various elements
      expect(container.querySelector('strong')).not.toBeNull()
      expect(container.querySelector('em')).not.toBeNull()
      expect(container.querySelector('del')).not.toBeNull()
      expect(container.querySelector('ul')).not.toBeNull()
      expect(container.querySelector('table')).not.toBeNull()
      expect(container.querySelector('blockquote')).not.toBeNull()
      expect(container.querySelector('hr')).not.toBeNull()
    })
  })

  describe('Wikilinks (Req 6.1, 6.6)', () => {
    const treeWithFiles: DirectoryTree = {
      name: 'root',
      type: 'directory',
      path: '',
      children: [
        { name: 'Notes.md', type: 'file', path: 'Notes.md' },
        { name: 'README.md', type: 'file', path: 'README.md' },
        {
          name: 'subfolder',
          type: 'directory',
          path: 'subfolder',
          children: [
            { name: 'Deep Note.md', type: 'file', path: 'subfolder/Deep Note.md' },
          ],
        },
      ],
    }

    it('renders [[target]] wikilink as internal link', () => {
      const onClick = vi.fn()
      const { container } = render(
        <ViewMode content="See [[Notes]]" vaultId="v1" directoryTree={treeWithFiles} onInternalLinkClick={onClick} />
      )
      const link = container.querySelector('a.view-mode-link--internal')
      expect(link).not.toBeNull()
      expect(link?.textContent).toBe('Notes')
      link?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      expect(onClick).toHaveBeenCalledWith('Notes.md')
    })

    it('renders [[target|display]] wikilink with display text', () => {
      const onClick = vi.fn()
      const { container } = render(
        <ViewMode content="See [[Notes|My Notes]]" vaultId="v1" directoryTree={treeWithFiles} onInternalLinkClick={onClick} />
      )
      const link = container.querySelector('a.view-mode-link--internal')
      expect(link).not.toBeNull()
      expect(link?.textContent).toBe('My Notes')
    })

    it('renders broken wikilink with distinct styling when target not in tree', () => {
      const { container } = render(
        <ViewMode content="See [[NonExistent]]" vaultId="v1" directoryTree={treeWithFiles} />
      )
      const link = container.querySelector('a.view-mode-link--broken')
      expect(link).not.toBeNull()
      expect(link?.textContent).toBe('NonExistent')
    })

    it('resolves wikilinks case-insensitively', () => {
      const onClick = vi.fn()
      const { container } = render(
        <ViewMode content="See [[notes]]" vaultId="v1" directoryTree={treeWithFiles} onInternalLinkClick={onClick} />
      )
      const link = container.querySelector('a.view-mode-link--internal')
      expect(link).not.toBeNull()
      expect(link?.classList.contains('view-mode-link--broken')).toBe(false)
      link?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      expect(onClick).toHaveBeenCalledWith('Notes.md')
    })

    it('calls onInternalLinkClick with fallback path for broken wikilinks', () => {
      const onClick = vi.fn()
      const { container } = render(
        <ViewMode content="See [[NewPage]]" vaultId="v1" directoryTree={treeWithFiles} onInternalLinkClick={onClick} />
      )
      const link = container.querySelector('a.view-mode-link--broken')
      expect(link).not.toBeNull()
      link?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      expect(onClick).toHaveBeenCalledWith('NewPage.md')
    })
  })

  describe('Broken standard Markdown links (Req 6.6)', () => {
    const treeWithFiles: DirectoryTree = {
      name: 'root',
      type: 'directory',
      path: '',
      children: [
        { name: 'existing.md', type: 'file', path: 'existing.md' },
      ],
    }

    it('renders internal link to existing file without broken styling', () => {
      const { container } = render(
        <ViewMode content="[Link](existing.md)" vaultId="v1" directoryTree={treeWithFiles} />
      )
      const link = container.querySelector('a.view-mode-link--internal')
      expect(link).not.toBeNull()
      expect(link?.classList.contains('view-mode-link--broken')).toBe(false)
    })

    it('renders internal link to non-existing file with broken styling', () => {
      const { container } = render(
        <ViewMode content="[Link](missing.md)" vaultId="v1" directoryTree={treeWithFiles} />
      )
      const link = container.querySelector('a.view-mode-link--broken')
      expect(link).not.toBeNull()
      expect(link?.textContent).toBe('Link')
    })
  })

  describe('Embed rendering (Req 5.1, 5.2, 5.3, 5.4, 5.5, 5.7)', () => {
    const treeWithFiles: DirectoryTree = {
      name: 'root',
      type: 'directory',
      path: '',
      children: [
        { name: 'photo.png', type: 'file', path: 'photo.png' },
        { name: 'diagram.svg', type: 'file', path: 'diagram.svg' },
        { name: 'Notes.md', type: 'file', path: 'Notes.md' },
        {
          name: 'subfolder',
          type: 'directory',
          path: 'subfolder',
          children: [
            { name: 'deep-image.jpg', type: 'file', path: 'subfolder/deep-image.jpg' },
            { name: 'Other.md', type: 'file', path: 'subfolder/Other.md' },
          ],
        },
      ],
    }

    it('renders image embed as <img> when file exists (Req 5.1)', () => {
      const { container } = render(
        <ViewMode content="![[photo.png]]" vaultId="v1" directoryTree={treeWithFiles} />
      )
      const img = container.querySelector('img.view-mode-embed--image')
      expect(img).not.toBeNull()
      expect(img?.getAttribute('src')).toContain('/api/v1/vaults/v1/files?path=')
      expect(img?.getAttribute('src')).toContain('photo.png')
      expect(img?.getAttribute('alt')).toBe('photo.png')
    })

    it('renders image embed without a token in the URL — the session cookie authenticates automatically', () => {
      const { container } = render(
        <ViewMode content="![[photo.png]]" vaultId="v1" directoryTree={treeWithFiles} />
      )
      const img = container.querySelector('img.view-mode-embed--image')
      expect(img).not.toBeNull()
      expect(img?.getAttribute('src')).not.toContain('token=')
    })

    it('renders missing image placeholder when file not found (Req 5.2)', () => {
      const { container } = render(
        <ViewMode content="![[nonexistent.png]]" vaultId="v1" directoryTree={treeWithFiles} />
      )
      const placeholder = container.querySelector('.view-mode-embed--missing')
      expect(placeholder).not.toBeNull()
      expect(placeholder?.textContent).toBe('Bild nicht gefunden: nonexistent.png')
    })

    it('renders note embed as styled container when file exists (Req 5.3)', async () => {
      const mockApi = createMockApiClient('# Embedded Note\n\nContent here')
      const { container } = renderWithContext(
        <ViewMode content="![[Notes]]" vaultId="v1" directoryTree={treeWithFiles} />,
        mockApi
      )
      await waitFor(() => {
        const embed = container.querySelector('.view-mode-embed--note')
        expect(embed).not.toBeNull()
        const title = embed?.querySelector('.view-mode-embed-title')
        expect(title?.textContent).toBe('Notes')
      })
    })

    it('renders note embed with heading section info (Req 5.4)', async () => {
      const mockApi = createMockApiClient('# Intro\n\nBefore\n\n## Introduction\n\nTarget content\n\n## Other\n\nAfter')
      const { container } = renderWithContext(
        <ViewMode content="![[Notes#Introduction]]" vaultId="v1" directoryTree={treeWithFiles} />,
        mockApi
      )
      await waitFor(() => {
        const embed = container.querySelector('.view-mode-embed--note')
        expect(embed).not.toBeNull()
        // The embedded content should contain the heading section
        const article = embed?.querySelector('.view-mode')
        expect(article).not.toBeNull()
      })
    })

    it('renders missing note placeholder when file not found (Req 5.5)', () => {
      const { container } = render(
        <ViewMode content="![[NonExistent]]" vaultId="v1" directoryTree={treeWithFiles} />
      )
      const placeholder = container.querySelector('.view-mode-embed--missing')
      expect(placeholder).not.toBeNull()
      expect(placeholder?.textContent).toBe('Notiz nicht gefunden: NonExistent')
    })

    it('shows loading indicator for note embeds (Req 5.6)', () => {
      // With a slow API client, NoteEmbed shows loading state initially
      const slowApi = createMockApiClient()
      ;(slowApi.fetchFileContent as ReturnType<typeof vi.fn>).mockReturnValue(new Promise(() => {})) // never resolves
      const { container } = renderWithContext(
        <ViewMode content="![[Notes]]" vaultId="v1" directoryTree={treeWithFiles} />,
        slowApi
      )
      const loading = container.querySelector('.view-mode-embed-loading')
      expect(loading).not.toBeNull()
      expect(loading?.textContent).toBe('Laden…')
    })

    it('resolves image embeds in subdirectories', () => {
      const { container } = render(
        <ViewMode content="![[deep-image.jpg]]" vaultId="v1" directoryTree={treeWithFiles} />
      )
      const img = container.querySelector('img.view-mode-embed--image')
      expect(img).not.toBeNull()
      expect(img?.getAttribute('src')).toContain('subfolder%2Fdeep-image.jpg')
    })

    describe('app.embedRegistry integration', () => {
      const treeWithExcalidrawFile: DirectoryTree = {
        name: 'root',
        type: 'directory',
        path: '',
        children: [
          { name: 'Drawing.excalidraw.md', type: 'file', path: 'Drawing.excalidraw.md' },
        ],
      }

      afterEach(() => {
        resetEmbedRegistry()
      })

      it('delegates to a plugin-registered embed creator instead of the built-in note pipeline', () => {
        // Regression coverage: a plugin (e.g. Excalidraw-shaped) whose files
        // are saved as "name.excalidraw.md" but whose wikilink omits the
        // trailing .md — the resolved file's real extension is "md", but the
        // apparent one in the link text is "excalidraw", which is what a
        // plugin registers under.
        let receivedFile: unknown = null
        registerExtension('excalidraw', (_context, file) => {
          receivedFile = file
          return {
            load(): void {},
            unload(): void {},
            loadFile(): void {},
          }
        })

        const { container } = render(
          <ViewMode content="![[Drawing.excalidraw]]" vaultId="v1" directoryTree={treeWithExcalidrawFile} />
        )

        expect(container.querySelector('.view-mode-embed--plugin')).not.toBeNull()
        expect(container.querySelector('.view-mode-embed--note')).toBeNull()
        expect(receivedFile).toMatchObject({ path: 'Drawing.excalidraw.md', extension: 'md' })
      })

      it('unloads the plugin embed component on unmount', () => {
        let unloaded = false
        registerExtension('excalidraw', () => ({
          load(): void {},
          unload(): void { unloaded = true },
          loadFile(): void {},
        }))

        const { unmount } = render(
          <ViewMode content="![[Drawing.excalidraw]]" vaultId="v1" directoryTree={treeWithExcalidrawFile} />
        )
        unmount()
        expect(unloaded).toBe(true)
      })

      it('falls back to the built-in note pipeline when no creator is registered for the extension', () => {
        const { container } = render(
          <ViewMode content="![[Drawing.excalidraw]]" vaultId="v1" directoryTree={treeWithExcalidrawFile} />
        )
        expect(container.querySelector('.view-mode-embed--plugin')).toBeNull()
      })
    })
  })

  describe('Inline and block raw HTML', () => {
    it('renders an allowlisted inline tag pair as a real element', () => {
      const { container } = render(
        <ViewMode {...defaultProps} content={'<font color="#ff0000">Testtest</font>'} />
      )
      const font = container.querySelector('font')
      expect(font).not.toBeNull()
      expect(font?.getAttribute('color')).toBe('#ff0000')
      expect(font?.textContent).toBe('Testtest')
    })

    it('renders nested markdown (e.g. bold) inside an allowlisted inline tag', () => {
      const { container } = render(
        <ViewMode {...defaultProps} content={'<mark>hello **world**</mark>'} />
      )
      const mark = container.querySelector('mark')
      expect(mark).not.toBeNull()
      expect(mark?.querySelector('strong')?.textContent).toBe('world')
    })

    it('parses a span style attribute into real CSS properties', () => {
      const { container } = render(
        <ViewMode {...defaultProps} content={'<span style="color: blue; font-weight: bold">text</span>'} />
      )
      const span = container.querySelector('span[style]')
      expect(span).not.toBeNull()
      expect(span?.getAttribute('style')).toContain('color: blue')
    })

    it('drops disallowed attributes (e.g. onclick) from allowlisted tags', () => {
      const { container } = render(
        <ViewMode {...defaultProps} content={'<span onclick="alert(1)">text</span>'} />
      )
      const span = container.querySelector('span')
      expect(span).not.toBeNull()
      expect(span?.getAttribute('onclick')).toBeNull()
    })

    it('strips a block-level script tag entirely via sanitization', () => {
      // A standalone <script> is parsed as block-level HTML (CommonMark HTML block
      // type 1), so it goes through the DOMPurify path, which removes it outright.
      const { container } = render(
        <ViewMode {...defaultProps} content={'<script>alert(1)</script>'} />
      )
      expect(container.querySelector('script')).toBeNull()
      expect(container.textContent).not.toContain('alert')
    })

    it('falls back to literal text for a non-allowlisted inline tag', () => {
      const { container } = render(
        <ViewMode {...defaultProps} content={'before <blink>text</blink> after'} />
      )
      expect(container.querySelector('blink')).toBeNull()
      expect(container.textContent).toContain('<blink>')
    })

    it('falls back to literal text for an inline tag with no matching close', () => {
      const { container } = render(
        <ViewMode {...defaultProps} content={'<font color="red">unterminated'} />
      )
      expect(container.querySelector('font')).toBeNull()
      expect(container.textContent).toContain('<font color="red">')
    })

    it('keeps a single newline as a line break unless strictLineBreaks is on', async () => {
      const { container } = render(<ViewMode {...defaultProps} content={'first\nsecond'} />)
      expect(container.querySelector('p br')).not.toBeNull()

      resetAppConfig()
      initializeAppConfig({ getAppConfig: async () => ({ strictLineBreaks: true }) } as unknown as IApiClient)
      await setActiveVault('v1')
      const strict = render(<ViewMode {...defaultProps} content={'first\nsecond'} />)
      expect(strict.container.querySelector('p br')).toBeNull()
      expect(strict.container.querySelector('p')?.textContent).toBe('first\nsecond')
      resetAppConfig()
    })

    describe('propertiesInDocument', () => {
      const note = '---\ntitle: Hello\n---\nBody text'
      async function renderWith(mode?: string) {
        resetAppConfig()
        initializeAppConfig({ getAppConfig: async () => (mode ? { propertiesInDocument: mode } : {}) } as unknown as IApiClient)
        await setActiveVault('v1')
        return render(<ViewMode {...defaultProps} content={note} />).container
      }
      afterEach(() => { resetAppConfig() })

      it('shows the properties table by default and for visible', async () => {
        expect((await renderWith()).querySelector('.view-mode-frontmatter')).not.toBeNull()
        expect((await renderWith('visible')).querySelector('.view-mode-frontmatter')).not.toBeNull()
      })

      it('drops the frontmatter for hidden', async () => {
        const container = await renderWith('hidden')
        expect(container.querySelector('.view-mode-frontmatter')).toBeNull()
        expect(container.textContent).not.toContain('Hello')
        expect(container.textContent).toContain('Body text')
      })

      it('shows the raw YAML with its fences for source', async () => {
        const container = await renderWith('source')
        expect(container.querySelector('.view-mode-frontmatter')).toBeNull()
        expect(container.textContent).toContain('title: Hello')
        expect(container.textContent).toContain('---')
      })

      it('shows the shared properties editor read-only, with or without write access', async () => {
        resetAppConfig()
        initializeAppConfig({ getAppConfig: async () => ({}) } as unknown as IApiClient)
        await setActiveVault('v1')
        const apiClient = { getPropertyTypes: vi.fn().mockResolvedValue({ entries: [] }), saveFile: vi.fn() } as unknown as IApiClient
        const props = { ...defaultProps, content: note, sourcePath: 'n.md' }
        const writable = render(<ViewMode {...props} propertiesEditing={{ apiClient, hasWriteAccess: true, onContentChange: vi.fn() }} />).container
        expect(writable.querySelector('.view-mode-frontmatter .metadata-container')).not.toBeNull()
        expect(writable.querySelector('fieldset')?.disabled).toBe(true)
        const readOnly = render(<ViewMode {...props} propertiesEditing={{ apiClient, hasWriteAccess: false, onContentChange: vi.fn() }} />).container
        expect(readOnly.querySelector('fieldset')?.disabled).toBe(true)
      })
    })

    it('renders a literal <br> as a line break', () => {
      const { container } = render(
        <ViewMode {...defaultProps} content={'line one<br>line two'} />
      )
      expect(container.querySelector('br')).not.toBeNull()
    })

    it('sanitizes a block-level HTML node and strips script tags', () => {
      const { container } = render(
        <ViewMode {...defaultProps} content={'<div style="color:red">\n<b>Block</b>\n<script>alert(1)</script>\n</div>'} />
      )
      const div = container.querySelector('.view-mode-html')
      expect(div).not.toBeNull()
      expect(div?.querySelector('b')?.textContent).toBe('Block')
      expect(div?.querySelector('script')).toBeNull()
    })
  })
})

describe('resolveWikilinkTarget', () => {
  const tree: DirectoryTree = {
    name: 'root',
    type: 'directory',
    path: '',
    children: [
      { name: 'Hello.md', type: 'file', path: 'Hello.md' },
      { name: 'World.md', type: 'file', path: 'World.md' },
      {
        name: 'docs',
        type: 'directory',
        path: 'docs',
        children: [
          { name: 'Guide.md', type: 'file', path: 'docs/Guide.md' },
          { name: 'image.png', type: 'file', path: 'docs/image.png' },
        ],
      },
    ],
  }

  it('resolves target without extension to .md file', () => {
    expect(resolveWikilinkTarget('Hello', tree)).toBe('Hello.md')
  })

  it('resolves target with .md extension', () => {
    expect(resolveWikilinkTarget('Hello.md', tree)).toBe('Hello.md')
  })

  it('resolves case-insensitively', () => {
    expect(resolveWikilinkTarget('hello', tree)).toBe('Hello.md')
    expect(resolveWikilinkTarget('WORLD', tree)).toBe('World.md')
  })

  it('resolves files in subdirectories', () => {
    expect(resolveWikilinkTarget('Guide', tree)).toBe('docs/Guide.md')
  })

  it('resolves non-md files by exact name', () => {
    expect(resolveWikilinkTarget('image.png', tree)).toBe('docs/image.png')
  })

  it('returns null for non-existent targets', () => {
    expect(resolveWikilinkTarget('NonExistent', tree)).toBeNull()
  })

  it('returns null for null tree', () => {
    expect(resolveWikilinkTarget('Hello', null)).toBeNull()
  })

  it('returns null for empty target', () => {
    expect(resolveWikilinkTarget('', tree)).toBeNull()
    expect(resolveWikilinkTarget('  ', tree)).toBeNull()
  })
})
