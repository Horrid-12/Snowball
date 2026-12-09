import { Extension, InputRule, Node as TiptapNode } from '@tiptap/core';
import CodeBlock from '@tiptap/extension-code-block';
import { Plugin, PluginKey, Selection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import DOMPurify from 'dompurify';
import { CheckCircle2, Info, Lightbulb, OctagonAlert, Pencil, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { getDisplayMathLatex, getRichBlockKind, splitInlineMath } from '../../utils/mathSyntax.js';

/**
 * Rich rendering for fenced code blocks.
 *
 * Plain code blocks stay editable ProseMirror text. Two languages render
 * instead of showing source:
 *   - `math` / `latex`  -> KaTeX display math
 *   - `mermaid`         -> Mermaid diagram SVG
 * Clicking Edit swaps the preview for a textarea; saving writes the new
 * source back into the code block text, so the stored HTML stays a normal
 * `<pre><code class="language-…">` block (exports/source mode unaffected).
 * KaTeX and Mermaid are lazy-loaded shared modules so notes without
 * math/diagrams never download them.
 */

let katexPromise = null;
let mermaidPromise = null;
let mermaidRenderSeq = 0;

const loadKatex = () => {
    // Reset the cached promise on failure so the next math block retries
    // instead of reusing a permanently rejected promise.
    katexPromise ??= import('katex')
        .then((mod) => mod.default)
        .catch((error) => {
            katexPromise = null;
            throw error;
        });
    return katexPromise;
};

const loadMermaid = () => {
    mermaidPromise ??= import('mermaid')
        .then((mod) => {
            const api = mod.default;
            api.initialize({
                startOnLoad: false,
                securityLevel: 'strict',
                theme: 'default',
                // Pure-SVG labels keep the output sanitizable and avoid
                // foreignObject HTML that DOMPurify would strip.
                flowchart: { htmlLabels: false },
                htmlLabels: false
            });
            return api;
        })
        .catch((error) => {
            mermaidPromise = null;
            throw error;
        });
    return mermaidPromise;
};

const renderMathHtml = (latex, displayMode) => {
    if (!latex?.trim()) return '<span class="nb-math-empty">Empty math</span>';
    return loadKatex().then((katex) =>
        katex.renderToString(latex, { displayMode, throwOnError: false, strict: false })
    );
};

const replaceBlockText = (editor, getPos, node, text) => {
    const pos = getPos();
    if (pos == null) return;
    const { view } = editor;
    const replacement = node.type.create(node.attrs, text ? editor.schema.text(text) : null);
    view.dispatch(view.state.tr.replaceWith(pos, pos + node.nodeSize, replacement));
    view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(pos + 1))));
    view.focus();
};

const SourceEditor = ({ initialValue, rows, mono = true, onSave, onCancel }) => {
    const [value, setValue] = useState(initialValue);
    const ref = useRef(null);

    useEffect(() => {
        ref.current?.focus();
        ref.current?.select();
    }, []);

    const stop = (event) => event.stopPropagation();

    return (
        // biome-ignore lint/a11y/noStaticElementInteractions: node view forwards events to its textarea and keeps ProseMirror from stealing them
        // biome-ignore lint/a11y/noNoninteractiveElementInteractions: same, event forwarding only
        <div className="nb-rich-block-editor" onMouseDown={stop} onKeyDown={stop}>
            <textarea
                ref={ref}
                value={value}
                rows={rows}
                spellCheck={false}
                className={mono ? 'nb-rich-block-textarea mono' : 'nb-rich-block-textarea'}
                onChange={(event) => setValue(event.target.value)}
                onBlur={() => onSave(value)}
                onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === 'Escape') onCancel();
                    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) onSave(value);
                }}
            />
            <div className="nb-rich-block-hint">Blur or Ctrl+Enter saves · Esc cancels</div>
        </div>
    );
};

const EditButton = ({ onEdit }) => (
    <button
        type="button"
        className="nb-rich-block-edit"
        aria-label="Edit block source"
        onMouseDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
        }}
        onClick={(event) => {
            event.stopPropagation();
            onEdit();
        }}
    >
        <Pencil size={13} />
        Edit
    </button>
);

const MathBlockView = ({ node, editor, getPos, selected }) => {
    const latex = node.textContent || '';
    const [editing, setEditing] = useState(false);
    const [html, setHtml] = useState(null);
    const [loadError, setLoadError] = useState(null);

    useEffect(() => {
        let cancelled = false;
        setHtml(null);
        setLoadError(null);
        renderMathHtml(latex, true)
            .then((rendered) => {
                if (!cancelled) setHtml(rendered);
            })
            .catch((error) => {
                console.warn('[notes] KaTeX render failed:', error);
                if (!cancelled) setLoadError(error?.message || 'KaTeX failed to load.');
            });
        return () => {
            cancelled = true;
        };
    }, [latex]);

    if (editing) {
        return (
            <NodeViewWrapper className="nb-math-block editing" data-language="math">
                <SourceEditor
                    initialValue={latex}
                    rows={Math.min(8, Math.max(2, latex.split('\n').length + 1))}
                    onSave={(text) => {
                        setEditing(false);
                        replaceBlockText(editor, getPos, node, text);
                    }}
                    onCancel={() => setEditing(false)}
                />
            </NodeViewWrapper>
        );
    }

    return (
        <NodeViewWrapper className={selected ? 'nb-math-block selected' : 'nb-math-block'} data-language="math">
            {html ? (
                // biome-ignore lint/a11y/noStaticElementInteractions: double-click enters the node's edit mode (keyboard users reach it through the editor)
                // biome-ignore lint/a11y/noNoninteractiveElementInteractions: same, double-click only
                <div
                    className="nb-math-rendered"
                    dangerouslySetInnerHTML={{ __html: html }}
                    onDoubleClick={() => setEditing(true)}
                />
            ) : (
                <pre
                    className={loadError ? 'nb-math-fallback error' : 'nb-math-fallback'}
                    title={loadError || undefined}
                >
                    {latex || 'Empty math'}
                </pre>
            )}
            <EditButton onEdit={() => setEditing(true)} />
        </NodeViewWrapper>
    );
};

const MermaidBlockView = ({ node, editor, getPos, selected }) => {
    const source = node.textContent || '';
    const [editing, setEditing] = useState(false);
    const [svg, setSvg] = useState(null);
    const [error, setError] = useState(null);

    useEffect(() => {
        let cancelled = false;
        setSvg(null);
        setError(null);
        if (!source.trim()) return;
        loadMermaid()
            .then(async (api) => {
                const id = `snowball-mermaid-${++mermaidRenderSeq}`;
                const rendered = await api.render(id, source);
                if (!cancelled) setSvg(rendered.svg);
            })
            .catch((renderError) => {
                if (!cancelled) setError(renderError?.message || 'Could not render diagram.');
            });
        return () => {
            cancelled = true;
        };
    }, [source]);

    if (editing) {
        return (
            <NodeViewWrapper className="nb-mermaid-block editing" data-language="mermaid">
                <SourceEditor
                    initialValue={source}
                    rows={Math.min(12, Math.max(4, source.split('\n').length + 1))}
                    onSave={(text) => {
                        setEditing(false);
                        replaceBlockText(editor, getPos, node, text);
                    }}
                    onCancel={() => setEditing(false)}
                />
            </NodeViewWrapper>
        );
    }

    return (
        <NodeViewWrapper
            className={selected ? 'nb-mermaid-block selected' : 'nb-mermaid-block'}
            data-language="mermaid"
        >
            {error ? (
                <div className="nb-mermaid-error">
                    <strong>Diagram error</strong>
                    <span>{error}</span>
                    <pre>{source}</pre>
                </div>
            ) : svg ? (
                // biome-ignore lint/a11y/noStaticElementInteractions: double-click enters the diagram's edit mode
                // biome-ignore lint/a11y/noNoninteractiveElementInteractions: same, double-click only
                <div
                    className="nb-mermaid-rendered"
                    dangerouslySetInnerHTML={{
                        __html: DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true, html: true } })
                    }}
                    onDoubleClick={() => setEditing(true)}
                />
            ) : (
                <pre className="nb-mermaid-fallback">{source || 'Empty diagram'}</pre>
            )}
            <EditButton onEdit={() => setEditing(true)} />
        </NodeViewWrapper>
    );
};

const RichCodeBlockView = (props) => {
    const kind = getRichBlockKind(props.node.attrs.language);
    if (kind === 'math') return <MathBlockView {...props} />;
    if (kind === 'mermaid') return <MermaidBlockView {...props} />;
    return (
        <NodeViewWrapper as="pre">
            <NodeViewContent as="code" />
        </NodeViewWrapper>
    );
};

/** Convert standalone `$$…$$` paragraphs (source mode / paste) to math blocks. */
const transformDisplayMath = (element) => {
    element.querySelectorAll('p').forEach((paragraph) => {
        if (paragraph.querySelector('*:not(br)')) return;
        const latex = getDisplayMathLatex(paragraph.textContent);
        if (!latex) return;
        const pre = document.createElement('pre');
        const code = document.createElement('code');
        code.className = 'language-math';
        code.textContent = latex;
        pre.appendChild(code);
        paragraph.replaceWith(pre);
    });
};

/** Convert `$…$` text (source mode / paste) to inline-math nodes. */
const transformInlineMath = (element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
            if (!node.nodeValue?.includes('$')) return NodeFilter.FILTER_REJECT;
            if (node.parentElement?.closest('pre, code, [data-inline-math]')) return NodeFilter.FILTER_REJECT;
            return NodeFilter.FILTER_ACCEPT;
        }
    });
    const textNodes = [];
    while (walker.nextNode()) textNodes.push(walker.currentNode);

    for (const textNode of textNodes) {
        const segments = splitInlineMath(textNode.nodeValue);
        if (!segments.some((segment) => segment.type === 'math')) continue;
        const fragment = document.createDocumentFragment();
        for (const segment of segments) {
            if (segment.type === 'text') {
                fragment.appendChild(document.createTextNode(segment.value));
                continue;
            }
            const span = document.createElement('span');
            span.setAttribute('data-inline-math', 'true');
            span.setAttribute('data-latex', segment.value);
            span.textContent = `$${segment.value}$`;
            fragment.appendChild(span);
        }
        textNode.replaceWith(fragment);
    }
};

export const RichCodeBlock = CodeBlock.extend({
    addNodeView() {
        return ReactNodeViewRenderer(RichCodeBlockView);
    },
    addStorage() {
        return {
            markdown: {
                serialize(state, node) {
                    state.write(`\`\`\`${node.attrs.language || ''}\n`);
                    state.text(node.textContent, false);
                    state.ensureNewLine();
                    state.write('```');
                    state.closeBlock(node);
                },
                parse: {
                    setup(markdownit) {
                        markdownit.set({
                            langPrefix: this.options.languageClassPrefix ?? 'language-'
                        });
                    },
                    updateDOM(element) {
                        element.innerHTML = element.innerHTML.replace(/\n<\/code><\/pre>/g, '</code></pre>');
                        transformDisplayMath(element);
                    }
                }
            }
        };
    }
});

const InlineMathView = ({ node, updateAttributes }) => {
    const latex = node.attrs.latex || '';
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(latex);
    const [html, setHtml] = useState(null);
    const [loadError, setLoadError] = useState(null);

    useEffect(() => {
        let cancelled = false;
        setHtml(null);
        setLoadError(null);
        renderMathHtml(latex, false)
            .then((rendered) => {
                if (!cancelled) setHtml(rendered);
            })
            .catch((error) => {
                console.warn('[notes] KaTeX render failed:', error);
                if (!cancelled) setLoadError(error?.message || 'KaTeX failed to load.');
            });
        return () => {
            cancelled = true;
        };
    }, [latex]);

    if (editing) {
        return (
            <span className="nb-inline-math editing" contentEditable={false}>
                <input
                    // biome-ignore lint/a11y/noAutofocus: edit mode is entered by double-clicking the formula
                    autoFocus
                    value={draft}
                    aria-label="Edit math"
                    onFocus={(event) => event.target.select()}
                    onChange={(event) => setDraft(event.target.value)}
                    onMouseDown={(event) => event.stopPropagation()}
                    onKeyDown={(event) => {
                        event.stopPropagation();
                        if (event.key === 'Enter') {
                            setEditing(false);
                            updateAttributes({ latex: draft });
                        }
                        if (event.key === 'Escape') setEditing(false);
                    }}
                    onBlur={() => {
                        setEditing(false);
                        updateAttributes({ latex: draft });
                    }}
                />
            </span>
        );
    }

    return (
        // biome-ignore lint/a11y/noStaticElementInteractions: double-click enters edit mode; the editor supplies keyboard access
        // biome-ignore lint/a11y/noNoninteractiveElementInteractions: same, double-click only
        <span
            className="nb-inline-math"
            title={latex}
            onDoubleClick={() => {
                setDraft(latex);
                setEditing(true);
            }}
        >
            {html ? (
                <span dangerouslySetInnerHTML={{ __html: html }} />
            ) : (
                <span
                    className={loadError ? 'nb-inline-math-fallback error' : 'nb-inline-math-fallback'}
                    title={loadError || latex}
                >
                    ${latex}$
                </span>
            )}
        </span>
    );
};

export const InlineMath = TiptapNode.create({
    name: 'inlineMath',
    group: 'inline',
    inline: true,
    atom: true,
    selectable: true,

    addAttributes() {
        return {
            latex: {
                default: '',
                parseHTML: (element) => element.getAttribute('data-latex') || '',
                renderHTML: (attributes) => ({ 'data-latex': attributes.latex || '' })
            }
        };
    },

    // Keeps `editor.getText()` (TXT/PDF/PPTX export) aware of the formula.
    leafText: (node) => `$${node.attrs.latex || ''}$`,

    parseHTML() {
        return [{ tag: 'span[data-inline-math]' }];
    },

    renderHTML({ HTMLAttributes }) {
        return ['span', { 'data-inline-math': 'true', class: 'nb-inline-math', ...HTMLAttributes }];
    },

    addNodeView() {
        return ReactNodeViewRenderer(InlineMathView);
    },

    addInputRules() {
        return [
            new InputRule({
                find: /\$(?!\s)([^$\\\n]+?)(?<!\s)\$$/,
                handler: ({ chain, range, match }) => {
                    chain()
                        .deleteRange(range)
                        .insertContent({ type: 'inlineMath', attrs: { latex: match[1] } })
                        .run();
                }
            })
        ];
    },

    /**
     * Safety net for paths the input rule cannot see: paste, IME composition,
     * and source-mode switches can land `$…$` in the doc as plain text.
     * Convert those text nodes to inline-math nodes after the transaction.
     * Scans only run when an inserted slice actually contains `$`, so normal
     * typing costs nothing.
     */
    addProseMirrorPlugins() {
        const fragmentHasDollar = (fragment) => {
            let found = false;
            fragment.descendants((child) => {
                if (child.isText && child.text.includes('$')) found = true;
                return !found;
            });
            return found;
        };

        return [
            new Plugin({
                key: new PluginKey('inlineMathAutoConvert'),
                appendTransaction: (transactions, _oldState, newState) => {
                    const touchesDollar = transactions.some(
                        (transaction) =>
                            transaction.docChanged &&
                            transaction.steps.some((step) => step.slice && fragmentHasDollar(step.slice.content))
                    );
                    if (!touchesDollar) return null;

                    const inlineMathType = newState.schema.nodes.inlineMath;
                    if (!inlineMathType) return null;

                    const replacements = [];
                    newState.doc.descendants((node, pos, parent) => {
                        if (parent?.type.name === 'codeBlock') return false;
                        if (!node.isText || node.marks.length || !node.text.includes('$')) return true;
                        const segments = splitInlineMath(node.text);
                        if (!segments.some((segment) => segment.type === 'math')) return true;
                        replacements.push({ from: pos, to: pos + node.nodeSize, segments });
                        return true;
                    });
                    if (!replacements.length) return null;

                    const tr = newState.tr;
                    // Apply back-to-front so earlier positions stay valid.
                    for (let index = replacements.length - 1; index >= 0; index -= 1) {
                        const replacement = replacements[index];
                        const content = replacement.segments.map((segment) =>
                            segment.type === 'math'
                                ? inlineMathType.create({ latex: segment.value })
                                : newState.schema.text(segment.value)
                        );
                        tr.replaceWith(replacement.from, replacement.to, content);
                    }
                    tr.setMeta('inlineMathAutoConvert', true);
                    return tr;
                }
            })
        ];
    },

    addStorage() {
        return {
            markdown: {
                serialize(state, node) {
                    state.write(`$${node.attrs.latex || ''}$`);
                },
                parse: {
                    updateDOM(element) {
                        transformInlineMath(element);
                    }
                }
            }
        };
    }
});

// ------------------------------------------------------------------ callouts

const CALLOUT_TYPES = [
    { id: 'note', label: 'Note', icon: Info },
    { id: 'tip', label: 'Tip', icon: Lightbulb },
    { id: 'warning', label: 'Warning', icon: TriangleAlert },
    { id: 'success', label: 'Success', icon: CheckCircle2 },
    { id: 'danger', label: 'Danger', icon: OctagonAlert }
];

const CalloutView = ({ node, updateAttributes, selected }) => {
    const type = CALLOUT_TYPES.some((entry) => entry.id === node.attrs.calloutType) ? node.attrs.calloutType : 'note';
    const meta = CALLOUT_TYPES.find((entry) => entry.id === type) || CALLOUT_TYPES[0];
    const Icon = meta.icon;
    return (
        <NodeViewWrapper className={`nb-callout ${type}${selected ? ' selected' : ''}`} data-callout={type}>
            <div className="nb-callout-head" contentEditable={false}>
                <Icon size={15} />
                <span>{meta.label}</span>
                <span className="nb-callout-types">
                    {CALLOUT_TYPES.map((entry) => (
                        <button
                            key={entry.id}
                            type="button"
                            className={entry.id === type ? 'active' : ''}
                            title={`${entry.label} callout`}
                            aria-label={`${entry.label} callout`}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => updateAttributes({ calloutType: entry.id })}
                        >
                            {entry.label}
                        </button>
                    ))}
                </span>
            </div>
            <NodeViewContent className="nb-callout-body" />
        </NodeViewWrapper>
    );
};

export const Callout = TiptapNode.create({
    name: 'callout',
    group: 'block',
    content: 'block+',
    defining: true,
    addAttributes() {
        return {
            calloutType: {
                default: 'note',
                parseHTML: (element) => element.getAttribute('data-callout') || 'note',
                renderHTML: (attributes) => ({ 'data-callout': attributes.calloutType || 'note' })
            }
        };
    },
    parseHTML() {
        return [{ tag: 'div[data-callout]' }];
    },
    renderHTML({ HTMLAttributes }) {
        return [
            'div',
            {
                ...HTMLAttributes,
                class: `nb-callout ${HTMLAttributes['data-callout'] || HTMLAttributes.calloutType || 'note'}`
            },
            0
        ];
    },
    addNodeView() {
        return ReactNodeViewRenderer(CalloutView);
    },
    addCommands() {
        return {
            setCallout:
                (attrs) =>
                ({ commands }) =>
                    commands.wrapIn(this.name, attrs)
        };
    }
});

// ------------------------------------------------------- code highlighting

const CODE_KEYWORDS = new Set([
    'const',
    'let',
    'var',
    'function',
    'return',
    'if',
    'else',
    'for',
    'while',
    'do',
    'switch',
    'case',
    'break',
    'continue',
    'new',
    'class',
    'extends',
    'import',
    'export',
    'from',
    'default',
    'async',
    'await',
    'try',
    'catch',
    'finally',
    'throw',
    'typeof',
    'instanceof',
    'in',
    'of',
    'this',
    'self',
    'null',
    'undefined',
    'true',
    'false',
    'void',
    'delete',
    'yield',
    'static',
    'get',
    'set',
    'public',
    'private',
    'protected',
    'void',
    'int',
    'float',
    'double',
    'boolean',
    'char',
    'long',
    'short',
    'byte',
    'print',
    'println',
    'fn',
    'pub',
    'mod',
    'impl',
    'struct',
    'enum',
    'trait',
    'match',
    'where',
    'mut',
    'ref',
    'move',
    'func',
    'go',
    'chan',
    'defer',
    'package',
    'range',
    'def',
    'lambda',
    'pass',
    'raise',
    'with',
    'as',
    'global',
    'nonlocal',
    'assert',
    'del',
    'is',
    'not',
    'and',
    'or'
]);

const CODE_TOKEN_RE =
    /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|#[^\n]*|'[^'\n]*'|"(?:\\.|[^"\\])*"|`[^`\n]*`|\b\d[\d_]*(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

const tokenizeCode = (text) => {
    const tokens = [];
    CODE_TOKEN_RE.lastIndex = 0;
    let match = CODE_TOKEN_RE.exec(text);
    while (match) {
        const token = match[0];
        const first = token[0];
        let cls = null;
        if (first === '/' || first === '#') cls = 'comment';
        else if (first === "'" || first === '"' || first === '`') cls = 'string';
        else if (/^\d/.test(token)) cls = 'number';
        else if (CODE_KEYWORDS.has(token)) cls = 'keyword';
        else if (/^[A-Z]/.test(token)) cls = 'type';
        if (cls) tokens.push({ from: match.index, to: match.index + token.length, cls });
        match = CODE_TOKEN_RE.exec(text);
    }
    return tokens;
};

export const CodeHighlight = Extension.create({
    name: 'codeHighlight',
    addProseMirrorPlugins() {
        return [
            new Plugin({
                key: new PluginKey('codeHighlight'),
                props: {
                    decorations(state) {
                        const decorations = [];
                        state.doc.descendants((node, pos) => {
                            if (node.type.name !== 'codeBlock') return;
                            const language = (node.attrs.language || '').toLowerCase();
                            if (language === 'math' || language === 'latex' || language === 'mermaid') return;
                            const text = node.textContent;
                            if (!text || text.length > 8000) return;
                            const start = pos + 1;
                            for (const token of tokenizeCode(text)) {
                                decorations.push(
                                    Decoration.inline(start + token.from, start + token.to, {
                                        class: `tok-${token.cls}`
                                    })
                                );
                            }
                        });
                        return decorations.length > 0 ? DecorationSet.create(state.doc, decorations) : null;
                    }
                }
            })
        ];
    }
});
