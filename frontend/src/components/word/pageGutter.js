import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export const pageGutterKey = new PluginKey('pageGutter');

const samePositions = (a = [], b = []) => a.length === b.length && a.every((pos, index) => pos === b[index]);

const buildDecorations = (doc, positions) =>
    DecorationSet.create(
        doc,
        positions.map((position, index) => {
            const pos = Math.max(0, Math.min(doc.content.size, position));
            return Decoration.widget(
                pos,
                () => {
                    const gutter = document.createElement('div');
                    gutter.className = 'wd-page-gutter';
                    gutter.dataset.pageGutter = 'true';
                    gutter.setAttribute('contenteditable', 'false');
                    gutter.setAttribute('aria-hidden', 'true');
                    const label = document.createElement('span');
                    label.textContent = `Page ${index + 2}`;
                    gutter.appendChild(label);
                    return gutter;
                },
                { side: -1 }
            );
        })
    );

/**
 * Draws the gaps between pages at measured block boundaries. The decorations
 * never enter the saved document, so exports and imports stay unchanged.
 */
export const PageGutter = Extension.create({
    name: 'pageGutter',

    addProseMirrorPlugins() {
        return [
            new Plugin({
                key: pageGutterKey,
                state: {
                    init: () => ({ positions: [], decorations: DecorationSet.empty }),
                    apply: (tr, previous) => {
                        const meta = tr.getMeta(pageGutterKey);
                        if (meta) {
                            if (samePositions(meta, previous.positions)) return previous;
                            return { positions: meta, decorations: buildDecorations(tr.doc, meta) };
                        }
                        if (!tr.docChanged) return previous;
                        const positions = previous.positions
                            .map((pos) => tr.mapping.map(pos, 1))
                            .filter((pos) => pos <= tr.doc.content.size);
                        return { positions, decorations: buildDecorations(tr.doc, positions) };
                    }
                },
                props: {
                    decorations(state) {
                        return this.getState(state).decorations;
                    }
                }
            })
        ];
    }
});

export const setPageGutters = (editor, positions) => {
    if (!editor || editor.isDestroyed) return;
    const current = pageGutterKey.getState(editor.state);
    if (current && samePositions(current.positions, positions)) return;
    editor.view.dispatch(editor.state.tr.setMeta(pageGutterKey, positions));
};
