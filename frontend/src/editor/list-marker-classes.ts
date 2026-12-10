import { RangeSetBuilder, type Extension } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'

const LIST_MARK = Decoration.mark({ class: 'cm-formatting cm-formatting-list' })

/** Marks every list marker (`-`, `*`, `1.`) with Obsidian's `cm-formatting-list`, in all editor modes. */
function buildDecorations(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from,
      to,
      enter: (node) => {
        if (node.name === 'ListMark' && node.to > node.from) builder.add(node.from, node.to, LIST_MARK)
      },
    })
  }
  return builder.finish()
}

/**
 * Obsidian puts `cm-formatting-list` on list markers. Plugins find the bullet by it
 * (Outliner's drag handle). For plugin CSS and JS only: no Slatebase CSS may select it.
 */
export function listMarkerClasses(): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet

      constructor(view: EditorView) {
        this.decorations = buildDecorations(view)
      }

      update(update: ViewUpdate): void {
        if (update.docChanged || update.viewportChanged || syntaxTree(update.state) !== syntaxTree(update.startState)) {
          this.decorations = buildDecorations(update.view)
        }
      }
    },
    { decorations: (plugin) => plugin.decorations },
  )
}
