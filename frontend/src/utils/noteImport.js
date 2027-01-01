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

export function linesFromPdfItems(items = [], { page = 1, pageWidth = 0, pageHeight = 0 } = {}) {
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
                text += entry.text;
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

    const bodySize =
        weightedMedian(
            lines.map((line) => ({
                value: Math.round((line.fontSize || 10) * 10) / 10,
                weight: Math.max(1, line.text.length)
            }))
        ) || 10;

    const spacingCandidates = [];
    for (const pageLines of pages) {
        const usable = pageLines.filter((line) => line?.text && !looksLikePageNumber(line));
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

    const bodyX = lines
        .filter((line) => line.text && !looksLikePageNumber(line) && Math.abs((line.fontSize || bodySize) - bodySize) <= bodySize * 0.15)
        .map((line) => line.x)
        .sort((a, b) => a - b);
    const baseLeft = bodyX.length ? bodyX[Math.floor(bodyX.length * 0.1)] : Math.min(...lines.map((line) => line.x || 0));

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
        .map((block) => (block.type === 'heading' ? `${'#'.repeat(block.level)} ${block.text}` : block.text))
        .join('\n\n')
        .trim();
}

function pageLinesFromTextContent(textContent, { page, pageWidth, pageHeight }) {
    return linesFromPdfItems(textContent.items || [], { page, pageWidth, pageHeight });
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
        pages.push(
            pageLinesFromTextContent(textContent, {
                page: pageNumber,
                pageWidth: viewport.width,
                pageHeight: viewport.height
            })
        );
    }
    return reconstructMarkdownFromPdfPages(pages);
}
