import { Node as TiptapNode } from '@tiptap/core';
import CharacterCount from '@tiptap/extension-character-count';
import Highlight from '@tiptap/extension-highlight';
import Link from '@tiptap/extension-link';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import { Table } from '@tiptap/extension-table';
import { TableCell } from '@tiptap/extension-table-cell';
import { TableHeader } from '@tiptap/extension-table-header';
import { TableRow } from '@tiptap/extension-table-row';
import TextAlign from '@tiptap/extension-text-align';
import { Color, FontFamily, FontSize, LineHeight, TextStyle } from '@tiptap/extension-text-style';
import Underline from '@tiptap/extension-underline';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
    AlignCenter,
    AlignJustify,
    AlignLeft,
    AlignRight,
    Archive,
    Bold,
    BookOpen,
    Code,
    Copy,
    Download,
    Eraser,
    FilePlus2,
    FileText,
    Highlighter,
    History,
    Image as ImageIcon,
    Italic,
    Link as LinkIcon,
    List,
    ListOrdered,
    PanelLeft,
    Printer,
    Quote,
    Redo2,
    Search,
    Strikethrough,
    Subscript as SubscriptIcon,
    Superscript as SuperscriptIcon,
    Table as TableIcon,
    Trash2,
    Underline as UnderlineIcon,
    Undo2,
    X
} from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Markdown } from 'tiptap-markdown';
import { PageGutter, setPageGutters } from './pageGutter.js';
import { WordImage } from './wordImage.js';
import 'katex/dist/katex.min.css';

import { useOnline } from '../../context/OnlineContext.jsx';
import { resolveImageSource } from '../../services/attachments.js';
import { migrateLocalDocuments } from '../../services/documentsStorage.js';
import {
    fetchCloudNotes as fetchCloudDocuments,
    loadLocalNotes as loadLocalDocuments,
    persistNote as persistDocument,
    reconcileCloudNotes as reconcileCloudDocuments
} from '../../services/notesStorage.js';
import { listVersions, recordVersion } from '../../services/versionHistory.js';
import { nativeConfirm } from '../../utils/confirm.js';
import { saveFileWithDialog } from '../../utils/saveFile.js';
import { stripHtmlTags } from '../../utils/htmlUtils.js';
import { expandInlineMathHtml } from '../../utils/mathSyntax.js';
import {
    DEFAULT_NOTE_META,
    parseNoteContent as parseDocumentContent,
    sanitizeMeta as sanitizeDocMeta,
    serializeNoteContent as serializeDocumentContent
} from '../../utils/noteMeta.js';
import { countPageBreaks, getPageDims, PAGE_SIZES, planPageBreaks, readingMinutes } from '../../utils/wordDocUtils.js';
import { Callout, CodeHighlight, InlineMath, RichCodeBlock } from '../notes/codeBlockViews.jsx';

const NotesWorkspaceLazy = lazy(() => import('../notes/NotesWorkspace.jsx'));

const AUTOSAVE_MS = 1100;

const escapeHtml = (value) =>
    String(value || '').replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);

const plainTextToHtml = (value) =>
    String(value || '')
        .split(/\n{2,}/)
        .map((block) => `<p>${escapeHtml(block).replace(/\n/g, '<br>')}</p>`)
        .join('');

const formatDate = (value) => {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
};

const PageBreak = TiptapNode.create({
    name: 'pageBreak',
    group: 'block',
    atom: true,
    selectable: true,
    parseHTML() {
        return [{ tag: 'div[data-page-break]' }];
    },
    renderHTML({ HTMLAttributes }) {
        return [
            'div',
            { ...HTMLAttributes, 'data-page-break': 'true', class: 'wd-page-break', contenteditable: 'false' }
        ];
    },
    addCommands() {
        return {
            insertPageBreak:
                () =>
                ({ chain }) =>
                    chain().insertContent({ type: this.name }).run()
        };
    }
});

const FONT_FAMILIES = [
    '',
    'Georgia',
    'Times New Roman',
    'Arial',
    'Helvetica',
    'Verdana',
    'Trebuchet MS',
    'Courier New'
];
const FONT_SIZES = ['', '10px', '12px', '14px', '16px', '18px', '20px', '24px', '28px', '32px'];
const LINE_HEIGHTS = ['', '1', '1.15', '1.5', '2'];
const SPECIAL_CHARS = [
    '©',
    '®',
    '™',
    '°',
    '±',
    '×',
    '÷',
    '½',
    '¼',
    '¾',
    '—',
    '–',
    '“',
    '”',
    '‘',
    '’',
    '«',
    '»',
    '€',
    '£',
    '¥',
    '¢',
    'α',
    'β',
    'π',
    'Δ',
    'Ω',
    'λ',
    '≤',
    '≥',
    '≠',
    '∞',
    '√',
    '∫',
    'Σ',
    '←',
    '→',
    '↑',
    '↓',
    '•',
    '§',
    '¶',
    '†',
    '‡'
];

const WordWorkspace = ({ onClose, initialId = null }) => {
    const isOnline = useOnline();
    const [documents, setDocuments] = useState([]);
    const [loading, setLoading] = useState(true);
    const [activeId, setActiveId] = useState(null);
    const [title, setTitle] = useState('');
    const [meta, setMeta] = useState(() => sanitizeDocMeta());
    const [saveState, setSaveState] = useState('saved');
    const [lastSaved, setLastSaved] = useState(null);
    const [notice, setNotice] = useState('');
    const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const [exportOpen, setExportOpen] = useState(false);
    const [linkOpen, setLinkOpen] = useState(false);
    const [linkUrl, setLinkUrl] = useState('');
    const [charsOpen, setCharsOpen] = useState(false);
    const [findOpen, setFindOpen] = useState(false);
    const [historyOpen, setHistoryOpen] = useState(false);
    const [pageCount, setPageCount] = useState(1);
    const [historyVersions, setHistoryVersions] = useState([]);
    const [previewVersionId, setPreviewVersionId] = useState(null);
    const [findQuery, setFindQuery] = useState('');
    const [replaceQuery, setReplaceQuery] = useState('');
    const [findInfo, setFindInfo] = useState('');
    const [showNotesMode, setShowNotesMode] = useState(false);
    const [toolbarVersion, setToolbarVersion] = useState(0);

    const documentsRef = useRef([]);
    const activeIdRef = useRef(null);
    const titleRef = useRef('');
    const metaRef = useRef(meta);
    const editorRef = useRef(null);
    const dirtyRef = useRef(false);
    const applyingRef = useRef(false);
    const appliedIdRef = useRef(null);
    const saveTimerRef = useRef(null);
    const savingRef = useRef(false);
    const editSeqRef = useRef(0);
    const isOnlineRef = useRef(isOnline);

    useEffect(() => {
        isOnlineRef.current = isOnline;
    }, [isOnline]);

    useEffect(() => {
        documentsRef.current = documents;
    }, [documents]);

    useEffect(() => {
        activeIdRef.current = activeId;
    }, [activeId]);

    const showNotice = useCallback((message) => {
        setNotice(message);
        window.setTimeout(() => setNotice(''), 4000);
    }, []);

    const markDirty = useCallback(() => {
        dirtyRef.current = true;
        setSaveState((state) => (state === 'saving' ? state : 'dirty'));
    }, []);

    const scheduleSave = useCallback(() => {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = window.setTimeout(() => {
            saveNowRef.current?.();
        }, AUTOSAVE_MS);
    }, []);

    const saveNowRef = useRef(null);

    const editor = useEditor({
        extensions: [
            StarterKit.configure({
                heading: { levels: [1, 2, 3, 4] },
                codeBlock: false,
                link: false,
                underline: false
            }),
            Underline,
            Link.configure({ openOnClick: false }),
            TextStyle,
            Color,
            FontFamily,
            FontSize,
            LineHeight,
            Highlight.configure({ multicolor: true }),
            Superscript,
            Subscript,
            TextAlign.configure({ types: ['heading', 'paragraph'] }),
            Table.configure({ resizable: true }),
            TableRow,
            TableHeader,
            TableCell,
            WordImage.configure({ allowBase64: true }),
            CharacterCount,
            Markdown,
            RichCodeBlock,
            InlineMath,
            Callout,
            CodeHighlight,
            PageGutter,
            PageBreak
        ],
        content: '<p></p>',
        onUpdate: () => {
            if (applyingRef.current) return;
            editSeqRef.current += 1;
            markDirty();
            scheduleSave();
        }
    });

    useEffect(() => {
        editorRef.current = editor;
        if (!editor) return undefined;
        const bump = () => setToolbarVersion((version) => version + 1);
        editor.on('transaction', bump);
        editor.on('selectionUpdate', bump);
        return () => {
            editor.off('transaction', bump);
            editor.off('selectionUpdate', bump);
            if (editorRef.current === editor) editorRef.current = null;
        };
    }, [editor]);

    useEffect(() => {
        if (!historyOpen) return;
        document.getElementById('wd-history-close')?.focus();
    }, [historyOpen]);

    // ---------------------------------------------------------------- pagination
    // Page gaps are measured from the rendered blocks, so every page break sits
    // on a real block boundary and gutters never enter the saved document.
    useEffect(() => {
        if (!editor || editor.isDestroyed) return undefined;
        const { contentHeight } = getPageDims(meta);
        let frame = 0;

        const measure = () => {
            frame = 0;
            if (editor.isDestroyed) return;
            const blocks = Array.from(editor.view.dom.children).filter(
                (child) => child.tagName !== 'BR' && !child.dataset?.pageGutter
            );
            const heights = blocks.map((block) => {
                const style = window.getComputedStyle(block);
                const marginTop = Number.parseFloat(style.marginTop) || 0;
                const marginBottom = Number.parseFloat(style.marginBottom) || 0;
                return block.getBoundingClientRect().height + marginTop + marginBottom;
            });
            const breakIndexes = planPageBreaks(heights, contentHeight);
            const positions = breakIndexes
                .map((index) => {
                    try {
                        return editor.view.posAtDOM(blocks[index], 0);
                    } catch {
                        return null;
                    }
                })
                .filter((pos) => typeof pos === 'number');
            setPageCount(breakIndexes.length + 1);
            setPageGutters(editor, positions);
        };

        const schedule = () => {
            if (frame) return;
            frame = window.requestAnimationFrame(measure);
        };

        schedule();
        editor.on('update', schedule);
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
        observer?.observe(editor.view.dom);
        window.addEventListener('resize', schedule);

        return () => {
            window.cancelAnimationFrame(frame);
            editor.off('update', schedule);
            observer?.disconnect();
            window.removeEventListener('resize', schedule);
        };
    }, [editor, meta.page, meta.orientation, meta.margin]);

    const buildStoredContent = useCallback(() => {
        if (!editorRef.current || editorRef.current.isDestroyed) return null;
        return serializeDocumentContent(metaRef.current, editorRef.current.getHTML());
    }, []);

    const commitSave = useCallback(async () => {
        const id = activeIdRef.current;
        if (!id || !dirtyRef.current || savingRef.current) return;
        savingRef.current = true;
        const seqAtStart = editSeqRef.current;
        setSaveState('saving');
        try {
            const content = buildStoredContent();
            if (content === null) return;
            const updatedAt = Date.now();
            const nextTitle = titleRef.current.trim() || 'Untitled document';
            const result = await persistDocument(
                { id, title: nextTitle, content, updatedAt },
                { isOnline: isOnlineRef.current }
            );
            const nextDocs = documentsRef.current.map((doc) =>
                String(doc.id) === String(id)
                    ? { ...doc, title: nextTitle, content, updatedAt, syncedAt: result.record.syncedAt }
                    : doc
            );
            documentsRef.current = nextDocs;
            setDocuments(nextDocs);
            setLastSaved(new Date());
            recordVersion(id, nextTitle, content);
            if (editSeqRef.current === seqAtStart) {
                dirtyRef.current = false;
                setSaveState(result.status === 'saved' ? 'saved' : 'queued');
            } else {
                setSaveState('dirty');
            }
        } catch (error) {
            if (error?.queued) {
                setSaveState('queued');
            } else {
                setSaveState('error');
                showNotice(error?.message || 'Could not save document.');
            }
        } finally {
            savingRef.current = false;
            if (dirtyRef.current && editSeqRef.current !== seqAtStart) scheduleSave();
        }
    }, [buildStoredContent, scheduleSave, showNotice]);

    useEffect(() => {
        saveNowRef.current = () => {
            commitSave().catch(() => {});
        };
    }, [commitSave]);

    const flushSave = useCallback(async () => {
        window.clearTimeout(saveTimerRef.current);
        if (dirtyRef.current) await commitSave();
    }, [commitSave]);

    const updateMeta = useCallback(
        (patch) => {
            const nextMeta = sanitizeDocMeta({ ...metaRef.current, ...patch });
            metaRef.current = nextMeta;
            setMeta(nextMeta);
            markDirty();
            scheduleSave();
        },
        [markDirty, scheduleSave]
    );

    // ------------------------------------------------------------ loading

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                await migrateLocalDocuments({ isOnline: isOnlineRef.current });
            } catch (error) {
                console.warn('[word] Document migration failed', error);
            }
            try {
                const local = await loadLocalDocuments();
                if (cancelled) return;
                setDocuments(local);
                const isDocument = (doc) => parseDocumentContent(doc.content).meta.kind === 'document';
                const preferred =
                    initialId && local.some((doc) => String(doc.id) === String(initialId) && isDocument(doc))
                        ? String(initialId)
                        : null;
                const firstDocument = local.find(isDocument);
                if (firstDocument) setActiveId(preferred || String(firstDocument.id));
            } catch (error) {
                console.warn('[word] Failed to load local documents', error);
            } finally {
                if (!cancelled) setLoading(false);
            }
            if (isOnline) {
                try {
                    const cloud = await fetchCloudDocuments();
                    await reconcileCloudDocuments(cloud || []);
                    const merged = await loadLocalDocuments();
                    if (cancelled) return;
                    setDocuments(merged);
                    setActiveId((current) => {
                        if (current) return current;
                        const docs = merged.filter((doc) => parseDocumentContent(doc.content).meta.kind === 'document');
                        if (initialId && docs.some((doc) => String(doc.id) === String(initialId)))
                            return String(initialId);
                        return docs.length > 0 ? String(docs[0].id) : null;
                    });
                } catch (error) {
                    console.warn('[word] Cloud sync unavailable', error);
                }
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [initialId, isOnline]);

    // Load the active document into the editor (once per document).
    useEffect(() => {
        if (!editor || editor.isDestroyed || !activeId) return;
        if (String(appliedIdRef.current) === String(activeId)) return;
        const doc = documents.find((entry) => String(entry.id) === String(activeId));
        if (!doc) return;
        appliedIdRef.current = String(activeId);
        const parsed = parseDocumentContent(doc.content);
        metaRef.current = parsed.meta;
        setMeta(parsed.meta);
        titleRef.current = doc.title || 'Untitled document';
        setTitle(titleRef.current);
        applyingRef.current = true;
        editor
            .chain()
            .setContent(parsed.body || '<p></p>', { emitUpdate: false })
            .run();
        applyingRef.current = false;
        dirtyRef.current = false;
        setSaveState('saved');
    }, [editor, activeId, documents]);

    useEffect(
        () => () => {
            window.clearTimeout(saveTimerRef.current);
            if (dirtyRef.current) commitSave().catch(() => {});
        },
        [commitSave]
    );

    // ------------------------------------------------------- document ops

    const activeDoc = useMemo(
        () => documents.find((entry) => String(entry.id) === String(activeId)) || null,
        [documents, activeId]
    );

    const persistMetaPatch = useCallback(async (id, patch) => {
        const parsed = parseDocumentContent(documentsRef.current.find((doc) => String(doc.id) === String(id))?.content);
        const nextMeta = sanitizeDocMeta({ ...parsed.meta, ...patch });
        const content = serializeDocumentContent(nextMeta, parsed.body);
        const updatedAt = Date.now();
        await persistDocument(
            {
                id,
                title: documentsRef.current.find((doc) => String(doc.id) === String(id))?.title || 'Untitled document',
                content,
                updatedAt
            },
            { isOnline: isOnlineRef.current }
        );
        const nextDocs = documentsRef.current.map((doc) =>
            String(doc.id) === String(id) ? { ...doc, content, updatedAt } : doc
        );
        documentsRef.current = nextDocs;
        setDocuments(nextDocs);
        if (String(activeIdRef.current) === String(id)) {
            metaRef.current = nextMeta;
            setMeta(nextMeta);
        }
    }, []);

    const selectDocument = async (id) => {
        if (String(id) === String(activeIdRef.current)) {
            setSidebarOpen(false);
            return;
        }
        await flushSave();
        setActiveId(String(id));
        setSidebarOpen(false);
    };

    const createDocument = async ({ title: docTitle = 'Untitled document', body = '<p></p>', metaPatch = {} } = {}) => {
        await flushSave();
        const timestamp = Date.now();
        const id = `${timestamp}-${Math.random().toString(36).slice(2, 7)}`;
        const content = serializeDocumentContent(
            sanitizeDocMeta({ ...DEFAULT_NOTE_META, kind: 'document', ...metaPatch }),
            body
        );
        const record = { id, title: docTitle, content, updatedAt: timestamp, syncedAt: null };
        try {
            const result = await persistDocument(record, { isOnline: isOnlineRef.current });
            const nextDocs = [result.record, ...documentsRef.current];
            documentsRef.current = nextDocs;
            setDocuments(nextDocs);
        } catch (error) {
            if (!error?.queued) showNotice(error?.message || 'Could not create document.');
            const nextDocs = [record, ...documentsRef.current];
            documentsRef.current = nextDocs;
            setDocuments(nextDocs);
        }
        appliedIdRef.current = null;
        setActiveId(id);
        setSidebarOpen(false);
        return id;
    };

    const duplicateDocument = async (doc) => {
        const parsed = parseDocumentContent(doc.content);
        await createDocument({
            title: `${doc.title || 'Untitled document'} copy`,
            body: parsed.body,
            metaPatch: { ...parsed.meta, trashed: false, archived: false }
        });
    };

    const openHistory = async () => {
        if (!activeId) return;
        setHistoryOpen(true);
        setPreviewVersionId(null);
        setHistoryVersions(await listVersions(activeId));
    };

    const restoreVersion = async (version) => {
        const parsed = parseDocumentContent(version.content);
        if (
            !(await nativeConfirm(
                `Restore the version from ${new Date(version.createdAt).toLocaleString()}? The current version is saved first.`
            ))
        ) {
            return;
        }
        await flushSave();
        if (version.title) {
            titleRef.current = version.title;
            setTitle(version.title);
        }
        metaRef.current = parsed.meta;
        setMeta(parsed.meta);
        if (editorRef.current) {
            applyingRef.current = true;
            editorRef.current
                .chain()
                .setContent(parsed.body || '<p></p>', { emitUpdate: false })
                .run();
            applyingRef.current = false;
        }
        markDirty();
        scheduleSave();
        setHistoryOpen(false);
        showNotice('Version restored.');
    };

    const closeWorkspace = async () => {
        await flushSave();
        onClose?.();
    };

    // ------------------------------------------------------------- import

    const pickImage = () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.onchange = async (event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            try {
                const src = await resolveImageSource(file, activeIdRef.current);
                if (!editorRef.current || editorRef.current.isDestroyed) return;
                editorRef.current.chain().focus().setImage({ src }).run();
                markDirty();
                scheduleSave();
            } catch (error) {
                showNotice(error?.message || 'Could not insert the image.');
            }
        };
        input.click();
    };

    // ------------------------------------------------------------- export

    const downloadFile = async (blob, fileName) => {
        setExportOpen(false);
        try {
            const result = await saveFileWithDialog(blob, fileName);
            if (result?.saved && result.location) {
                showNotice(`Saved to ${result.location}`);
            }
        } catch (error) {
            showNotice(`Download failed: ${error?.message || error}`);
        }
    };

    const exportCurrent = async (kind) => {
        if (!editorRef.current || !activeDoc) return;
        setExportOpen(false);
        const safeTitle = (titleRef.current || 'document').replace(/[\\/:*?"<>|]/g, '-');
        if (kind === 'md') {
            await downloadFile(
                new Blob([editorRef.current.storage.markdown.getMarkdown()], { type: 'text/markdown;charset=utf-8' }),
                `${safeTitle}.md`
            );
            return;
        }
        if (kind === 'txt') {
            await downloadFile(
                new Blob([editorRef.current.getText()], { type: 'text/plain;charset=utf-8' }),
                `${safeTitle}.txt`
            );
            return;
        }
        if (kind === 'html') {
            const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(safeTitle)}</title><style>body{font-family:Georgia,serif;line-height:1.7;max-width:760px;margin:40px auto;padding:0 24px;color:#111}img{max-width:100%}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:6px 8px;text-align:left}blockquote{border-left:3px solid #ccc;margin-left:0;padding-left:16px;color:#555}code{background:#f4f4f4;padding:2px 4px;border-radius:4px}pre{background:#f4f4f4;padding:12px;border-radius:8px;overflow:auto}</style></head><body><h1>${escapeHtml(safeTitle)}</h1>${expandInlineMathHtml(editorRef.current.getHTML())}</body></html>`;
            await downloadFile(new Blob([html], { type: 'text/html;charset=utf-8' }), `${safeTitle}.html`);
            return;
        }
        if (kind === 'docx') {
            try {
                const { Document, Packer, Paragraph, TextRun, HeadingLevel } = await import('docx');
                const children = [new Paragraph({ text: safeTitle, heading: HeadingLevel.HEADING_1 })];
                const walk = (nodes) => {
                    for (const node of nodes || []) {
                        if (node.type === 'paragraph' || node.type === 'heading') {
                            const runs = (node.content || [])
                                .filter((child) => child.type === 'text')
                                .map(
                                    (child) =>
                                        new TextRun({
                                            text: child.text || '',
                                            bold: Boolean(child.marks?.some((mark) => mark.type === 'bold')),
                                            italics: Boolean(child.marks?.some((mark) => mark.type === 'italic')),
                                            strike: Boolean(child.marks?.some((mark) => mark.type === 'strike')),
                                            underline: Boolean(child.marks?.some((mark) => mark.type === 'underline'))
                                        })
                                );
                            children.push(
                                new Paragraph({
                                    children: runs.length ? runs : [new TextRun('')],
                                    heading:
                                        node.type === 'heading'
                                            ? [
                                                  HeadingLevel.HEADING_1,
                                                  HeadingLevel.HEADING_2,
                                                  HeadingLevel.HEADING_3,
                                                  HeadingLevel.HEADING_3
                                              ][(node.attrs?.level || 1) - 1] || HeadingLevel.HEADING_3
                                            : undefined
                                })
                            );
                        } else if (node.type === 'listItem' || node.type === 'taskItem') {
                            const text = (node.content || [])
                                .flatMap((child) => child.content || [])
                                .map((n) => n.text || '')
                                .filter(Boolean)
                                .join(' ');
                            children.push(new Paragraph({ text, bullet: { level: 0 } }));
                        } else if (node.content) {
                            walk(node.content);
                        }
                    }
                };
                walk(editorRef.current.getJSON().content);
                await downloadFile(await Packer.toBlob(new Document({ sections: [{ children }] })), `${safeTitle}.docx`);
            } catch (error) {
                showNotice(`DOCX export failed: ${error?.message || error}`);
            }
            return;
        }
        if (kind === 'pdf') {
            try {
                const { default: jsPDF } = await import('jspdf');
                const dims = getPageDims(metaRef.current);
                const doc = new jsPDF({
                    unit: 'px',
                    format: [dims.width, dims.height],
                    orientation: dims.width > dims.height ? 'landscape' : 'portrait'
                });
                doc.setFontSize(18);
                doc.text(safeTitle, dims.margin, dims.margin);
                doc.setFontSize(11);
                const lines = doc.splitTextToSize(editorRef.current.getText(), dims.contentWidth);
                doc.text(lines, dims.margin, dims.margin + 24);
                await downloadFile(doc.output('blob'), `${safeTitle}.pdf`);
            } catch (error) {
                showNotice(`PDF export failed: ${error?.message || error}`);
            }
        }
    };

    // --------------------------------------------------------- find/replace

    const findMatches = useCallback((query) => {
        const instance = editorRef.current;
        if (!instance || !query) return [];
        const needle = query.toLocaleLowerCase();
        const matches = [];
        instance.state.doc.descendants((node, pos) => {
            if (node.isText && node.text) {
                const haystack = node.text.toLocaleLowerCase();
                let index = haystack.indexOf(needle);
                while (index !== -1) {
                    matches.push({ from: pos + index, to: pos + index + query.length });
                    index = haystack.indexOf(needle, index + needle.length);
                }
            }
        });
        return matches;
    }, []);

    const findStep = useCallback(
        (dir) => {
            const instance = editorRef.current;
            if (!instance || !findQuery) {
                setFindInfo('');
                return;
            }
            const matches = findMatches(findQuery);
            if (matches.length === 0) {
                setFindInfo('No matches');
                return;
            }
            const cursor = instance.state.selection.from;
            const next =
                dir === 1
                    ? matches.find((m) => m.from >= cursor) || matches[0]
                    : [...matches].reverse().find((m) => m.from < cursor) || matches[matches.length - 1];
            instance.chain().focus().setTextSelection({ from: next.from, to: next.to }).scrollIntoView().run();
            setFindInfo(`${matches.indexOf(next) + 1} of ${matches.length}`);
        },
        [findMatches, findQuery]
    );

    const replaceAll = useCallback(() => {
        const instance = editorRef.current;
        if (!instance || !findQuery) return;
        const matches = findMatches(findQuery);
        if (matches.length === 0) {
            setFindInfo('No matches');
            return;
        }
        const { state } = instance;
        const tr = state.tr;
        matches
            .slice()
            .sort((a, b) => b.from - a.from)
            .forEach((match) => {
                tr.replaceWith(match.from, match.to, state.schema.text(replaceQuery));
            });
        instance.view.dispatch(tr);
        markDirty();
        scheduleSave();
        setFindInfo(`Replaced ${matches.length}`);
    }, [findMatches, findQuery, markDirty, replaceQuery, scheduleSave]);

    useEffect(() => {
        const onKeyDown = (event) => {
            const metaKey = event.ctrlKey || event.metaKey;
            if (event.key === 'Escape') {
                if (historyOpen) setHistoryOpen(false);
                if (findOpen) setFindOpen(false);
                if (exportOpen) setExportOpen(false);
                if (charsOpen) setCharsOpen(false);
                if (linkOpen) setLinkOpen(false);
                return;
            }
            if (metaKey && event.key.toLowerCase() === 's') {
                event.preventDefault();
                flushSave().catch(() => {});
            } else if (metaKey && event.shiftKey && event.key.toLowerCase() === 'f') {
                event.preventDefault();
                setFindOpen(true);
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [charsOpen, exportOpen, findOpen, flushSave, historyOpen, linkOpen]);

    // ------------------------------------------------------------------ ui

    const dims = getPageDims(meta);
    const printSize = `${Math.round((dims.width * 25.4) / 96)}mm ${Math.round((dims.height * 25.4) / 96)}mm`;
    const outline = useMemo(() => {
        if (!editor || editor.isDestroyed) return [];
        const entries = [];
        editor.state.doc.descendants((node, pos) => {
            if (node.type.name === 'heading') {
                entries.push({ level: node.attrs.level || 1, text: node.textContent.trim().slice(0, 60), pos });
            }
        });
        return entries;
        // toolbarVersion bumps on every transaction, keeping the outline live.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editor, toolbarVersion]);
    const words = editor && !editor.isDestroyed ? (editor.storage.characterCount.words() ?? 0) : 0;
    const characters = editor && !editor.isDestroyed ? (editor.storage.characterCount.characters() ?? 0) : 0;
    const breaks = editor && !editor.isDestroyed ? countPageBreaks(editor.getHTML()) : 0;
    const pages = Math.max(1, pageCount, breaks + 1);
    const saveLabel =
        saveState === 'saving'
            ? 'Saving…'
            : saveState === 'dirty'
              ? 'Unsaved changes'
              : saveState === 'queued'
                ? 'Saved offline'
                : saveState === 'error'
                  ? 'Save failed'
                  : lastSaved
                    ? `Saved ${lastSaved.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                    : 'Saved';

    const btn = (active, label, onClick, icon, extra = {}) => (
        <button
            type="button"
            className={`wd-tool${active ? ' active' : ''}`}
            onClick={onClick}
            title={label}
            aria-label={label}
            aria-pressed={active || undefined}
            {...extra}
        >
            {icon}
        </button>
    );

    const headingValue = !editor
        ? '0'
        : editor.isActive('heading', { level: 1 })
          ? '1'
          : editor.isActive('heading', { level: 2 })
            ? '2'
            : editor.isActive('heading', { level: 3 })
              ? '3'
              : editor.isActive('heading', { level: 4 })
                ? '4'
                : '0';

    return (
        <div className="wd-overlay" role="dialog" aria-modal="true" aria-label="Snowball Word editor">
            <style>{`
                .wd-overlay { position: fixed; inset: 0; z-index: 3000; background: var(--bg-primary); color: var(--text-primary); display: flex; min-width: 0; min-height: 0; overflow: hidden; }
                .wd-shell { display: flex; flex-direction: column; flex: 1; min-height: 0; min-width: 0; height: 100%; overflow: hidden; }
                .wd-topbar { display: flex; align-items: center; gap: 0.5rem; padding: 0.5rem 0.75rem; border-bottom: 1px solid var(--border-color); background: var(--bg-secondary); flex-wrap: wrap; }
                .wd-title-input { flex: 1; min-width: 140px; border: none; background: transparent; color: var(--text-primary); font-size: 1rem; font-weight: 700; padding: 0.35rem 0.25rem; }
                .wd-save-state { font-size: 0.72rem; color: var(--text-secondary); white-space: nowrap; }
                .wd-icon-btn { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; border-radius: 8px; border: 1px solid transparent; background: transparent; color: var(--text-secondary); cursor: pointer; flex-shrink: 0; }
                .wd-icon-btn:hover { background: var(--bg-card); color: var(--text-primary); }
                .wd-icon-btn:disabled { opacity: 0.4; cursor: not-allowed; }
                .wd-primary-btn { display: inline-flex; align-items: center; gap: 0.4rem; background: var(--accent-color); color: var(--on-accent); border: none; border-radius: 8px; padding: 0.45rem 0.75rem; font-size: 0.8rem; font-weight: 700; cursor: pointer; }
                .wd-secondary-btn { display: inline-flex; align-items: center; gap: 0.4rem; background: var(--bg-card); color: var(--text-primary); border: 1px solid var(--border-color); border-radius: 8px; padding: 0.42rem 0.65rem; font-size: 0.75rem; font-weight: 600; cursor: pointer; }
                .wd-secondary-btn:disabled { opacity: 0.45; cursor: not-allowed; }
                .wd-body { display: flex; flex: 1 1 0%; min-height: 0; min-width: 0; position: relative; overflow: hidden; }
                .wd-body.sidebar-hidden .wd-sidebar { display: none; }
                .wd-sidebar { width: 290px; flex-shrink: 0; border-right: 1px solid var(--border-color); background: var(--bg-secondary); display: flex; flex-direction: column; min-height: 0; }
                .wd-sidebar-head { padding: 0.75rem; border-bottom: 1px solid var(--border-color); display: flex; flex-direction: column; gap: 0.6rem; }
                .wd-sidebar-actions { display: flex; gap: 0.35rem; }
                .wd-sidebar-actions .wd-primary-btn { flex: 1; justify-content: center; }
                .wd-search { display: flex; align-items: center; gap: 0.4rem; background: var(--bg-card); border: 1px solid var(--border-color); border-radius: 8px; padding: 0.4rem 0.55rem; color: var(--text-secondary); }
                .wd-search input { flex: 1; min-width: 0; border: none; background: transparent; color: var(--text-primary); font-size: 0.78rem; }
                .wd-tabs { display: flex; gap: 0.25rem; }
                .wd-tab { background: transparent; border: 1px solid transparent; color: var(--text-secondary); border-radius: 999px; padding: 0.25rem 0.6rem; font-size: 0.72rem; font-weight: 600; cursor: pointer; }
                .wd-tab.active { background: color-mix(in srgb, var(--accent-color) 14%, transparent); color: var(--accent-color); border-color: var(--border-color); }
                .wd-doc-list { flex: 1; overflow-y: auto; padding: 0.5rem 0.55rem 1rem; display: flex; flex-direction: column; gap: 2px; }
                .wd-doc-item { border-radius: 8px; border: 1px solid transparent; }
                .wd-doc-item:hover { background: var(--bg-card); }
                .wd-doc-item.active { background: color-mix(in srgb, var(--accent-color) 12%, var(--bg-card)); border-color: color-mix(in srgb, var(--accent-color) 35%, var(--border-color)); }
                .wd-doc-open { display: flex; flex-direction: column; gap: 0.15rem; width: 100%; text-align: left; background: transparent; border: none; padding: 0.5rem 0.55rem; cursor: pointer; color: inherit; }
                .wd-doc-title { font-size: 0.82rem; font-weight: 600; color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
                .wd-doc-meta { display: flex; gap: 0.4rem; font-size: 0.68rem; color: var(--text-secondary); opacity: 0.85; }
                .wd-doc-excerpt { font-size: 0.72rem; color: var(--text-secondary); overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; line-height: 1.35; }
                .wd-doc-actions { display: flex; gap: 0.3rem; padding: 0 0.55rem 0.5rem; }
                .wd-doc-actions button { flex: 1; font-size: 0.68rem; padding: 0.25rem; border-radius: 5px; border: 1px solid var(--border-color); background: var(--bg-secondary); color: var(--text-secondary); cursor: pointer; }
                .wd-doc-actions button.danger { color: var(--danger-color); border-color: color-mix(in srgb, var(--danger-color) 40%, var(--border-color)); }
                .wd-side-empty { font-size: 0.72rem; color: var(--text-secondary); opacity: 0.8; line-height: 1.4; }
                .wd-main { flex: 1 1 0%; display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; background: var(--bg-primary); }
                .wd-toolbar { display: flex; align-items: center; gap: 0.15rem; padding: 0.4rem 0.6rem; border-bottom: 1px solid var(--border-color); background: var(--bg-secondary); overflow-x: auto; scrollbar-width: none; }
                .wd-toolbar::-webkit-scrollbar { display: none; }
                .wd-tool { display: inline-flex; align-items: center; justify-content: center; min-width: 30px; height: 30px; padding: 0 0.3rem; border-radius: 7px; border: 1px solid transparent; background: transparent; color: var(--text-secondary); cursor: pointer; flex-shrink: 0; font-size: 0.72rem; font-weight: 600; }
                .wd-tool:hover { background: var(--bg-card); color: var(--text-primary); }
                .wd-tool.active { background: color-mix(in srgb, var(--accent-color) 16%, var(--bg-card)); color: var(--accent-color); }
                .wd-tool:disabled { opacity: 0.4; cursor: not-allowed; }
                .wd-divider { width: 1px; height: 20px; background: var(--border-color); margin: 0 0.25rem; flex-shrink: 0; }
                .wd-select { background: var(--bg-card); color: var(--text-primary); border: 1px solid var(--border-color); border-radius: 7px; font-size: 0.75rem; padding: 0.3rem 0.35rem; flex-shrink: 0; }
                .wd-color-wrap { position: relative; overflow: hidden; }
                .wd-color-wrap input { position: absolute; inset: -6px; width: 200%; height: 200%; opacity: 0; cursor: pointer; }
                .wd-findbar { display: flex; align-items: center; gap: 0.4rem; padding: 0.4rem 0.6rem; border-bottom: 1px solid var(--border-color); background: var(--bg-card); flex-wrap: wrap; }
                .wd-findbar input { background: var(--bg-secondary); border: 1px solid var(--border-color); border-radius: 6px; color: var(--text-primary); font-size: 0.75rem; padding: 0.3rem 0.45rem; min-width: 120px; }
                .wd-findbar button { background: var(--bg-secondary); border: 1px solid var(--border-color); color: var(--text-secondary); border-radius: 6px; font-size: 0.7rem; padding: 0.3rem 0.5rem; cursor: pointer; }
                .wd-findbar span { font-size: 0.7rem; color: var(--text-secondary); }
                .wd-linkbar, .wd-charbar { display: flex; align-items: center; gap: 0.4rem; padding: 0.4rem 0.6rem; border-bottom: 1px solid var(--border-color); background: var(--bg-card); flex-wrap: wrap; }
                .wd-charbar { margin: 0; border-left: none; border-right: none; border-top: none; }
                .wd-modal { position: fixed; inset: 0; z-index: 3070; background: rgba(0,0,0,0.5); display: flex; align-items: center; justify-content: center; padding: 1rem; }
                .wd-modal-card { width: min(560px, 100%); max-height: 80vh; overflow-y: auto; background: var(--bg-card); border: 1px solid var(--border-color); border-radius: 14px; padding: 1rem; box-shadow: 0 18px 50px rgba(0,0,0,0.45); }
                .wd-modal-card header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 0.7rem; }
                .wd-modal-card header h3 { margin: 0; font-size: 0.95rem; }
                .wd-version-list { display: flex; flex-direction: column; gap: 0.45rem; }
                .wd-version-row { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; background: var(--bg-secondary); border: 1px solid var(--border-color); border-radius: 10px; padding: 0.55rem 0.7rem; }
                .wd-version-main { flex: 1; min-width: 160px; display: flex; flex-direction: column; gap: 0.1rem; text-align: left; background: transparent; border: none; color: var(--text-primary); cursor: pointer; }
                .wd-version-main span { font-size: 0.7rem; color: var(--text-secondary); }
                .wd-version-preview { flex-basis: 100%; font-size: 0.75rem; color: var(--text-secondary); background: var(--bg-card); border: 1px solid var(--border-color); border-radius: 8px; padding: 0.55rem 0.7rem; white-space: pre-wrap; }
                .wd-pagesetup { margin: 0; border-left: none; border-right: none; border-top: none; min-width: 0; }
                .wd-linkbar input { flex: 1; min-width: 160px; background: var(--bg-secondary); border: 1px solid var(--border-color); border-radius: 6px; color: var(--text-primary); font-size: 0.75rem; padding: 0.3rem 0.45rem; }
                .wd-charbar button { background: var(--bg-secondary); border: 1px solid var(--border-color); color: var(--text-primary); border-radius: 6px; font-size: 0.85rem; padding: 0.25rem 0.45rem; cursor: pointer; }
                .wd-page-scroll { flex: 1 1 0%; min-height: 0; min-width: 0; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; touch-action: pan-y; padding: 1.25rem 1rem 3rem; background: color-mix(in srgb, var(--bg-secondary) 60%, var(--bg-primary)); }
                .wd-page { background: #ffffff; color: #161616; margin: 0 auto; box-shadow: 0 6px 24px rgba(0,0,0,0.35); }
                .wd-page-gutter { display: flex; align-items: center; justify-content: flex-end; height: 32px; margin: 0 calc(var(--wd-margin, 0px) * -1); padding: 0 14px; background: #dfe3e8; border-top: 1px solid #c6ccd4; border-bottom: 1px solid #c6ccd4; }
                .wd-page-gutter span { font-family: sans-serif; font-size: 9pt; color: #6b7280; }
                .wd-image-node { position: relative; display: block; margin: 0.6em 0; line-height: 0; }
                .wd-image-node .wd-image { display: block; max-width: 100%; height: auto; margin: 0 auto; }
                .wd-image-node[data-align="left"] .wd-image { margin-left: 0; margin-right: auto; }
                .wd-image-node[data-align="right"] .wd-image { margin-left: auto; margin-right: 0; }
                .wd-image-node.selected .wd-image { outline: 1.5px solid #2563eb; outline-offset: 2px; }
                .wd-image-handle { position: absolute; right: 3px; bottom: 3px; width: 13px; height: 13px; border-radius: 3px; background: #ffffff; border: 2px solid #2563eb; cursor: nwse-resize; opacity: 0; transition: opacity 0.15s; }
                .wd-image-node:hover .wd-image-handle, .wd-image-node.selected .wd-image-handle, .wd-image-node.resizing .wd-image-handle { opacity: 1; }
                .wd-image-tools { position: absolute; top: 4px; left: 50%; transform: translateX(-50%); display: none; gap: 1px; padding: 2px; background: #ffffff; border: 1px solid #d1d5db; border-radius: 6px; box-shadow: 0 2px 8px rgba(0,0,0,0.18); line-height: 0; }
                .wd-image-node.selected .wd-image-tools { display: inline-flex; }
                .wd-image-tools button { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 20px; border: none; border-radius: 4px; background: transparent; color: #374151; cursor: pointer; }
                .wd-image-tools button:hover { background: #e5e7eb; }
                .wd-outline { flex: 1; min-height: 0; overflow-y: auto; padding: 0.75rem; }
                .wd-outline h4 { margin: 0 0 0.45rem; font-size: 0.72rem; font-weight: 600; color: var(--text-secondary); }
                .wd-outline-item { display: block; width: 100%; text-align: left; background: transparent; border: none; color: var(--text-secondary); font-size: 0.76rem; padding: 0.28rem 0.4rem; border-radius: 6px; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
                .wd-outline-item:hover { background: var(--bg-card); color: var(--text-primary); }
                @media print {
                    @page { size: ${printSize}; margin: 0; @bottom-center { content: counter(page) ' / ' counter(pages); font-family: sans-serif; font-size: 9pt; color: #666; } }
                    .wd-overlay { position: static !important; background: #ffffff !important; }
                    .wd-topbar, .wd-sidebar, .wd-toolbar, .wd-findbar, .wd-linkbar, .wd-charbar, .wd-statusbar, .wd-scrim, .wd-notice, .wd-menu, .wd-menu-scrim { display: none !important; }
                    .wd-shell, .wd-body, .wd-main { display: block !important; }
                    .wd-page-scroll { overflow: visible !important; padding: 0 !important; background: #ffffff !important; }
                    .wd-page { box-shadow: none !important; margin: 0 !important; width: 100% !important; min-height: 0 !important; padding: ${dims.margin}px !important; background-image: none !important; }
                    .wd-prose .ProseMirror { min-height: 0 !important; }
                    .wd-page-break { break-after: page; border-top: none; }
                    .wd-page-break::after { content: none; }
                    .wd-page-gutter { height: 0 !important; margin: 0 !important; padding: 0 !important; border: none !important; background: none !important; break-after: page; break-inside: avoid; }
                    .wd-page-gutter span { display: none; }
                    .wd-image-handle, .wd-image-tools { display: none !important; }
                    .wd-image-node .wd-image { }
                }
                .wd-prose { font-family: Georgia, 'Times New Roman', serif; font-size: 12pt; line-height: 1.6; min-height: 100%; }
                .wd-prose p { margin: 0 0 0.6em; }
                .wd-prose h1 { font-size: 24pt; line-height: 1.25; margin: 0 0 0.7em; }
                .wd-prose h2 { font-size: 18pt; line-height: 1.3; margin: 0 0 0.6em; }
                .wd-prose h3 { font-size: 14pt; line-height: 1.35; margin: 0 0 0.5em; }
                .wd-prose h4 { font-size: 12pt; line-height: 1.4; margin: 0 0 0.5em; }
                .wd-prose ul, .wd-prose ol { padding-left: 1.6em; margin: 0 0 0.8em; }
                .wd-prose blockquote { margin: 0.8em 0; padding-left: 0.9em; border-left: 3px solid #888; color: #444; }
                .wd-prose pre { background: #f3f3f3; border: 1px solid #ddd; border-radius: 8px; padding: 0.8em 1em; overflow-x: auto; margin: 0.8em 0; font-size: 10pt; }
                .wd-prose code { background: #f3f3f3; border: 1px solid #e2e2e2; border-radius: 4px; padding: 0.1em 0.3em; font-size: 0.86em; }
                .wd-prose pre code { border: none; background: transparent; padding: 0; }
                .wd-prose img { max-width: 100%; height: auto; display: block; margin: 0.6em auto; }
                .wd-prose a { color: #1a56db; text-decoration: underline; }
                .wd-prose hr { border: none; border-top: 1px solid #ccc; margin: 1.2em 0; }
                .wd-prose table { border-collapse: collapse; width: 100%; table-layout: fixed; margin: 0.8em 0; }
                .wd-prose th, .wd-prose td { border: 1px solid #bbb; padding: 0.4em 0.55em; vertical-align: top; min-width: 0; overflow-wrap: anywhere; }
                .wd-prose th { background: #f0f0f0; font-weight: 700; }
                .wd-prose .selectedCell { background: #dbeafe; }
                .wd-page-break { border: none; border-top: 2px dashed #b0b0b0; margin: 1.5em 0; position: relative; height: 0; }
                .wd-page-break::after { content: 'Page break'; position: absolute; right: 0; top: -0.65em; background: #fff; padding: 0 0.4em; font-size: 9pt; color: #888; font-family: system-ui, sans-serif; }
                .nb-callout { border: 1px solid #ddd; border-left: 4px solid #2563eb; border-radius: 10px; background: #eff6ff; padding: 0.7rem 0.9rem; margin: 0.8rem 0; }
                .nb-callout.tip { border-left-color: #16a34a; background: #f0fdf4; }
                .nb-callout.warning { border-left-color: #d97706; background: #fffbeb; }
                .nb-callout.success { border-left-color: #059669; background: #ecfdf5; }
                .nb-callout.danger { border-left-color: #dc2626; background: #fef2f2; }
                .nb-callout.selected { outline: 2px solid #2563eb; outline-offset: 1px; }
                .nb-callout-head { display: flex; align-items: center; gap: 0.4rem; font-size: 0.78rem; font-weight: 700; margin-bottom: 0.3rem; }
                .nb-callout-body > *:last-child { margin-bottom: 0; }
                .nb-callout-types { margin-left: auto; display: none; gap: 0.2rem; }
                .nb-callout:hover .nb-callout-types, .nb-callout.selected .nb-callout-types { display: inline-flex; }
                .nb-callout-types button { background: #fff; border: 1px solid #ccc; color: #555; border-radius: 999px; font-size: 0.62rem; font-weight: 700; padding: 0.12rem 0.45rem; cursor: pointer; }
                .nb-callout-types button.active { color: #2563eb; border-color: #2563eb; }
                .wd-prose .tok-keyword { color: #7c3aed; }
                .wd-prose .tok-string { color: #15803d; }
                .wd-prose .tok-comment { color: #6b7280; font-style: italic; }
                .wd-prose .tok-number { color: #c2410c; }
                .wd-prose .tok-type { color: #1d4ed8; }
                .nb-math-block, .nb-mermaid-block { position: relative; background: #f7f7f7; border: 1px solid #ddd; border-radius: 10px; padding: 0.9rem 1rem; margin: 0.8rem 0; overflow-x: auto; }
                .nb-math-block.selected, .nb-mermaid-block.selected { outline: 2px solid var(--accent-color); outline-offset: 1px; }
                .nb-math-rendered { text-align: center; overflow-x: auto; }
                .nb-math-fallback, .nb-mermaid-fallback { margin: 0; white-space: pre-wrap; }
                .nb-mermaid-rendered { background: #ffffff; border-radius: 8px; padding: 0.6rem; text-align: center; overflow-x: auto; }
                .nb-mermaid-rendered svg { max-width: 100%; height: auto; }
                .nb-mermaid-error { font-size: 0.85rem; }
                .nb-mermaid-error span { display: block; margin: 0.25rem 0; word-break: break-word; }
                .nb-mermaid-error pre { margin: 0.5rem 0 0; white-space: pre-wrap; }
                .nb-rich-block-edit { position: absolute; top: 0.45rem; right: 0.45rem; display: inline-flex; align-items: center; gap: 0.3rem; background: #fff; color: #333; border: 1px solid #ccc; border-radius: 999px; padding: 0.22rem 0.55rem; font-size: 0.72rem; cursor: pointer; opacity: 0; transition: opacity 0.15s ease; }
                .nb-math-block:hover .nb-rich-block-edit, .nb-mermaid-block:hover .nb-rich-block-edit, .nb-math-block.selected .nb-rich-block-edit, .nb-mermaid-block.selected .nb-rich-block-edit { opacity: 1; }
                .nb-rich-block-editor { display: grid; gap: 0.35rem; }
                .nb-rich-block-textarea { width: 100%; box-sizing: border-box; background: #fff; color: #111; border: 1px solid #ccc; border-radius: 8px; padding: 0.55rem 0.7rem; font-size: 0.86rem; resize: vertical; }
                .nb-rich-block-textarea.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
                .nb-rich-block-hint { font-size: 0.7rem; color: #666; }
                .nb-inline-math { cursor: pointer; }
                .nb-inline-math-fallback.error { color: #b91c1c; border-bottom: 1px dashed #b91c1c; }
                .nb-math-fallback.error { color: #b91c1c; }
                .nb-inline-math.editing input { background: #fff; color: #111; border: 1px solid #888; border-radius: 6px; padding: 0.1rem 0.4rem; font-size: 0.9em; min-width: 9rem; }
                .wd-math-block, .wd-mermaid-block { position: relative; background: #f7f7f7; border: 1px solid #ddd; border-radius: 10px; padding: 0.9rem 1rem; margin: 0.8rem 0; overflow-x: auto; }
                .wd-statusbar { display: flex; align-items: center; gap: 0.9rem; padding: 0.35rem 0.75rem; border-top: 1px solid var(--border-color); background: var(--bg-secondary); font-size: 0.68rem; color: var(--text-secondary); overflow-x: auto; white-space: nowrap; }
                .wd-notice { position: absolute; left: 50%; bottom: 3.5rem; transform: translateX(-50%); z-index: 50; background: var(--bg-card); color: var(--text-primary); border: 1px solid var(--accent-color); border-radius: 10px; padding: 0.55rem 0.9rem; font-size: 0.78rem; box-shadow: 0 8px 24px rgba(0,0,0,0.35); }
                .wd-empty { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0.6rem; color: var(--text-secondary); padding: 2rem; text-align: center; }
                .wd-menu-wrap { position: relative; display: inline-flex; }
                .wd-menu { position: absolute; top: calc(100% + 6px); right: 0; min-width: 180px; background: var(--bg-card); border: 1px solid var(--border-color); border-radius: 10px; box-shadow: 0 12px 30px rgba(0,0,0,0.35); padding: 0.35rem; z-index: 3060; display: flex; flex-direction: column; gap: 2px; }
                .wd-menu button { display: flex; width: 100%; text-align: left; background: transparent; border: none; color: var(--text-primary); font-size: 0.8rem; padding: 0.45rem 0.55rem; border-radius: 7px; cursor: pointer; }
                .wd-menu button:hover { background: var(--hover-bg); }
                .wd-menu-scrim { position: fixed; inset: 0; z-index: 3055; background: transparent; border: none; padding: 0; }
                .wd-scrim { display: none; }
                @media (max-width: 900px) {
                    .wd-shell { padding-top: var(--safe-top); }
                    .wd-sidebar { position: fixed; left: 0; top: 0; bottom: 0; z-index: 3060; transform: translateX(-102%); transition: transform 0.2s ease; width: min(320px, 86vw); box-shadow: 12px 0 30px rgba(0,0,0,0.3); }
                    .wd-sidebar.open { transform: translateX(0); }
                    .wd-scrim { display: block; position: fixed; inset: 0; z-index: 3050; background: rgba(0,0,0,0.45); border: none; }
                    .wd-topbar { margin-bottom: 0 !important; text-align: left; gap: 0.25rem; padding: 0.35rem 0.45rem; }
                    .wd-title-input { flex: 1 1 40%; min-width: 0; }
                    .wd-body { flex: 1 1 0%; min-height: 0; min-width: 0; }
                    main.wd-main { width: auto !important; max-width: none !important; gap: 0 !important; }
                    .wd-toolbar { min-width: 0; flex: 0 0 auto; touch-action: pan-x; }
                    .wd-pagesetup { width: 100%; max-width: 100%; min-width: 0; flex: 0 0 auto; flex-wrap: nowrap; }
                    .wd-pagesetup > * { flex: 0 0 auto; }
                    .wd-pagesetup .wd-save-state { max-width: 38vw; overflow: hidden; text-overflow: ellipsis; }
                    .wd-page-scroll { flex: 1 1 0%; min-height: 0; min-width: 0; padding: 0.5rem 0.4rem calc(6rem + var(--safe-bottom)); }
                    .wd-page { width: 100% !important; min-width: 0; padding: 16px !important; --wd-margin: 16px !important; }
                    .wd-prose { min-height: 0; overflow-wrap: anywhere; }
                }
            `}</style>

            <div className="wd-shell">
                <header className="wd-topbar">
                    <button
                        type="button"
                        className="wd-icon-btn"
                        onClick={() => {
                            if (window.innerWidth <= 900) setSidebarOpen((open) => !open);
                            else setSidebarCollapsed((collapsed) => !collapsed);
                        }}
                        title="Toggle documents sidebar"
                        aria-label="Toggle documents sidebar"
                    >
                        <PanelLeft size={18} />
                    </button>
                    <input
                        className="wd-title-input"
                        value={title}
                        onChange={(event) => {
                            setTitle(event.target.value);
                            titleRef.current = event.target.value;
                            markDirty();
                            scheduleSave();
                        }}
                        placeholder="Untitled document"
                        aria-label="Document title"
                        disabled={!activeDoc}
                    />
                    <span className="wd-save-state" role="status">
                        {saveLabel}
                    </span>
                    <button
                        type="button"
                        className="wd-icon-btn"
                        disabled={!activeDoc}
                        onClick={() => activeDoc && duplicateDocument(activeDoc)}
                        title="Duplicate document"
                        aria-label="Duplicate document"
                    >
                        <Copy size={17} />
                    </button>
                    <button
                        type="button"
                        className="wd-secondary-btn"
                        disabled={!activeDoc}
                        onClick={async () => {
                            if (!activeDoc) return;
                            await flushSave();
                            await persistMetaPatch(activeDoc.id, { kind: 'note' });
                            setShowNotesMode(true);
                        }}
                        title="Open this item in Notes view"
                    >
                        <BookOpen size={14} /> Notes view
                    </button>
                    <button
                        type="button"
                        className="wd-icon-btn"
                        disabled={!activeDoc}
                        onClick={() => window.print()}
                        title="Print / save as PDF"
                        aria-label="Print document"
                    >
                        <Printer size={17} />
                    </button>
                    <button
                        type="button"
                        className="wd-icon-btn"
                        disabled={!activeDoc}
                        onClick={openHistory}
                        title="Version history"
                        aria-label="Open version history"
                    >
                        <History size={17} />
                    </button>
                    <span className="wd-menu-wrap">
                        <button
                            type="button"
                            className="wd-secondary-btn"
                            disabled={!activeDoc}
                            onClick={() => setExportOpen((open) => !open)}
                            aria-haspopup="menu"
                            aria-expanded={exportOpen}
                        >
                            <Download size={15} /> Export
                        </button>
                        {exportOpen && (
                            <>
                                <button
                                    type="button"
                                    className="wd-menu-scrim"
                                    aria-label="Close export menu"
                                    onClick={() => setExportOpen(false)}
                                />
                                <div className="wd-menu" role="menu" aria-label="Export document">
                                    <button type="button" role="menuitem" onClick={() => exportCurrent('docx')}>
                                        DOCX
                                    </button>
                                    <button type="button" role="menuitem" onClick={() => exportCurrent('pdf')}>
                                        PDF
                                    </button>
                                    <button type="button" role="menuitem" onClick={() => exportCurrent('html')}>
                                        HTML
                                    </button>
                                    <button type="button" role="menuitem" onClick={() => exportCurrent('md')}>
                                        Markdown
                                    </button>
                                    <button type="button" role="menuitem" onClick={() => exportCurrent('txt')}>
                                        Plain text
                                    </button>
                                </div>
                            </>
                        )}
                    </span>
                    <button
                        type="button"
                        className="wd-icon-btn"
                        onClick={closeWorkspace}
                        title="Close"
                        aria-label="Close Word"
                    >
                        <X size={20} />
                    </button>
                </header>

                <div className="wd-body">
                    <aside
                        className={`wd-sidebar${sidebarOpen ? ' open' : ''} ${sidebarCollapsed ? 'force-hidden' : ''}`}
                        aria-label="Documents"
                        style={sidebarCollapsed ? { display: 'none' } : undefined}
                    >
                        <section className="wd-outline" aria-label="Document outline">
                            <h4>Outline</h4>
                            {outline.length === 0 ? (
                                <p className="wd-side-empty">
                                    No headings yet. Add Heading 1–4 styles to build an outline.
                                </p>
                            ) : (
                                outline.map((entry, index) => (
                                    <button
                                        key={`${entry.pos}-${index}`}
                                        type="button"
                                        className="wd-outline-item"
                                        style={{ paddingLeft: `${0.4 + (entry.level - 1) * 0.85}rem` }}
                                        onClick={() =>
                                            editor?.chain().focus().setTextSelection(entry.pos).scrollIntoView().run()
                                        }
                                        title={entry.text}
                                    >
                                        {entry.text || `Heading ${entry.level}`}
                                    </button>
                                ))
                            )}
                        </section>
                    </aside>

                    {sidebarOpen && (
                        <button
                            type="button"
                            className="wd-scrim"
                            aria-label="Close documents"
                            onClick={() => setSidebarOpen(false)}
                        />
                    )}

                    <main className="wd-main">
                        {!activeDoc && !loading ? (
                            <div className="wd-empty">
                                <FileText size={42} />
                                <h2>No document selected</h2>
                                <p>Create a document, or import DOCX/Markdown/text.</p>
                                <button type="button" className="wd-primary-btn" onClick={() => createDocument()}>
                                    <FilePlus2 size={16} /> New document
                                </button>
                            </div>
                        ) : (
                            <>
                                <div className="wd-toolbar" role="toolbar" aria-label="Formatting">
                                    {btn(
                                        editor?.isActive('bold'),
                                        'Bold (Ctrl+B)',
                                        () => editor?.chain().focus().toggleBold().run(),
                                        <Bold size={16} />
                                    )}
                                    {btn(
                                        editor?.isActive('italic'),
                                        'Italic (Ctrl+I)',
                                        () => editor?.chain().focus().toggleItalic().run(),
                                        <Italic size={16} />
                                    )}
                                    {btn(
                                        editor?.isActive('underline'),
                                        'Underline (Ctrl+U)',
                                        () => editor?.chain().focus().toggleUnderline().run(),
                                        <UnderlineIcon size={16} />
                                    )}
                                    {btn(
                                        editor?.isActive('strike'),
                                        'Strikethrough',
                                        () => editor?.chain().focus().toggleStrike().run(),
                                        <Strikethrough size={16} />
                                    )}
                                    {btn(
                                        editor?.isActive('superscript'),
                                        'Superscript',
                                        () => editor?.chain().focus().toggleSuperscript().run(),
                                        <SuperscriptIcon size={16} />
                                    )}
                                    {btn(
                                        editor?.isActive('subscript'),
                                        'Subscript',
                                        () => editor?.chain().focus().toggleSubscript().run(),
                                        <SubscriptIcon size={16} />
                                    )}
                                    <span className="wd-divider" />
                                    <select
                                        className="wd-select"
                                        aria-label="Paragraph style"
                                        value={headingValue}
                                        onChange={(event) => {
                                            const level = Number(event.target.value);
                                            if (level === 0) editor?.chain().focus().setParagraph().run();
                                            else editor?.chain().focus().setHeading({ level }).run();
                                        }}
                                    >
                                        <option value="0">Normal text</option>
                                        <option value="1">Heading 1</option>
                                        <option value="2">Heading 2</option>
                                        <option value="3">Heading 3</option>
                                        <option value="4">Heading 4</option>
                                    </select>
                                    <select
                                        className="wd-select"
                                        aria-label="Font family"
                                        value={editor?.getAttributes('textStyle').fontFamily || ''}
                                        onChange={(event) => {
                                            if (!event.target.value) editor?.chain().focus().unsetFontFamily().run();
                                            else editor?.chain().focus().setFontFamily(event.target.value).run();
                                        }}
                                    >
                                        {FONT_FAMILIES.map((family) => (
                                            <option key={family || 'default'} value={family}>
                                                {family || 'Default font'}
                                            </option>
                                        ))}
                                    </select>
                                    <select
                                        className="wd-select"
                                        aria-label="Font size"
                                        value={editor?.getAttributes('textStyle').fontSize || ''}
                                        onChange={(event) => {
                                            if (!event.target.value) editor?.chain().focus().unsetFontSize().run();
                                            else editor?.chain().focus().setFontSize(event.target.value).run();
                                        }}
                                    >
                                        {FONT_SIZES.map((size) => (
                                            <option key={size || 'default'} value={size}>
                                                {size ? size.replace('px', '') : 'Size'}
                                            </option>
                                        ))}
                                    </select>
                                    <select
                                        className="wd-select"
                                        aria-label="Line spacing"
                                        value={editor?.getAttributes('lineHeight').lineHeight || ''}
                                        onChange={(event) => {
                                            if (!event.target.value) editor?.chain().focus().unsetLineHeight().run();
                                            else editor?.chain().focus().setLineHeight(event.target.value).run();
                                        }}
                                    >
                                        {LINE_HEIGHTS.map((lh) => (
                                            <option key={lh || 'default'} value={lh}>
                                                {lh ? `${lh} spacing` : 'Spacing'}
                                            </option>
                                        ))}
                                    </select>
                                    <span className="wd-divider" />
                                    <label className="wd-tool wd-color-wrap" title="Text color">
                                        A
                                        <input
                                            type="color"
                                            aria-label="Text color picker"
                                            onChange={(event) =>
                                                editor?.chain().focus().setColor(event.target.value).run()
                                            }
                                        />
                                    </label>
                                    <label className="wd-tool wd-color-wrap" title="Highlight color">
                                        <Highlighter size={16} aria-hidden="true" />
                                        <input
                                            type="color"
                                            aria-label="Highlight color picker"
                                            onChange={(event) =>
                                                editor
                                                    ?.chain()
                                                    .focus()
                                                    .toggleHighlight({ color: event.target.value })
                                                    .run()
                                            }
                                        />
                                    </label>
                                    <span className="wd-divider" />
                                    {btn(
                                        editor?.isActive({ textAlign: 'left' }),
                                        'Align left',
                                        () => editor?.chain().focus().setTextAlign('left').run(),
                                        <AlignLeft size={16} />
                                    )}
                                    {btn(
                                        editor?.isActive({ textAlign: 'center' }),
                                        'Align center',
                                        () => editor?.chain().focus().setTextAlign('center').run(),
                                        <AlignCenter size={16} />
                                    )}
                                    {btn(
                                        editor?.isActive({ textAlign: 'right' }),
                                        'Align right',
                                        () => editor?.chain().focus().setTextAlign('right').run(),
                                        <AlignRight size={16} />
                                    )}
                                    {btn(
                                        editor?.isActive({ textAlign: 'justify' }),
                                        'Justify',
                                        () => editor?.chain().focus().setTextAlign('justify').run(),
                                        <AlignJustify size={16} />
                                    )}
                                    <span className="wd-divider" />
                                    {btn(
                                        editor?.isActive('bulletList'),
                                        'Bulleted list',
                                        () => editor?.chain().focus().toggleBulletList().run(),
                                        <List size={16} />
                                    )}
                                    {btn(
                                        editor?.isActive('orderedList'),
                                        'Numbered list',
                                        () => editor?.chain().focus().toggleOrderedList().run(),
                                        <ListOrdered size={16} />
                                    )}
                                    {btn(
                                        false,
                                        'Indent',
                                        () => editor?.chain().focus().sinkListItem('listItem').run(),
                                        'In'
                                    )}
                                    {btn(
                                        false,
                                        'Outdent',
                                        () => editor?.chain().focus().liftListItem('listItem').run(),
                                        'Out'
                                    )}
                                    {btn(
                                        editor?.isActive('blockquote'),
                                        'Blockquote',
                                        () => editor?.chain().focus().toggleBlockquote().run(),
                                        <Quote size={16} />
                                    )}
                                    {btn(
                                        editor?.isActive('codeBlock'),
                                        'Code block',
                                        () => editor?.chain().focus().toggleCodeBlock().run(),
                                        <Code size={16} />
                                    )}
                                    <span className="wd-divider" />
                                    {btn(
                                        false,
                                        'Undo (Ctrl+Z)',
                                        () => editor?.chain().focus().undo().run(),
                                        <Undo2 size={16} />,
                                        { disabled: !editor?.can().undo() }
                                    )}
                                    {btn(
                                        false,
                                        'Redo (Ctrl+Shift+Z)',
                                        () => editor?.chain().focus().redo().run(),
                                        <Redo2 size={16} />,
                                        { disabled: !editor?.can().redo() }
                                    )}
                                    {btn(
                                        false,
                                        'Clear formatting',
                                        () => editor?.chain().focus().clearNodes().unsetAllMarks().run(),
                                        <Eraser size={16} />
                                    )}
                                    <span className="wd-divider" />
                                    {btn(
                                        editor?.isActive('link'),
                                        'Insert/edit link',
                                        () => {
                                            setLinkUrl(editor?.getAttributes('link').href || '');
                                            setLinkOpen((o) => !o);
                                        },
                                        <LinkIcon size={16} />
                                    )}
                                    {btn(false, 'Insert image', pickImage, <ImageIcon size={16} />)}
                                    {btn(
                                        false,
                                        'Insert table',
                                        () =>
                                            editor
                                                ?.chain()
                                                .focus()
                                                .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
                                                .run(),
                                        <TableIcon size={16} />
                                    )}
                                    {btn(
                                        false,
                                        'Insert page break',
                                        () => editor?.chain().focus().insertPageBreak().run(),
                                        'Break'
                                    )}
                                    {btn(charsOpen, 'Insert special character', () => setCharsOpen((o) => !o), 'Ω')}
                                    {btn(
                                        findOpen,
                                        'Find and replace (Ctrl+Shift+F)',
                                        () => setFindOpen((o) => !o),
                                        <Search size={16} />
                                    )}
                                    {editor?.isActive('table') && (
                                        <>
                                            {btn(
                                                false,
                                                'Add row below',
                                                () => editor?.chain().focus().addRowAfter().run(),
                                                'Row+'
                                            )}
                                            {btn(
                                                false,
                                                'Add column right',
                                                () => editor?.chain().focus().addColumnAfter().run(),
                                                'Col+'
                                            )}
                                            {btn(
                                                false,
                                                'Delete row',
                                                () => editor?.chain().focus().deleteRow().run(),
                                                'Row−'
                                            )}
                                            {btn(
                                                false,
                                                'Delete column',
                                                () => editor?.chain().focus().deleteColumn().run(),
                                                'Col−'
                                            )}
                                            {btn(
                                                false,
                                                'Delete table',
                                                () => editor?.chain().focus().deleteTable().run(),
                                                'Del table'
                                            )}
                                        </>
                                    )}
                                </div>

                                {linkOpen && (
                                    <div className="wd-linkbar">
                                        <input
                                            value={linkUrl}
                                            onChange={(event) => setLinkUrl(event.target.value)}
                                            placeholder="https://example.com"
                                            aria-label="Link URL"
                                            onKeyDown={(event) => {
                                                if (event.key === 'Enter') {
                                                    const value = linkUrl.trim();
                                                    if (value)
                                                        editor
                                                            ?.chain()
                                                            .focus()
                                                            .extendMarkRange('link')
                                                            .setLink({ href: value })
                                                            .run();
                                                    setLinkOpen(false);
                                                }
                                            }}
                                        />
                                        <button
                                            type="button"
                                            className="wd-secondary-btn"
                                            onClick={() => {
                                                const value = linkUrl.trim();
                                                if (value)
                                                    editor
                                                        ?.chain()
                                                        .focus()
                                                        .extendMarkRange('link')
                                                        .setLink({ href: value })
                                                        .run();
                                                setLinkOpen(false);
                                            }}
                                        >
                                            Apply link
                                        </button>
                                        <button
                                            type="button"
                                            className="wd-secondary-btn"
                                            onClick={() =>
                                                editor?.chain().focus().extendMarkRange('link').unsetLink().run()
                                            }
                                        >
                                            Remove link
                                        </button>
                                        <button
                                            type="button"
                                            className="wd-secondary-btn"
                                            onClick={() => setLinkOpen(false)}
                                        >
                                            Close
                                        </button>
                                    </div>
                                )}

                                {charsOpen && (
                                    <fieldset className="wd-charbar" aria-label="Special characters">
                                        {SPECIAL_CHARS.map((char) => (
                                            <button
                                                key={char}
                                                type="button"
                                                onClick={() => editor?.chain().focus().insertContent(char).run()}
                                            >
                                                {char}
                                            </button>
                                        ))}
                                        <button
                                            type="button"
                                            className="wd-secondary-btn"
                                            onClick={() => setCharsOpen(false)}
                                        >
                                            Close
                                        </button>
                                    </fieldset>
                                )}

                                {findOpen && (
                                    <div className="wd-findbar">
                                        <input
                                            value={findQuery}
                                            onChange={(event) => setFindQuery(event.target.value)}
                                            placeholder="Find"
                                            aria-label="Find"
                                        />
                                        <button type="button" onClick={() => findStep(1)}>
                                            Next
                                        </button>
                                        <button type="button" onClick={() => findStep(-1)}>
                                            Previous
                                        </button>
                                        <input
                                            value={replaceQuery}
                                            onChange={(event) => setReplaceQuery(event.target.value)}
                                            placeholder="Replace with"
                                            aria-label="Replace with"
                                        />
                                        <button type="button" onClick={replaceAll}>
                                            Replace all
                                        </button>
                                        <span aria-live="polite">{findInfo}</span>
                                        <button type="button" onClick={() => setFindOpen(false)}>
                                            Close
                                        </button>
                                    </div>
                                )}

                                <fieldset className="wd-toolbar wd-pagesetup" aria-label="Page setup">
                                    <select
                                        className="wd-select"
                                        aria-label="Page size"
                                        value={meta.page}
                                        onChange={(event) => updateMeta({ page: event.target.value })}
                                    >
                                        {Object.entries(PAGE_SIZES).map(([id, size]) => (
                                            <option key={id} value={id}>
                                                {size.label}
                                            </option>
                                        ))}
                                    </select>
                                    <select
                                        className="wd-select"
                                        aria-label="Orientation"
                                        value={meta.orientation}
                                        onChange={(event) => updateMeta({ orientation: event.target.value })}
                                    >
                                        <option value="portrait">Portrait</option>
                                        <option value="landscape">Landscape</option>
                                    </select>
                                    <select
                                        className="wd-select"
                                        aria-label="Margins"
                                        value={meta.margin}
                                        onChange={(event) => updateMeta({ margin: event.target.value })}
                                    >
                                        <option value="narrow">Narrow margins</option>
                                        <option value="normal">Normal margins</option>
                                        <option value="wide">Wide margins</option>
                                    </select>
                                    <button
                                        type="button"
                                        className="wd-secondary-btn"
                                        disabled={!activeDoc}
                                        onClick={() =>
                                            activeDoc && persistMetaPatch(activeDoc.id, { archived: !meta.archived })
                                        }
                                    >
                                        <Archive size={14} /> {meta.archived ? 'Unarchive' : 'Archive'}
                                    </button>
                                    <button
                                        type="button"
                                        className="wd-secondary-btn"
                                        disabled={!activeDoc}
                                        onClick={() => activeDoc && persistMetaPatch(activeDoc.id, { trashed: true })}
                                    >
                                        <Trash2 size={14} /> Trash
                                    </button>
                                    <span className="wd-save-state">
                                        {words} words · {characters} characters · ~{pages} page(s) ·{' '}
                                        {readingMinutes(words)} min read
                                    </span>
                                </fieldset>

                                <div className="wd-page-scroll">
                                    <div
                                        className="wd-page"
                                        style={{
                                            width: dims.width,
                                            minHeight: dims.height,
                                            maxWidth: '100%',
                                            padding: dims.margin,
                                            '--wd-margin': `${dims.margin}px`
                                        }}
                                    >
                                        <EditorContent editor={editor} className="wd-prose" />
                                    </div>
                                </div>
                            </>
                        )}
                    </main>
                </div>

                {notice && (
                    <div className="wd-notice" role="status">
                        {notice}
                    </div>
                )}

                {historyOpen && (
                    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: the dialog handles Escape and focus moves to its close button
                    <div
                        className="wd-modal"
                        role="dialog"
                        aria-modal="true"
                        aria-label="Version history"
                        onKeyDown={(event) => {
                            if (event.key === 'Escape') {
                                event.stopPropagation();
                                setHistoryOpen(false);
                            }
                        }}
                    >
                        <div className="wd-modal-card">
                            <header>
                                <h3>Version history</h3>
                                <button
                                    type="button"
                                    id="wd-history-close"
                                    className="wd-icon-btn"
                                    onClick={() => setHistoryOpen(false)}
                                    aria-label="Close version history"
                                >
                                    <X size={18} />
                                </button>
                            </header>
                            {historyVersions.length === 0 ? (
                                <p className="wd-side-empty">
                                    No saved versions yet. Versions are captured automatically while you edit (at most
                                    one every 5 minutes, kept on this device and synced to your account).
                                </p>
                            ) : (
                                <div className="wd-version-list">
                                    {historyVersions.map((version) => {
                                        const parsed = parseDocumentContent(version.content);
                                        const preview = previewVersionId === version.id;
                                        return (
                                            <div key={version.id} className="wd-version-row">
                                                <button
                                                    type="button"
                                                    className="wd-version-main"
                                                    onClick={() => setPreviewVersionId(preview ? null : version.id)}
                                                >
                                                    <strong>{new Date(version.createdAt).toLocaleString()}</strong>
                                                    <span>
                                                        {(version.content.length / 1024).toFixed(1)} KB ·{' '}
                                                        {version.title || ''}
                                                    </span>
                                                </button>
                                                <button
                                                    type="button"
                                                    className="wd-secondary-btn"
                                                    onClick={() => restoreVersion(version)}
                                                >
                                                    Restore
                                                </button>
                                                {preview && (
                                                    <div className="wd-version-preview">
                                                        {stripHtmlTags(parsed.body).slice(0, 600) || 'Empty'}
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {showNotesMode && activeDoc && (
                    <Suspense fallback={null}>
                        <NotesWorkspaceLazy
                            initialId={activeDoc.id}
                            onClose={async () => {
                                setShowNotesMode(false);
                                appliedIdRef.current = null;
                                try {
                                    const local = await loadLocalDocuments();
                                    documentsRef.current = local;
                                    setDocuments(local);
                                    const firstDoc = local.find(
                                        (doc) => parseDocumentContent(doc.content).meta.kind === 'document'
                                    );
                                    setActiveId(firstDoc ? String(firstDoc.id) : null);
                                } catch {
                                    // keep current list
                                }
                            }}
                        />
                    </Suspense>
                )}

                <style>{`
                    .wd-prose .ProseMirror { min-height: ${dims.contentHeight}px; }
                `}</style>
            </div>
        </div>
    );
};

export default WordWorkspace;
