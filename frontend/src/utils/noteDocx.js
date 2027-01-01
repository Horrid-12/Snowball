const BULLET_REFERENCE = 'snowball-bullet-list';
const ORDER_REFERENCE = 'snowball-ordered-list';
const CODE_STYLE_ID = 'CodeBlock';
const CODE_STYLE_NAME = 'Code Block';
const INLINE_CODE_STYLE_ID = 'InlineCode';
const INLINE_CODE_STYLE_NAME = 'Inline Code';
const QUOTE_STYLE_ID = 'SnowballQuote';
const QUOTE_STYLE_NAME = 'Snowball Quote';

const hexColor = (value) => {
    const raw = String(value || '').replace('#', '').trim();
    if (/^[0-9a-f]{3}$/i.test(raw)) return raw.split('').map((c) => c + c).join('').toUpperCase();
    if (/^[0-9a-f]{6}$/i.test(raw)) return raw.toUpperCase();
    if (/^[0-9a-f]{8}$/i.test(raw)) return raw.slice(0, 6).toUpperCase();
    return null;
};

function markSet(inline) {
    const map = new Map();
    for (const mark of inline.marks || []) {
        if (!map.has(mark.type)) map.set(mark.type, mark);
    }
    return map;
}

function buildRuns(inlines, docx, { forceBold = false } = {}) {
    const { TextRun, ExternalHyperlink, UnderlineType, ShadingType } = docx;
    const runs = [];
    for (const inline of inlines || []) {
        if (inline.kind === 'break') {
            runs.push(new TextRun({ break: 1 }));
            continue;
        }
        if (inline.kind === 'image') {
            runs.push(new TextRun({ text: inline.alt ? `[Image: ${inline.alt}]` : '[Image]', italics: true }));
            continue;
        }
        if (inline.kind === 'math') {
            runs.push(new TextRun({ text: `$${inline.latex || ''}$`, italics: true, color: '444444' }));
            continue;
        }
        if (inline.kind !== 'text') continue;
        const marks = markSet(inline);
        const code = marks.has('code');
        const color = hexColor(marks.get('color')?.color);
        const highlight = marks.get('highlight');
        const runOptions = {
            text: inline.text || '',
            bold: forceBold || marks.has('bold') || undefined,
            italics: marks.has('italic') || undefined,
            strike: marks.has('strike') || undefined
        };
        if (marks.has('underline')) runOptions.underline = { type: UnderlineType.SINGLE };
        if (code) {
            runOptions.style = INLINE_CODE_STYLE_ID;
            runOptions.font = 'Courier New';
            runOptions.size = 20;
            if (!color) runOptions.color = '333333';
        }
        if (color) runOptions.color = color;
        if (highlight) {
            const fill = hexColor(highlight.color) || 'FFF59D';
            runOptions.highlight = docx.HighlightColor?.YELLOW || 'yellow';
            runOptions.shading = { type: ShadingType.CLEAR, fill, color: 'auto' };
        }
        const run = new TextRun(runOptions);
        const link = marks.get('link');
        if (link?.href) {
            runs.push(new ExternalHyperlink({ link: link.href, children: [run] }));
        } else {
            runs.push(run);
        }
    }
    if (runs.length === 0) runs.push(new TextRun({ text: '' }));
    return runs;
}

const ORDERED_LEVELS = Array.from({ length: 6 }, (_, level) => ({
    level,
    format: 'decimal',
    text: `%${level + 1}.`,
    alignment: 'left',
    style: { paragraph: { indent: { left: 720 + level * 360, hanging: 360 } } }
}));

const BULLET_LEVELS = Array.from({ length: 6 }, (_, level) => ({
    level,
    format: 'bullet',
    text: level % 2 === 0 ? '•' : '◦',
    alignment: 'left',
    style: { paragraph: { indent: { left: 720 + level * 360, hanging: 360 } } }
}));

function headingLevelFor(docx, level) {
    const name = `HEADING_${Math.min(6, Math.max(1, Number(level) || 1))}`;
    return docx.HeadingLevel[name] || docx.HeadingLevel.HEADING_3;
}

export async function buildDocxBlob(documentModel, { title = '' } = {}) {
    const docx = await import('docx');
    const {
        Document,
        Packer,
        Paragraph,
        TextRun,
        Table,
        TableRow,
        TableCell,
        WidthType,
        BorderStyle,
        ShadingType
    } = docx;

    let orderInstance = 0;
    const children = [];

    if (title) {
        children.push(
            new Paragraph({
                heading: docx.HeadingLevel.HEADING_1,
                children: [new TextRun({ text: title, bold: true })],
                spacing: { after: 180 }
            })
        );
    }

    const paragraphForBlock = (block) => {
        if (block.type === 'heading') {
            return new Paragraph({
                heading: headingLevelFor(docx, block.level),
                children: buildRuns(block.inlines, docx),
                spacing: { before: 160, after: 80 },
                keepNext: true
            });
        }
        return new Paragraph({
            children: buildRuns(block.inlines, docx),
            spacing: { after: 100, line: 276 }
        });
    };

    const renderList = (list, depth = 0) => {
        const instance = list.ordered ? orderInstance++ : undefined;
        for (const item of list.items) {
            const blocks = item.blocks || [];
            const first = blocks[0];
            const prefixRuns = item.task
                ? [new TextRun({ text: item.checked ? '☒ ' : '☐ ' })]
                : [];
            const firstRuns =
                first?.type === 'paragraph' || first?.type === 'heading'
                    ? [...prefixRuns, ...buildRuns(first.inlines, docx)]
                    : prefixRuns.length
                      ? prefixRuns
                      : [new TextRun({ text: '' })];
            const useOrdered = list.ordered;
            children.push(
                new Paragraph({
                    children: firstRuns,
                    numbering: {
                        reference: useOrdered ? ORDER_REFERENCE : BULLET_REFERENCE,
                        level: Math.min(5, depth),
                        ...(instance !== undefined ? { instance } : {})
                    },
                    spacing: { after: 40, line: 276 }
                })
            );
            const rest = first?.type === 'paragraph' || first?.type === 'heading' ? blocks.slice(1) : blocks;
            for (const child of rest) renderBlock(child, { depth: depth + 1, inListItem: true });
        }
    };

    const renderTable = (block) => {
        const rows = block.rows || [];
        const columnCount = Math.max(1, ...rows.map((row) => row.cells.reduce((sum, cell) => sum + (cell.colspan || 1), 0)));
        const tableRows = rows.map(
            (row) =>
                new TableRow({
                    ...(row.header ? { tableHeader: true } : {}),
                    children: row.cells.map((cell) => {
                        const inlines = cell.inlines || [];
                        return new TableCell({
                            width: { size: Math.floor(100 / columnCount), type: WidthType.PERCENTAGE },
                            columnSpan: cell.colspan > 1 ? cell.colspan : undefined,
                            rowSpan: cell.rowspan > 1 ? cell.rowspan : undefined,
                            shading: row.header
                                ? { type: ShadingType.CLEAR, fill: 'F2F4F7', color: 'auto' }
                                : undefined,
                            margins: { top: 80, bottom: 80, left: 120, right: 120 },
                            children: [
                                new Paragraph({
                                    children: buildRuns(inlines, docx),
                                    alignment: cell.align || undefined,
                                    spacing: { after: 0, line: 264 }
                                })
                            ]
                        });
                    })
                })
        );
        children.push(
            new Table({
                width: { size: 100, type: WidthType.PERCENTAGE },
                rows: tableRows
            }),
            new Paragraph({ children: [new TextRun({ text: '' })], spacing: { after: 80 } })
        );
    };

    function renderBlock(block, context = {}) {
        const depth = context.depth || 0;
        if (!block) return;
        switch (block.type) {
            case 'heading':
            case 'paragraph':
                children.push(paragraphForBlock(block));
                break;
            case 'list':
                renderList(block, depth);
                break;
            case 'blockquote': {
                for (const child of block.blocks || []) {
                    if (child.type === 'paragraph') {
                        children.push(
                            new Paragraph({
                                style: QUOTE_STYLE_ID,
                                children: buildRuns(child.inlines, docx),
                                spacing: { after: 80, line: 276 }
                            })
                        );
                    } else {
                        renderBlock(child, context);
                    }
                }
                break;
            }
            case 'callout': {
                for (const child of block.blocks || []) renderBlock(child, context);
                break;
            }
            case 'code': {
                const lines = String(block.code || '').split('\n');
                for (const line of lines) {
                    children.push(
                        new Paragraph({
                            style: CODE_STYLE_ID,
                            children: [new TextRun({ text: line || ' ', font: 'Courier New', size: 20 })],
                            spacing: { after: 0, line: 240 }
                        })
                    );
                }
                children.push(new Paragraph({ children: [new TextRun({ text: '' })], spacing: { after: 100 } }));
                break;
            }
            case 'table':
                renderTable(block);
                break;
            case 'thematicBreak':
                children.push(
                    new Paragraph({
                        children: [new TextRun({ text: '' })],
                        border: {
                            bottom: { style: BorderStyle.SINGLE, size: 6, color: 'B8C0CC', space: 1 }
                        },
                        spacing: { after: 120 }
                    })
                );
                break;
            case 'html': {
                const text = String(block.html || '').replace(/<[^>]*>/g, '').trim();
                if (text) {
                    children.push(new Paragraph({ children: [new TextRun({ text })], spacing: { after: 100 } }));
                }
                break;
            }
            default:
                break;
        }
    }

    for (const block of documentModel?.blocks || []) renderBlock(block);

    const doc = new Document({
        title: title || undefined,
        styles: {
            characterStyles: [
                {
                    id: INLINE_CODE_STYLE_ID,
                    name: INLINE_CODE_STYLE_NAME,
                    basedOn: 'DefaultParagraphFont',
                    run: { font: 'Courier New', size: 20, color: '333333' }
                }
            ],
            paragraphStyles: [
                {
                    id: CODE_STYLE_ID,
                    name: CODE_STYLE_NAME,
                    basedOn: 'Normal',
                    run: { font: 'Courier New', size: 20 },
                    paragraph: { spacing: { line: 240, after: 0 } }
                },
                {
                    id: QUOTE_STYLE_ID,
                    name: QUOTE_STYLE_NAME,
                    basedOn: 'Normal',
                    run: { italics: true, color: '475569' },
                    paragraph: { indent: { left: 480 }, spacing: { line: 276, after: 80 } }
                }
            ]
        },
        numbering: {
            config: [
                { reference: BULLET_REFERENCE, levels: BULLET_LEVELS },
                { reference: ORDER_REFERENCE, levels: ORDERED_LEVELS }
            ]
        },
        sections: [
            {
                properties: {
                    page: { margin: { top: 1080, right: 1080, bottom: 1080, left: 1080 } }
                },
                children: children.length ? children : [new Paragraph({ text: '' })]
            }
        ]
    });

    return Packer.toBlob(doc);
}

export async function buildDocxArrayBuffer(documentModel, options = {}) {
    const blob = await buildDocxBlob(documentModel, options);
    return blob.arrayBuffer();
}

export const DOCX_STYLE_MAP = [
    `p[style-name='${CODE_STYLE_NAME}'] => pre:separator('\\n')`,
    `p[style-name='${QUOTE_STYLE_NAME}'] => blockquote:fresh`,
    `r[style-name='${INLINE_CODE_STYLE_NAME}'] => code`,
    'u => u',
    'highlight => mark'
];
