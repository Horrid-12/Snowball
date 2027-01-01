const A4 = { width: 595.28, height: 841.89 };
const MARGIN = { top: 48, right: 48, bottom: 48, left: 48 };
const CONTENT_WIDTH = A4.width - MARGIN.left - MARGIN.right;
const CONTENT_BOTTOM = A4.height - MARGIN.bottom - 18;
const HEADING_SIZES = { 1: 22, 2: 17, 3: 14, 4: 12.5, 5: 11.5, 6: 11 };

const FONT_SPECS = [
    { family: 'DejaVuSans', style: 'normal', file: 'DejaVuSans.ttf' },
    { family: 'DejaVuSans', style: 'bold', file: 'DejaVuSans-Bold.ttf' },
    { family: 'DejaVuSans', style: 'italic', file: 'DejaVuSans-Oblique.ttf' },
    { family: 'DejaVuSans', style: 'bolditalic', file: 'DejaVuSans-BoldOblique.ttf' },
    { family: 'DejaVuSansMono', style: 'normal', file: 'DejaVuSansMono.ttf' },
    { family: 'DejaVuSansMono', style: 'bold', file: 'DejaVuSansMono-Bold.ttf' },
    { family: 'DejaVuSansMono', style: 'italic', file: 'DejaVuSansMono-Oblique.ttf' },
    { family: 'DejaVuSansMono', style: 'bolditalic', file: 'DejaVuSansMono-BoldOblique.ttf' }
];
const FONT_FILES = [...new Set(FONT_SPECS.map((spec) => spec.file))];
let fontDataPromise = null;

const browserBase64 = (bytes) => {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
        const slice = bytes.subarray(i, i + chunk);
        for (let j = 0; j < slice.length; j += 1) binary += String.fromCharCode(slice[j]);
    }
    return btoa(binary);
};

async function loadFontFile(file) {
    const isNode = typeof process !== 'undefined' && Boolean(process.versions?.node);
    if (isNode) {
        const fsModule = 'node:fs/promises';
        const { readFile } = await import(/* @vite-ignore */ fsModule);
        const fontsDir = new URL('../../public/fonts/', import.meta.url);
        const buffer = await readFile(new URL(file, fontsDir));
        return buffer.toString('base64');
    }
    const response = await fetch(`/fonts/${file}`);
    if (!response.ok) throw new Error(`Could not load PDF font ${file}`);
    return browserBase64(new Uint8Array(await response.arrayBuffer()));
}

function loadPdfFonts() {
    if (!fontDataPromise) {
        fontDataPromise = Promise.all(
            FONT_FILES.map(async (file) => [file, await loadFontFile(file)])
        )
            .then((entries) => Object.fromEntries(entries))
            .catch((error) => {
                fontDataPromise = null;
                throw error;
            });
    }
    return fontDataPromise;
}

function registerPdfFonts(doc, fontData) {
    for (const spec of FONT_SPECS) {
        const encoded = fontData[spec.file];
        if (!encoded) throw new Error(`Missing PDF font ${spec.file}`);
        doc.addFileToVFS(spec.file, encoded);
        doc.addFont(spec.file, spec.family, spec.style);
    }
}

const parseColor = (value, fallback = [22, 24, 29]) => {
    if (!value) return fallback;
    const raw = String(value).trim();
    if (/^#[0-9a-f]{3}$/i.test(raw)) {
        return raw
            .slice(1)
            .split('')
            .map((char) => parseInt(char + char, 16));
    }
    if (/^#[0-9a-f]{6}$/i.test(raw)) {
        return [parseInt(raw.slice(1, 3), 16), parseInt(raw.slice(3, 5), 16), parseInt(raw.slice(5, 7), 16)];
    }
    return fallback;
};

const markMap = (inline) => new Map((inline.marks || []).map((mark) => [mark.type, mark]));

function styleForInline(inline, base) {
    const marks = markMap(inline);
    const code = marks.has('code');
    const bold = Boolean(base.bold || marks.has('bold'));
    const italic = Boolean(base.italic || marks.has('italic'));
    const colorMark = marks.get('color');
    const link = marks.get('link');
    const highlight = marks.get('highlight');
    const font = bold && italic ? 'bolditalic' : bold ? 'bold' : italic ? 'italic' : 'normal';
    return {
        family: code ? 'mono' : base.family || 'sans',
        font,
        size: code ? Math.max(8, (base.size || 11) * 0.92) : base.size || 11,
        color: colorMark
            ? parseColor(colorMark.color, base.color || [22, 24, 29])
            : link
              ? [29, 78, 216]
              : code
                ? [51, 65, 85]
                : base.color || [22, 24, 29],
        underline: marks.has('underline') || Boolean(link),
        strike: marks.has('strike'),
        highlight: highlight ? parseColor(highlight.color, [254, 240, 138]) : null,
        link: link?.href || null,
        bold,
        italic
    };
}

function fontOf(style) {
    const family = style.family === 'mono' || style.family === 'courier' ? 'DejaVuSansMono' : 'DejaVuSans';
    const hasBold = Boolean(style.bold || style.font === 'bold' || style.font === 'bolditalic');
    const hasItalic = Boolean(style.italic || style.font === 'italic' || style.font === 'bolditalic');
    const font = hasBold && hasItalic ? 'bolditalic' : hasBold ? 'bold' : hasItalic ? 'italic' : 'normal';
    return { family, style: font };
}

function setStyle(doc, style) {
    const font = fontOf(style);
    doc.setFont(font.family, font.style);
    doc.setFontSize(style.size);
}

function measure(doc, text, style) {
    setStyle(doc, style);
    return doc.getTextWidth(String(text || ''));
}

function wrapPlainCode(doc, text, maxWidth) {
    if (!text) return [''];
    const style = { family: 'mono', font: 'normal', bold: false, italic: false, size: 9 };
    const rows = [];
    let current = '';
    for (const char of Array.from(text)) {
        const candidate = current + char;
        if (current && measure(doc, candidate, style) > maxWidth) {
            rows.push(current);
            current = char;
        } else {
            current = candidate;
        }
    }
    if (current || rows.length === 0) rows.push(current);
    return rows;
}

function wrapInlines(doc, inlines, maxWidth, baseStyle) {
    const limit = Math.max(1, maxWidth);
    const tokens = [];
    for (const inline of inlines || []) {
        if (inline.kind === 'break') {
            tokens.push({ type: 'break' });
            continue;
        }
        if (inline.kind === 'image') {
            continue;
        }
        if (inline.kind === 'math') {
            const style = styleForInline({ kind: 'text', marks: [{ type: 'italic' }] }, baseStyle);
            tokens.push({ type: 'word', text: `$${inline.latex || ''}$`, style });
            continue;
        }
        if (inline.kind !== 'text') continue;
        const style = styleForInline(inline, baseStyle);
        const pieces = String(inline.text || '').split(/(\s+)/);
        for (const piece of pieces) {
            if (!piece) continue;
            if (/^\s+$/.test(piece)) tokens.push({ type: 'space', style });
            else tokens.push({ type: 'word', text: piece, style });
        }
    }

    const flow = [];
    for (const token of tokens) {
        if (token.type === 'word') {
            const last = flow[flow.length - 1];
            if (last && last.type === 'cluster') {
                last.pieces.push({ text: token.text, style: token.style });
            } else {
                flow.push({ type: 'cluster', pieces: [{ text: token.text, style: token.style }] });
            }
        } else if (token.type === 'space') {
            const last = flow[flow.length - 1];
            if (!last || last.type === 'break' || last.type === 'space') continue;
            flow.push({ type: 'space', style: token.style });
        } else if (token.type === 'break') {
            const last = flow[flow.length - 1];
            if (last && last.type === 'space') flow.pop();
            flow.push({ type: 'break' });
        }
    }
    if (flow.length && flow[flow.length - 1].type === 'space') flow.pop();

    const lines = [];
    let segments = [];
    let width = 0;
    let pendingSpace = null;
    let charWidthCache = new Map();

    const flush = (force = false) => {
        if (segments.length === 0 && !force) return;
        lines.push({ segments, width });
        segments = [];
        width = 0;
        pendingSpace = null;
        charWidthCache = new Map();
    };

    const appendSegment = (text, style, segWidth) => {
        if (!text) return;
        const last = segments[segments.length - 1];
        if (last && last.style === style && last.link === (style.link || null)) {
            last.text += text;
            last.width += segWidth;
        } else {
            segments.push({ text, style, width: segWidth, link: style.link || null });
        }
        width += segWidth;
    };

    const charWidth = (style, char) => {
        let cache = charWidthCache.get(style);
        if (!cache) {
            cache = new Map();
            charWidthCache.set(style, cache);
        }
        if (!cache.has(char)) cache.set(char, measure(doc, char, style));
        return cache.get(char);
    };

    for (const item of flow) {
        if (item.type === 'break') {
            flush(true);
            continue;
        }
        if (item.type === 'space') {
            if (segments.length > 0) pendingSpace = item;
            continue;
        }

        for (const piece of item.pieces) {
            if (piece.width === undefined) piece.width = measure(doc, piece.text, piece.style);
        }
        const clusterWidth = item.pieces.reduce((sum, piece) => sum + piece.width, 0);
        const spaceWidth = pendingSpace ? measure(doc, ' ', pendingSpace.style) : 0;

        if (segments.length > 0 && width + spaceWidth + clusterWidth > limit + 1e-6) {
            flush();
        }

        if (clusterWidth <= limit + 1e-6) {
            if (pendingSpace && segments.length > 0) {
                appendSegment(' ', pendingSpace.style, spaceWidth);
            }
            pendingSpace = null;
            for (const piece of item.pieces) appendSegment(piece.text, piece.style, piece.width);
            continue;
        }

        pendingSpace = null;
        if (segments.length > 0) flush();
        for (const piece of item.pieces) {
            for (const char of Array.from(piece.text)) {
                const cw = charWidth(piece.style, char);
                if (width > 0 && width + cw > limit + 1e-6) flush();
                appendSegment(char, piece.style, cw);
            }
        }
    }

    if (segments.length > 0 || lines.length === 0) flush();
    return lines;
}

function drawLine(doc, line, x, baselineY) {
    let cursor = x;
    for (const segment of line.segments) {
        const style = segment.style;
        const segWidth = segment.width;
        if (style.highlight) {
            doc.setFillColor(...style.highlight);
            doc.rect(cursor - 0.8, baselineY - style.size * 0.85, segWidth + 1.6, style.size * 1.15, 'F');
        }
        setStyle(doc, style);
        doc.setTextColor(...style.color);
        doc.text(segment.text, cursor, baselineY, { baseline: 'alphabetic' });
        if (segment.link && typeof doc.link === 'function') {
            doc.link(cursor, baselineY - style.size * 0.85, segWidth, style.size * 1.15, { url: segment.link });
        }
        if (style.underline || style.strike) {
            doc.setDrawColor(...style.color);
            doc.setLineWidth(0.55);
            const lineY = style.strike ? baselineY - style.size * 0.3 : baselineY + 1.8;
            doc.line(cursor, lineY, cursor + segWidth, lineY);
        }
        cursor += segWidth;
    }
}

function plainTextFromInlines(inlines = []) {
    return inlines
        .map((inline) => {
            if (inline.kind === 'break') return '\n';
            if (inline.kind === 'math') return `$${inline.latex || ''}$`;
            if (inline.kind === 'image') return inline.alt || '';
            if (inline.kind === 'checkbox') return '';
            return inline.text || '';
        })
        .join('');
}

export function renderPdfDocument(JsPDF, documentModel, { title = '', fonts } = {}) {
    if (!fonts) throw new Error('PDF export fonts have not been loaded');
    const doc = new JsPDF({ unit: 'pt', format: 'a4', compress: true });
    registerPdfFonts(doc, fonts);
    let y = MARGIN.top;

    const bodyStyle = { size: 11, color: [22, 24, 29] };
    const lineHeightFor = (size) => size * 1.45;
    const rightEdge = MARGIN.left + CONTENT_WIDTH;

    const addPage = () => {
        doc.addPage();
        y = MARGIN.top;
    };

    const ensure = (height) => {
        if (y + height > CONTENT_BOTTOM) addPage();
    };

    const drawParagraphLines = (lines, x, styleSize, options = {}) => {
        const lineHeight = lineHeightFor(styleSize);
        const after = options.after ?? 6;
        for (const line of lines) {
            ensure(lineHeight);
            const baseline = y + styleSize * 0.95;
            if (options.leftBar) {
                doc.setDrawColor(148, 163, 184);
                doc.setLineWidth(2);
                doc.line(x - 10, y - 1, x - 10, y + lineHeight - 1);
            }
            drawLine(doc, line, x, baseline);
            y += lineHeight;
        }
        y += after;
    };

    const renderCode = (block) => {
        const x = MARGIN.left;
        const codeStyle = { family: 'mono', font: 'normal', bold: false, italic: false, size: 9 };
        const innerWidth = CONTENT_WIDTH - 16;
        const codeLineHeight = 13;
        const padding = 5;
        const lines = String(block.code || '')
            .split('\n')
            .flatMap((line) => wrapPlainCode(doc, line, innerWidth));
        ensure(codeLineHeight + padding * 2);
        y += padding;
        for (const line of lines) {
            ensure(codeLineHeight + padding);
            doc.setFillColor(244, 246, 248);
            doc.rect(x, y, CONTENT_WIDTH, codeLineHeight, 'F');
            setStyle(doc, codeStyle);
            doc.setTextColor(30, 41, 59);
            doc.text(line || ' ', x + 8, y + codeLineHeight * 0.75, { baseline: 'alphabetic' });
            y += codeLineHeight;
        }
        y += padding + 4;
    };

    const drawList = (list, depth = 0, options = {}) => {
        const baseIndent = 18 * depth;
        const left = MARGIN.left + (options.indent || 0) + baseIndent;
        const markerWidth = 18;
        let itemIndex = 0;
        for (const item of list.items) {
            const blocks = item.blocks || [];
            const first = blocks[0];
            const marker = item.task ? null : list.ordered ? `${(list.start || 1) + itemIndex}. ` : '• ';
            const markerTextWidth = item.task ? 14 : measure(doc, marker, { ...bodyStyle }) + 4;
            const contentX = Math.min(left + Math.max(markerWidth, markerTextWidth), rightEdge - 1);
            const contentWidth = Math.max(1, rightEdge - contentX);
            const lines =
                first?.type === 'paragraph' || first?.type === 'heading'
                    ? wrapInlines(doc, first.inlines, contentWidth, {
                          ...bodyStyle,
                          bold: first.type === 'heading'
                      })
                    : [{ segments: [], width: 0 }];
            const itemLineHeight = lineHeightFor(bodyStyle.size);
            ensure(itemLineHeight);
            const baseline = y + bodyStyle.size * 0.95;
            if (item.task) {
                const size = 9;
                const bx = left + 1;
                const by = baseline - size + 0.5;
                doc.setDrawColor(71, 85, 105);
                doc.setLineWidth(0.9);
                doc.rect(bx, by, size, size);
                if (item.checked) {
                    doc.line(bx + 1.8, by + size * 0.52, bx + size * 0.43, by + size - 1.8);
                    doc.line(bx + size * 0.43, by + size - 1.8, bx + size - 1.6, by + 1.8);
                }
            } else {
                setStyle(doc, { ...bodyStyle, bold: !list.ordered, italic: false });
                doc.setTextColor(51, 65, 85);
                doc.text(marker, left, baseline, { baseline: 'alphabetic' });
            }
            for (let i = 0; i < lines.length; i += 1) {
                if (i > 0) ensure(itemLineHeight);
                const lineBaseline = y + bodyStyle.size * 0.95;
                drawLine(doc, lines[i], contentX, lineBaseline);
                y += itemLineHeight;
            }
            const rest = first?.type === 'paragraph' || first?.type === 'heading' ? blocks.slice(1) : blocks;
            for (const child of rest) {
                if (child.type === 'list') {
                    drawList(child, depth + 1, { indent: options.indent || 0 });
                } else {
                    renderBlock(child, { indent: contentX - MARGIN.left, listChild: true });
                }
            }
            y += 2;
            itemIndex += 1;
        }
        y += 4;
    };

    const tableLayouts = (block) => {
        const rows = block.rows || [];
        const columnCount = Math.max(
            1,
            ...rows.map((row) => row.cells.reduce((sum, cell) => sum + (cell.colspan || 1), 0))
        );
        const weights = Array.from({ length: columnCount }, () => 8);
        for (const row of rows) {
            let col = 0;
            for (const cell of row.cells) {
                const text = plainTextFromInlines(cell.inlines);
                const index = Math.min(columnCount - 1, col);
                weights[index] = Math.max(weights[index], Math.min(42, text.length));
                col += cell.colspan || 1;
            }
        }
        const totalWeight = weights.reduce((sum, value) => sum + value, 0);
        const colWidths = weights.map((weight) => Math.max(58, (CONTENT_WIDTH * weight) / totalWeight));
        const scale = CONTENT_WIDTH / colWidths.reduce((sum, width) => sum + width, 0);
        for (let i = 0; i < colWidths.length; i += 1) colWidths[i] *= scale;
        const cellPadX = 5;
        const cellPadY = 4;
        const cellStyle = { size: 9.5, color: [22, 24, 29] };
        const layouts = rows.map((row) => {
            let lineCount = 1;
            const cells = [];
            let col = 0;
            for (const cell of row.cells) {
                const width = colWidths[Math.min(columnCount - 1, col)] || colWidths[0];
                const lines = wrapInlines(doc, cell.inlines, Math.max(1, width - cellPadX * 2), {
                    ...cellStyle,
                    bold: Boolean(row.header)
                });
                cells.push({ lines, align: cell.align || 'left', colspan: cell.colspan || 1 });
                lineCount = Math.max(lineCount, lines.length);
                col += cell.colspan || 1;
            }
            return {
                header: Boolean(row.header),
                cells,
                lineCount,
                lineHeight: cellStyle.size * 1.35,
                height: lineCount * cellStyle.size * 1.35 + cellPadY * 2
            };
        });
        return { colWidths, layouts, cellPadX, cellPadY, cellStyle, columnCount };
    };

    const renderTable = (block) => {
        const table = tableLayouts(block);
        const headerLayouts = table.layouts.filter((layout) => layout.header);
        const bodyLayouts = table.layouts.filter((layout) => !layout.header);

        const drawLayoutChunk = (layout, startLine = 0, lineCount = layout.lineCount) => {
            const rowHeight = lineCount * layout.lineHeight + table.cellPadY * 2;
            let x = MARGIN.left;
            const cellLines = [];
            for (let col = 0; col < layout.cells.length; col += 1) {
                const cell = layout.cells[col];
                const width = table.colWidths[Math.min(table.columnCount - 1, col)] || CONTENT_WIDTH;
                if (layout.header) {
                    doc.setFillColor(241, 243, 246);
                    doc.rect(x, y, width, rowHeight, 'F');
                }
                doc.setDrawColor(183, 192, 204);
                doc.setLineWidth(0.6);
                doc.rect(x, y, width, rowHeight);
                cellLines.push({ cell, x, width });
                x += width;
            }
            for (const { cell, x, width } of cellLines) {
                for (let i = 0; i < lineCount; i += 1) {
                    const sourceLine = cell.lines[startLine + i];
                    if (!sourceLine) continue;
                    const baseline = y + table.cellPadY + (i + 0.78) * layout.lineHeight;
                    let lineX = x + table.cellPadX;
                    if (cell.align === 'center')
                        lineX = x + Math.max(table.cellPadX, (width - sourceLine.width) / 2);
                    if (cell.align === 'right')
                        lineX = x + Math.max(table.cellPadX, width - table.cellPadX - sourceLine.width);
                    drawLine(doc, sourceLine, lineX, baseline);
                }
            }
            y += rowHeight;
        };

        const drawHeader = () => {
            for (const layout of headerLayouts) {
                while (y + layout.height > CONTENT_BOTTOM) addPage();
                drawLayoutChunk(layout);
            }
        };

        const newTablePage = () => {
            addPage();
            if (headerLayouts.length) drawHeader();
        };

        ensure(Math.min(table.layouts[0]?.height || 24, CONTENT_BOTTOM - MARGIN.top));
        if (headerLayouts.length) drawHeader();
        for (const layout of bodyLayouts) {
            let startLine = 0;
            while (startLine < layout.lineCount) {
                const available = CONTENT_BOTTOM - y;
                const maxLines = Math.floor((available - table.cellPadY * 2) / layout.lineHeight);
                if (maxLines < 1) {
                    newTablePage();
                    continue;
                }
                if (layout.height <= available) {
                    drawLayoutChunk(layout, startLine, layout.lineCount - startLine);
                    startLine = layout.lineCount;
                    break;
                }
                if (maxLines >= 1 && maxLines < layout.lineCount - startLine) {
                    drawLayoutChunk(layout, startLine, maxLines);
                    startLine += maxLines;
                    if (startLine < layout.lineCount) newTablePage();
                } else {
                    newTablePage();
                }
            }
        }
        y += 8;
    };

    function renderBlock(block, context = {}) {
        const indent = context.indent || 0;
        const availableWidth = Math.max(1, CONTENT_WIDTH - indent);
        switch (block.type) {
            case 'heading': {
                const size = HEADING_SIZES[block.level] || bodyStyle.size;
                const before = context.first ? 0 : block.level === 1 ? 10 : 6;
                const lines = wrapInlines(doc, block.inlines, availableWidth, {
                    size,
                    bold: true,
                    color: [15, 23, 42]
                });
                const lineHeight = lineHeightFor(size);
                y += before;
                ensure(lines.length * lineHeight + 22);
                drawParagraphLines(lines, MARGIN.left + indent, size, { after: 5 });
                break;
            }
            case 'paragraph': {
                const baseStyle = context.quote
                    ? { ...bodyStyle, color: [71, 85, 105], italic: true }
                    : bodyStyle;
                const lines = wrapInlines(doc, block.inlines, availableWidth, baseStyle);
                drawParagraphLines(lines, MARGIN.left + indent, baseStyle.size, {
                    leftBar: Boolean(context.quote),
                    after: 5
                });
                break;
            }
            case 'list':
                drawList(block, 0, { indent });
                break;
            case 'blockquote':
                for (const child of block.blocks || []) {
                    renderBlock(child, { indent: indent + 16, quote: true });
                }
                y += 2;
                break;
            case 'callout':
                for (const child of block.blocks || []) {
                    renderBlock(child, { indent: indent + 14 });
                }
                y += 2;
                break;
            case 'code':
                renderCode(block);
                break;
            case 'table':
                renderTable(block);
                break;
            case 'thematicBreak':
                ensure(14);
                doc.setDrawColor(203, 213, 225);
                doc.setLineWidth(0.8);
                doc.line(MARGIN.left, y + 4, rightEdge, y + 4);
                y += 14;
                break;
            case 'html': {
                const text = String(block.html || '')
                    .replace(/<[^>]*>/g, '')
                    .trim();
                if (text) renderBlock({ type: 'paragraph', inlines: [{ kind: 'text', text, marks: [] }] }, context);
                break;
            }
            default:
                break;
        }
    }

    if (title) {
        const size = HEADING_SIZES[1];
        const lines = wrapInlines(doc, [{ kind: 'text', text: title, marks: [] }], CONTENT_WIDTH, {
            size,
            bold: true,
            color: [15, 23, 42]
        });
        drawParagraphLines(lines, MARGIN.left, size, { after: 14 });
    }

    const blocks = documentModel?.blocks || [];
    blocks.forEach((block, index) => renderBlock(block, { first: index === 0 }));

    const pageCount = doc.getNumberOfPages();
    const pageNumberStyle = { family: 'sans', font: 'normal', bold: false, italic: false, size: 8.5 };
    for (let page = 1; page <= pageCount; page += 1) {
        doc.setPage(page);
        setStyle(doc, pageNumberStyle);
        doc.setTextColor(100, 116, 139);
        doc.text(`${page} / ${pageCount}`, A4.width / 2, A4.height - 24, { align: 'center' });
    }

    return doc;
}

export async function buildPdfBlob(documentModel, options = {}) {
    const module = await import('jspdf');
    const JsPDF = module.jsPDF || module.default;
    const fonts = await loadPdfFonts();
    const doc = renderPdfDocument(JsPDF, documentModel, { ...options, fonts });
    try {
        const blob = doc.output('blob');
        if (blob) return blob;
    } catch {
        // fall through to explicit Blob creation
    }
    return new Blob([doc.output('arraybuffer')], { type: 'application/pdf' });
}
