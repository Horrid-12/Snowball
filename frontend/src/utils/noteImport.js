import TurndownService from 'turndown/lib/turndown.browser.es.js';
import { gfm } from 'turndown-plugin-gfm/lib/turndown-plugin-gfm.es.js';

const CHECKBOX_RE = /^(\s*)([-*+]|\d+[.)])\s+(?:\*\*)?(?:☒|☑|\[[xX]\])(?:\*\*)?\s*/gm;
const EMPTY_CHECKBOX_RE = /^(\s*)([-*+]|\d+[.)])\s+(?:\*\*)?(?:☐|\[ \])(?:\*\*)?\s*/gm;
const TASK_SPACING_RE = /^(\s*)([-*+]|\d+[.)])\s+\[([ xX])\]\s*/gm;
const LIST_SPACING_RE = /^(\s*)([-*+]|\d+[.)])\s{2,}/gm;

export function normalizeMarkdown(markdown) {
    let text = String(markdown || '').replace(/\r\n?/g, '\n');
    text = text.replace(CHECKBOX_RE, '$1$2 [x] ');
    text = text.replace(EMPTY_CHECKBOX_RE, '$1$2 [ ] ');
    text = text.replace(TASK_SPACING_RE, '$1$2 [$3] ');
    text = text.replace(LIST_SPACING_RE, '$1$2 ');
    text = text.replace(/[ \t]+$/gm, '');
    text = text.replace(/\n{3,}/g, '\n\n');
    return text.trim();
}

export function createTurndownService() {
    const service = new TurndownService({
        headingStyle: 'atx',
        hr: '---',
        bulletListMarker: '-',
        codeBlockStyle: 'fenced',
        fence: '```',
        emDelimiter: '*',
        strongDelimiter: '**',
        linkStyle: 'inlined',
        br: '  \n'
    });
    service.use(gfm);
    service.remove(['head', 'style', 'script', 'noscript', 'template', 'title']);

    service.addRule('snowballCodeBlock', {
        filter: 'pre',
        replacement: (_content, node) => {
            const codeNode = node.firstChild?.nodeName === 'CODE' ? node.firstChild : node;
            const text = String(codeNode.textContent || '').replace(/\n$/, '');
            const className = String(codeNode.getAttribute?.('class') || '');
            const language = className.match(/(?:^|\s)language-([\w+-]+)/)?.[1] || '';
            return `\n\n\`\`\`${language}\n${text}\n\`\`\`\n\n`;
        }
    });
    service.addRule('snowballTableCell', {
        filter: ['th', 'td'],
        replacement: (content, node) => {
            const clean = String(content || '')
                .replace(/\s*\n+\s*/g, ' ')
                .replace(/\|/g, '\\|')
                .trim();
            const first = !node.previousElementSibling;
            return `${first ? '| ' : ' '}${clean} |`;
        }
    });
    service.addRule('snowballCheckbox', {
        filter: (node) => node.nodeName === 'INPUT' && String(node.getAttribute('type') || '').toLowerCase() === 'checkbox',
        replacement: (_content, node) => (node.checked || node.hasAttribute?.('checked') ? '[x] ' : '[ ] ')
    });
    service.addRule('snowballStrikethrough', {
        filter: ['del', 's', 'strike'],
        replacement: (content) => `~~${content}~~`
    });
    service.addRule('snowballUnderline', {
        filter: 'u',
        replacement: (content) => `<u>${content}</u>`
    });
    service.addRule('snowballHighlight', {
        filter: 'mark',
        replacement: (content) => `==${content}==`
    });
    service.addRule('snowballColorSpan', {
        filter: (node) => {
            if (node.nodeName !== 'SPAN' || !node.style) return false;
            return Boolean(node.style.color);
        },
        replacement: (content, node) => {
            const color = String(node.style.color || '').trim();
            if (!/^(#[0-9a-f]{3,8}|rgba?\([0-9.,\s%]+\)|[a-z]{3,24})$/i.test(color)) return content;
            return `<span style="color: ${color}">${content}</span>`;
        }
    });
    return service;
}

let turndownService = null;
const getTurndown = () => {
    turndownService ??= createTurndownService();
    return turndownService;
};

export function htmlToMarkdown(html) {
    return normalizeMarkdown(getTurndown().turndown(String(html || '')));
}

const MAMMOTH_STYLE_MAP = [
    "p[style-name='Code Block'] => pre:separator('\\n')",
    "p[style-name='Snowball Quote'] => blockquote:fresh",
    "r[style-name='Inline Code'] => code",
    'u => u',
    'highlight => mark'
];

export async function docxToMarkdown(arrayBuffer) {
    const mod = await import('mammoth');
    const mammoth = mod.default || mod;
    const input =
        typeof Buffer !== 'undefined' && typeof process !== 'undefined' && process.versions?.node
            ? { buffer: Buffer.from(arrayBuffer) }
            : { arrayBuffer };
    const result = await mammoth.convertToHtml(input, { styleMap: MAMMOTH_STYLE_MAP });
    return htmlToMarkdown(result.value);
}

export async function htmlFileToMarkdown(html) {
    return htmlToMarkdown(html);
}

// --------------------------------------------------------------- PDF import

const safePdfLinkUrl = (value) => {
    const raw = String(value || '').trim();
    return /^(?:https?:|mailto:|tel:)/i.test(raw) ? raw : '';
};

function linkAnnotationsFromPdf(annotations = []) {
    const links = [];
    for (const annotation of annotations || []) {
        if (annotation?.subtype !== 'Link') continue;
        const url = safePdfLinkUrl(annotation.url || annotation.unsafeUrl);
        const rect = annotation.rect;
        if (!url || !Array.isArray(rect) || rect.length < 4) continue;
        const [x0, y0, x1, y1] = rect.slice(0, 4).map(Number);
        if (![x0, y0, x1, y1].every(Number.isFinite)) continue;
        links.push({
            url,
            x0: Math.min(x0, x1),
            x1: Math.max(x0, x1),
            y0: Math.min(y0, y1),
            y1: Math.max(y0, y1)
        });
    }
    return links;
}

function renderLinkedEntryText(entry, links) {
    if (!links.length || !entry.text || !entry.width) return entry.text;
    const size = entry.fontSize || 10;
    const y0 = entry.y - size * 0.2;
    const y1 = entry.y + size * 0.95;
    const x0 = entry.x;
    const x1 = entry.x + entry.width;
    const active = links.filter(
        (link) => Math.min(y1, link.y1) - Math.max(y0, link.y0) >= size * 0.25 && link.x1 > x0 && link.x0 < x1
    );
    if (!active.length) return entry.text;

    const chars = Array.from(entry.text);
    const charWidth = entry.width / chars.length;
    const urls = chars.map((_, index) => {
        const center = x0 + (index + 0.5) * charWidth;
        return active.find((link) => center >= link.x0 && center <= link.x1)?.url || '';
    });

    let output = '';
    let index = 0;
    while (index < chars.length) {
        const url = urls[index];
        let end = index + 1;
        while (end < chars.length && urls[end] === url) end += 1;
        const segment = chars.slice(index, end).join('');
        if (!url) {
            output += segment;
        } else {
            const match = segment.match(/^(\s*)([\s\S]*?)(\s*)$/);
            const lead = match?.[1] || '';
            const core = match?.[2] || '';
            const trail = match?.[3] || '';
            if (!core) {
                output += segment;
            } else {
                const label = core.replace(/([\\[\]])/g, '\\$1');
                const destination = url.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\s/g, '%20');
                output += `${lead}[${label}](${destination})${trail}`;
            }
        }
        index = end;
    }
    return output;
}

export function linesFromPdfItems(
    items = [],
    { page = 1, pageWidth = 0, pageHeight = 0, annotations = [] } = {}
) {
    const links = linkAnnotationsFromPdf(annotations);
    const parsed = [];
    for (const item of items) {
        const text = String(item.str ?? item.text ?? '');
        if (!text.trim()) continue;
        const transform = item.transform || [1, 0, 0, 1, 0, 0];
        const fontSize =
            Math.hypot(transform[2] || 0, transform[3] || 0) ||
            Math.hypot(transform[0] || 0, transform[1] || 0) ||
            Number(item.height) ||
            10;
        parsed.push({
            text,
            x: Number(transform[4]) || 0,
            y: Number(transform[5]) || 0,
            width: Number(item.width) || 0,
            fontSize,
            isBold: /bold|black|heavy|semibold/i.test(String(item.fontName || '')),
            page
        });
    }
    parsed.sort((a, b) => b.y - a.y || a.x - b.x);
    const rows = [];
    for (const item of parsed) {
        const tolerance = Math.max(2, Math.min(item.fontSize, 12) * 0.35);
        const row = rows.find((candidate) => Math.abs(candidate.y - item.y) <= tolerance);
        if (row) {
            row.items.push(item);
            row.y = row.items.reduce((sum, entry) => sum + entry.y, 0) / row.items.length;
        } else {
            rows.push({ y: item.y, items: [item] });
        }
    }

    return rows
        .sort((a, b) => b.y - a.y)
        .map((row) => {
            const entries = row.items.sort((a, b) => a.x - b.x);
            let text = '';
            let previousEnd = null;
            for (const entry of entries) {
                if (
                    text &&
                    previousEnd !== null &&
                    entry.x - previousEnd > entry.fontSize * 0.22 &&
                    !/\s$/.test(text) &&
                    !/^\s/.test(entry.text)
                ) {
                    text += ' ';
                }
                text += renderLinkedEntryText(entry, links);
                previousEnd = entry.x + entry.width;
            }
            text = text.replace(/\s+/g, ' ').trim();
            const weightedSize = entries.reduce((sum, entry) => sum + entry.fontSize * Math.max(1, entry.text.trim().length), 0);
            const totalWeight = entries.reduce((sum, entry) => sum + Math.max(1, entry.text.trim().length), 0);
            const boldWeight = entries.filter((entry) => entry.isBold).reduce((sum, entry) => sum + Math.max(1, entry.text.trim().length), 0);
            return {
                text,
                x: entries[0].x,
                y: row.y,
                fontSize: totalWeight ? weightedSize / totalWeight : entries[0].fontSize,
                isBold: totalWeight ? boldWeight / totalWeight > 0.5 : false,
                page,
                pageWidth,
                pageHeight
            };
        })
        .filter((line) => line.text);
}

function weightedMedian(values, weightOf = (value) => value.weight || 1) {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a.value - b.value);
    const total = sorted.reduce((sum, entry) => sum + weightOf(entry), 0);
    let cumulative = 0;
    for (const entry of sorted) {
        cumulative += weightOf(entry);
        if (cumulative >= total / 2) return entry.value;
    }
    return sorted[sorted.length - 1].value;
}

const LIST_PREFIX_RE = /^([•●○▪◦·\-*–—])\s+(.*)$/;
const ORDERED_PREFIX_RE = /^(\d+)[.)]\s+(.*)$/;

function matchListPrefix(text) {
    const task = text.match(/^(?:\[([ xX])\]|([☐☒☑]))\s+(.*)$/);
    if (task) {
        return {
            ordered: false,
            number: null,
            task: true,
            checked: task[1] ? /x/i.test(task[1]) : task[2] !== '☐',
            text: task[3].trim()
        };
    }
    const bullet = text.match(LIST_PREFIX_RE);
    if (bullet) return { ordered: false, number: null, text: bullet[2].trim() };
    const ordered = text.match(ORDERED_PREFIX_RE);
    if (ordered) return { ordered: true, number: Number(ordered[1]) || 1, text: ordered[2].trim() };
    return null;
}

function headingLevelForRatio(ratio, line) {
    if (ratio >= 1.6) return 1;
    if (ratio >= 1.32) return 2;
    if (ratio >= 1.14) return 3;
    if (line.isBold && ratio >= 1.03 && line.text.length <= 140 && !/[.!?]$/.test(line.text)) return 4;
    return 0;
}

function looksLikePageNumber(line) {
    if (!/^(?:\d{1,4}|page\s+\d{1,4}(?:\s+of\s+\d{1,4})?|\d{1,4}\s*\/\s*\d{1,4})$/i.test(line.text.trim())) return false;
    if (!line.pageHeight) return false;
    const fromBottom = line.y;
    const fromTop = line.pageHeight - line.y;
    return fromBottom < line.pageHeight * 0.12 || fromTop < line.pageHeight * 0.12;
}

export function reconstructMarkdownFromPdfPages(pageInput) {
    const pages = Array.isArray(pageInput?.[0]) ? pageInput : [pageInput || []];
    const lines = pages.flat().filter(Boolean);
    if (!lines.length) return '';
    const textLines = lines.filter((line) => !line.isImage && line.text);

    const bodySize =
        weightedMedian(
            textLines.map((line) => ({
                value: Math.round((line.fontSize || 10) * 10) / 10,
                weight: Math.max(1, line.text.length)
            }))
        ) || 10;

    const spacingCandidates = [];
    for (const pageLines of pages) {
        const usable = pageLines.filter((line) => !line?.isImage && line?.text && !looksLikePageNumber(line));
        for (let i = 1; i < usable.length; i += 1) {
            const previous = usable[i - 1];
            const current = usable[i];
            if (previous.page !== current.page && current.page !== undefined && previous.page !== undefined) continue;
            const gap = previous.y - current.y;
            if (gap > 0 && gap <= bodySize * 2.6 && Math.abs(previous.fontSize - bodySize) <= bodySize * 0.2) {
                spacingCandidates.push({ value: gap, weight: 1 });
            }
        }
    }
    const lineSpacing = weightedMedian(spacingCandidates) || bodySize * 1.4;
    const paragraphGapThreshold = lineSpacing * 1.18;

    const bodyX = textLines
        .filter((line) => !looksLikePageNumber(line) && Math.abs((line.fontSize || bodySize) - bodySize) <= bodySize * 0.15)
        .map((line) => line.x)
        .sort((a, b) => a - b);
    const baseLeft = bodyX.length
        ? bodyX[Math.floor(bodyX.length * 0.1)]
        : Math.min(...textLines.map((line) => line.x || 0), 0);

    const blocks = [];
    let activeParagraph = null;
    let activeList = null;
    let lastLine = null;
    let lastListContentX = null;

    const flushParagraph = () => {
        if (!activeParagraph) return;
        const text = activeParagraph.text.trim();
        if (text) blocks.push({ type: 'paragraph', text });
        activeParagraph = null;
    };
    const flushList = () => {
        if (!activeList || !activeList.items.length) {
            activeList = null;
            return;
        }
        const markdown = activeList.items
            .map((item) => {
                const indent = '  '.repeat(Math.max(0, item.level));
                const marker = item.ordered ? `${item.number}.` : item.task ? `- [${item.checked ? 'x' : ' '}]` : '-';
                return `${indent}${marker} ${item.text.trim()}`;
            })
            .join('\n');
        blocks.push({ type: 'list', text: markdown });
        activeList = null;
        lastListContentX = null;
    };

    for (const line of lines) {
        if (line.isImage) {
            flushParagraph();
            flushList();
            if (line.markdown) blocks.push({ type: 'image', text: line.markdown });
            lastLine = null;
            continue;
        }
        if (!line.text || looksLikePageNumber(line)) continue;
        const text = line.text.trim();
        if (!text) continue;
        const ratio = (line.fontSize || bodySize) / bodySize;
        const headingLevel = headingLevelForRatio(ratio, line);
        const pageChanged = lastLine && line.page !== undefined && lastLine.page !== undefined && line.page !== lastLine.page;
        const gap = lastLine && !pageChanged ? lastLine.y - line.y : null;

        if (headingLevel > 0) {
            flushParagraph();
            flushList();
            blocks.push({ type: 'heading', level: headingLevel, text });
            lastLine = line;
            continue;
        }

        const listPrefix = matchListPrefix(text);
        if (listPrefix) {
            flushParagraph();
            const indentPx = Math.max(0, line.x - baseLeft);
            const level = Math.min(6, Math.max(0, Math.round(indentPx / Math.max(bodySize * 1.45, 12))));
            if (!activeList) activeList = { items: [] };
            activeList.items.push({
                level,
                ordered: listPrefix.ordered,
                number: listPrefix.number,
                task: Boolean(listPrefix.task),
                checked: Boolean(listPrefix.checked),
                text: listPrefix.text
            });
            lastListContentX = line.x + Math.max(bodySize * 1.2, 14);
            lastLine = line;
            continue;
        }

        if (activeList) {
            const lastItem = activeList.items[activeList.items.length - 1];
            const isContinuation =
                lastItem &&
                (pageChanged || gap === null || gap <= lineSpacing * 1.5) &&
                (lastListContentX === null || line.x >= (lastListContentX || 0) - bodySize * 1.6) &&
                !(gap !== null && gap > lineSpacing * 1.75);
            if (isContinuation) {
                lastItem.text = `${lastItem.text} ${text}`.trim();
                lastLine = line;
                continue;
            }
            flushList();
        }

        const startsNewParagraph =
            !activeParagraph || pageChanged || gap === null ? !activeParagraph : gap > paragraphGapThreshold;
        if (startsNewParagraph) {
            flushParagraph();
            activeParagraph = { text };
        } else {
            activeParagraph.text = `${activeParagraph.text} ${text}`.trim();
        }
        lastLine = line;
    }

    flushParagraph();
    flushList();

    return blocks
        .map((block) =>
            block.type === 'heading' ? `${'#'.repeat(block.level)} ${block.text}` : block.text
        )
        .join('\n\n')
        .trim();
}

const PDF_IMAGE_OPS = {
    save: 10,
    restore: 11,
    transform: 12,
    paintFormXObjectBegin: 74,
    paintFormXObjectEnd: 75,
    paintImageXObject: 85,
    paintInlineImageXObject: 86
};

function applyPdfTransform(matrix, x, y) {
    return {
        x: x * matrix[0] + y * matrix[2] + matrix[4],
        y: x * matrix[1] + y * matrix[3] + matrix[5]
    };
}

function composePdfTransforms(outer, inner) {
    const [a1, b1, c1, d1, e1, f1] = outer;
    const [a2, b2, c2, d2, e2, f2] = inner;
    return [
        a1 * a2 + c1 * b2,
        b1 * a2 + d1 * b2,
        a1 * c2 + c1 * d2,
        b1 * c2 + d1 * d2,
        a1 * e2 + c1 * f2 + e1,
        b1 * e2 + d1 * f2 + f1
    ];
}

function imageRectFromTransform(ctm) {
    const corners = [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1]
    ].map(([x, y]) => applyPdfTransform(ctm, x, y));
    const xs = corners.map((point) => point.x);
    const ys = corners.map((point) => point.y);
    const x0 = Math.min(...xs);
    const x1 = Math.max(...xs);
    const y0 = Math.min(...ys);
    const y1 = Math.max(...ys);
    if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) {
        return null;
    }
    if (x1 - x0 < 0.5 || y1 - y0 < 0.5) return null;
    return { x0, x1, y0, y1 };
}

function imagePlacementsFromOperatorList(operatorList) {
    const fnArray = operatorList?.fnArray || [];
    const argsArray = operatorList?.argsArray || [];
    const stack = [];
    let ctm = [1, 0, 0, 1, 0, 0];
    const placements = [];

    for (let index = 0; index < fnArray.length; index += 1) {
        const fn = fnArray[index];
        const args = argsArray[index];
        if (fn === PDF_IMAGE_OPS.save) {
            stack.push(ctm);
        } else if (fn === PDF_IMAGE_OPS.restore) {
            if (stack.length) ctm = stack.pop();
        } else if (fn === PDF_IMAGE_OPS.transform) {
            if (Array.isArray(args) && args.length >= 6) {
                ctm = composePdfTransforms(ctm, args.slice(0, 6).map(Number));
            }
        } else if (fn === PDF_IMAGE_OPS.paintFormXObjectBegin) {
            stack.push(ctm);
            if (Array.isArray(args?.[0]) && args[0].length >= 6) {
                ctm = composePdfTransforms(ctm, args[0].slice(0, 6).map(Number));
            }
        } else if (fn === PDF_IMAGE_OPS.paintFormXObjectEnd) {
            if (stack.length) ctm = stack.pop();
        } else if (fn === PDF_IMAGE_OPS.paintImageXObject) {
            const objectId = typeof args?.[0] === 'string' ? args[0] : '';
            const rect = imageRectFromTransform(ctm);
            if (objectId && rect) placements.push({ objectId, rect });
        } else if (fn === PDF_IMAGE_OPS.paintInlineImageXObject) {
            const imgData = args?.[0];
            const rect = imageRectFromTransform(ctm);
            if (imgData && rect) placements.push({ imgData, rect });
        }
    }
    return placements;
}

async function loadPageImageData(page, objectId) {
    const pool = objectId.startsWith('g_') ? page.commonObjs : page.objs;
    if (!pool || typeof pool.get !== 'function') return null;
    if (typeof pool.has === 'function' && pool.has(objectId)) return pool.get(objectId) || null;
    return new Promise((resolve) => {
        let settled = false;
        const finish = (value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(value || null);
        };
        const timer = setTimeout(() => finish(null), 4000);
        try {
            pool.get(objectId, (value) => finish(value), () => finish(null));
        } catch {
            finish(null);
        }
    });
}

function imageDataToRgba(imgData) {
    const width = Number(imgData?.width) || 0;
    const height = Number(imgData?.height) || 0;
    const raw = imgData?.data;
    if (!width || !height || !raw) return null;
    const bytes =
        raw instanceof Uint8Array
            ? raw
            : raw instanceof Uint8ClampedArray
              ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
              : new Uint8Array(raw);
    const kind = imgData.kind;
    if (kind === 3) {
        if (bytes.length < width * height * 4) return null;
        return { width, height, rgba: bytes.subarray(0, width * height * 4) };
    }
    if (kind === 2) {
        if (bytes.length < width * height * 3) return null;
        const rgba = new Uint8Array(width * height * 4);
        let target = 0;
        for (let source = 0; source < width * height * 3; source += 3) {
            rgba[target++] = bytes[source];
            rgba[target++] = bytes[source + 1];
            rgba[target++] = bytes[source + 2];
            rgba[target++] = 255;
        }
        return { width, height, rgba };
    }
    if (kind === 1) {
        const rowBytes = (width + 7) >> 3;
        if (bytes.length < rowBytes * height) return null;
        const rgba = new Uint8Array(width * height * 4);
        let target = 0;
        for (let y = 0; y < height; y += 1) {
            for (let x = 0; x < width; x += 1) {
                const bit = (bytes[y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1;
                const value = bit ? 255 : 0;
                rgba[target++] = value;
                rgba[target++] = value;
                rgba[target++] = value;
                rgba[target++] = 255;
            }
        }
        return { width, height, rgba };
    }
    return null;
}

async function rasterizeBitmap(bitmap) {
    const width = Number(bitmap?.width) || 0;
    const height = Number(bitmap?.height) || 0;
    if (!width || !height) return null;
    try {
        if (typeof OffscreenCanvas !== 'undefined') {
            const canvas = new OffscreenCanvas(width, height);
            const context = canvas.getContext('2d');
            if (context) {
                context.drawImage(bitmap, 0, 0);
                const data = context.getImageData(0, 0, width, height).data;
                return { width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
            }
        }
    } catch {
        // try the DOM canvas fallback below
    }
    try {
        if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const context = canvas.getContext('2d');
            if (context) {
                context.drawImage(bitmap, 0, 0);
                const data = context.getImageData(0, 0, width, height).data;
                return { width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
            }
        }
    } catch {
        // bitmap cannot be decoded in this environment
    }
    return null;
}

const PNG_CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
        let value = n;
        for (let k = 0; k < 8; k += 1) {
            value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
        }
        table[n] = value >>> 0;
    }
    return table;
})();

function pngCrc32(bytes) {
    let crc = 0xffffffff;
    for (let index = 0; index < bytes.length; index += 1) {
        crc = (crc >>> 8) ^ PNG_CRC_TABLE[(crc ^ bytes[index]) & 0xff];
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
    const typeBytes = new TextEncoder().encode(type);
    const chunk = new Uint8Array(12 + data.length);
    const view = new DataView(chunk.buffer);
    view.setUint32(0, data.length);
    chunk.set(typeBytes, 4);
    chunk.set(data, 8);
    const crcInput = new Uint8Array(4 + data.length);
    crcInput.set(typeBytes, 0);
    crcInput.set(data, 4);
    view.setUint32(8 + data.length, pngCrc32(crcInput));
    return chunk;
}

function bytesToBase64(bytes) {
    if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
        return Buffer.from(bytes).toString('base64');
    }
    let binary = '';
    const chunkSize = 0x8000;
    for (let index = 0; index < bytes.length; index += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
    }
    return btoa(binary);
}

function rgbaToCanvasDataUrl(width, height, rgba) {
    try {
        if (typeof document === 'undefined' || typeof document.createElement !== 'function') return '';
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        if (!context) return '';
        const imageData = context.createImageData(width, height);
        imageData.data.set(rgba);
        context.putImageData(imageData, 0, 0);
        return canvas.toDataURL('image/png');
    } catch {
        return '';
    }
}

async function rgbaToPngDataUrl(width, height, rgba) {
    const stride = width * 4;
    const scanlines = new Uint8Array((stride + 1) * height);
    for (let y = 0; y < height; y += 1) {
        const offset = y * (stride + 1);
        scanlines[offset] = 0;
        scanlines.set(rgba.subarray(y * stride, (y + 1) * stride), offset + 1);
    }
    if (typeof CompressionStream === 'undefined') {
        return rgbaToCanvasDataUrl(width, height, rgba);
    }
    const stream = new Blob([scanlines]).stream().pipeThrough(new CompressionStream('deflate'));
    const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
    const ihdr = new Uint8Array(13);
    const ihdrView = new DataView(ihdr.buffer);
    ihdrView.setUint32(0, width);
    ihdrView.setUint32(4, height);
    ihdr[8] = 8;
    ihdr[9] = 6;
    const chunks = [
        new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
        pngChunk('IHDR', ihdr),
        pngChunk('IDAT', compressed),
        pngChunk('IEND', new Uint8Array(0))
    ];
    const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const png = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        png.set(chunk, offset);
        offset += chunk.length;
    }
    return `data:image/png;base64,${bytesToBase64(png)}`;
}

async function pdfImageToDataUrl(imgData) {
    try {
        if (imgData?.bitmap) {
            const decoded = await rasterizeBitmap(imgData.bitmap);
            if (decoded) return await rgbaToPngDataUrl(decoded.width, decoded.height, decoded.rgba);
        }
        const decoded = imageDataToRgba(imgData);
        if (!decoded) return '';
        return await rgbaToPngDataUrl(decoded.width, decoded.height, decoded.rgba);
    } catch {
        return '';
    }
}

async function pageImageLines(page, options = {}) {
    if (typeof page.getOperatorList !== 'function') return [];
    let operatorList;
    try {
        operatorList = await page.getOperatorList();
    } catch {
        return [];
    }
    const placements = imagePlacementsFromOperatorList(operatorList);
    if (!placements.length) return [];

    const cache = new Map();
    const lines = [];
    for (const placement of placements) {
        let dataUrl = '';
        if (placement.imgData) {
            dataUrl = await pdfImageToDataUrl(placement.imgData);
        } else {
            if (!cache.has(placement.objectId)) {
                cache.set(
                    placement.objectId,
                    loadPageImageData(page, placement.objectId).then((data) => pdfImageToDataUrl(data))
                );
            }
            dataUrl = await cache.get(placement.objectId).catch(() => '');
        }
        if (!dataUrl) continue;
        let source = dataUrl;
        if (typeof options.resolveImage === 'function') {
            try {
                const resolved = await options.resolveImage({ dataUrl, mimeType: 'image/png' });
                if (typeof resolved === 'string' && resolved.trim()) source = resolved.trim();
            } catch {
                // keep the inline image when attachment resolution fails
            }
        }
        lines.push({
            isImage: true,
            markdown: `![Image](${source})`,
            x: placement.rect.x0,
            y: placement.rect.y1,
            page: options.page || 1
        });
    }
    return lines;
}

function pageLinesFromTextContent(textContent, { page, pageWidth, pageHeight, annotations = [] }) {
    return linesFromPdfItems(textContent.items || [], { page, pageWidth, pageHeight, annotations });
}

export async function pdfToMarkdown(arrayBuffer, options = {}) {
    let pdf;
    if (typeof options.loadPdf === 'function') {
        pdf = await options.loadPdf(new Uint8Array(arrayBuffer));
    } else {
        const pdfjs = await import('pdfjs-dist');
        let workerSrc = '';
        try {
            const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
            workerSrc = worker.default;
        } catch {
            workerSrc = '';
        }
        if (workerSrc && pdfjs.GlobalWorkerOptions) pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
        pdf = await pdfjs.getDocument({ data: new Uint8Array(arrayBuffer) }).promise;
    }

    const pages = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        const page = await pdf.getPage(pageNumber);
        const viewport = page.getViewport({ scale: 1 });
        const textContent = await page.getTextContent();
        let annotations = [];
        if (typeof page.getAnnotations === 'function') {
            try {
                annotations = await page.getAnnotations({ intent: 'display' });
            } catch {
                annotations = [];
            }
        }
        const lines = pageLinesFromTextContent(textContent, {
            page: pageNumber,
            pageWidth: viewport.width,
            pageHeight: viewport.height,
            annotations
        });
        const images = await pageImageLines(page, {
            page: pageNumber,
            resolveImage: options.resolveImage
        });
        pages.push([...lines, ...images].sort((a, b) => b.y - a.y || (a.x || 0) - (b.x || 0)));
    }
    return reconstructMarkdownFromPdfPages(pages);
}
