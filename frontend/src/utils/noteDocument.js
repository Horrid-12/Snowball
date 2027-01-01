import MarkdownIt from 'markdown-it';
import taskListPlugin from 'markdown-it-task-lists';
import DOMPurify from 'dompurify';

// Shared semantic document model for note export. Both Markdown and Tiptap
// JSON are lowered into this model so HTML, DOCX and PDF stay in sync.
export const escapeHtml = (value) =>
    String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

export const safeUrl = (value) => {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (/^(https?:|mailto:|tel:|#|\/|\.\/|\.\.\/)/i.test(raw)) return raw;
    if (/^data:image\/(png|jpe?g|gif|webp|svg\+xml);/i.test(raw)) return raw;
    return '';
};

export const safeCssColor = (value) => {
    const raw = String(value || '').trim();
    if (/^#[0-9a-f]{3,8}$/i.test(raw)) return raw;
    if (/^(rgb|rgba|hsl|hsla)\([0-9.,\s%+-]+\)$/i.test(raw)) return raw;
    if (/^[a-z]{3,24}$/i.test(raw)) return raw;
    return '';
};

const MAX_INLINE_DEPTH = 8;

function addMarkdownHighlightRule(md) {
    md.inline.ruler.before('emphasis', 'highlight', (state, silent) => {
        const start = state.pos;
        if (state.src.slice(start, start + 2) !== '==') return false;
        const end = state.src.indexOf('==', start + 2);
        if (end < 0) return false;
        const content = state.src.slice(start + 2, end);
        if (!content.trim() || /^\s|\s$/.test(content)) return false;
        if (silent) {
            state.pos = end + 2;
            return true;
        }
        const oldMax = state.posMax;
        state.push('highlight_open', 'mark', 1);
        state.pos = start + 2;
        state.posMax = end;
        state.md.inline.tokenize(state);
        state.push('highlight_close', 'mark', -1);
        state.posMax = oldMax;
        state.pos = end + 2;
        return true;
    });
}

const markdown = new MarkdownIt({ html: true, linkify: true, breaks: false, typographer: false });
markdown.use(taskListPlugin, { enabled: true, label: false });
addMarkdownHighlightRule(markdown);

const tokenAttr = (token, name) => {
    const entry = token?.attrs?.find((pair) => pair[0] === name);
    return entry ? entry[1] : null;
};

const readAlign = (token) => {
    const style = tokenAttr(token, 'style') || '';
    const fromStyle = style.match(/text-align\s*:\s*(left|center|right)/i)?.[1];
    const fromAttr = tokenAttr(token, 'align');
    const value = String(fromStyle || fromAttr || '').toLowerCase();
    return ['left', 'center', 'right'].includes(value) ? value : null;
};

function parseInlineTokens(tokens = []) {
    const inlines = [];
    const marks = [];
    const htmlTags = [];
    let stripLeadingSpace = false;
    let sequence = 0;

    const pushMark = (mark) => {
        marks.push(mark);
    };
    const popMark = (type) => {
        for (let i = marks.length - 1; i >= 0; i -= 1) {
            if (marks[i].type === type) {
                marks.splice(i, 1);
                return;
            }
        }
    };
    const pushMarkToken = (entry) => {
        const mark = entry.mark;
        if (mark) pushMark(mark);
        htmlTags.push(entry);
    };
    const popHtmlTag = (tag) => {
        for (let i = htmlTags.length - 1; i >= 0; i -= 1) {
            if (htmlTags[i].tag !== tag) continue;
            const [entry] = htmlTags.splice(i, 1);
            if (entry.mark) popMark(entry.mark.type);
            return;
        }
    };
    const pushText = (raw) => {
        let text = String(raw ?? '');
        if (stripLeadingSpace) {
            text = text.replace(/^\s+/, '');
            stripLeadingSpace = false;
        }
        if (!text) return;
        const last = inlines[inlines.length - 1];
        const markKey = JSON.stringify(marks);
        if (last?.kind === 'text' && last._markKey === markKey) {
            last.text += text;
            return;
        }
        inlines.push({ kind: 'text', text, marks: marks.map((mark) => ({ ...mark })), _markKey: markKey });
    };

    for (const token of tokens) {
        switch (token.type) {
            case 'text':
                pushText(token.content);
                break;
            case 'code_inline':
                pushMark({ type: 'code' });
                pushText(token.content);
                popMark('code');
                break;
            case 'softbreak':
                pushText(' ');
                break;
            case 'hardbreak':
                inlines.push({ kind: 'break' });
                stripLeadingSpace = false;
                break;
            case 'strong_open':
                pushMark({ type: 'bold' });
                break;
            case 'strong_close':
                popMark('bold');
                break;
            case 'em_open':
                pushMark({ type: 'italic' });
                break;
            case 'em_close':
                popMark('italic');
                break;
            case 's_open':
                pushMark({ type: 'strike' });
                break;
            case 's_close':
                popMark('strike');
                break;
            case 'highlight_open':
                pushMark({ type: 'highlight' });
                break;
            case 'highlight_close':
                popMark('highlight');
                break;
            case 'link_open': {
                const href = safeUrl(tokenAttr(token, 'href'));
                const title = tokenAttr(token, 'title') || '';
                if (href) pushMark({ type: 'link', href, title });
                else pushMark({ type: '__skip_link' });
                break;
            }
            case 'link_close':
                if (!popMark('link')) popMark('__skip_link');
                break;
            case 'image': {
                const src = safeUrl(tokenAttr(token, 'src'));
                const alt = token.content || tokenAttr(token, 'alt') || '';
                const title = tokenAttr(token, 'title') || '';
                if (src) inlines.push({ kind: 'image', src, alt, title });
                else pushText(alt);
                break;
            }
            case 'html_inline': {
                const html = String(token.content || '');
                if (/^<input\b/i.test(html)) {
                    inlines.push({ kind: 'checkbox', checked: /\bchecked\b/i.test(html) });
                    stripLeadingSpace = true;
                    break;
                }
                if (/^<br\s*\/?>/i.test(html)) {
                    inlines.push({ kind: 'break' });
                    break;
                }
                const tag = html.match(/^<\s*(\/?)\s*([a-zA-Z][\w-]*)/);
                if (!tag) break;
                const closing = tag[1] === '/';
                const name = tag[2].toLowerCase();
                if (closing) {
                    popHtmlTag(name);
                    break;
                }
                if (name === 'u') pushMarkToken({ tag: name, mark: { type: 'underline' } });
                else if (name === 'mark') pushMarkToken({ tag: name, mark: { type: 'highlight' } });
                else if (name === 'sub') pushMarkToken({ tag: name, mark: { type: 'sub' } });
                else if (name === 'sup') pushMarkToken({ tag: name, mark: { type: 'sup' } });
                else if (name === 'span') {
                    const style = html.match(/\bstyle\s*=\s*"([^"]*)"/i)?.[1] || '';
                    const color = safeCssColor(style.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i)?.[1]);
                    const background = safeCssColor(style.match(/background(?:-color)?\s*:\s*([^;]+)/i)?.[1]);
                    if (color) pushMarkToken({ tag: name, mark: { type: 'color', color } });
                    else if (background) pushMarkToken({ tag: name, mark: { type: 'highlight', color: background } });
                    else htmlTags.push({ tag: name, mark: null });
                } else {
                    htmlTags.push({ tag: name, mark: null, sequence: sequence++ });
                }
                break;
            }
            default:
                break;
        }
    }

    return inlines.map((inline) => {
        if (inline.kind !== 'text') return inline;
        const { _markKey, ...clean } = inline;
        return clean;
    });
}

function consumeTaskCheckbox(blocks) {
    const first = blocks[0];
    if (first?.type !== 'paragraph') return null;
    const index = first.inlines.findIndex((inline) => inline.kind === 'checkbox');
    if (index < 0) return null;
    const checked = Boolean(first.inlines[index].checked);
    first.inlines.splice(index, 1);
    if (first.inlines[0]?.kind === 'text') {
        first.inlines[0] = { ...first.inlines[0], text: first.inlines[0].text.replace(/^\s+/, '') };
    }
    return checked;
}

function parseList(tokens, state, openToken) {
    const ordered = openToken.type === 'ordered_list_open';
    const startAttr = Number(tokenAttr(openToken, 'start'));
    const list = {
        type: 'list',
        ordered,
        start: Number.isFinite(startAttr) && startAttr > 0 ? startAttr : 1,
        task: false,
        items: []
    };
    const closeType = ordered ? 'ordered_list_close' : 'bullet_list_close';
    state.i += 1;

    while (state.i < tokens.length) {
        const token = tokens[state.i];
        if (token.type === closeType) {
            state.i += 1;
            break;
        }
        if (token.type !== 'list_item_open') {
            state.i += 1;
            continue;
        }
        const className = tokenAttr(token, 'class') || '';
        state.i += 1;
        const blocks = parseBlocks(tokens, state, 'list_item_close');
        const checked = consumeTaskCheckbox(blocks);
        const task = /task-list-item/.test(className) || checked !== null;
        list.items.push({ blocks, task, checked: task ? Boolean(checked) : null });
    }

    list.task = list.items.some((item) => item.task);
    return list;
}

function parseTable(tokens, state) {
    const rows = [];
    let inHead = false;
    state.i += 1;
    while (state.i < tokens.length) {
        const token = tokens[state.i];
        if (token.type === 'table_close') {
            state.i += 1;
            break;
        }
        if (token.type === 'thead_open') {
            inHead = true;
            state.i += 1;
            continue;
        }
        if (token.type === 'thead_close') {
            inHead = false;
            state.i += 1;
            continue;
        }
        if (token.type !== 'tr_open') {
            state.i += 1;
            continue;
        }
        state.i += 1;
        const cells = [];
        let header = inHead;
        while (state.i < tokens.length && tokens[state.i].type !== 'tr_close') {
            const cellToken = tokens[state.i];
            if (cellToken.type !== 'th_open' && cellToken.type !== 'td_open') {
                state.i += 1;
                continue;
            }
            if (cellToken.type === 'th_open') header = true;
            const align = readAlign(cellToken);
            state.i += 1;
            let inlines = [];
            if (tokens[state.i]?.type === 'inline') {
                inlines = parseInlineTokens(tokens[state.i].children);
                state.i += 1;
            }
            if (tokens[state.i]?.type === 'th_close' || tokens[state.i]?.type === 'td_close') state.i += 1;
            cells.push({ inlines, align, colspan: 1, rowspan: 1 });
        }
        if (tokens[state.i]?.type === 'tr_close') state.i += 1;
        rows.push({ header, cells });
    }
    return { type: 'table', rows };
}

function parseBlocks(tokens, state, stopType = null) {
    const blocks = [];
    while (state.i < tokens.length) {
        const token = tokens[state.i];
        if (stopType && token.type === stopType) {
            state.i += 1;
            return blocks;
        }
        if (token.type === 'heading_open') {
            const level = Math.min(6, Math.max(1, Number(token.tag.slice(1)) || 1));
            state.i += 1;
            const inlineToken = tokens[state.i];
            const inlines = inlineToken?.type === 'inline' ? parseInlineTokens(inlineToken.children) : [];
            state.i += 1;
            if (tokens[state.i]?.type === 'heading_close') state.i += 1;
            blocks.push({ type: 'heading', level, inlines });
            continue;
        }
        if (token.type === 'paragraph_open') {
            state.i += 1;
            const inlineToken = tokens[state.i];
            const inlines = inlineToken?.type === 'inline' ? parseInlineTokens(inlineToken.children) : [];
            state.i += 1;
            if (tokens[state.i]?.type === 'paragraph_close') state.i += 1;
            blocks.push({ type: 'paragraph', inlines });
            continue;
        }
        if (token.type === 'bullet_list_open' || token.type === 'ordered_list_open') {
            blocks.push(parseList(tokens, state, token));
            continue;
        }
        if (token.type === 'blockquote_open') {
            state.i += 1;
            const inner = parseBlocks(tokens, state, 'blockquote_close');
            blocks.push({ type: 'blockquote', blocks: inner });
            continue;
        }
        if (token.type === 'table_open') {
            blocks.push(parseTable(tokens, state));
            continue;
        }
        if (token.type === 'fence' || token.type === 'code_block') {
            state.i += 1;
            const language = token.type === 'fence' ? String(token.info || '').trim().split(/\s+/)[0] : '';
            blocks.push({ type: 'code', language, code: String(token.content || '').replace(/\n$/, '') });
            continue;
        }
        if (token.type === 'hr') {
            state.i += 1;
            blocks.push({ type: 'thematicBreak' });
            continue;
        }
        if (token.type === 'html_block') {
            state.i += 1;
            blocks.push({ type: 'html', html: token.content || '' });
            continue;
        }
        state.i += 1;
    }
    return blocks;
}

export function markdownToDocument(markdownSource) {
    const tokens = markdown.parse(String(markdownSource || ''), {});
    const state = { i: 0 };
    return { type: 'document', blocks: parseBlocks(tokens, state) };
}

function textFromNode(node) {
    return String(node?.text || '');
}

function marksFromEditor(marks = []) {
    const out = [];
    for (const mark of marks) {
        const attrs = mark?.attrs || {};
        switch (mark?.type) {
            case 'bold':
            case 'strong':
                out.push({ type: 'bold' });
                break;
            case 'italic':
            case 'em':
                out.push({ type: 'italic' });
                break;
            case 'strike':
                out.push({ type: 'strike' });
                break;
            case 'underline':
                out.push({ type: 'underline' });
                break;
            case 'code':
                out.push({ type: 'code' });
                break;
            case 'link': {
                const href = safeUrl(attrs.href);
                if (href) out.push({ type: 'link', href, title: attrs.title || '' });
                break;
            }
            case 'highlight': {
                const color = safeCssColor(attrs.color);
                out.push(color ? { type: 'highlight', color } : { type: 'highlight' });
                break;
            }
            case 'textStyle': {
                const color = safeCssColor(attrs.color);
                if (color) out.push({ type: 'color', color });
                break;
            }
            default:
                break;
        }
    }
    return out;
}

function editorInlines(node, inheritedMarks = []) {
    const inlines = [];
    for (const child of node?.content || []) {
        const marks = child.marks ? marksFromEditor(child.marks) : inheritedMarks;
        if (child.type === 'text') {
            inlines.push({ kind: 'text', text: child.text || '', marks });
        } else if (child.type === 'hardBreak') {
            inlines.push({ kind: 'break' });
        } else if (child.type === 'image') {
            const src = safeUrl(child.attrs?.src);
            if (src) inlines.push({ kind: 'image', src, alt: child.attrs?.alt || '', title: child.attrs?.title || '' });
        } else if (child.type === 'inlineMath') {
            inlines.push({ kind: 'math', latex: child.attrs?.latex || '' });
        } else if (child.content?.length) {
            inlines.push(...editorInlines(child, marks));
        } else if (child.text) {
            inlines.push({ kind: 'text', text: child.text, marks });
        }
    }
    return inlines;
}

function cellInlines(node) {
    const parts = [];
    for (const child of node?.content || []) {
        if (parts.length) parts.push({ kind: 'break' });
        parts.push(...editorInlines(child));
    }
    return parts;
}

function editorList(node, ordered) {
    const list = {
        type: 'list',
        ordered,
        start: Number(node.attrs?.start) > 0 ? Number(node.attrs.start) : 1,
        task: node.type === 'taskList',
        items: []
    };
    for (const item of node.content || []) {
        const blocks = editorBlocks(item.content || []);
        const task = node.type === 'taskList' || item.type === 'taskItem';
        list.items.push({
            blocks,
            task,
            checked: task ? Boolean(item.attrs?.checked) : null
        });
    }
    list.task = list.items.some((item) => item.task);
    return list;
}

function editorTable(node) {
    const rows = [];
    for (const row of node.content || []) {
        if (row.type !== 'tableRow') continue;
        const cells = (row.content || []).map((cell) => ({
            inlines: cellInlines(cell),
            align: ['left', 'center', 'right'].includes(cell.attrs?.align) ? cell.attrs.align : null,
            colspan: Number(cell.attrs?.colspan) > 1 ? Number(cell.attrs.colspan) : 1,
            rowspan: Number(cell.attrs?.rowspan) > 1 ? Number(cell.attrs.rowspan) : 1,
            header: cell.type === 'tableHeader'
        }));
        rows.push({ header: cells.length > 0 && cells.every((cell) => cell.header), cells });
    }
    return { type: 'table', rows };
}

function editorBlocks(nodes = []) {
    const blocks = [];
    for (const node of nodes) {
        if (!node) continue;
        switch (node.type) {
            case 'paragraph':
                blocks.push({ type: 'paragraph', inlines: editorInlines(node) });
                break;
            case 'heading':
                blocks.push({
                    type: 'heading',
                    level: Math.min(6, Math.max(1, Number(node.attrs?.level) || 1)),
                    inlines: editorInlines(node)
                });
                break;
            case 'bulletList':
                blocks.push(editorList(node, false));
                break;
            case 'orderedList':
                blocks.push(editorList(node, true));
                break;
            case 'taskList':
                blocks.push(editorList(node, false));
                break;
            case 'blockquote':
                blocks.push({ type: 'blockquote', blocks: editorBlocks(node.content || []) });
                break;
            case 'callout':
                blocks.push({
                    type: 'callout',
                    kind: node.attrs?.calloutType || 'note',
                    blocks: editorBlocks(node.content || [])
                });
                break;
            case 'codeBlock':
                blocks.push({
                    type: 'code',
                    language: node.attrs?.language || '',
                    code: (node.content || []).map(textFromNode).join('').replace(/\n$/, '')
                });
                break;
            case 'horizontalRule':
                blocks.push({ type: 'thematicBreak' });
                break;
            case 'table':
                blocks.push(editorTable(node));
                break;
            case 'image': {
                const src = safeUrl(node.attrs?.src);
                const inlines = src
                    ? [{ kind: 'image', src, alt: node.attrs?.alt || '', title: node.attrs?.title || '' }]
                    : [];
                blocks.push({ type: 'paragraph', inlines });
                break;
            }
            default:
                if (node.type === 'text') {
                    blocks.push({ type: 'paragraph', inlines: [{ kind: 'text', text: node.text || '', marks: [] }] });
                } else if (node.content?.length) {
                    blocks.push(...editorBlocks(node.content));
                } else if (node.text) {
                    blocks.push({ type: 'paragraph', inlines: [{ kind: 'text', text: node.text, marks: [] }] });
                }
                break;
        }
    }
    return blocks;
}

export function editorJsonToDocument(json) {
    const root = json?.type === 'doc' ? json : { type: 'doc', content: json?.content || [] };
    return { type: 'document', blocks: editorBlocks(root.content || []) };
}

function renderInline(inline) {
    if (inline.kind === 'break') return '<br>';
    if (inline.kind === 'checkbox') return '';
    if (inline.kind === 'image') {
        const title = inline.title ? ` title="${escapeHtml(inline.title)}"` : '';
        return `<img src="${escapeHtml(inline.src)}" alt="${escapeHtml(inline.alt || '')}"${title}>`;
    }
    if (inline.kind === 'math') {
        const latex = escapeHtml(inline.latex || '');
        return `<span data-inline-math="true" data-latex="${latex}">$${latex}$</span>`;
    }
    if (inline.kind !== 'text') return '';
    const marks = inline.marks || [];
    const has = (type) => marks.find((mark) => mark.type === type);
    let html = escapeHtml(inline.text || '');
    if (has('code')) html = `<code>${html}</code>`;
    if (has('bold')) html = `<strong>${html}</strong>`;
    if (has('italic')) html = `<em>${html}</em>`;
    if (has('strike')) html = `<s>${html}</s>`;
    if (has('underline')) html = `<u>${html}</u>`;
    if (has('sub')) html = `<sub>${html}</sub>`;
    if (has('sup')) html = `<sup>${html}</sup>`;
    const highlight = has('highlight');
    if (highlight) {
        const style = highlight.color ? ` style="background-color: ${highlight.color}; color: inherit"` : '';
        html = `<mark${style}>${html}</mark>`;
    }
    const color = has('color');
    if (color) html = `<span style="color: ${color.color}">${html}</span>`;
    const link = has('link');
    if (link) {
        const title = link.title ? ` title="${escapeHtml(link.title)}"` : '';
        html = `<a href="${escapeHtml(link.href)}"${title}>${html}</a>`;
    }
    return html;
}

const renderInlines = (inlines = []) => inlines.map(renderInline).join('');

function renderListItemBlocks(blocks) {
    if (!blocks?.length) return '';
    const [first, ...rest] = blocks;
    let head = '';
    if (first.type === 'paragraph') {
        head = renderInlines(first.inlines);
    } else {
        head = renderBlock(first);
    }
    const tail = rest.map(renderBlock).join('\n');
    return tail ? `${head}\n${tail}` : head;
}

function renderList(block) {
    const tag = block.ordered ? 'ol' : 'ul';
    const start = block.ordered && block.start && block.start !== 1 ? ` start="${block.start}"` : '';
    const listAttrs = block.task ? ' class="task-list" data-type="taskList"' : '';
    const items = block.items
        .map((item) => {
            if (item.task) {
                return `<li data-type="taskItem" data-checked="${item.checked ? 'true' : 'false'}" class="task-list-item"><label><input type="checkbox"${
                    item.checked ? ' checked' : ''
                } disabled><span></span></label><div>\n${item.blocks.map(renderBlock).join('\n')}\n</div></li>`;
            }
            return `<li>${renderListItemBlocks(item.blocks)}</li>`;
        })
        .join('\n');
    return `<${tag}${start}${listAttrs}>\n${items}\n</${tag}>`;
}

function renderTable(block) {
    const renderCell = (cell, isHeader) => {
        const tag = isHeader ? 'th' : 'td';
        const attrs = [
            cell.align ? ` align="${cell.align}" style="text-align: ${cell.align}"` : '',
            cell.colspan > 1 ? ` colspan="${cell.colspan}"` : '',
            cell.rowspan > 1 ? ` rowspan="${cell.rowspan}"` : ''
        ].join('');
        return `<${tag}${attrs}>${renderInlines(cell.inlines)}</${tag}>`;
    };
    const headerRows = block.rows.filter((row) => row.header);
    const bodyRows = block.rows.filter((row) => !row.header);
    const thead = headerRows.length
        ? `<thead>\n${headerRows.map((row) => `<tr>${row.cells.map((cell) => renderCell(cell, true)).join('')}</tr>`).join('\n')}\n</thead>`
        : '';
    const tbody = bodyRows.length
        ? `<tbody>\n${bodyRows.map((row) => `<tr>${row.cells.map((cell) => renderCell(cell, false)).join('')}</tr>`).join('\n')}\n</tbody>`
        : '';
    return `<table>${thead}${tbody}</table>`;
}

function renderBlock(block) {
    switch (block.type) {
        case 'heading':
            return `<h${block.level}>${renderInlines(block.inlines)}</h${block.level}>`;
        case 'paragraph':
            return `<p>${renderInlines(block.inlines)}</p>`;
        case 'list':
            return renderList(block);
        case 'blockquote':
            return `<blockquote>\n${block.blocks.map(renderBlock).join('\n')}\n</blockquote>`;
        case 'callout':
            return `<div class="callout callout-${escapeHtml(block.kind || 'note')}" data-callout="${escapeHtml(
                block.kind || 'note'
            )}">\n${block.blocks.map(renderBlock).join('\n')}\n</div>`;
        case 'code': {
            const lang = block.language ? ` class="language-${escapeHtml(block.language)}"` : '';
            return `<pre><code${lang}>${escapeHtml(block.code || '')}</code></pre>`;
        }
        case 'table':
            return renderTable(block);
        case 'thematicBreak':
            return '<hr>';
        case 'html':
            return DOMPurify.sanitize(String(block.html || ''));
        default:
            return '';
    }
}

export function documentToHtml(documentModel) {
    return (documentModel?.blocks || []).map(renderBlock).filter(Boolean).join('\n');
}

export const PRINT_CSS = `
@page { size: A4; margin: 18mm; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body {
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  line-height: 1.65;
  color: #16181d;
  max-width: 800px;
  margin: 40px auto;
  padding: 0 24px;
  overflow-wrap: anywhere;
}
h1, h2, h3, h4, h5, h6 { line-height: 1.25; margin: 1.35em 0 0.55em; break-after: avoid-page; page-break-after: avoid; }
h1 { font-size: 1.9em; }
h2 { font-size: 1.5em; }
h3 { font-size: 1.25em; }
h4 { font-size: 1.1em; }
h5, h6 { font-size: 1em; }
p { margin: 0 0 0.8em; orphans: 3; widows: 3; }
ul, ol { margin: 0.5em 0 0.9em; padding-left: 1.65em; }
li { margin: 0.2em 0; }
li > p { margin: 0.25em 0; }
ul.task-list { list-style: none; padding-left: 0; }
li.task-list-item { display: flex; align-items: flex-start; gap: 0.5em; }
li.task-list-item > label { flex: 0 0 auto; margin-top: 0.34em; user-select: none; }
li.task-list-item > div { flex: 1 1 auto; min-width: 0; }
li.task-list-item > div > p:first-child { margin-top: 0; }
blockquote { margin: 1em 0; padding: 0.2em 0 0.2em 1em; border-left: 3px solid #94a3b8; color: #475569; break-inside: avoid-page; }
pre { background: #f4f6f8; border: 1px solid #d9dee5; border-radius: 8px; padding: 12px 14px; margin: 1em 0; overflow-x: auto; white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; }
pre code { background: transparent; border: 0; padding: 0; font-size: 0.9em; white-space: inherit; }
code { background: #f1f3f6; border: 1px solid #e1e5eb; border-radius: 4px; padding: 0.1em 0.32em; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.9em; }
table { width: 100%; max-width: 100%; border-collapse: collapse; margin: 1em 0; table-layout: fixed; }
thead { display: table-header-group; }
tr { break-inside: avoid-page; page-break-inside: avoid; }
th, td { border: 1px solid #cfd6df; padding: 0.45em 0.6em; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
th { background: #f1f3f6; font-weight: 650; }
img { max-width: 100%; height: auto; break-inside: avoid-page; }
hr { border: 0; border-top: 1px solid #cfd6df; margin: 1.4em 0; }
a { color: #1d4ed8; }
mark { padding: 0 0.15em; border-radius: 3px; }
.callout { border: 1px solid #cfd6df; border-left: 4px solid #2563eb; border-radius: 8px; padding: 0.7em 1em; margin: 1em 0; }
@media print {
  body { max-width: none; margin: 0; padding: 0; }
  a { color: inherit; }
  pre, table, blockquote { box-shadow: none; }
}
`.trim();

export function renderStandaloneHtml(documentModel, { title = '', includeTitle = true } = {}) {
    const safeTitle = String(title || 'Note');
    const titleHeading = includeTitle && title ? `<h1 class="note-title">${escapeHtml(title)}</h1>\n` : '';
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(safeTitle)}</title>
<style>${PRINT_CSS}</style>
</head>
<body>
${titleHeading}${documentToHtml(documentModel)}
</body>
</html>`;
}

export const documentToText = (documentModel) => {
    const inlineText = (inlines = []) =>
        inlines
            .map((inline) => {
                if (inline.kind === 'break') return '\n';
                if (inline.kind === 'image') return inline.alt || '';
                if (inline.kind === 'math') return `$${inline.latex || ''}$`;
                if (inline.kind === 'checkbox') return '';
                return inline.text || '';
            })
            .join('');
    const blockText = (block) => {
        switch (block.type) {
            case 'heading':
            case 'paragraph':
                return inlineText(block.inlines);
            case 'list':
                return block.items
                    .map((item) => {
                        const prefix = item.task ? `[${item.checked ? 'x' : ' '}] ` : block.ordered ? '1. ' : '- ';
                        return prefix + blockText({ type: 'paragraph', inlines: item.blocks[0]?.inlines || [] });
                    })
                    .join('\n');
            case 'blockquote':
                return block.blocks.map(blockText).join('\n');
            case 'callout':
                return block.blocks.map(blockText).join('\n');
            case 'code':
                return block.code || '';
            case 'table':
                return block.rows
                    .map((row) => row.cells.map((cell) => inlineText(cell.inlines)).join(' | '))
                    .join('\n');
            default:
                return '';
        }
    };
    return (documentModel?.blocks || []).map(blockText).filter(Boolean).join('\n\n');
};

export const MAX_MODEL_DEPTH = MAX_INLINE_DEPTH;
