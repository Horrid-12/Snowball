import assert from 'node:assert/strict';
import test from 'node:test';

const { readFileSync } = await import('node:fs');
const { jsPDF } = await import('../frontend/node_modules/jspdf/dist/jspdf.es.min.js');
const { JSDOM } = await import('../frontend/node_modules/jsdom/lib/api.js');
const dom = new JSDOM('<!doctype html><html><body></body></html>');
Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    DOMParser: dom.window.DOMParser
});

const {
    documentToHtml,
    documentToText,
    editorJsonToDocument,
    markdownToDocument,
    renderStandaloneHtml
} = await import('../frontend/src/utils/noteDocument.js');
const { buildDocxBlob } = await import('../frontend/src/utils/noteDocx.js');
const { buildPdfBlob } = await import('../frontend/src/utils/notePdf.js');
const {
    docxToMarkdown,
    htmlToMarkdown,
    linesFromPdfItems,
    pdfToMarkdown,
    reconstructMarkdownFromPdfPages
} = await import('../frontend/src/utils/noteImport.js');
const pdfjs = await import('../frontend/node_modules/pdfjs-dist/build/pdf.mjs');

const SAMPLE = `# Project Plan

Intro with **bold**, *italic*, ~~strike~~, \`inline code\`, [link](https://example.com), ==highlight==.

## Checklist

- [x] Draft spec
  - [ ] Review *nested* task
- [ ] Publish

## Steps

1. First step
2. Second step
   - nested bullet
   - another bullet

## Data

| Item | Status | Notes |
| :--- | :---: | ---: |
| Alpha | Done | **1** |
| Beta | Open | 2 |

## Code

\`\`\`js
const total = items.reduce((sum, item) => sum + item.value, 0);
console.log(total);
\`\`\`
`;

async function extractPdfPages(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const pdf = await pdfjs.getDocument({ data: bytes }).promise;
    const pages = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        const page = await pdf.getPage(pageNumber);
        const textContent = await page.getTextContent();
        pages.push({
            text: textContent.items.map((item) => item.str).join(' '),
            items: textContent.items
        });
    }
    return pages;
}

test('markdown exports to semantic HTML with print-safe CSS', () => {
    const doc = markdownToDocument(SAMPLE);
    const html = documentToHtml(doc);

    assert.match(html, /<h1>Project Plan<\/h1>/);
    assert.match(html, /<h2>Checklist<\/h2>/);
    assert.match(html, /<ul class="task-list" data-type="taskList">/);
    assert.match(html, /data-type="taskItem" data-checked="true"/);
    assert.match(html, /data-type="taskItem" data-checked="false"/);
    assert.match(html, /<input type="checkbox" checked disabled>/);
    assert.match(html, /<ol>[\s\S]*<li>First step<\/li>[\s\S]*nested bullet/);
    assert.match(html, /<table><thead>[\s\S]*<th align="left" style="text-align: left">Item<\/th>/);
    assert.match(html, /<tbody>[\s\S]*<td align="left" style="text-align: left">Alpha<\/td>/);
    assert.match(html, /<td align="right" style="text-align: right"><strong>1<\/strong><\/td>/);
    assert.match(html, /<pre><code class="language-js">/);
    assert.match(html, /=&gt; sum \+ item\.value/);
    assert.match(html, /<strong>bold<\/strong>/);
    assert.match(html, /<em>italic<\/em>/);
    assert.match(html, /<s>strike<\/s>/);
    assert.match(html, /<code>inline code<\/code>/);
    assert.match(html, /<a href="https:\/\/example\.com">link<\/a>/);
    assert.match(html, /<mark>highlight<\/mark>/);

    const standalone = renderStandaloneHtml(doc, { title: 'Project Plan' });
    assert.match(standalone, /^<!doctype html>/);
    assert.match(standalone, /@page \{ size: A4; margin: 18mm; \}/);
    assert.match(standalone, /break-after: avoid-page/);
    assert.match(standalone, /thead \{ display: table-header-group; \}/);
    assert.match(standalone, /break-inside: avoid-page/);
    assert.match(standalone, /<h1 class="note-title">Project Plan<\/h1>/);
});

test('HTML export sanitizes raw HTML blocks from markdown', () => {
    const html = documentToHtml(
        markdownToDocument('# Safe\n\n<div onclick="alert(1)">ok<script>alert(2)</script></div>\n')
    );
    assert.match(html, /<div>ok<\/div>/);
    assert.doesNotMatch(html, /onclick|<script/i);
});

test('markdown round-trips through HTML back to markdown with layout intact', () => {
    const originalDoc = markdownToDocument(SAMPLE);
    const markdown = htmlToMarkdown(documentToHtml(originalDoc));

    assert.match(markdown, /^# Project Plan$/m);
    assert.match(markdown, /^## Checklist$/m);
    assert.match(markdown, /- \[x\] Draft spec/);
    assert.match(markdown, /- \[ \] Review \*nested\* task/);
    assert.match(markdown, /- \[ \] Publish/);
    assert.match(markdown, /^1\. First step$/m);
    assert.match(markdown, /^2\. Second step$/m);
    assert.match(markdown, /- nested bullet/);
    assert.match(markdown, /\| Item \| Status \| Notes \|/);
    assert.match(markdown, /\| Alpha \| Done \| \*\*1\*\* \|/);
    assert.match(markdown, /\| Beta \| Open \| 2 \|/);
    assert.match(markdown, /```js\nconst total = items\.reduce/);
    assert.match(markdown, /console\.log\(total\);\n```/);
    assert.match(markdown, /\*\*bold\*\*/);
    assert.match(markdown, /\*italic\*/);
    assert.match(markdown, /~~strike~~/);
    assert.match(markdown, /`inline code`/);
    assert.match(markdown, /\[link\]\(https:\/\/example\.com\)/);
    assert.match(markdown, /==highlight==/);

    const standaloneMarkdown = htmlToMarkdown(renderStandaloneHtml(originalDoc, { title: 'Project Plan' }));
    assert.doesNotMatch(standaloneMarkdown, /font-family|box-sizing|@page/);
    assert.match(standaloneMarkdown, /# Project Plan/);
    assert.match(standaloneMarkdown, /- \[x\] Draft spec/);

    const roundTrippedHtml = documentToHtml(markdownToDocument(markdown));
    assert.match(roundTrippedHtml, /data-checked="true"/);
    assert.match(roundTrippedHtml, /data-checked="false"/);
    assert.match(roundTrippedHtml, /<table><thead>[\s\S]*<tbody>/);
    assert.match(roundTrippedHtml, /<pre><code class="language-js">/);
    assert.equal(documentToText(markdownToDocument(markdown)).includes('const total = items.reduce'), true);
});

test('editor JSON exports through the same semantic pipeline', () => {
    const editorJson = {
        type: 'doc',
        content: [
            { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Editor Note' }] },
            {
                type: 'paragraph',
                content: [
                    { type: 'text', text: 'Bold', marks: [{ type: 'bold' }] },
                    { type: 'text', text: ' and ' },
                    { type: 'text', text: 'code', marks: [{ type: 'code' }] },
                    { type: 'text', text: ' ' },
                    {
                        type: 'text',
                        text: 'link',
                        marks: [{ type: 'link', attrs: { href: 'https://example.org' } }]
                    },
                    { type: 'text', text: ' colored', marks: [{ type: 'textStyle', attrs: { color: '#b91c1c' } }] }
                ]
            },
            {
                type: 'taskList',
                content: [
                    {
                        type: 'taskItem',
                        attrs: { checked: true },
                        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Done item' }] }]
                    },
                    {
                        type: 'taskItem',
                        attrs: { checked: false },
                        content: [
                            { type: 'paragraph', content: [{ type: 'text', text: 'Open item' }] },
                            {
                                type: 'bulletList',
                                content: [
                                    {
                                        type: 'listItem',
                                        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Nested bullet' }] }]
                                    }
                                ]
                            }
                        ]
                    }
                ]
            },
            {
                type: 'table',
                content: [
                    {
                        type: 'tableRow',
                        content: [
                            {
                                type: 'tableHeader',
                                attrs: { align: 'left' },
                                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Name' }] }]
                            },
                            {
                                type: 'tableHeader',
                                attrs: { align: 'right' },
                                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Count' }] }]
                            }
                        ]
                    },
                    {
                        type: 'tableRow',
                        content: [
                            {
                                type: 'tableCell',
                                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Rows' }] }]
                            },
                            {
                                type: 'tableCell',
                                content: [{ type: 'paragraph', content: [{ type: 'text', text: '3' }] }]
                            }
                        ]
                    }
                ]
            },
            {
                type: 'codeBlock',
                attrs: { language: 'ts' },
                content: [{ type: 'text', text: 'const n: number = 3;' }]
            }
        ]
    };

    const doc = editorJsonToDocument(editorJson);
    const html = documentToHtml(doc);
    assert.match(html, /<h2>Editor Note<\/h2>/);
    assert.match(html, /<strong>Bold<\/strong>/);
    assert.match(html, /<code>code<\/code>/);
    assert.match(html, /<a href="https:\/\/example\.org">link<\/a>/);
    assert.match(html, /<span style="color: #b91c1c"> colored<\/span>/);
    assert.match(html, /data-type="taskItem" data-checked="true"/);
    assert.match(html, /data-type="taskItem" data-checked="false"/);
    assert.match(html, /<table><thead>[\s\S]*<th align="right" style="text-align: right">Count<\/th>/);
    assert.match(html, /<pre><code class="language-ts">const n: number = 3;<\/code><\/pre>/);
});

test('markdown round-trips through DOCX to markdown preserving structure', async () => {
    const doc = markdownToDocument(SAMPLE);
    const blob = await buildDocxBlob(doc);
    const markdown = await docxToMarkdown(await blob.arrayBuffer());

    assert.match(markdown, /^# Project Plan$/m);
    assert.match(markdown, /^## Checklist$/m);
    assert.match(markdown, /^## Steps$/m);
    assert.match(markdown, /^## Data$/m);
    assert.match(markdown, /^## Code$/m);
    assert.match(markdown, /- \[x\] Draft spec/);
    assert.match(markdown, /- \[ \] Review \*nested\* task/);
    assert.match(markdown, /- \[ \] Publish/);
    assert.match(markdown, /^1\. First step$/m);
    assert.match(markdown, /^2\. Second step$/m);
    assert.match(markdown, /- nested bullet/);
    assert.match(markdown, /- another bullet/);
    assert.match(markdown, /\| Item \| Status \| Notes \|/);
    assert.match(markdown, /\| Alpha \| Done \| \*\*1\*\* \|/);
    assert.match(markdown, /\| Beta \| Open \| 2 \|/);
    assert.match(markdown, /```\nconst total = items\.reduce/);
    assert.match(markdown, /console\.log\(total\);\n```/);
    assert.match(markdown, /\*\*bold\*\*/);
    assert.match(markdown, /\*italic\*/);
    assert.match(markdown, /~~strike~~/);
    assert.match(markdown, /`inline code`/);
    assert.match(markdown, /\[link\]\(https:\/\/example\.com\)/);
    assert.match(markdown, /==highlight==/);

    const html = documentToHtml(markdownToDocument(markdown));
    const taskChecks = [...html.matchAll(/data-type="taskItem" data-checked="(true|false)"/g)].map((m) => m[1]);
    assert.deepEqual(taskChecks, ['true', 'false', 'false']);
    assert.match(html, /<ol>[\s\S]*<li>First step<\/li>[\s\S]*<ul>[\s\S]*nested bullet/);
    assert.match(html, /<table><thead>[\s\S]*<th>Item<\/th>[\s\S]*<tbody>[\s\S]*<td>Alpha<\/td>/);
    assert.match(html, /<pre><code>const total = items\.reduce/);
});

test('PDF export paginates structured content without dropping blocks', async () => {
    const sampleDoc = markdownToDocument(SAMPLE);
    const sampleBlob = await buildPdfBlob(sampleDoc);
    const samplePages = await extractPdfPages(sampleBlob);
    const sampleText = samplePages.map((page) => page.text).join('\n').replace(/\s+/g, ' ');
    for (const expected of [
        'Project Plan',
        'Checklist',
        'Draft spec',
        'Steps',
        'First step',
        'nested bullet',
        'Data',
        'Alpha',
        'Beta',
        'Code',
        'const total'
    ]) {
        assert.ok(sampleText.includes(expected), `PDF text should include ${expected}`);
    }
    const headingItem = samplePages[0].items.find((item) => item.str === 'Checklist');
    const bodyItem = samplePages[0].items.find((item) => item.str.includes('Draft'));
    assert.ok(headingItem && bodyItem);
    assert.ok(headingItem.height > bodyItem.height, 'headings use a larger font size than body text');

    const longLines = Array.from({ length: 90 }, (_, index) => `Paragraph ${index + 1} with enough text to wrap across the page.`);
    const longMarkdown = `# Long Note\n\n${longLines.join('\n\n')}\n\n## Final Data\n\n| Key | Value |\n| --- | --- |\n| End | Marker |\n\n\`\`\`txt\nfinal code line\n\`\`\`\n`;
    const longBlob = await buildPdfBlob(markdownToDocument(longMarkdown));
    const longPages = await extractPdfPages(longBlob);
    assert.ok(longPages.length > 1, 'long notes paginate');
    const allLongText = longPages.map((page) => page.text).join('\n').replace(/\s+/g, ' ');
    assert.ok(allLongText.includes('Paragraph 90'));
    assert.ok(allLongText.includes('Final Data'));
    assert.ok(allLongText.includes('End'));
    assert.ok(allLongText.includes('final code line'));
});

test('PDF import reconstructs headings, paragraphs, and nested lists from layout', async () => {
    const lines = [
        {
            text: 'Quarterly Report',
            x: 50,
            y: 760,
            fontSize: 22,
            isBold: true,
            page: 1,
            pageHeight: 842
        },
        {
            text: 'This is the opening paragraph',
            x: 50,
            y: 700,
            fontSize: 11,
            isBold: false,
            page: 1,
            pageHeight: 842
        },
        {
            text: 'continued on the next line.',
            x: 50,
            y: 684,
            fontSize: 11,
            isBold: false,
            page: 1,
            pageHeight: 842
        },
        {
            text: 'Next paragraph starts here.',
            x: 50,
            y: 640,
            fontSize: 11,
            isBold: false,
            page: 1,
            pageHeight: 842
        },
        {
            text: '• First list item',
            x: 50,
            y: 600,
            fontSize: 11,
            isBold: false,
            page: 1,
            pageHeight: 842
        },
        {
            text: '• Nested list item',
            x: 70,
            y: 582,
            fontSize: 11,
            isBold: false,
            page: 1,
            pageHeight: 842
        },
        {
            text: '2. Second ordered item',
            x: 50,
            y: 550,
            fontSize: 11,
            isBold: false,
            page: 1,
            pageHeight: 842
        },
        {
            text: '3 / 3',
            x: 280,
            y: 20,
            fontSize: 9,
            isBold: false,
            page: 1,
            pageHeight: 842
        }
    ];
    const markdown = reconstructMarkdownFromPdfPages([lines]);
    assert.match(markdown, /^# Quarterly Report/m);
    assert.match(markdown, /This is the opening paragraph continued on the next line\./);
    assert.match(markdown, /Next paragraph starts here\./);
    assert.match(markdown, /^- First list item/m);
    assert.match(markdown, /^  - Nested list item/m);
    assert.match(markdown, /^2\. Second ordered item/m);
    assert.doesNotMatch(markdown, /3 \/ 3/);

    const extracted = linesFromPdfItems(
        [
            { str: 'Hello', transform: [11, 0, 0, 11, 50, 700], width: 28, fontName: 'Helvetica' },
            { str: 'world', transform: [11, 0, 0, 11, 85, 700], width: 25, fontName: 'Helvetica' },
            { str: 'Next', transform: [11, 0, 0, 11, 50, 670], width: 22, fontName: 'Helvetica-Bold' }
        ],
        { page: 1, pageWidth: 595, pageHeight: 842 }
    );
    assert.deepEqual(extracted.map((line) => line.text), ['Hello world', 'Next']);
    assert.equal(extracted[1].isBold, true);

    const sampleBlob = await buildPdfBlob(markdownToDocument(SAMPLE));
    const arrayBuffer = await sampleBlob.arrayBuffer();
    const imported = await pdfToMarkdown(arrayBuffer, {
        loadPdf: (data) => pdfjs.getDocument({ data }).promise
    });
    assert.match(imported, /^# Project Plan/m);
    assert.match(imported, /^## Checklist/m);
    assert.match(imported, /^## Steps/m);
    assert.match(imported, /^1\. First step/m);
    assert.match(imported, /^2\. Second step/m);
    assert.match(imported, /- nested bullet/);
    assert.match(imported, /const total/);
});

test('PDF import preserves link annotations and embedded images in order', async () => {
    const pngDataUrl = `data:image/png;base64,${readFileSync(
        new URL('../frontend/public/apple-touch-icon.png', import.meta.url)
    ).toString('base64')}`;
    const doc = new jsPDF();
    doc.setFontSize(16);
    doc.text('Opening line', 20, 30);
    doc.textWithLink('Example link', 20, 50, { url: 'https://example.com/a' });
    doc.addImage(pngDataUrl, 'PNG', 20, 70, 80, 60);
    doc.text('After image', 20, 150);
    const pdfData = new Uint8Array(doc.output('arraybuffer'));

    const markdown = await pdfToMarkdown(pdfData, {
        loadPdf: (data) => pdfjs.getDocument({ data }).promise
    });
    assert.match(markdown, /\[Example link\]\(https:\/\/example\.com\/a\)/);
    assert.match(markdown, /!\[Image\]\(data:image\/png;base64,[A-Za-z0-9+/=]+\)/);
    const linkIndex = markdown.indexOf('[Example link]');
    const imageIndex = markdown.indexOf('![Image]');
    const afterIndex = markdown.indexOf('After image');
    assert.ok(linkIndex >= 0 && imageIndex > linkIndex && afterIndex > imageIndex, 'preserves document order');

    const imageBase64 = markdown.match(/data:image\/png;base64,([A-Za-z0-9+/=]+)/)?.[1] || '';
    const imageBytes = Buffer.from(imageBase64, 'base64');
    assert.deepEqual([...imageBytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], 'embeds a valid PNG');

    const html = documentToHtml(markdownToDocument(markdown));
    assert.match(html, /<a href="https:\/\/example\.com\/a">Example link<\/a>/);
    assert.match(html, /<img src="data:image\/png;base64,/);

    let resolvedOptions = null;
    const resolvedMarkdown = await pdfToMarkdown(pdfData, {
        loadPdf: (data) => pdfjs.getDocument({ data }).promise,
        resolveImage: async (image) => {
            resolvedOptions = image;
            return 'https://cdn.example.com/pdf-image.png';
        }
    });
    assert.equal(resolvedOptions?.mimeType, 'image/png');
    assert.match(resolvedOptions?.dataUrl || '', /^data:image\/png;base64,/);
    assert.match(resolvedMarkdown, /!\[Image\]\(https:\/\/cdn\.example\.com\/pdf-image\.png\)/);

    const unsafe = linesFromPdfItems(
        [{ str: 'Click here', transform: [12, 0, 0, 12, 50, 700], width: 60, fontName: 'Helvetica' }],
        {
            page: 1,
            pageWidth: 595,
            pageHeight: 842,
            annotations: [{ subtype: 'Link', rect: [50, 698, 110, 712], url: 'javascript:alert(1)' }]
        }
    );
    assert.equal(unsafe[0].text, 'Click here');
});

test('PDF export embeds Unicode glyphs, keeps wrapped lines inside margins, and adds link annotations', async () => {
    const longLine = Array.from({ length: 36 }, (_, index) => `word${index + 1}`).join(' ');
    const longToken = `https://example.com/${'segment'.repeat(38)}`;
    const markdown = [
        '# Math and Links',
        '',
        'Derivative ∂z/∂y = x and scaling f(λx, λy) = λⁿ f(x, y).',
        '',
        `Mixed **bold** and *italic* runs with ∂ and λ plus [Example link](https://example.com).`,
        '',
        longLine,
        '',
        longToken,
        '',
        'Tail marker after wrapping.'
    ].join('\n');

    const blob = await buildPdfBlob(markdownToDocument(markdown));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const pdf = await pdfjs.getDocument({ data: bytes }).promise;
    const margin = 48;
    const tolerance = 0.5;
    let extracted = '';
    let foundLink = false;

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        const page = await pdf.getPage(pageNumber);
        const viewport = page.getViewport({ scale: 1 });
        const textContent = await page.getTextContent();
        extracted += `${textContent.items.map((item) => item.str).join(' ')}\n`;
        for (const item of textContent.items) {
            if (!item.str) continue;
            const left = item.transform[4];
            const right = left + item.width;
            assert.ok(
                right <= viewport.width - margin + tolerance,
                `text "${item.str}" overflows right margin (${right.toFixed(2)} > ${(viewport.width - margin).toFixed(2)})`
            );
            assert.ok(left >= margin - tolerance, `text "${item.str}" overflows left margin`);
        }
        const annotations = await page.getAnnotations();
        for (const annotation of annotations) {
            if (annotation.subtype !== 'Link' || !annotation.url) continue;
            if (
                annotation.url === 'https://example.com' ||
                annotation.url === 'https://example.com/' ||
                annotation.unsafeUrl === 'https://example.com'
            )
                foundLink = true;
            const [x1, , x2] = annotation.rect;
            assert.ok(x2 <= viewport.width - margin + tolerance, `link annotation overflows right margin`);
            assert.ok(x1 >= margin - tolerance, `link annotation overflows left margin`);
        }
    }

    const normalized = extracted.replace(/\s+/g, ' ');
    assert.ok(normalized.includes('∂z/∂y = x'), 'extracts partial derivative symbols');
    assert.ok(normalized.includes('f(λx, λy) = λⁿ f(x, y)'), 'extracts Greek letters and superscript');
    assert.ok(normalized.includes('Tail marker after wrapping.'), 'keeps content after long lines');
    assert.ok(normalized.includes('segmentsegment'), 'wraps long URL tokens');
    assert.ok(foundLink, 'creates a clickable link annotation for Markdown links');
});
