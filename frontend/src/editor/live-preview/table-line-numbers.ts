import { syntaxTree } from '@codemirror/language'
import { RangeSetBuilder, StateField, type EditorState, type Extension } from '@codemirror/state'
import { GutterMarker, lineNumberMarkers, type EditorView } from '@codemirror/view'

/** Class of the rendered table widget wrapper (see `TableWidget` in widget-decorations.ts). */
const TABLE_WRAPPER_SELECTOR = '.cm-lp-table-wrapper'

/**
 * Line-number gutter marker for a Markdown table.
 *
 * A rendered Live Preview table replaces all its source lines with one widget,
 * so CodeMirror shows a single number for the whole block. This marker draws
 * one number per rendered row instead, each at the height of its row. Rows
 * carry their line offset from the table start in `data-src-row`; the delimiter row (`---|---`)
 * has no rendered row and therefore no number. While the table is shown as
 * raw text (cursor inside, Source mode) there is no widget, and the marker
 * falls back to the plain number of the table's first line.
 */
class TableLineNumbersMarker extends GutterMarker {
  private readonly pos: number
  private readonly firstLine: number

  constructor(pos: number, firstLine: number) {
    super()
    this.pos = pos
    this.firstLine = firstLine
  }

  /** Never equal: row heights change without pos or line changing, so the DOM is rebuilt on each gutter update. */
  eq(): boolean {
    return false
  }

  toDOM(view: EditorView): HTMLElement {
    const container = document.createElement('div')
    container.className = 'cm-lp-table-gutter'
    const pos = this.pos
    const firstLine = this.firstLine
    const fallback = String(firstLine)

    const addNumber = (text: string, top: number) => {
      const num = document.createElement('div')
      num.className = 'cm-lp-table-gutter-num'
      num.style.top = `${top}px`
      num.textContent = text
      container.appendChild(num)
    }
    addNumber(fallback, 0)

    // Row positions are layout reads, which CodeMirror forbids during an update.
    view.requestMeasure<Array<{ n: string; top: number }>>({
      read: () => {
        const { node } = view.domAtPos(pos)
        const el = node instanceof Element ? node : node.parentElement
        const lineEl = el?.closest<HTMLElement>('.cm-line')
        const wrapper = lineEl?.querySelector<HTMLElement>(TABLE_WRAPPER_SELECTOR)
        if (!lineEl || !wrapper || wrapper.closest('.cm-line') !== lineEl) return []
        const lineTop = lineEl.getBoundingClientRect().top
        return Array.from(wrapper.querySelectorAll<HTMLElement>('tr[data-src-row]'), row => ({
          n: String(firstLine + Number(row.dataset['srcRow'] ?? 0)),
          top: row.getBoundingClientRect().top - lineTop,
        }))
      },
      write: rows => {
        if (rows.length === 0) return
        container.textContent = ''
        for (const { n, top } of rows) addNumber(n, top)
      },
    })
    return container
  }
}

function buildMarkers(state: EditorState) {
  const builder = new RangeSetBuilder<GutterMarker>()
  syntaxTree(state).iterate({
    enter: node => {
      if (node.name !== 'Table') return
      const line = state.doc.lineAt(node.from)
      builder.add(line.from, line.from, new TableLineNumbersMarker(line.from, line.number))
    },
  })
  return builder.finish()
}

const tableLineNumberField = StateField.define({
  create: buildMarkers,
  update: (value, tr) =>
    tr.docChanged || syntaxTree(tr.state) !== syntaxTree(tr.startState) ? buildMarkers(tr.state) : value,
  provide: field => lineNumberMarkers.from(field),
})

/** Extension: per-row line numbers next to rendered tables. Add alongside `lineNumbers()`. */
export function tableLineNumbers(): Extension {
  return tableLineNumberField
}
