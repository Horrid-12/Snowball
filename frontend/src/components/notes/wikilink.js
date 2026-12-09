import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export const WIKILINK_REGEX = /\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]/g;

export const collectWikilinkDecorations = (doc, resolveExists) => {
    const decorations = [];

    doc.descendants((node, pos) => {
        if (!node.isText || !node.text) return;
        WIKILINK_REGEX.lastIndex = 0;
        for (let match = WIKILINK_REGEX.exec(node.text); match; match = WIKILINK_REGEX.exec(node.text)) {
            const title = match[1].trim();
            if (!title) continue;
            const section = (match[2] || '').trim();
            const exists = resolveExists ? resolveExists(title) : true;
            decorations.push(
                Decoration.inline(pos + match.index, pos + match.index + match[0].length, {
                    class: exists ? 'nb-wikilink' : 'nb-wikilink nb-wikilink-missing',
                    'data-wikilink': title,
                    'data-wikilink-section': section,
                    title: exists
                        ? section
                            ? `Open ${title} → ${section}`
                            : `Open ${title}`
                        : `${title} does not exist yet`
                })
            );
        }
    });

    return DecorationSet.create(doc, decorations);
};

/**
 * Renders `[[Note]]` and `[[Note|alias]]` as clickable decorations inside the
 * TipTap document. Click handling is delegated by the workspace via
 * `data-wikilink`, so navigation stays in React.
 */
export const WikilinkExtension = Extension.create({
    name: 'wikilink',

    addOptions() {
        return { resolveExists: null };
    },

    addProseMirrorPlugins() {
        const resolveExists = this.options.resolveExists;
        return [
            new Plugin({
                key: new PluginKey('wikilink'),
                state: {
                    init: (_config, state) => collectWikilinkDecorations(state.doc, resolveExists),
                    apply: (transaction, previous, _oldState, newState) =>
                        transaction.docChanged ? collectWikilinkDecorations(newState.doc, resolveExists) : previous
                },
                props: {
                    decorations(state) {
                        return this.getState(state);
                    }
                }
            })
        ];
    }
});
