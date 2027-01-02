import CharacterCount from '@tiptap/extension-character-count';
import Color from '@tiptap/extension-color';
import Highlight from '@tiptap/extension-highlight';
import Image from '@tiptap/extension-image';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import { Table } from '@tiptap/extension-table';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TableRow from '@tiptap/extension-table-row';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import { TextStyle } from '@tiptap/extension-text-style';
import Underline from '@tiptap/extension-underline';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
    BookOpen,
    Bold,
    Check,
    Code,
    Copy,
    Download,
    Expand,
    FileDown,
    FilePlus2,
    FileText,
    Highlighter,
    History,
    Italic,
    Link as LinkIcon,
    List,
    ListChecks,
    ListOrdered,
    Lock,
    Menu,
    Minus,
    Network,
    PanelLeft,
    Pin,
    Quote,
    Redo2,
    Search,
    Star,
    StickyNote,
    Strikethrough,
    Table as TableIcon,
    Trash2,
    Underline as UnderlineIcon,
    Undo2,
    Unlock,
    Upload,
    X
} from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Markdown } from 'tiptap-markdown';
import 'katex/dist/katex.min.css';

import { useOnline } from '../../context/OnlineContext.jsx';
import { db } from '../../db/db.js';
import { resolveImageSource } from '../../services/attachments.js';
import { migrateLocalDocuments } from '../../services/documentsStorage.js';
import {
    deleteNoteForever,
    fetchCloudNotes,
    loadLocalNotes,
    persistNote,
    reconcileCloudNotes
} from '../../services/notesStorage.js';
import { deleteVersionsForItem, listVersions, recordVersion } from '../../services/versionHistory.js';
import { nativeConfirm } from '../../utils/confirm.js';
import { registerBackHandler } from '../../utils/backNavigation.js';
import { saveFileWithDialog } from '../../utils/saveFile.js';
import { getNotesBackAction } from './notesBackAction.js';
import { stripHtmlTags } from '../../utils/htmlUtils.js';
import {
    documentToHtml,
    documentToText,
    editorJsonToDocument,
    markdownToDocument,
    renderStandaloneHtml
} from '../../utils/noteDocument.js';
import { buildDocxBlob } from '../../utils/noteDocx.js';
import { buildPdfBlob } from '../../utils/notePdf.js';
import { docxToMarkdown, htmlToMarkdown, pdfToMarkdown } from '../../utils/noteImport.js';
import {
    compareText,
    DEFAULT_FOLDER,
    DEFAULT_NOTE_META,
    extractTags,
    filterNotes,
    getAllNoteFolders,
    getAllNoteTags,
    getBacklinkSources,
    getLinkedTitles,
    getNoteMeta,
    getNoteTitle,
    getTemplate,
    isFolderWithin,
    NOTE_TEMPLATES,
    parseNoteContent,
    renameTagInBody,
    renameTagInList,
    serializeNoteContent,
    sortNotes
} from '../../utils/noteMeta.js';
import {
    getBiometricUnlockStatus,
    lockNoteWithPassword,
    registerBiometricUnlock,
    unlockNoteWithPassword,
    verifyBiometricUnlock
} from '../../utils/noteSecurity.js';
import RunningTimerChip from '../RunningTimerChip.jsx';
import { Callout, CodeHighlight, InlineMath, RichCodeBlock } from './codeBlockViews.jsx';
import NotesGraph from './NotesGraph.jsx';
import NotesSidebar from './NotesSidebar.jsx';
import SlashMenu from './SlashMenu.jsx';
import { WikilinkExtension } from './wikilink.js';

const AUTOSAVE_MS = 1100;

const EMPTY_LOCK_FORM = { password: '', confirm: '', biometric: false, busy: false, error: '' };

const escapeHtml = (value) =>
    String(value || '').replace(/[&<>]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]);

const plainTextToHtml = (value) =>
    String(value || '')
        .split(/\n{2,}/)
        .map((block) => `<p>${escapeHtml(block).replace(/\n/g, '<br>')}</p>`)
        .join('');

const noteInitials = (title) => {
    const words = String(title || '')
        .trim()
        .split(/\s+/)
        .filter(Boolean);
    if (words.length === 0) return '?';
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    return (words[0][0] + words[1][0]).toUpperCase();
};

const formatSavedAt = (date) => date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

const saveLabel = (state, lastSaved) => {
    switch (state) {
        case 'saving':
            return 'Saving…';
        case 'dirty':
            return 'Unsaved changes';
        case 'queued':
            return 'Saved offline · will sync';
        case 'error':
            return 'Save failed · retrying on next edit';
        case 'locked':
            return 'Locked';
        default:
            return lastSaved ? `Saved ${formatSavedAt(lastSaved)}` : 'Saved';
    }
};

const toolbarButton = (active = false) => ({
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '32px',
    height: '32px',
    borderRadius: '8px',
    border: `1px solid ${active ? 'var(--accent-color)' : 'transparent'}`,
    background: active ? 'color-mix(in srgb, var(--accent-color) 18%, transparent)' : 'transparent',
    color: active ? 'var(--accent-color)' : 'var(--text-secondary)',
    cursor: 'pointer',
    flexShrink: 0
});

const WordWorkspaceLazy = lazy(() => import('../word/WordWorkspace.jsx'));
const PdfViewerLazy = lazy(() => import('./PdfViewer.jsx'));

const NotesWorkspace = ({ onClose, initialContent, initialId = null }) => {
    const isOnline = useOnline();

    const [notes, setNotes] = useState([]);
    const [activeId, setActiveId] = useState(null);
    const [loading, setLoading] = useState(true);
    const [title, setTitle] = useState('Untitled');
    const [meta, setMeta] = useState(DEFAULT_NOTE_META);
    const [saveState, setSaveState] = useState('saved');
    const [lastSaved, setLastSaved] = useState(null);
    const [mode, setMode] = useState('wysiwyg');
    const [source, setSource] = useState('');
    const [view, setView] = useState('all');
    const [folder, setFolder] = useState(null);
    const [tag, setTag] = useState(null);
    const [search, setSearch] = useState('');
    const [sort, setSort] = useState('updated');
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
    const [settingsMenuOpen, setSettingsMenuOpen] = useState(false);
    const [infoOpen, setInfoOpen] = useState(() => (typeof window !== 'undefined' ? window.innerWidth >= 1100 : true));
    const [graphOpen, setGraphOpen] = useState(false);
    const [wordTargetId, setWordTargetId] = useState(null);
    const [pdfViewerFile, setPdfViewerFile] = useState(null);
    const [newFormat, setNewFormat] = useState('note');
    const [templatesOpen, setTemplatesOpen] = useState(false);
    const [historyOpen, setHistoryOpen] = useState(false);
    const [historyVersions, setHistoryVersions] = useState([]);
    const [previewVersionId, setPreviewVersionId] = useState(null);
    const [exportOpen, setExportOpen] = useState(false);
    const [importOpen, setImportOpen] = useState(false);
    const [findOpen, setFindOpen] = useState(false);
    const [findQuery, setFindQuery] = useState('');
    const [replaceQuery, setReplaceQuery] = useState('');
    const [findInfo, setFindInfo] = useState('');
    const [slash, setSlash] = useState(null);
    const [wikilink, setWikilink] = useState(null);
    const [wikilinkQuery, setWikilinkQuery] = useState('');
    const [linkPromptOpen, setLinkPromptOpen] = useState(false);
    const [linkPromptValue, setLinkPromptValue] = useState('');
    const [access, setAccess] = useState({});
    const [unlockPassword, setUnlockPassword] = useState('');
    const [unlockError, setUnlockError] = useState('');
    const [unlockBusy, setUnlockBusy] = useState(false);
    const [lockOpen, setLockOpen] = useState(false);
    const [lockForm, setLockForm] = useState(EMPTY_LOCK_FORM);
    const [removeOpen, setRemoveOpen] = useState(false);
    const [removePassword, setRemovePassword] = useState('');
    const [notice, setNotice] = useState('');
    const [toolbarVersion, setToolbarVersion] = useState(0);
    const [tagInput, setTagInput] = useState('');
    const [folderInput, setFolderInput] = useState('');
    const [bioAvailable, setBioAvailable] = useState(false);
    const [bioConfigured, setBioConfigured] = useState(false);
    const [outlineOpen, setOutlineOpen] = useState(false);

    const notesRef = useRef([]);
    const androidBackHandlerRef = useRef(null);
    const activeIdRef = useRef(null);
    const titleRef = useRef('Untitled');
    const metaRef = useRef(DEFAULT_NOTE_META);
    const modeRef = useRef('wysiwyg');
    const sourceRef = useRef('');
    const dirtyRef = useRef(false);
    const editSeqRef = useRef(0);
    const accessRef = useRef({});
    const suppressedRef = useRef(false);
    const appliedIdRef = useRef(null);
    const appliedUnlockedRef = useRef(null);
    const pendingSectionRef = useRef('');
    const saveTimerRef = useRef(null);
    const savingRef = useRef(false);
    const saveAgainRef = useRef(false);
    const noticeTimerRef = useRef(null);
    const editorRef = useRef(null);
    const isOnlineRef = useRef(isOnline);

    useEffect(() => {
        isOnlineRef.current = isOnline;
    }, [isOnline]);

    const activeRecord = useMemo(
        () => notes.find((note) => String(note.id) === String(activeId)) || null,
        [notes, activeId]
    );
    const activeParsed = useMemo(() => parseNoteContent(activeRecord?.content), [activeRecord?.content]);
    const unlockedHtml = activeParsed.locked ? (access[activeId]?.html ?? null) : null;
    const locked = activeParsed.locked && unlockedHtml === null;
    const noteFolders = useMemo(() => getAllNoteFolders(notes), [notes]);
    const noteTags = useMemo(() => getAllNoteTags(notes), [notes]);
    const filteredNotes = useMemo(
        () => sortNotes(filterNotes(notes, { view, folder, tag, search }), sort),
        [notes, view, folder, tag, search, sort]
    );
    const backlinks = useMemo(() => getBacklinkSources(notes, activeRecord), [notes, activeRecord]);
    const brokenLinks = useMemo(() => getLinkedTitles(notes), [notes]);
    const activeContentTags = useMemo(
        () => (activeParsed.locked ? [] : extractTags(activeParsed.body)),
        [activeParsed]
    );
    const allActiveTags = useMemo(
        () => [...new Set([...meta.tags, ...activeContentTags])],
        [meta.tags, activeContentTags]
    );
    const wikilinkTargets = useMemo(() => {
        const needle = compareText(wikilinkQuery);
        return notes
            .filter((note) => !parseNoteContent(note.content).meta.trashed)
            .filter((note) => !needle || compareText(getNoteTitle(note)).includes(needle))
            .sort((a, b) => getNoteTitle(a).localeCompare(getNoteTitle(b)))
            .slice(0, 8);
    }, [notes, wikilinkQuery]);

    // ---------------------------------------------------------------- notices

    const showNotice = useCallback((message) => {
        setNotice(message);
        window.clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = window.setTimeout(() => setNotice(''), 4000);
    }, []);

    // ------------------------------------------------------------- persistence

    function markDirty() {
        dirtyRef.current = true;
        editSeqRef.current += 1;
        setSaveState('dirty');
    }

    function scheduleSave() {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = window.setTimeout(() => {
            commitSave().catch(() => {});
        }, AUTOSAVE_MS);
    }

    async function buildStoredContent() {
        const id = activeIdRef.current;
        const record = notesRef.current.find((note) => String(note.id) === String(id));
        if (!record || !editorRef.current || editorRef.current.isDestroyed) return null;

        const parsed = parseNoteContent(record.content);
        let html;

        if (modeRef.current === 'source') {
            const markdown = sourceRef.current;
            html =
                editorRef.current.storage.markdown?.parser?.parse?.(markdown) ??
                `<p>${escapeHtml(markdown).replace(/\n/g, '<br>')}</p>`;
        } else {
            html = editorRef.current.getHTML();
        }

        if (parsed.locked) {
            const password = accessRef.current[id]?.password;
            if (!password) return null;
            const encrypted = await lockNoteWithPassword(html, password);
            return serializeNoteContent(metaRef.current, encrypted, { locked: true });
        }

        return serializeNoteContent(metaRef.current, html);
    }

    async function commitSave({ force = false } = {}) {
        const id = activeIdRef.current;
        if (!id) return;
        const record = notesRef.current.find((note) => String(note.id) === String(id));
        if (!record) return;
        if (!force && !dirtyRef.current) return;
        if (savingRef.current) {
            saveAgainRef.current = true;
            return;
        }

        savingRef.current = true;
        const seqAtStart = editSeqRef.current;
        let needsAnotherPass = false;
        setSaveState('saving');

        try {
            const content = await buildStoredContent();
            if (content === null) {
                setSaveState('locked');
                return;
            }

            const updatedAt = Date.now();
            const nextTitle = titleRef.current.trim() || 'Untitled';
            const result = await persistNote(
                { id, title: nextTitle, content, updatedAt },
                { isOnline: isOnlineRef.current }
            );

            const nextNotes = notesRef.current.map((note) =>
                String(note.id) === String(id)
                    ? { ...note, title: nextTitle, content, updatedAt, syncedAt: result.record.syncedAt }
                    : note
            );
            notesRef.current = nextNotes;
            setNotes(nextNotes);
            setLastSaved(new Date());
            recordVersion(id, nextTitle, content);
            if (editSeqRef.current === seqAtStart) {
                dirtyRef.current = false;
                setSaveState(result.status === 'saved' ? 'saved' : 'queued');
            } else {
                // The user kept typing while this save was in flight; the newer
                // edits are still unsaved, so schedule another pass.
                setSaveState('dirty');
                needsAnotherPass = true;
            }
        } catch (error) {
            if (error?.queued) {
                setSaveState('queued');
            } else {
                setSaveState('error');
                showNotice(error?.message || 'Could not save this note.');
            }
        } finally {
            savingRef.current = false;
            if (saveAgainRef.current) {
                saveAgainRef.current = false;
                commitSave().catch(() => {});
            } else if (needsAnotherPass) {
                scheduleSave();
            }
        }
    }

    async function flushSave() {
        window.clearTimeout(saveTimerRef.current);
        if (dirtyRef.current) {
            await commitSave({ force: true });
        }
    }

    // ------------------------------------------------------------- note actions

    async function applyRecordMeta(id, patch) {
        const record = notesRef.current.find((note) => String(note.id) === String(id));
        if (!record) return;
        const parsed = parseNoteContent(record.content);
        const nextMeta = { ...parsed.meta, ...patch };
        const content = serializeNoteContent(nextMeta, parsed.locked ? parsed.lockedPayload : parsed.body, {
            locked: parsed.locked
        });
        await persistNote({ ...record, content, updatedAt: Date.now() }, { isOnline: isOnlineRef.current });
        const nextNotes = notesRef.current.map((note) =>
            String(note.id) === String(id) ? { ...note, content, updatedAt: Date.now() } : note
        );
        notesRef.current = nextNotes;
        setNotes(nextNotes);
        if (String(activeIdRef.current) === String(id)) {
            metaRef.current = nextMeta;
            setMeta(nextMeta);
        }
    }

    async function renameFolder(oldName, newName) {
        const next = String(newName || '').trim();
        if (!next || next === oldName) return;
        await flushSave();
        const oldKey = compareText(oldName);
        const prefix = `${oldKey}/`;
        // Renaming a parent folder also renames its subfolders, so the tree
        // never ends up split across the old and new prefix.
        const remap = (entry) => {
            const key = compareText(entry);
            if (key === oldKey) return next;
            if (key.startsWith(prefix)) return `${next}${entry.slice(oldName.length)}`;
            return entry;
        };
        const affected = notesRef.current.filter((note) => {
            const meta = parseNoteContent(note.content).meta;
            const folders = meta.folders?.length > 0 ? meta.folders : [meta.folder];
            return folders.some((entry) => remap(entry) !== entry);
        });
        for (const note of affected) {
            const meta = parseNoteContent(note.content).meta;
            const folders = (meta.folders?.length > 0 ? meta.folders : [meta.folder]).map(remap);
            const deduped = [...new Map(folders.map((entry) => [compareText(entry), entry])).values()];
            await applyRecordMeta(note.id, { folders: deduped });
        }
        if (folder && isFolderWithin(folder, oldName)) {
            setFolder(remap(folder));
        }
    }

    async function renameTag(oldName, newName) {
        const next = String(newName || '')
            .trim()
            .replace(/^#/, '');
        if (!next || next === oldName) return;
        await flushSave();
        for (const note of [...notesRef.current]) {
            const parsed = parseNoteContent(note.content);
            const nextTags = renameTagInList(parsed.meta.tags, oldName, next);
            const tagsChanged = nextTags.join('\n') !== parsed.meta.tags.join('\n');
            const nextBody = parsed.locked ? parsed.body : renameTagInBody(parsed.body, oldName, next);
            if (!tagsChanged && nextBody === parsed.body) continue;
            const nextMeta = { ...parsed.meta, tags: nextTags };
            const content = serializeNoteContent(nextMeta, parsed.locked ? parsed.lockedPayload : nextBody, {
                locked: parsed.locked
            });
            const updatedAt = Date.now();
            await persistNote({ ...note, content, updatedAt }, { isOnline: isOnlineRef.current }).catch(() => {});
            const nextNotes = notesRef.current.map((entry) =>
                String(entry.id) === String(note.id) ? { ...entry, content, updatedAt } : entry
            );
            notesRef.current = nextNotes;
            setNotes(nextNotes);
            if (String(activeIdRef.current) === String(note.id)) {
                metaRef.current = nextMeta;
                setMeta(nextMeta);
                if (!parsed.locked && nextBody !== parsed.body && editorRef.current) {
                    suppressedRef.current = true;
                    editorRef.current
                        .chain()
                        .setContent(nextBody || '', { emitUpdate: false })
                        .run();
                    suppressedRef.current = false;
                }
            }
        }
        if (tag && compareText(tag) === compareText(oldName)) {
            setTag(next);
        }
    }

    async function duplicateActiveNote() {
        if (!activeId) return;
        await flushSave();
        const source = notesRef.current.find((note) => String(note.id) === String(activeIdRef.current));
        if (!source) return;
        const parsed = parseNoteContent(source.content);
        const timestamp = Date.now();
        const id = `${timestamp}-${Math.random().toString(36).slice(2, 7)}`;
        const nextMeta = { ...parsed.meta, trashed: false, archived: false, createdAt: timestamp };
        const record = {
            id,
            title: `${source.title || 'Untitled'} copy`,
            content: serializeNoteContent(nextMeta, parsed.locked ? parsed.lockedPayload : parsed.body, {
                locked: parsed.locked
            }),
            updatedAt: timestamp,
            syncedAt: null
        };
        await db.notes.put(record);
        const nextNotes = [record, ...notesRef.current];
        notesRef.current = nextNotes;
        setNotes(nextNotes);
        try {
            const result = await persistNote(record, { isOnline: isOnlineRef.current });
            notesRef.current = notesRef.current.map((note) =>
                note.id === id ? { ...record, syncedAt: result.record.syncedAt } : note
            );
            setNotes(notesRef.current);
        } catch {
            // queued locally; still selectable
        }
        if (parsed.meta.kind === 'document') {
            setWordTargetId(String(id));
        } else {
            setActiveId(id);
        }
    }

    async function createRecord({
        title: nextTitle,
        body = '',
        folder: nextFolder = 'Inbox',
        tags = [],
        kind = 'note'
    }) {
        const timestamp = Date.now();
        const id = `${timestamp}-${Math.random().toString(36).slice(2, 7)}`;
        const nextMeta = {
            ...DEFAULT_NOTE_META,
            kind,
            folder: nextFolder || 'Inbox',
            tags,
            createdAt: timestamp
        };
        const record = {
            id,
            title: nextTitle,
            content: serializeNoteContent(nextMeta, body),
            updatedAt: timestamp,
            syncedAt: null
        };

        await db.notes.put(record);
        const nextNotes = [record, ...notesRef.current];
        notesRef.current = nextNotes;
        setNotes(nextNotes);
        setActiveId(id);
        setSaveState('dirty');

        try {
            const result = await persistNote(record, { isOnline: isOnlineRef.current });
            const saved = { ...record, syncedAt: result.record.syncedAt };
            notesRef.current = notesRef.current.map((note) => (note.id === id ? saved : note));
            setNotes(notesRef.current);
            setSaveState(result.status === 'saved' ? 'saved' : 'queued');
        } catch (error) {
            if (error?.queued) {
                setSaveState('queued');
            } else {
                setSaveState('error');
                showNotice(error?.message || 'Note saved locally, cloud sync failed.');
            }
        }

        return record;
    }

    async function createNote(templateId, format = 'note') {
        await flushSave();
        const template = getTemplate(templateId || 'blank');
        const stamp = new Date().toLocaleDateString([], { month: 'short', day: 'numeric' });
        const nextTitle = template.id === 'blank' ? 'Untitled' : `${template.label} · ${stamp}`;
        setTemplatesOpen(false);
        setView('all');
        setFolder(null);
        setTag(null);
        const record = await createRecord({
            title: nextTitle,
            body: template.body,
            folder: template.folder,
            tags: template.tags || [],
            kind: format
        });
        if (format === 'document' && record) {
            setWordTargetId(String(record.id));
        }
    }

    async function selectNote(id) {
        const target = notesRef.current.find((note) => String(note.id) === String(id));
        if (target && parseNoteContent(target.content).meta.kind === 'document') {
            if (dirtyRef.current) {
                await commitSave({ force: true });
            }
            setWordTargetId(String(id));
            setSidebarOpen(false);
            return;
        }
        if (String(id) === String(activeIdRef.current)) {
            setSidebarOpen(false);
            return;
        }
        if (dirtyRef.current) {
            await commitSave({ force: true });
        }
        setActiveId(id);
        setSidebarOpen(false);
    }

    async function trashActiveNote() {
        if (!activeId) return;
        if (!(await nativeConfirm(`Move "${title || 'this note'}" to Trash?`))) return;
        await flushSave();
        await applyRecordMeta(activeId, { trashed: true });
        const next = notesRef.current.find(
            (note) => String(note.id) !== String(activeId) && !parseNoteContent(note.content).meta.trashed
        );
        setActiveId(next?.id || null);
    }

    async function restoreNote(id) {
        await applyRecordMeta(id, { trashed: false });
        showNotice('Note restored.');
    }

    async function removeForever(id) {
        const record = notesRef.current.find((note) => String(note.id) === String(id));
        if (
            !(await nativeConfirm(
                `Delete "${record ? getNoteTitle(record) : 'this note'}" permanently? This cannot be undone.`
            ))
        ) {
            return;
        }
        if (String(id) === String(activeIdRef.current) && dirtyRef.current) {
            await flushSave();
        }
        await deleteNoteForever(id, { isOnline: isOnlineRef.current });
        await deleteVersionsForItem(id);
        const nextNotes = notesRef.current.filter((note) => String(note.id) !== String(id));
        notesRef.current = nextNotes;
        setNotes(nextNotes);
        if (String(id) === String(activeIdRef.current)) {
            setActiveId(nextNotes[0]?.id || null);
        }
    }

    async function emptyTrash() {
        const trashNotes = notesRef.current.filter((note) => parseNoteContent(note.content).meta.trashed);
        if (!trashNotes.length) return;
        const countLabel = trashNotes.length === 1 ? '1 note' : `${trashNotes.length} notes`;
        if (
            !(await nativeConfirm(
                `Permanently delete all ${countLabel} in Trash? This cannot be undone.`
            ))
        ) {
            return;
        }
        const trashIds = new Set(trashNotes.map((note) => String(note.id)));
        if (activeIdRef.current && trashIds.has(String(activeIdRef.current)) && dirtyRef.current) {
            await flushSave();
        }
        await Promise.all(
            trashNotes.map(async (note) => {
                const id = String(note.id);
                await deleteNoteForever(id, { isOnline: isOnlineRef.current });
                await deleteVersionsForItem(id);
            })
        );
        const nextNotes = notesRef.current.filter((note) => !trashIds.has(String(note.id)));
        notesRef.current = nextNotes;
        setNotes(nextNotes);
        if (activeIdRef.current && trashIds.has(String(activeIdRef.current))) {
            const next = nextNotes.find((note) => !parseNoteContent(note.content).meta.trashed) || nextNotes[0];
            setActiveId(next?.id || null);
        }
        showNotice(`Cleared ${countLabel} from Trash.`);
    }

    async function openHistory() {
        if (!activeId) return;
        setHistoryOpen(true);
        setPreviewVersionId(null);
        setHistoryVersions(await listVersions(activeId));
    }

    async function restoreVersion(version) {
        const parsed = parseNoteContent(version.content);
        if (parsed.locked) {
            showNotice('Locked versions cannot be restored here yet.');
            return;
        }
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
            suppressedRef.current = true;
            editorRef.current
                .chain()
                .setContent(parsed.body || '', { emitUpdate: false })
                .run();
            suppressedRef.current = false;
        }
        markDirty();
        scheduleSave();
        setHistoryOpen(false);
        showNotice('Version restored.');
    }

    async function toggleFavorite() {
        updateActiveMeta({ favorite: !metaRef.current.favorite });
    }

    function updateActiveTitle(nextTitle) {
        setTitle(nextTitle);
        titleRef.current = nextTitle;
        const nextNotes = notesRef.current.map((note) =>
            String(note.id) === String(activeIdRef.current) ? { ...note, title: nextTitle } : note
        );
        notesRef.current = nextNotes;
        setNotes(nextNotes);
        markDirty();
        scheduleSave();
    }

    function updateActiveMeta(patch) {
        const nextMeta = { ...metaRef.current, ...patch };
        metaRef.current = nextMeta;
        setMeta(nextMeta);
        markDirty();
        scheduleSave();
    }

    function addMetaTag(rawTag) {
        const value = String(rawTag || '')
            .replace(/^#/, '')
            .trim();
        if (!value) return;
        if (!metaRef.current.tags.some((entry) => compareText(entry) === compareText(value))) {
            updateActiveMeta({ tags: [...metaRef.current.tags, value] });
        }
        setTagInput('');
    }

    function removeMetaTag(value) {
        updateActiveMeta({ tags: metaRef.current.tags.filter((entry) => entry !== value) });
    }

    function addMetaFolder(rawFolder) {
        const value = String(rawFolder || '').trim();
        if (!value) return;
        if (!metaRef.current.folders.some((entry) => compareText(entry) === compareText(value))) {
            updateActiveMeta({ folders: [...metaRef.current.folders, value] });
        }
        setFolderInput('');
    }

    function removeMetaFolder(value) {
        const next = metaRef.current.folders.filter((entry) => entry !== value);
        updateActiveMeta({ folders: next.length > 0 ? next : [DEFAULT_FOLDER] });
    }

    // ------------------------------------------------------------------ editor

    function openSlashMenu(position) {
        setWikilink(null);
        setSlash({ from: position.from, top: position.top, left: position.left });
    }

    function openWikilinkMenu(from, query = '') {
        setSlash(null);
        setWikilinkQuery(query);
        setWikilink({ from });
    }

    function applySlash(item) {
        if (!slash || !editorRef.current) return;
        const { from } = slash;
        setSlash(null);
        const editor = editorRef.current;
        editor.chain().focus().setTextSelection(from).run();

        if (item.action === 'image') {
            pickImage();
            return;
        }
        if (item.action === 'link') {
            promptLink();
            return;
        }
        item.run(editor);
    }

    function insertWikilink(noteTitle) {
        if (!wikilink || !editorRef.current) return;
        const { from } = wikilink;
        editorRef.current
            .chain()
            .focus()
            .deleteRange({ from, to: from + 2 })
            .insertContent(`[[${noteTitle}]]`)
            .run();
        setWikilink(null);
        setWikilinkQuery('');
        markDirty();
        scheduleSave();
    }

    async function openWikilink(noteTitle, section = '') {
        const target = notesRef.current.find(
            (note) =>
                !parseNoteContent(note.content).meta.trashed &&
                compareText(getNoteTitle(note)) === compareText(noteTitle)
        );
        if (target) {
            const isDocument = parseNoteContent(target.content).meta.kind === 'document';
            const sameNote = String(target.id) === String(activeIdRef.current);
            pendingSectionRef.current = section && !sameNote && !isDocument ? section : '';
            await selectNote(target.id);
            if (section && sameNote && !isDocument) scrollToSection(section);
            return;
        }
        if (await nativeConfirm(`"${noteTitle}" does not exist yet. Create it?`)) {
            await createRecord({ title: noteTitle, body: '<p></p>', folder: metaRef.current.folder || 'Inbox' });
        }
    }

    // Jump to the heading a `[[Note#Heading]]` link points at.
    function scrollToSection(section) {
        const instance = editorRef.current;
        if (!instance || instance.isDestroyed) return false;
        const needle = compareText(section);
        if (!needle) return false;
        let headingPos = null;
        instance.state.doc.descendants((node, pos) => {
            if (headingPos !== null) return false;
            if (node.type.name === 'heading' && compareText(node.textContent).includes(needle)) {
                headingPos = pos;
                return false;
            }
            return true;
        });
        if (headingPos === null) return false;
        instance
            .chain()
            .focus()
            .setTextSelection(headingPos + 1)
            .scrollIntoView()
            .run();
        return true;
    }

    const handleEditorUpdate = useCallback(({ editor }) => {
        if (suppressedRef.current) return;
        markDirty();
        scheduleSave();

        const { from } = editor.state.selection;
        if (from >= 2) {
            const before = editor.state.doc.textBetween(Math.max(0, from - 2), from, '\n', '\0');
            if (before === '[[') {
                const coords = editor.view.coordsAtPos(from);
                openWikilinkMenu(from - 2);
                setWikilink((current) =>
                    current
                        ? {
                              ...current,
                              top: coords.bottom + 6,
                              left: Math.min(coords.left, window.innerWidth - 300)
                          }
                        : current
                );
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const editor = useEditor({
        extensions: [
            StarterKit.configure({ link: false, underline: false, codeBlock: false }),
            RichCodeBlock,
            InlineMath,
            Callout,
            CodeHighlight,
            Markdown.configure({ html: true, transformPastedText: true, transformCopiedText: true }),
            Image.configure({ inline: false, allowBase64: true }),
            Underline,
            Link.configure({ openOnClick: false, autolink: true }),
            TaskList,
            TaskItem.configure({ nested: true }),
            Table.configure({ resizable: true }),
            TableRow,
            TableHeader,
            TableCell,
            Highlight.configure({ multicolor: true }),
            TextStyle,
            Color,
            Placeholder.configure({
                placeholder: 'Start writing, type / for blocks, or [[ to link a note…'
            }),
            CharacterCount,
            WikilinkExtension.configure({
                resolveExists: (linkTitle) =>
                    notesRef.current.some(
                        (note) =>
                            !parseNoteContent(note.content).meta.trashed &&
                            compareText(getNoteTitle(note)) === compareText(linkTitle)
                    )
            })
        ],
        content: '',
        editorProps: {
            attributes: {
                class: 'nb-prose',
                spellcheck: 'true'
            },
            handleTextInput(view, from, _to, text) {
                if (text !== '/') return false;
                const $from = view.state.doc.resolve(from);
                const before = $from.parent.textBetween(0, $from.parentOffset, '\n', '\0');
                if (!/^\s*$/.test(before)) return false;
                const coords = view.coordsAtPos(from);
                openSlashMenu({
                    from,
                    top: coords.bottom + 6,
                    left: Math.min(coords.left, window.innerWidth - 290)
                });
                return true;
            }
        },
        onUpdate: handleEditorUpdate
    });

    useEffect(() => {
        editorRef.current = editor;
        return () => {
            if (editorRef.current === editor) editorRef.current = null;
        };
    }, [editor]);

    // The scroll lock itself lives in index.css (`html:has(.nb-overlay)`), so
    // the dashboard page never renders its own scrollbar behind the notes.

    // Apply the active note to the editor only when the note (or unlock state)
    // changes, so autosave updates cannot overwrite in-progress edits.
    useEffect(() => {
        if (!editor || editor.isDestroyed) return;
        const record = notesRef.current.find((note) => String(note.id) === String(activeId));
        if (!record) {
            appliedIdRef.current = null;
            appliedUnlockedRef.current = null;
            suppressedRef.current = true;
            editor.chain().clearContent(false).run();
            suppressedRef.current = false;
            return;
        }

        const parsed = parseNoteContent(record.content);
        const unlocked = parsed.locked ? (access[activeId]?.html ?? '') : null;
        const idChanged = appliedIdRef.current !== String(activeId);
        const unlockedChanged = parsed.locked && appliedUnlockedRef.current !== unlocked;

        if (idChanged || unlockedChanged) {
            suppressedRef.current = true;
            editor
                .chain()
                .setContent(parsed.locked ? unlocked : parsed.body || '', {
                    emitUpdate: false
                })
                .run();
            suppressedRef.current = false;
            appliedIdRef.current = String(activeId);
            appliedUnlockedRef.current = unlocked;
            setTitle(record.title || 'Untitled');
            titleRef.current = record.title || 'Untitled';
            setMeta(parsed.meta);
            metaRef.current = parsed.meta;
            setFolderInput('');
            setTagInput('');
            dirtyRef.current = false;
            setSaveState('saved');
            sourceRef.current = editor.storage.markdown.getMarkdown();
            setSource(sourceRef.current);

            if (pendingSectionRef.current) {
                const pending = pendingSectionRef.current;
                pendingSectionRef.current = '';
                window.requestAnimationFrame(() => scrollToSection(pending));
            }
        }
    }, [editor, activeId, access, notes]);

    useEffect(() => {
        notesRef.current = notes;
    }, [notes]);

    useEffect(() => {
        activeIdRef.current = activeId;
    }, [activeId]);

    useEffect(() => {
        titleRef.current = title;
    }, [title]);

    useEffect(() => {
        if (!historyOpen) return;
        document.getElementById('nb-history-close')?.focus();
    }, [historyOpen]);

    useEffect(() => {
        metaRef.current = meta;
    }, [meta]);

    useEffect(() => {
        modeRef.current = mode;
    }, [mode]);

    useEffect(() => {
        sourceRef.current = source;
    }, [source]);

    useEffect(() => {
        accessRef.current = access;
        const record = notesRef.current.find((note) => String(note.id) === String(activeId));
        const parsed = parseNoteContent(record?.content);
        setBioConfigured(Boolean(access[activeId]?.password));
        if (!parsed.locked) return;
        db.noteSecrets
            .get(activeId)
            .then((secret) => setBioConfigured(Boolean(secret?.password)))
            .catch(() => setBioConfigured(false));
    }, [access, activeId]);

    useEffect(() => {
        if (!editor) return;
        editor.setEditable(!locked && Boolean(activeId));
    }, [editor, locked, activeId]);

    useEffect(() => {
        if (!editor) return;
        const refresh = () => setToolbarVersion((version) => version + 1);
        editor.on('transaction', refresh);
        editor.on('selectionUpdate', refresh);
        return () => {
            editor.off('transaction', refresh);
            editor.off('selectionUpdate', refresh);
        };
    }, [editor]);

    useEffect(() => {
        getBiometricUnlockStatus()
            .then((status) => setBioAvailable(Boolean(status.available)))
            .catch(() => setBioAvailable(false));
    }, []);

    // --------------------------------------------------------------- lifecycle

    useEffect(() => {
        let cancelled = false;

        const load = async () => {
            setLoading(true);
            try {
                await migrateLocalDocuments({ isOnline: isOnlineRef.current });
            } catch {
                // best-effort one-time migration; notes still load below
            }
            let local = await loadLocalNotes();

            if (!cancelled) {
                notesRef.current = local;
                setNotes(local);
                const isLibraryNote = (note) => parseNoteContent(note.content).meta.kind !== 'document';
                const savedId = localStorage.getItem('snowball_active_note_id');
                const preferred =
                    (initialId ? local.find((note) => String(note.id) === String(initialId)) : null) ||
                    local.find((note) => String(note.id) === String(savedId) && isLibraryNote(note)) ||
                    local.find((note) => isLibraryNote(note) && !parseNoteContent(note.content).meta.trashed) ||
                    null;
                setActiveId(preferred?.id || null);
            }

            if (isOnline) {
                try {
                    const cloudNotes = await fetchCloudNotes();
                    if (cloudNotes.length > 0) {
                        const merged = await reconcileCloudNotes(cloudNotes);
                        if (merged) {
                            local = await loadLocalNotes();
                            if (!cancelled) {
                                notesRef.current = local;
                                setNotes(local);
                                setActiveId((current) => current || local[0]?.id || null);
                            }
                        }
                    }
                } catch (error) {
                    console.warn('Notes cloud sync failed', error);
                }
            }

            if (!cancelled) {
                setLoading(false);
                if (local.length === 0 && typeof initialContent === 'string' && initialContent.trim()) {
                    await createRecord({
                        title: 'Notes',
                        body: `<p>${escapeHtml(initialContent.trim()).replace(/\n/g, '<br>')}</p>`,
                        folder: 'Inbox'
                    });
                }
            }
        };

        load();
        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOnline]);

    useEffect(() => {
        if (activeId) {
            localStorage.setItem('snowball_active_note_id', activeId);
            window.dispatchEvent(new CustomEvent('snowball-active-note-changed', { detail: { noteId: activeId } }));
        } else {
            localStorage.removeItem('snowball_active_note_id');
        }
    }, [activeId]);

    useEffect(() => {
        const handleActiveNote = () => {
            const savedId = localStorage.getItem('snowball_active_note_id');
            if (savedId && savedId !== activeIdRef.current) {
                setActiveId(savedId);
            }
        };
        const handleSync = async () => {
            const local = await loadLocalNotes();
            notesRef.current = local;
            setNotes(local);
        };
        const handleRefresh = async () => {
            if (!isOnline) return;
            try {
                const cloudNotes = await fetchCloudNotes();
                if (cloudNotes.length > 0) {
                    await reconcileCloudNotes(cloudNotes);
                    const local = await loadLocalNotes();
                    notesRef.current = local;
                    setNotes(local);
                }
            } catch {
                // keep local state
            }
        };
        const handleBeforeUnload = () => {
            if (dirtyRef.current) {
                // Best effort; the debounced save usually runs first.
                commitSave({ force: true }).catch(() => {});
            }
        };

        window.addEventListener('snowball-active-note-changed', handleActiveNote);
        window.addEventListener('snowball-sync-complete', handleSync);
        window.addEventListener('snowball-refresh-required', handleRefresh);
        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => {
            window.removeEventListener('snowball-active-note-changed', handleActiveNote);
            window.removeEventListener('snowball-sync-complete', handleSync);
            window.removeEventListener('snowball-refresh-required', handleRefresh);
            window.removeEventListener('beforeunload', handleBeforeUnload);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOnline]);

    useEffect(() => {
        return () => {
            window.clearTimeout(saveTimerRef.current);
            window.clearTimeout(noticeTimerRef.current);
        };
    }, []);

    // ------------------------------------------------------------- lock actions

    async function unlockActiveNote({ useDevice = false } = {}) {
        if (!activeRecord) return;
        setUnlockBusy(true);
        setUnlockError('');
        try {
            let password = unlockPassword;
            if (useDevice) {
                const secret = await db.noteSecrets.get(activeRecord.id);
                if (!secret?.password) throw new Error('Biometric unlock is not set up for this note on this device.');
                await verifyBiometricUnlock();
                password = secret.password;
            }
            const html = await unlockNoteWithPassword(activeRecord.content, password);
            setAccess((current) => ({
                ...current,
                [activeRecord.id]: { password, html }
            }));
            setUnlockPassword('');
        } catch (error) {
            setUnlockError(error?.message || 'Unable to unlock this note.');
        } finally {
            setUnlockBusy(false);
        }
    }

    async function lockActiveNote() {
        if (!editorRef.current || !activeRecord) return;
        setLockForm((form) => ({ ...form, busy: true, error: '' }));
        try {
            if (lockForm.password.length < 4) throw new Error('Use a password with at least 4 characters.');
            if (lockForm.password !== lockForm.confirm) throw new Error('The passwords do not match.');

            const html = editorRef.current.getHTML();
            const encrypted = await lockNoteWithPassword(html, lockForm.password);
            const content = serializeNoteContent(metaRef.current, encrypted, { locked: true });
            const updatedAt = Date.now();
            await persistNote(
                { id: activeRecord.id, title: titleRef.current, content, updatedAt },
                { isOnline: isOnlineRef.current }
            );

            await db.noteSecrets.delete(activeRecord.id);
            if (lockForm.biometric) {
                const credentialId = await registerBiometricUnlock(activeRecord.id, titleRef.current);
                await db.noteSecrets.put({
                    id: activeRecord.id,
                    type: 'password',
                    createdAt: Date.now(),
                    biometricToken: credentialId,
                    password: lockForm.password
                });
                setBioConfigured(true);
            } else {
                setBioConfigured(false);
            }

            const nextNotes = notesRef.current.map((note) =>
                String(note.id) === String(activeRecord.id) ? { ...note, content, updatedAt } : note
            );
            notesRef.current = nextNotes;
            setNotes(nextNotes);
            setAccess((current) => ({
                ...current,
                [activeRecord.id]: { password: lockForm.password, html }
            }));
            setLockOpen(false);
            setLockForm(EMPTY_LOCK_FORM);
            dirtyRef.current = false;
            setSaveState('saved');
            showNotice('Note locked.');
        } catch (error) {
            setLockForm((form) => ({ ...form, error: error?.message || 'Could not lock the note.', busy: false }));
            return;
        }
    }

    async function removeActiveLock() {
        if (!activeRecord) return;
        setLockForm((form) => ({ ...form, busy: true, error: '' }));
        try {
            const html = await unlockNoteWithPassword(activeRecord.content, removePassword);
            const content = serializeNoteContent(metaRef.current, html);
            const updatedAt = Date.now();
            await persistNote(
                { id: activeRecord.id, title: titleRef.current, content, updatedAt },
                { isOnline: isOnlineRef.current }
            );
            await db.noteSecrets.delete(activeRecord.id);
            setAccess((current) => {
                const next = { ...current };
                delete next[activeRecord.id];
                return next;
            });
            appliedUnlockedRef.current = null;
            const nextNotes = notesRef.current.map((note) =>
                String(note.id) === String(activeRecord.id) ? { ...note, content, updatedAt } : note
            );
            notesRef.current = nextNotes;
            setNotes(nextNotes);
            setRemoveOpen(false);
            setRemovePassword('');
            setBioConfigured(false);
            setLockForm(EMPTY_LOCK_FORM);
            showNotice('Note lock removed.');
        } catch (error) {
            setLockForm((form) => ({ ...form, error: error?.message || 'Could not remove the lock.', busy: false }));
        }
    }

    // ------------------------------------------------------------ source / find

    function switchMode(nextMode) {
        if (!editorRef.current || nextMode === mode) return;
        if (nextMode === 'source') {
            const markdown = editorRef.current.storage.markdown.getMarkdown();
            sourceRef.current = markdown;
            setSource(markdown);
            setMode('source');
            return;
        }

        suppressedRef.current = true;
        editorRef.current
            .chain()
            .setContent(sourceRef.current || '', { emitUpdate: false })
            .run();
        suppressedRef.current = false;
        const markdown = editorRef.current.storage.markdown.getMarkdown();
        sourceRef.current = markdown;
        setSource(markdown);
        setMode('wysiwyg');
        markDirty();
        scheduleSave();
    }

    function handleSourceChange(value) {
        setSource(value);
        sourceRef.current = value;
        markDirty();
        scheduleSave();
    }

    const findMatches = useCallback((query) => {
        const editorInstance = editorRef.current;
        if (!editorInstance || !query) return [];
        const needle = query.toLocaleLowerCase();
        const matches = [];
        editorInstance.state.doc.descendants((node, pos) => {
            if (!node.isText || !node.text) return;
            const haystack = node.text.toLocaleLowerCase();
            let index = haystack.indexOf(needle);
            while (index !== -1) {
                matches.push({ from: pos + index, to: pos + index + query.length });
                index = haystack.indexOf(needle, index + needle.length);
            }
        });
        return matches;
    }, []);

    const findNext = useCallback(() => {
        const editorInstance = editorRef.current;
        if (!editorInstance || !findQuery) {
            setFindInfo('');
            return;
        }
        const matches = findMatches(findQuery);
        if (matches.length === 0) {
            setFindInfo('No matches');
            return;
        }
        const cursor = editorInstance.state.selection.from;
        const next = matches.find((match) => match.from >= cursor) || matches[0];
        editorInstance.chain().focus().setTextSelection({ from: next.from, to: next.to }).scrollIntoView().run();
        setFindInfo(`${matches.indexOf(next) + 1} of ${matches.length}`);
    }, [findQuery, findMatches]);

    const replaceAll = useCallback(() => {
        const editorInstance = editorRef.current;
        if (!editorInstance || !findQuery) return;
        const matches = findMatches(findQuery);
        if (matches.length === 0) {
            setFindInfo('No matches');
            return;
        }
        const { state } = editorInstance;
        const tr = state.tr;
        const replacement = replaceQuery;
        matches
            .slice()
            .sort((a, b) => b.from - a.from)
            .forEach((match) => {
                tr.replaceWith(match.from, match.to, state.schema.text(replacement));
            });
        editorInstance.view.dispatch(tr);
        markDirty();
        scheduleSave();
        setFindInfo(`Replaced ${matches.length}`);
    }, [findQuery, replaceQuery, findMatches]);

    // ---------------------------------------------------------------- clipboard

    function pickImage() {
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
    }

    function promptLink() {
        setLinkPromptValue('');
        setLinkPromptOpen(true);
    }

    function applyLink() {
        const value = linkPromptValue.trim();
        if (!value) return;
        editorRef.current?.chain().focus().extendMarkRange('link').setLink({ href: value }).run();
        setLinkPromptOpen(false);
        setLinkPromptValue('');
    }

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
        if (!editorRef.current || !activeRecord) return;
        setExportOpen(false);
        const safeTitle = (titleRef.current || 'note').replace(/[\\/:*?"<>|]/g, '-');

        if (kind === 'md') {
            const markdown =
                modeRef.current === 'source'
                    ? sourceRef.current
                    : editorRef.current.storage.markdown.getMarkdown();
            await downloadFile(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }), `${safeTitle}.md`);
            return;
        }

        const documentModel =
            modeRef.current === 'source'
                ? markdownToDocument(sourceRef.current || '')
                : editorJsonToDocument(editorRef.current.getJSON());

        if (kind === 'txt') {
            await downloadFile(
                new Blob([documentToText(documentModel)], { type: 'text/plain;charset=utf-8' }),
                `${safeTitle}.txt`
            );
            return;
        }
        if (kind === 'html') {
            const html = renderStandaloneHtml(documentModel, { title: titleRef.current || safeTitle });
            await downloadFile(new Blob([html], { type: 'text/html;charset=utf-8' }), `${safeTitle}.html`);
            return;
        }
        if (kind === 'docx') {
            try {
                const blob = await buildDocxBlob(documentModel, { title: titleRef.current || safeTitle });
                await downloadFile(blob, `${safeTitle}.docx`);
            } catch (error) {
                showNotice(`DOCX export failed: ${error?.message || error}`);
            }
            return;
        }
        if (kind === 'pdf') {
            try {
                const blob = await buildPdfBlob(documentModel, { title: titleRef.current || safeTitle });
                await downloadFile(blob, `${safeTitle}.pdf`);
            } catch (error) {
                showNotice(`PDF export failed: ${error?.message || error}`);
            }
            return;
        }
        if (kind === 'pptx') {
            try {
                const { default: PptxGenJS } = await import('pptxgenjs');
                const presentation = new PptxGenJS();
                const slide = presentation.addSlide();
                slide.addText(safeTitle, {
                    x: 0.5,
                    y: 0.5,
                    w: 9,
                    h: 1,
                    fontSize: 32,
                    bold: true,
                    color: '363636'
                });
                slide.addText(documentToText(documentModel), {
                    x: 0.5,
                    y: 1.5,
                    w: 9,
                    h: 5,
                    fontSize: 16,
                    valign: 'top'
                });
                await downloadFile(await presentation.write({ outputType: 'blob' }), `${safeTitle}.pptx`);
            } catch (error) {
                showNotice(`PowerPoint export failed: ${error?.message || error}`);
            }
        }
    };

    const importFile = (kind) => {
        setImportOpen(false);
        const input = document.createElement('input');
        input.type = 'file';
        input.accept =
            kind === 'docx'
                ? '.docx'
                : kind === 'md'
                  ? '.md,.markdown'
                  : kind === 'html'
                    ? '.html,.htm'
                    : kind === 'pdf'
                      ? '.pdf'
                      : '.txt';
        input.onchange = async (event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            const baseTitle = file.name.replace(/\.(docx|md|markdown|html?|pdf|txt)$/i, '') || 'Imported note';
            await flushSave();

            try {
                let body = '';
                if (kind === 'docx' || kind === 'html' || kind === 'pdf') {
                    const markdown =
                        kind === 'docx'
                            ? await docxToMarkdown(await file.arrayBuffer())
                            : kind === 'html'
                              ? await htmlToMarkdown(await file.text())
                              : await pdfToMarkdown(await file.arrayBuffer(), {
                                    resolveImage: async ({ dataUrl, mimeType }) => {
                                        const blob = await (await fetch(dataUrl)).blob();
                                        const imageFile = new File([blob], 'pdf-image.png', {
                                            type: mimeType || 'image/png'
                                        });
                                        return resolveImageSource(imageFile, '');
                                    }
                                });
                    body = documentToHtml(markdownToDocument(markdown));
                } else {
                    const text = await file.text();
                    if (kind === 'md') {
                        body = editorRef.current?.storage.markdown?.parser?.parse(text) ?? plainTextToHtml(text);
                    } else {
                        body = plainTextToHtml(text);
                    }
                }
                await createRecord({ title: baseTitle, body, folder: 'Inbox' });
                showNotice(`Imported ${file.name}`);
            } catch (error) {
                showNotice(`Import failed: ${error?.message || error}`);
            }
        };
        input.click();
    };

    const openPdfViewer = () => {
        setImportOpen(false);
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.pdf,application/pdf';
        input.onchange = (event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            setPdfViewerFile({ file, name: file.name });
        };
        input.click();
    };

    const closePdfViewer = useCallback(() => {
        setPdfViewerFile(null);
    }, []);

    // ----------------------------------------------------------------- keyboard

    useEffect(() => {
        const onKeyDown = (event) => {
            if (pdfViewerFile) return;
            const metaKey = event.ctrlKey || event.metaKey;

            if (event.key === 'Escape') {
                if (slash) {
                    setSlash(null);
                    return;
                }
                if (wikilink) {
                    setWikilink(null);
                    return;
                }
                if (graphOpen) {
                    setGraphOpen(false);
                    return;
                }
                if (historyOpen) {
                    setHistoryOpen(false);
                    return;
                }
                if (templatesOpen) {
                    setTemplatesOpen(false);
                    return;
                }
                if (findOpen) {
                    setFindOpen(false);
                    return;
                }
            }

            if (metaKey && event.key.toLowerCase() === 's') {
                event.preventDefault();
                flushSave().catch(() => {});
                return;
            }
            if (metaKey && event.key.toLowerCase() === 'k') {
                event.preventDefault();
                setSidebarOpen(true);
                document.getElementById('nb-search-input')?.focus();
                return;
            }
            if (metaKey && event.shiftKey && event.key.toLowerCase() === 'f') {
                event.preventDefault();
                setFindOpen(true);
            }
        };

        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [slash, wikilink, graphOpen, templatesOpen, findOpen, pdfViewerFile]);

    // -------------------------------------------------------------------- render

    const words = editor && !editor.isDestroyed ? (editor.storage.characterCount.words() ?? 0) : 0;
    const characters = editor && !editor.isDestroyed ? (editor.storage.characterCount.characters() ?? 0) : 0;
    const readingMinutes = Math.max(1, Math.round(words / 200));
    const isInTable = editor?.isActive('table') ?? false;
    const outline = useMemo(() => {
        const items = [];
        const visit = (node) => {
            if (!node) return;
            if (node.type === 'heading' && node.content) {
                items.push({
                    level: node.attrs?.level || 1,
                    text: node.content.map((child) => child.text || '').join('')
                });
            }
            (node.content || []).forEach(visit);
        };
        if (editor) visit(editor.getJSON());
        return items.filter((item) => item.text.trim());
    }, [editor, activeRecord?.id, activeRecord?.content]);

    const closeWorkspace = async () => {
        await flushSave();
        onClose?.();
    };

    androidBackHandlerRef.current = () => {
        const action = getNotesBackAction({
            slash,
            wikilink,
            removeOpen,
            lockOpen,
            graphOpen,
            previewVersionId,
            historyOpen,
            templatesOpen,
            findOpen,
            importOpen,
            exportOpen,
            settingsMenuOpen,
            sidebarOpen,
            outlineOpen
        });

        if (action === 'workspace') {
            void closeWorkspace();
            return true;
        }

        const closeAction = {
            slash: () => setSlash(null),
            wikilink: () => setWikilink(null),
            remove: () => setRemoveOpen(false),
            lock: () => setLockOpen(false),
            graph: () => setGraphOpen(false),
            preview: () => setPreviewVersionId(null),
            history: () => setHistoryOpen(false),
            templates: () => setTemplatesOpen(false),
            find: () => setFindOpen(false),
            import: () => setImportOpen(false),
            export: () => setExportOpen(false),
            settingsMenu: () => setSettingsMenuOpen(false),
            sidebar: () => setSidebarOpen(false),
            outline: () => setOutlineOpen(false)
        }[action];

        closeAction?.();
        return true;
    };

    useEffect(() => {
        return registerBackHandler(() => androidBackHandlerRef.current?.() === true, 10);
    }, []);

    return (
        <div className="nb-overlay" role="dialog" aria-modal="true" aria-label="Snowball notes workspace">
            <div className="nb-shell">
                <header className="nb-topbar">
                    <button
                        type="button"
                        className="nb-icon-btn nb-sidebar-toggle"
                        onClick={() => {
                            if (window.innerWidth <= 900) setSidebarOpen(true);
                            else setSidebarCollapsed((collapsed) => !collapsed);
                        }}
                        title={
                            window.innerWidth <= 900
                                ? 'Open notes navigation'
                                : sidebarCollapsed
                                  ? 'Show sidebar'
                                  : 'Hide sidebar'
                        }
                        aria-label="Toggle sidebar"
                    >
                        <PanelLeft size={18} />
                    </button>
                    <span className="nb-menu-wrap">
                        <button
                            type="button"
                            className="nb-icon-btn nb-menu-btn"
                            onClick={() => setSettingsMenuOpen((open) => !open)}
                            title="Settings"
                            aria-label="Settings menu"
                            aria-haspopup="menu"
                            aria-expanded={settingsMenuOpen}
                        >
                            <Menu size={18} />
                        </button>
                        {settingsMenuOpen && (
                            <>
                                <button
                                    type="button"
                                    className="nb-menu-scrim"
                                    aria-label="Close menu"
                                    onClick={() => setSettingsMenuOpen(false)}
                                />
                                <div className="nb-menu" role="menu" aria-label="Settings">
                                    <button
                                        type="button"
                                        role="menuitem"
                                        disabled={!activeRecord || locked}
                                        onClick={() => {
                                            setInfoOpen((open) => !open);
                                            setSettingsMenuOpen(false);
                                        }}
                                    >
                                        <span>Properties</span>
                                        {infoOpen && <Check size={15} />}
                                    </button>
                                    <button
                                        type="button"
                                        role="menuitem"
                                        onClick={() => {
                                            setGraphOpen(true);
                                            setSettingsMenuOpen(false);
                                        }}
                                    >
                                        <Network size={15} />
                                        <span>Knowledge graph</span>
                                    </button>
                                    <button
                                        type="button"
                                        role="menuitem"
                                        onClick={() => {
                                            if (window.innerWidth <= 900) setSidebarOpen(true);
                                            else setSidebarCollapsed((collapsed) => !collapsed);
                                            setSettingsMenuOpen(false);
                                        }}
                                    >
                                        <PanelLeft size={15} />
                                        <span>
                                            {window.innerWidth <= 900
                                                ? 'Open notes navigation'
                                                : sidebarCollapsed
                                                  ? 'Show sidebar'
                                                  : 'Hide sidebar'}
                                        </span>
                                    </button>
                                </div>
                            </>
                        )}
                    </span>

                    <input
                        className="nb-title-input"
                        value={title}
                        onChange={(event) => updateActiveTitle(event.target.value)}
                        placeholder="Untitled"
                        aria-label="Note title"
                        disabled={!activeRecord || locked}
                    />

                    <span className={`nb-save-state ${saveState}`} role="status">
                        {saveLabel(saveState, lastSaved)}
                    </span>

                    <RunningTimerChip />

                    <div className="nb-topbar-actions">
                        <button
                            type="button"
                            className={`nb-icon-btn${meta.favorite ? ' active' : ''}`}
                            onClick={toggleFavorite}
                            disabled={!activeRecord}
                            title={meta.favorite ? 'Remove from favorites' : 'Add to favorites'}
                            aria-label="Toggle favorite"
                        >
                            <Star size={17} />
                        </button>
                        <button
                            type="button"
                            className={mode === 'source' ? 'nb-mini-toggle active' : 'nb-mini-toggle'}
                            onClick={() => switchMode(mode === 'source' ? 'wysiwyg' : 'source')}
                            disabled={!activeRecord || locked}
                        >
                            {mode === 'source' ? 'Source' : 'Visual'}
                        </button>
                        <button
                            type="button"
                            className="nb-icon-btn"
                            onClick={() => setFindOpen((open) => !open)}
                            disabled={!activeRecord || locked || mode === 'source'}
                            title="Find and replace"
                            aria-label="Find and replace"
                        >
                            <Search size={17} />
                        </button>
                        <button
                            type="button"
                            className="nb-icon-btn"
                            onClick={() => setGraphOpen(true)}
                            title="Knowledge graph"
                            aria-label="Open knowledge graph"
                        >
                            <Network size={17} />
                        </button>
                        <button
                            type="button"
                            className="nb-icon-btn"
                            disabled={!activeRecord}
                            onClick={openHistory}
                            title="Version history"
                            aria-label="Open version history"
                        >
                            <History size={17} />
                        </button>
                        <button
                            type="button"
                            className="nb-icon-btn"
                            disabled={!activeRecord || locked}
                            onClick={async () => {
                                await flushSave();
                                updateActiveMeta({ kind: 'document' });
                                await flushSave();
                                setWordTargetId(String(activeId));
                            }}
                            title="Open in page view (Word)"
                            aria-label="Open in page view"
                        >
                            <FileText size={17} />
                        </button>
                        {activeParsed.locked ? (
                            <button
                                type="button"
                                className="nb-icon-btn"
                                onClick={() => {
                                    if (unlockedHtml !== null) {
                                        setRemoveOpen(true);
                                        return;
                                    }
                                    document.getElementById('nb-unlock-password')?.focus();
                                    showNotice('Enter the note password to unlock.');
                                }}
                                title={unlockedHtml !== null ? 'Remove lock' : 'Locked note'}
                                aria-label="Note lock"
                            >
                                {unlockedHtml !== null ? <Unlock size={17} /> : <Lock size={17} />}
                            </button>
                        ) : (
                            <button
                                type="button"
                                className="nb-icon-btn"
                                onClick={() => setLockOpen(true)}
                                disabled={!activeRecord}
                                title="Lock this note"
                                aria-label="Lock note"
                            >
                                <Lock size={17} />
                            </button>
                        )}

                        <button
                            type="button"
                            className="nb-icon-btn"
                            onClick={openPdfViewer}
                            title="Open PDF viewer"
                            aria-label="Open PDF viewer"
                        >
                            <BookOpen size={17} />
                        </button>

                        <div className="nb-menu-wrap">
                            <button
                                type="button"
                                className="nb-icon-btn"
                                onClick={() => {
                                    setImportOpen((open) => !open);
                                    setExportOpen(false);
                                }}
                                title="Import"
                                aria-label="Import"
                            >
                                <Upload size={17} />
                            </button>
                            {importOpen && (
                                <div className="nb-popover" role="menu">
                                    <button type="button" onClick={() => importFile('md')}>
                                        Markdown (.md)
                                    </button>
                                    <button type="button" onClick={() => importFile('txt')}>
                                        Plain text (.txt)
                                    </button>
                                    <button type="button" onClick={() => importFile('docx')}>
                                        Word (.docx)
                                    </button>
                                    <button type="button" onClick={() => importFile('html')}>
                                        HTML (.html)
                                    </button>
                                    <button type="button" onClick={() => importFile('pdf')}>
                                        Import PDF as Markdown (.pdf)
                                    </button>
                                    <button type="button" onClick={openPdfViewer}>
                                        Open PDF viewer (.pdf)
                                    </button>
                                </div>
                            )}
                        </div>

                        <div className="nb-menu-wrap">
                            <button
                                type="button"
                                className="nb-icon-btn"
                                onClick={() => {
                                    setExportOpen((open) => !open);
                                    setImportOpen(false);
                                }}
                                disabled={!activeRecord || locked}
                                title={locked ? 'Unlock the note to export it' : 'Export'}
                                aria-label="Export"
                            >
                                <Download size={17} />
                            </button>
                            {exportOpen && (
                                <div className="nb-popover" role="menu">
                                    <button type="button" onClick={() => exportCurrent('md')}>
                                        Markdown (.md)
                                    </button>
                                    <button type="button" onClick={() => exportCurrent('txt')}>
                                        Plain text (.txt)
                                    </button>
                                    <button type="button" onClick={() => exportCurrent('html')}>
                                        HTML (.html)
                                    </button>
                                    <button type="button" onClick={() => exportCurrent('docx')}>
                                        Word (.docx)
                                    </button>
                                    <button type="button" onClick={() => exportCurrent('pdf')}>
                                        PDF (.pdf)
                                    </button>
                                    <button type="button" onClick={() => exportCurrent('pptx')}>
                                        PowerPoint (.pptx)
                                    </button>
                                </div>
                            )}
                        </div>

                        <button
                            type="button"
                            className="nb-icon-btn"
                            onClick={() => setTemplatesOpen(true)}
                            title="New from template"
                            aria-label="New from template"
                        >
                            <FilePlus2 size={17} />
                        </button>
                        <button
                            type="button"
                            className="nb-icon-btn nb-close-btn"
                            onClick={closeWorkspace}
                            title="Close"
                            aria-label="Close notes"
                        >
                            <X size={20} />
                        </button>
                    </div>
                </header>

                <div className={sidebarCollapsed ? 'nb-body sidebar-hidden' : 'nb-body'}>
                    {sidebarCollapsed && (
                        <nav className="nb-rail" aria-label="Open notes">
                            <button
                                type="button"
                                className="nb-rail-toggle"
                                onClick={() => setSidebarCollapsed(false)}
                                title="Show sidebar"
                                aria-label="Show sidebar"
                            >
                                <PanelLeft size={16} />
                            </button>
                            <div className="nb-rail-list">
                                {filteredNotes.map((note) => {
                                    const title = getNoteTitle(note);
                                    const active = String(note.id) === String(activeId);
                                    return (
                                        <button
                                            key={note.id}
                                            type="button"
                                            className={`nb-rail-tab${active ? ' active' : ''}`}
                                            onClick={() => selectNote(note.id)}
                                            title={title}
                                            aria-label={title}
                                            aria-current={active ? 'page' : undefined}
                                        >
                                            {noteInitials(title)}
                                        </button>
                                    );
                                })}
                            </div>
                        </nav>
                    )}
                    <NotesSidebar
                        notes={notes}
                        filtered={filteredNotes}
                        activeId={activeId}
                        view={view}
                        folder={folder}
                        tag={tag}
                        search={search}
                        sort={sort}
                        folders={noteFolders}
                        tags={noteTags}
                        onSearch={setSearch}
                        onSort={setSort}
                        onView={(nextView) => {
                            setView(nextView);
                            setFolder(null);
                            setTag(null);
                        }}
                        onFolder={(nextFolder) => {
                            setFolder(nextFolder);
                            setTag(null);
                            setView('folder');
                        }}
                        onRenameFolder={renameFolder}
                        onRenameTag={renameTag}
                        onTag={(nextTag) => {
                            setTag(nextTag);
                            setFolder(null);
                            setView('tag');
                        }}
                        onOpen={selectNote}
                        onCreate={() => setTemplatesOpen(true)}
                        onRestore={restoreNote}
                        onDeleteForever={removeForever}
                        onEmptyTrash={emptyTrash}
                        mobileOpen={sidebarOpen}
                        onCloseMobile={() => setSidebarOpen(false)}
                    />

                    {sidebarOpen && (
                        <button
                            type="button"
                            className="nb-scrim"
                            aria-label="Close navigation"
                            onClick={() => setSidebarOpen(false)}
                        />
                    )}

                    <main className="nb-main">
                        {!activeRecord && !loading ? (
                            <div className="nb-empty-state">
                                <FileText size={42} />
                                <h2>No note selected</h2>
                                <p>Create a note, or pick one from the sidebar.</p>
                                <div className="nb-empty-actions">
                                    <button
                                        type="button"
                                        className="nb-primary-btn"
                                        onClick={() => setTemplatesOpen(true)}
                                    >
                                        <FilePlus2 size={16} /> New note
                                    </button>
                                </div>
                            </div>
                        ) : locked ? (
                            <div className="nb-locked">
                                <Lock size={34} />
                                <h2>This note is locked</h2>
                                <p>Enter the note password to read and edit it.</p>
                                <form
                                    onSubmit={(event) => {
                                        event.preventDefault();
                                        unlockActiveNote();
                                    }}
                                >
                                    <input
                                        id="nb-unlock-password"
                                        type="password"
                                        value={unlockPassword}
                                        onChange={(event) => setUnlockPassword(event.target.value)}
                                        placeholder="Note password"
                                        // biome-ignore lint/a11y/noAutofocus: unlock modal opens on user action
                                        autoFocus
                                    />
                                    {unlockError && <span className="nb-error">{unlockError}</span>}
                                    <button
                                        type="submit"
                                        className="nb-primary-btn"
                                        disabled={unlockBusy || !unlockPassword}
                                    >
                                        {unlockBusy ? 'Unlocking…' : 'Unlock'}
                                    </button>
                                </form>
                                {bioConfigured && (
                                    <button
                                        type="button"
                                        className="nb-secondary-btn"
                                        onClick={() => unlockActiveNote({ useDevice: true })}
                                        disabled={unlockBusy || !bioAvailable}
                                        title={
                                            bioAvailable
                                                ? 'Unlock with this device'
                                                : 'Biometric unlock is not available on this device'
                                        }
                                    >
                                        Unlock with this device
                                    </button>
                                )}
                            </div>
                        ) : (
                            <>
                                <div className="nb-toolbar" role="toolbar" aria-label="Formatting">
                                    {mode === 'source' ? (
                                        <span className="nb-toolbar-hint">
                                            Markdown source · switches save as you type
                                        </span>
                                    ) : (
                                        <>
                                            <button
                                                type="button"
                                                style={toolbarButton(editor?.can().undo())}
                                                onClick={() => editor?.chain().focus().undo().run()}
                                                title="Undo (Ctrl+Z)"
                                                aria-label="Undo"
                                            >
                                                <Undo2 size={16} />
                                            </button>
                                            <button
                                                type="button"
                                                style={toolbarButton(editor?.can().redo())}
                                                onClick={() => editor?.chain().focus().redo().run()}
                                                title="Redo (Ctrl+Shift+Z)"
                                                aria-label="Redo"
                                            >
                                                <Redo2 size={16} />
                                            </button>
                                            <span className="nb-toolbar-divider" />
                                            <button
                                                type="button"
                                                style={toolbarButton(editor?.isActive('heading', { level: 1 }))}
                                                onClick={() =>
                                                    editor?.chain().focus().toggleHeading({ level: 1 }).run()
                                                }
                                                title="Heading 1"
                                                aria-label="Heading 1"
                                            >
                                                H1
                                            </button>
                                            <button
                                                type="button"
                                                style={toolbarButton(editor?.isActive('heading', { level: 2 }))}
                                                onClick={() =>
                                                    editor?.chain().focus().toggleHeading({ level: 2 }).run()
                                                }
                                                title="Heading 2"
                                                aria-label="Heading 2"
                                            >
                                                H2
                                            </button>
                                            <button
                                                type="button"
                                                style={toolbarButton(editor?.isActive('heading', { level: 3 }))}
                                                onClick={() =>
                                                    editor?.chain().focus().toggleHeading({ level: 3 }).run()
                                                }
                                                title="Heading 3"
                                                aria-label="Heading 3"
                                            >
                                                H3
                                            </button>
                                            <span className="nb-toolbar-divider" />
                                            <button
                                                type="button"
                                                style={toolbarButton(editor?.isActive('bold'))}
                                                onClick={() => editor?.chain().focus().toggleBold().run()}
                                                title="Bold (Ctrl+B)"
                                                aria-label="Bold"
                                            >
                                                <Bold size={16} />
                                            </button>
                                            <button
                                                type="button"
                                                style={toolbarButton(editor?.isActive('italic'))}
                                                onClick={() => editor?.chain().focus().toggleItalic().run()}
                                                title="Italic (Ctrl+I)"
                                                aria-label="Italic"
                                            >
                                                <Italic size={16} />
                                            </button>
                                            <button
                                                type="button"
                                                style={toolbarButton(editor?.isActive('underline'))}
                                                onClick={() => editor?.chain().focus().toggleUnderline().run()}
                                                title="Underline (Ctrl+U)"
                                                aria-label="Underline"
                                            >
                                                <UnderlineIcon size={16} />
                                            </button>
                                            <button
                                                type="button"
                                                style={toolbarButton(editor?.isActive('strike'))}
                                                onClick={() => editor?.chain().focus().toggleStrike().run()}
                                                title="Strikethrough"
                                                aria-label="Strikethrough"
                                            >
                                                <Strikethrough size={16} />
                                            </button>
                                            <button
                                                type="button"
                                                style={toolbarButton(editor?.isActive('highlight'))}
                                                onClick={() => editor?.chain().focus().toggleHighlight().run()}
                                                title="Highlight"
                                                aria-label="Highlight"
                                            >
                                                <Highlighter size={16} />
                                            </button>
                                            <button
                                                type="button"
                                                style={toolbarButton(editor?.isActive('code'))}
                                                onClick={() => editor?.chain().focus().toggleCode().run()}
                                                title="Inline code"
                                                aria-label="Inline code"
                                            >
                                                <Code size={16} />
                                            </button>
                                            <span className="nb-toolbar-divider" />
                                            <button
                                                type="button"
                                                style={toolbarButton(editor?.isActive('bulletList'))}
                                                onClick={() => editor?.chain().focus().toggleBulletList().run()}
                                                title="Bulleted list"
                                                aria-label="Bulleted list"
                                            >
                                                <List size={16} />
                                            </button>
                                            <button
                                                type="button"
                                                style={toolbarButton(editor?.isActive('orderedList'))}
                                                onClick={() => editor?.chain().focus().toggleOrderedList().run()}
                                                title="Numbered list"
                                                aria-label="Numbered list"
                                            >
                                                <ListOrdered size={16} />
                                            </button>
                                            <button
                                                type="button"
                                                style={toolbarButton(editor?.isActive('taskList'))}
                                                onClick={() => editor?.chain().focus().toggleTaskList().run()}
                                                title="Checklist"
                                                aria-label="Checklist"
                                            >
                                                <ListChecks size={16} />
                                            </button>
                                            <button
                                                type="button"
                                                style={toolbarButton(editor?.isActive('blockquote'))}
                                                onClick={() => editor?.chain().focus().toggleBlockquote().run()}
                                                title="Quote"
                                                aria-label="Blockquote"
                                            >
                                                <Quote size={16} />
                                            </button>
                                            <button
                                                type="button"
                                                style={toolbarButton(editor?.isActive('codeBlock'))}
                                                onClick={() => editor?.chain().focus().toggleCodeBlock().run()}
                                                title="Code block"
                                                aria-label="Code block"
                                            >
                                                <Expand size={16} />
                                            </button>
                                            <button
                                                type="button"
                                                style={toolbarButton(false)}
                                                onClick={() => editor?.chain().focus().setHorizontalRule().run()}
                                                title="Divider"
                                                aria-label="Divider"
                                            >
                                                <Minus size={16} />
                                            </button>
                                            <span className="nb-toolbar-divider" />
                                            <button
                                                type="button"
                                                style={toolbarButton(false)}
                                                onClick={() =>
                                                    editor
                                                        ?.chain()
                                                        .focus()
                                                        .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
                                                        .run()
                                                }
                                                title="Insert table"
                                                aria-label="Insert table"
                                            >
                                                <TableIcon size={16} />
                                            </button>
                                            {isInTable && (
                                                <>
                                                    <button
                                                        type="button"
                                                        style={toolbarButton(false)}
                                                        onClick={() => editor?.chain().focus().addRowAfter().run()}
                                                        title="Add row"
                                                    >
                                                        +Row
                                                    </button>
                                                    <button
                                                        type="button"
                                                        style={toolbarButton(false)}
                                                        onClick={() => editor?.chain().focus().addColumnAfter().run()}
                                                        title="Add column"
                                                    >
                                                        +Col
                                                    </button>
                                                    <button
                                                        type="button"
                                                        style={toolbarButton(false)}
                                                        onClick={() => editor?.chain().focus().deleteRow().run()}
                                                        title="Delete row"
                                                    >
                                                        −Row
                                                    </button>
                                                    <button
                                                        type="button"
                                                        style={toolbarButton(false)}
                                                        onClick={() => editor?.chain().focus().deleteColumn().run()}
                                                        title="Delete column"
                                                    >
                                                        −Col
                                                    </button>
                                                    <button
                                                        type="button"
                                                        style={toolbarButton(false)}
                                                        onClick={() => editor?.chain().focus().deleteTable().run()}
                                                        title="Delete table"
                                                    >
                                                        <Trash2 size={15} />
                                                    </button>
                                                </>
                                            )}
                                            <span className="nb-toolbar-divider" />
                                            <button
                                                type="button"
                                                style={toolbarButton(false)}
                                                onClick={promptLink}
                                                title="Insert link"
                                                aria-label="Insert link"
                                            >
                                                <LinkIcon size={16} />
                                            </button>
                                            <button
                                                type="button"
                                                style={toolbarButton(false)}
                                                onClick={pickImage}
                                                title="Insert image"
                                                aria-label="Insert image"
                                            >
                                                <FileDown size={16} />
                                            </button>
                                        </>
                                    )}
                                </div>

                                {findOpen && mode === 'wysiwyg' && (
                                    <div className="nb-findbar">
                                        <input
                                            value={findQuery}
                                            onChange={(event) => setFindQuery(event.target.value)}
                                            placeholder="Find"
                                            aria-label="Find text"
                                            // biome-ignore lint/a11y/noAutofocus: find bar opens on Ctrl+F
                                            autoFocus
                                        />
                                        <input
                                            value={replaceQuery}
                                            onChange={(event) => setReplaceQuery(event.target.value)}
                                            placeholder="Replace with"
                                            aria-label="Replace text"
                                        />
                                        <button type="button" onClick={findNext}>
                                            Find next
                                        </button>
                                        <button type="button" onClick={replaceAll}>
                                            Replace all
                                        </button>
                                        {findInfo && <span>{findInfo}</span>}
                                        <button
                                            type="button"
                                            className="nb-icon-btn"
                                            onClick={() => setFindOpen(false)}
                                            aria-label="Close find"
                                        >
                                            <X size={15} />
                                        </button>
                                    </div>
                                )}

                                <div className="nb-editor-wrap">
                                    {mode === 'source' ? (
                                        <textarea
                                            className="nb-source"
                                            value={source}
                                            onChange={(event) => handleSourceChange(event.target.value)}
                                            spellCheck="true"
                                            aria-label="Markdown source"
                                        />
                                    ) : (
                                        // biome-ignore lint/a11y/useKeyWithClickEvents: clicks are delegated from the ProseMirror editor, which owns keyboard navigation
                                        // biome-ignore lint/a11y/noStaticElementInteractions: this wrapper only delegates wikilink clicks from the editor
                                        // biome-ignore lint/a11y/noNoninteractiveElementInteractions: same, delegation only
                                        <div
                                            className="nb-editor"
                                            onClick={(event) => {
                                                const target = event.target.closest('[data-wikilink]');
                                                if (target) {
                                                    event.preventDefault();
                                                    openWikilink(
                                                        target.getAttribute('data-wikilink'),
                                                        target.getAttribute('data-wikilink-section') || ''
                                                    );
                                                }
                                            }}
                                        >
                                            <EditorContent editor={editor} />
                                        </div>
                                    )}
                                </div>

                                <footer className="nb-statusbar">
                                    <button
                                        type="button"
                                        className="nb-status-btn"
                                        onClick={() => {
                                            setInfoOpen(true);
                                            setOutlineOpen((open) => !open);
                                        }}
                                        disabled={outline.length === 0}
                                    >
                                        Outline
                                    </button>
                                    <span>{words} words</span>
                                    <span>{characters} characters</span>
                                    <span>{readingMinutes} min read</span>
                                    <span className="nb-status-folder">
                                        {(meta.folders || [meta.folder]).join(' · ')}
                                    </span>
                                    {lockForm.error && <span className="nb-error">{lockForm.error}</span>}
                                </footer>
                            </>
                        )}
                    </main>

                    {infoOpen && activeRecord && !locked && (
                        <>
                            <aside className="nb-info" aria-label="Note properties and backlinks">
                                <div className="nb-info-head">
                                    <h3>Properties</h3>
                                    <button
                                        type="button"
                                        className="nb-icon-btn"
                                        onClick={() => setInfoOpen(false)}
                                        aria-label="Close properties"
                                    >
                                        <X size={15} />
                                    </button>
                                </div>

                                <div className="nb-field">
                                    <span>Folders</span>
                                    <div className="nb-tag-edit">
                                        {(meta.folders || [meta.folder]).map((entry) => (
                                            <button
                                                key={entry}
                                                type="button"
                                                className="nb-tag-pill"
                                                onClick={() => removeMetaFolder(entry)}
                                                title="Remove folder from note"
                                            >
                                                {entry} <X size={11} />
                                            </button>
                                        ))}
                                        <input
                                            list="nb-folder-options"
                                            value={folderInput}
                                            onChange={(event) => setFolderInput(event.target.value)}
                                            onKeyDown={(event) => {
                                                if (event.key === 'Enter' || event.key === ',') {
                                                    event.preventDefault();
                                                    addMetaFolder(folderInput);
                                                } else if (event.key === 'Escape') {
                                                    setFolderInput('');
                                                }
                                            }}
                                            onBlur={() => addMetaFolder(folderInput)}
                                            placeholder="Add folder"
                                            aria-label="Add folder"
                                        />
                                        <datalist id="nb-folder-options">
                                            {noteFolders.map((entry) => (
                                                <option key={entry.folder} value={entry.folder} />
                                            ))}
                                        </datalist>
                                    </div>
                                </div>

                                <div className="nb-field">
                                    <span>Tags</span>
                                    <div className="nb-tag-edit">
                                        {allActiveTags.map((entry) => (
                                            <button
                                                key={entry}
                                                type="button"
                                                className="nb-tag-pill"
                                                onClick={() => removeMetaTag(entry)}
                                                title="Remove from note properties"
                                            >
                                                #{entry} <X size={11} />
                                            </button>
                                        ))}
                                        <input
                                            list="nb-tag-options"
                                            value={tagInput}
                                            onChange={(event) => setTagInput(event.target.value)}
                                            onKeyDown={(event) => {
                                                if (event.key === 'Enter' || event.key === ',') {
                                                    event.preventDefault();
                                                    addMetaTag(tagInput);
                                                }
                                            }}
                                            onBlur={() => addMetaTag(tagInput)}
                                            placeholder="Add tag"
                                            aria-label="Add tag"
                                        />
                                        <datalist id="nb-tag-options">
                                            {noteTags.map((entry) => (
                                                <option key={entry.tag} value={entry.tag} />
                                            ))}
                                        </datalist>
                                    </div>
                                </div>

                                <div className="nb-field-row">
                                    <button type="button" className="nb-secondary-btn" onClick={toggleFavorite}>
                                        <Star size={14} /> {meta.favorite ? 'Favorited' : 'Favorite'}
                                    </button>
                                    <button
                                        type="button"
                                        className="nb-secondary-btn"
                                        onClick={() => updateActiveMeta({ pinned: !meta.pinned })}
                                    >
                                        <Pin size={14} /> {meta.pinned ? 'Pinned' : 'Pin'}
                                    </button>
                                    <button
                                        type="button"
                                        className="nb-secondary-btn"
                                        onClick={() =>
                                            meta.trashed ? updateActiveMeta({ trashed: false }) : trashActiveNote()
                                        }
                                    >
                                        <Trash2 size={14} /> {meta.trashed ? 'Restore' : 'Trash'}
                                    </button>
                                </div>
                                <div className="nb-field-row">
                                    <button type="button" className="nb-secondary-btn" onClick={duplicateActiveNote}>
                                        <Copy size={14} /> Duplicate
                                    </button>
                                </div>

                                <div className="nb-info-stats">
                                    <span>{words} words</span>
                                    <span>{backlinks.length} backlinks</span>
                                    <span>{allActiveTags.length} tags</span>
                                </div>

                                <section className="nb-backlinks">
                                    <h4>Backlinks</h4>
                                    {backlinks.length === 0 ? (
                                        <p className="nb-side-empty">No other note links here yet.</p>
                                    ) : (
                                        backlinks.map((entry) => (
                                            <button
                                                key={entry.id}
                                                type="button"
                                                className="nb-backlink"
                                                onClick={() => selectNote(entry.id)}
                                            >
                                                <strong>{entry.title}</strong>
                                                <span>{entry.context}</span>
                                            </button>
                                        ))
                                    )}
                                </section>

                                {brokenLinks.length > 0 && (
                                    <section className="nb-backlinks">
                                        <h4>Broken links</h4>
                                        {brokenLinks.slice(0, 8).map((entry) => (
                                            <button
                                                key={entry.title}
                                                type="button"
                                                className="nb-backlink broken"
                                                onClick={async () => {
                                                    if (await nativeConfirm(`Create "${entry.title}"?`)) {
                                                        await createRecord({
                                                            title: entry.title,
                                                            body: '<p></p>',
                                                            folder: meta.folder
                                                        });
                                                    }
                                                }}
                                            >
                                                <strong>{entry.title}</strong>
                                                <span>{entry.sources.length} note(s) link here · create it</span>
                                            </button>
                                        ))}
                                    </section>
                                )}

                                {outlineOpen && (
                                    <section className="nb-backlinks">
                                        <h4>Outline</h4>
                                        {outline.length === 0 ? (
                                            <p className="nb-side-empty">Add headings to build an outline.</p>
                                        ) : (
                                            outline.map((entry, index) => (
                                                <button
                                                    key={`${entry.text}-${index}`}
                                                    type="button"
                                                    className="nb-outline-item"
                                                    style={{ paddingLeft: `${(entry.level - 1) * 10}px` }}
                                                    onClick={() => {
                                                        const editorInstance = editorRef.current;
                                                        if (!editorInstance) return;
                                                        const text = entry.text.toLocaleLowerCase();
                                                        let found = null;
                                                        editorInstance.state.doc.descendants((node, pos) => {
                                                            if (found) return false;
                                                            if (
                                                                node.isText &&
                                                                node.text?.toLocaleLowerCase().includes(text)
                                                            ) {
                                                                found = { from: pos, to: pos + entry.text.length };
                                                            }
                                                        });
                                                        if (found) {
                                                            editorInstance
                                                                .chain()
                                                                .focus()
                                                                .setTextSelection(found)
                                                                .scrollIntoView()
                                                                .run();
                                                        }
                                                    }}
                                                >
                                                    {entry.text}
                                                </button>
                                            ))
                                        )}
                                    </section>
                                )}
                            </aside>
                            <button
                                type="button"
                                className="nb-scrim nb-info-scrim"
                                aria-label="Close properties"
                                onClick={() => setInfoOpen(false)}
                            />
                        </>
                    )}
                </div>
            </div>

            {slash && <SlashMenu position={slash} onSelect={applySlash} onClose={() => setSlash(null)} />}

            {linkPromptOpen && (
                <div
                    className="nb-wikilink-menu"
                    role="dialog"
                    aria-label="Insert link"
                    style={{
                        position: 'fixed',
                        top: '20%',
                        left: '50%',
                        transform: 'translateX(-50%)',
                        zIndex: 3200
                    }}
                >
                    <input
                        // biome-ignore lint/a11y/noAutofocus: link dialog opens from the toolbar action
                        autoFocus
                        type="url"
                        value={linkPromptValue}
                        onChange={(event) => setLinkPromptValue(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                                event.preventDefault();
                                applyLink();
                            } else if (event.key === 'Escape') {
                                setLinkPromptOpen(false);
                            }
                        }}
                        placeholder="https://example.com"
                        aria-label="Link URL"
                    />
                    <div style={{ display: 'flex', gap: '0.3rem' }}>
                        <button
                            type="button"
                            onClick={applyLink}
                            style={{
                                flex: 1,
                                padding: '0.4rem 0.5rem',
                                borderRadius: '7px',
                                background: 'var(--accent-color)',
                                color: 'var(--on-accent)',
                                fontSize: '0.75rem',
                                fontWeight: 600
                            }}
                        >
                            Insert link
                        </button>
                        <button
                            type="button"
                            onClick={() => setLinkPromptOpen(false)}
                            style={{
                                padding: '0.4rem 0.55rem',
                                borderRadius: '7px',
                                border: '1px solid var(--border-color)',
                                color: 'var(--text-secondary)',
                                fontSize: '0.75rem'
                            }}
                        >
                            Cancel
                        </button>
                    </div>
                </div>
            )}

            {wikilink && (
                <div
                    className="nb-wikilink-menu"
                    style={{
                        position: 'fixed',
                        top: Math.min(wikilink.top ?? 160, window.innerHeight - 280),
                        left: Math.min(wikilink.left ?? 200, window.innerWidth - 290)
                    }}
                >
                    <input
                        // biome-ignore lint/a11y/noAutofocus: wikilink menu opens right after typing [[
                        autoFocus
                        value={wikilinkQuery}
                        onChange={(event) => setWikilinkQuery(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === 'Escape') setWikilink(null);
                            if (event.key === 'Enter' && wikilinkTargets[0]) {
                                event.preventDefault();
                                insertWikilink(getNoteTitle(wikilinkTargets[0]));
                            }
                        }}
                        placeholder="Link to note…"
                        aria-label="Search notes to link"
                    />
                    <div className="nb-wikilink-list">
                        {wikilinkTargets.map((note) => (
                            <button
                                key={note.id}
                                type="button"
                                onMouseDown={(event) => {
                                    event.preventDefault();
                                    insertWikilink(getNoteTitle(note));
                                }}
                            >
                                <FileText size={14} />
                                <span>{getNoteTitle(note)}</span>
                                <em>{getNoteMeta(note).folder}</em>
                            </button>
                        ))}
                        {wikilinkQuery.trim() && (
                            <button
                                type="button"
                                className="create"
                                onMouseDown={async (event) => {
                                    event.preventDefault();
                                    const nextTitle = wikilinkQuery.trim();
                                    insertWikilink(nextTitle);
                                    await createRecord({
                                        title: nextTitle,
                                        body: '<p></p>',
                                        folder: metaRef.current.folder
                                    });
                                }}
                            >
                                <FilePlus2 size={14} />
                                <span>Create “{wikilinkQuery.trim()}”</span>
                            </button>
                        )}
                    </div>
                </div>
            )}

            {graphOpen && (
                <NotesGraph
                    notes={notes}
                    focusNote={activeRecord}
                    onClose={() => setGraphOpen(false)}
                    onOpen={async (id) => {
                        setGraphOpen(false);
                        await selectNote(id);
                    }}
                />
            )}

            {templatesOpen && (
                <div className="nb-modal" role="dialog" aria-modal="true" aria-label="New note from template">
                    <div className="nb-modal-card">
                        <header>
                            <h3>{newFormat === 'document' ? 'New document' : 'New note'}</h3>
                            <button
                                type="button"
                                className="nb-icon-btn"
                                onClick={() => setTemplatesOpen(false)}
                                aria-label="Close templates"
                            >
                                <X size={18} />
                            </button>
                        </header>
                        <div className="nb-format-toggle" role="tablist" aria-label="Format">
                            <button
                                type="button"
                                role="tab"
                                aria-selected={newFormat === 'note'}
                                className={`nb-format-btn${newFormat === 'note' ? ' active' : ''}`}
                                onClick={() => setNewFormat('note')}
                            >
                                <StickyNote size={15} /> Note
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={newFormat === 'document'}
                                className={`nb-format-btn${newFormat === 'document' ? ' active' : ''}`}
                                onClick={() => setNewFormat('document')}
                            >
                                <FileText size={15} /> Word document
                            </button>
                        </div>
                        <p className="nb-format-hint">
                            {newFormat === 'document'
                                ? 'Opens in paginated page view with page setup and document toolbar.'
                                : 'Opens in the notes editor with wikilinks and properties.'}
                        </p>
                        <div className="nb-template-grid">
                            {NOTE_TEMPLATES.map((template) => (
                                <button
                                    key={template.id}
                                    type="button"
                                    onClick={() => createNote(template.id, newFormat)}
                                >
                                    <FileText size={18} />
                                    <strong>{template.label}</strong>
                                    <span>{template.description}</span>
                                </button>
                            ))}
                        </div>
                    </div>
                </div>
            )}

            {historyOpen && (
                // biome-ignore lint/a11y/noNoninteractiveElementInteractions: the dialog handles Escape and focus moves to its close button
                <div
                    className="nb-modal"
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
                    <div className="nb-modal-card">
                        <header>
                            <h3>Version history</h3>
                            <button
                                type="button"
                                id="nb-history-close"
                                className="nb-icon-btn"
                                onClick={() => setHistoryOpen(false)}
                                aria-label="Close version history"
                            >
                                <X size={18} />
                            </button>
                        </header>
                        {historyVersions.length === 0 ? (
                            <p className="nb-side-empty">
                                No saved versions yet. Versions are captured automatically while you edit (at most one
                                every 5 minutes, kept on this device and synced to your account).
                            </p>
                        ) : (
                            <div className="nb-version-list">
                                {historyVersions.map((version) => {
                                    const parsed = parseNoteContent(version.content);
                                    const preview = previewVersionId === version.id;
                                    return (
                                        <div key={version.id} className="nb-version-row">
                                            <button
                                                type="button"
                                                className="nb-version-main"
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
                                                className="nb-secondary-btn"
                                                disabled={parsed.locked}
                                                title={
                                                    parsed.locked ? 'Locked versions cannot be restored here yet' : ''
                                                }
                                                onClick={() => restoreVersion(version)}
                                            >
                                                Restore
                                            </button>
                                            {preview && (
                                                <div className="nb-version-preview">
                                                    {parsed.locked
                                                        ? 'Locked version — content is encrypted.'
                                                        : stripHtmlTags(parsed.body).slice(0, 600) || 'Empty'}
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

            {lockOpen && (
                <div className="nb-modal" role="dialog" aria-modal="true" aria-label="Lock note">
                    <form
                        className="nb-modal-card nb-lock-form"
                        onSubmit={(event) => {
                            event.preventDefault();
                            lockActiveNote();
                        }}
                    >
                        <header>
                            <h3>Lock this note</h3>
                            <button
                                type="button"
                                className="nb-icon-btn"
                                onClick={() => setLockOpen(false)}
                                aria-label="Close"
                            >
                                <X size={18} />
                            </button>
                        </header>
                        <p>
                            The note is encrypted with your password before it is saved. Metadata such as folder and
                            tags stays readable.
                        </p>
                        <input
                            type="password"
                            value={lockForm.password}
                            onChange={(event) => setLockForm({ ...lockForm, password: event.target.value })}
                            placeholder="Password"
                            // biome-ignore lint/a11y/noAutofocus: lock modal opens on user action
                            autoFocus
                        />
                        <input
                            type="password"
                            value={lockForm.confirm}
                            onChange={(event) => setLockForm({ ...lockForm, confirm: event.target.value })}
                            placeholder="Confirm password"
                        />
                        {bioAvailable && (
                            <label className="nb-check">
                                <input
                                    type="checkbox"
                                    checked={lockForm.biometric}
                                    onChange={(event) => setLockForm({ ...lockForm, biometric: event.target.checked })}
                                />
                                Enable biometric unlock on this device
                            </label>
                        )}
                        {lockForm.error && <span className="nb-error">{lockForm.error}</span>}
                        <button type="submit" className="nb-primary-btn" disabled={lockForm.busy}>
                            {lockForm.busy ? 'Locking…' : 'Lock note'}
                        </button>
                    </form>
                </div>
            )}

            {removeOpen && (
                <div className="nb-modal" role="dialog" aria-modal="true" aria-label="Remove note lock">
                    <form
                        className="nb-modal-card nb-lock-form"
                        onSubmit={(event) => {
                            event.preventDefault();
                            removeActiveLock();
                        }}
                    >
                        <header>
                            <h3>Remove lock</h3>
                            <button
                                type="button"
                                className="nb-icon-btn"
                                onClick={() => setRemoveOpen(false)}
                                aria-label="Close"
                            >
                                <X size={18} />
                            </button>
                        </header>
                        <p>Enter the note password to save it without encryption.</p>
                        <input
                            type="password"
                            value={removePassword}
                            onChange={(event) => setRemovePassword(event.target.value)}
                            placeholder="Note password"
                            // biome-ignore lint/a11y/noAutofocus: remove-lock modal opens on user action
                            autoFocus
                        />
                        {lockForm.error && <span className="nb-error">{lockForm.error}</span>}
                        <button type="submit" className="nb-primary-btn" disabled={lockForm.busy}>
                            {lockForm.busy ? 'Removing…' : 'Remove lock'}
                        </button>
                    </form>
                </div>
            )}

            {notice && (
                <div className="nb-notice" role="status">
                    {notice}
                </div>
            )}

            <style>{`
                .nb-overlay { position: fixed; inset: 0; z-index: 3000; background: var(--bg-primary); display: flex; }
                .nb-shell { display: flex; flex-direction: column; flex: 1; min-width: 0; height: 100dvh; background: var(--bg-primary); }
                .nb-topbar { display: flex; align-items: center; gap: 0.5rem; padding: 0.5rem 0.75rem; border-bottom: 1px solid var(--border-color); background: var(--bg-secondary); min-height: 52px; }
                .nb-menu-wrap { position: relative; display: inline-flex; flex-shrink: 0; }
                .nb-menu-scrim { position: fixed; inset: 0; z-index: 3055; background: transparent; border: none; padding: 0; }
                .nb-menu { position: absolute; top: calc(100% + 6px); left: 0; min-width: 210px; background: var(--bg-card); border: 1px solid var(--border-color); border-radius: 10px; box-shadow: 0 12px 30px rgba(0,0,0,0.35); padding: 0.35rem; z-index: 3060; display: flex; flex-direction: column; gap: 2px; }
                .nb-menu button { display: flex; align-items: center; gap: 0.5rem; width: 100%; text-align: left; background: transparent; border: none; color: var(--text-primary); font-size: 0.8rem; padding: 0.45rem 0.55rem; border-radius: 7px; cursor: pointer; }
                .nb-menu button:hover:not(:disabled) { background: var(--hover-bg); }
                .nb-menu button:disabled { opacity: 0.45; cursor: not-allowed; }
                .nb-menu button span { flex: 1; }
                .nb-title-input { flex: 1; min-width: 0; border: none; background: transparent; color: var(--text-primary); font-size: 1rem; font-weight: 700; padding: 0.35rem 0.25rem; }
                .nb-title-input:focus { background: var(--bg-card); border-radius: 6px; }
                .nb-save-state { font-size: 0.72rem; color: var(--text-secondary); white-space: nowrap; }
                .nb-save-state.error { color: var(--danger-color); }
                .nb-save-state.queued { color: var(--accent-color); }
                .running-timer-chip { display: flex; align-items: center; gap: 0.4rem; flex-shrink: 0; margin-right: 0.5rem; padding: 0.35rem 0.7rem; border-radius: 999px; border: 1px solid color-mix(in srgb, var(--accent-color) 40%, var(--border-color)); background: color-mix(in srgb, var(--accent-color) 14%, transparent); color: var(--text-primary); font-size: 0.8rem; font-weight: 600; }
                .running-timer-chip svg { color: var(--accent-color); flex-shrink: 0; }
                .running-timer-chip-subject { max-width: 110px; overflow: hidden; text-overflow: ellipsis; color: var(--text-secondary); }
                .running-timer-chip-count { color: var(--text-secondary); font-size: 0.72rem; }
                .running-timer-chip-clock { color: var(--accent-color); font-variant-numeric: tabular-nums; }
                .running-timer-chip-control { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; padding: 0; border: 0; border-radius: 50%; background: color-mix(in srgb, var(--accent-color) 18%, transparent); color: var(--accent-color); cursor: pointer; }
                .running-timer-chip-control:hover { background: color-mix(in srgb, var(--accent-color) 30%, transparent); }
                .running-timer-chip-control.stop { color: var(--danger-color); background: color-mix(in srgb, var(--danger-color) 14%, transparent); }
                .nb-topbar-actions { display: flex; align-items: center; gap: 0.15rem; flex-wrap: nowrap; }
                .nb-icon-btn { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; border-radius: 8px; border: 1px solid transparent; background: transparent; color: var(--text-secondary); cursor: pointer; flex-shrink: 0; }
                .nb-icon-btn:hover, .nb-icon-btn.active { background: var(--bg-card); color: var(--text-primary); }
                .nb-icon-btn.active { color: var(--accent-color); }
                .nb-icon-btn:disabled { opacity: 0.4; cursor: not-allowed; }
                .nb-mini-toggle { border: 1px solid var(--border-color); background: var(--bg-card); color: var(--text-secondary); border-radius: 999px; padding: 0.3rem 0.6rem; font-size: 0.7rem; font-weight: 600; cursor: pointer; flex-shrink: 0; }
                .nb-mini-toggle.active { color: var(--accent-color); border-color: var(--accent-color); }
                .nb-close-btn { color: var(--text-primary); }
                .nb-body { display: flex; flex: 1; min-height: 0; position: relative; }
                .nb-body.sidebar-hidden .nb-sidebar { display: none; }
                .nb-rail { width: 54px; flex-shrink: 0; border-right: 1px solid var(--border-color); background: var(--bg-secondary); display: flex; flex-direction: column; align-items: center; gap: 0.4rem; padding: 0.45rem 0; min-height: 0; }
                .nb-rail-toggle { width: 34px; height: 32px; border-radius: 8px; border: 1px solid var(--border-color); background: var(--bg-card); color: var(--text-secondary); cursor: pointer; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
                .nb-rail-toggle:hover { color: var(--accent-color); border-color: var(--accent-color); }
                .nb-rail-list { flex: 1; min-height: 0; width: 100%; overflow-y: auto; display: flex; flex-direction: column; align-items: center; gap: 0.3rem; scrollbar-width: none; }
                .nb-rail-list::-webkit-scrollbar { display: none; }
                .nb-rail-tab { width: 34px; min-height: 34px; border-radius: 9px; border: 1px solid var(--border-color); background: var(--bg-card); color: var(--text-secondary); font-size: 0.7rem; font-weight: 700; letter-spacing: 0.02em; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
                .nb-rail-tab:hover { color: var(--text-primary); border-color: var(--accent-color); }
                .nb-rail-tab.active { background: color-mix(in srgb, var(--accent-color) 16%, var(--bg-card)); color: var(--accent-color); border-color: var(--accent-color); }
                .nb-info-tab { display: none; }
                .nb-sidebar { width: 300px; flex-shrink: 0; border-right: 1px solid var(--border-color); background: var(--bg-secondary); display: flex; flex-direction: column; min-height: 0; }
                .nb-sidebar-head { padding: 0.75rem; border-bottom: 1px solid var(--border-color); display: flex; flex-direction: column; gap: 0.6rem; }
                .nb-sidebar-actions { display: flex; gap: 0.35rem; align-items: center; }
                .nb-sidebar-close { display: none; }
                .nb-primary-btn { display: inline-flex; align-items: center; justify-content: center; gap: 0.4rem; flex: 1; background: var(--accent-color); color: var(--on-accent); border: none; border-radius: 8px; padding: 0.5rem 0.75rem; font-size: 0.8rem; font-weight: 700; cursor: pointer; }
                .nb-primary-btn:disabled { opacity: 0.55; cursor: not-allowed; }
                .nb-secondary-btn { display: inline-flex; align-items: center; justify-content: center; gap: 0.4rem; background: var(--bg-card); color: var(--text-primary); border: 1px solid var(--border-color); border-radius: 8px; padding: 0.45rem 0.7rem; font-size: 0.75rem; font-weight: 600; cursor: pointer; }
                .nb-search { display: flex; align-items: center; gap: 0.4rem; background: var(--bg-card); border: 1px solid var(--border-color); border-radius: 8px; padding: 0.4rem 0.55rem; color: var(--text-secondary); }
                .nb-search input { flex: 1; min-width: 0; border: none; background: transparent; color: var(--text-primary); font-size: 0.78rem; }
                .nb-sidebar-scroll { flex: 1 1 0%; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 0.5rem 0.55rem 1rem; touch-action: pan-y; }
                .nb-view-list { display: flex; flex-direction: column; gap: 1px; margin-bottom: 0.5rem; }
                .nb-view { display: flex; align-items: center; gap: 0.5rem; background: transparent; border: none; color: var(--text-secondary); font-size: 0.8rem; padding: 0.45rem 0.5rem; border-radius: 6px; cursor: pointer; text-align: left; }
                .nb-view:hover { background: var(--bg-card); color: var(--text-primary); }
                .nb-view.active { background: color-mix(in srgb, var(--accent-color) 14%, transparent); color: var(--accent-color); font-weight: 600; }
                .nb-view span { flex: 1; }
                .nb-view em, .nb-tree-item em, .nb-results-head em { font-style: normal; font-size: 0.68rem; opacity: 0.65; }
                .nb-side-section { margin-top: 0.9rem; }
                .nb-side-section h4 { display: flex; align-items: center; gap: 0.35rem; font-size: 0.72rem; font-weight: 600; color: var(--text-secondary); margin: 0 0 0.4rem; }
                .nb-side-section h4 em { margin-left: auto; }
                .nb-side-toggle { display: inline-flex; align-items: center; gap: 0.35rem; background: none; border: none; color: inherit; font: inherit; cursor: pointer; padding: 0; }
                .nb-side-toggle:hover { color: var(--accent-color); }
                .nb-subject-dot { width: 8px; height: 8px; border-radius: 999px; flex-shrink: 0; display: inline-block; }
                .nb-tree-label { display: inline-flex; align-items: center; gap: 0.4rem; min-width: 0; }
                .nb-chip-list { display: flex; flex-direction: column; gap: 1px; }
                .nb-tree-item { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; border: none; background: transparent; color: var(--text-secondary); font-size: 0.78rem; padding: 0.35rem 0.5rem; border-radius: 6px; cursor: pointer; text-align: left; }
                .nb-tree-row { display: flex; align-items: center; }
                .nb-tree-row .nb-tree-item { flex: 1; min-width: 0; }
                .nb-tree-toggle { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 20px; flex-shrink: 0; border: none; background: transparent; color: var(--text-secondary); cursor: pointer; padding: 0; }
                .nb-tree-toggle:hover { color: var(--accent-color); }
                .nb-tree-rename { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border: none; border-radius: 6px; background: transparent; color: var(--text-secondary); cursor: pointer; opacity: 0; flex-shrink: 0; }
                .nb-tree-row:hover .nb-tree-rename, .nb-tree-rename:focus-visible { opacity: 1; }
                .nb-tree-rename:hover { color: var(--accent-color); background: var(--bg-card); }
                .nb-folder-rename-input { flex: 1; min-width: 0; background: var(--bg-card); border: 1px solid var(--accent-color); border-radius: 6px; color: var(--text-primary); font-size: 0.78rem; padding: 0.3rem 0.5rem; }
                .nb-tree-item:hover, .nb-tree-item.active { background: var(--bg-card); color: var(--text-primary); }
                .nb-tree-item.active { color: var(--accent-color); font-weight: 600; }
                .nb-tag-cloud { display: flex; flex-wrap: wrap; gap: 0.3rem; }
                .nb-tag { border: 1px solid var(--border-color); background: var(--bg-card); color: var(--text-secondary); border-radius: 999px; padding: 0.2rem 0.5rem; font-size: 0.7rem; cursor: pointer; display: inline-flex; gap: 0.3rem; }
                .nb-tag.active { border-color: var(--accent-color); color: var(--accent-color); }
                .nb-tag em { font-style: normal; opacity: 0.6; }
                .nb-results { border-top: 1px solid var(--border-color); padding-top: 0.6rem; }
                .nb-results-head { display: flex; align-items: center; justify-content: space-between; gap: 0.4rem; margin-bottom: 0.35rem; }
                .nb-results-head h4 { margin: 0; }
                .nb-results-head select { background: var(--bg-card); color: var(--text-secondary); border: 1px solid var(--border-color); border-radius: 6px; font-size: 0.68rem; padding: 0.15rem 0.25rem; }
                .nb-note-list { display: flex; flex-direction: column; max-height: 40vh; min-height: 0; overflow-y: auto; overscroll-behavior: contain; touch-action: pan-y; scrollbar-width: none; }
                .nb-note-list.trash { gap: 1px; }
                .nb-note-spacer { flex: 0 0 auto; pointer-events: none; }
                .nb-note-item { flex: 0 0 auto; border-radius: 6px; border: 1px solid transparent; }
                .nb-note-item.compact { height: 36px; overflow: hidden; }
                .nb-note-item:hover { background: var(--bg-card); }
                .nb-note-item.active { background: color-mix(in srgb, var(--accent-color) 12%, var(--bg-card)); border-color: color-mix(in srgb, var(--accent-color) 35%, var(--border-color)); }
                .nb-note-open { display: flex; align-items: center; width: 100%; min-height: 34px; text-align: left; background: transparent; border: none; padding: 0.35rem 0.55rem; cursor: pointer; color: inherit; }
                .nb-note-item.compact .nb-note-open { height: 100%; min-height: 0; padding: 0 0.55rem; }
                .nb-note-title { display: flex; align-items: center; gap: 0.3rem; min-width: 0; width: 100%; font-size: 0.82rem; font-weight: 600; color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
                .nb-star { color: var(--accent-color); flex-shrink: 0; }
                .nb-note-actions { display: flex; gap: 0.3rem; padding: 0 0.55rem 0.5rem; }
                .nb-note-actions button { flex: 1; font-size: 0.68rem; padding: 0.25rem; border-radius: 5px; border: 1px solid var(--border-color); background: var(--bg-secondary); color: var(--text-secondary); cursor: pointer; }
                .nb-note-actions button.danger { color: var(--danger-color); border-color: color-mix(in srgb, var(--danger-color) 40%, var(--border-color)); }
                .nb-empty-trash { display: flex; align-items: center; justify-content: center; gap: 0.35rem; width: 100%; margin: 0 0 0.4rem; padding: 0.35rem 0.5rem; border-radius: 6px; border: 1px solid color-mix(in srgb, var(--danger-color) 40%, var(--border-color)); background: transparent; color: var(--danger-color); font-size: 0.72rem; font-weight: 600; cursor: pointer; }
                .nb-empty-trash:hover { background: color-mix(in srgb, var(--danger-color) 10%, transparent); }
                .nb-side-empty { font-size: 0.72rem; color: var(--text-secondary); opacity: 0.8; line-height: 1.4; margin: 0.2rem 0; }
                .nb-main { flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--bg-primary); }
                .nb-toolbar { display: flex; align-items: center; gap: 0.15rem; padding: 0.4rem 0.6rem; border-bottom: 1px solid var(--border-color); background: var(--bg-secondary); overflow-x: auto; scrollbar-width: none; }
                .nb-toolbar::-webkit-scrollbar, .nb-sidebar-scroll::-webkit-scrollbar, .nb-note-list::-webkit-scrollbar { display: none; }
                .nb-toolbar-divider { width: 1px; height: 20px; background: var(--border-color); margin: 0 0.25rem; flex-shrink: 0; }
                .nb-toolbar-hint { font-size: 0.72rem; color: var(--text-secondary); }
                .nb-findbar { display: flex; align-items: center; gap: 0.4rem; padding: 0.4rem 0.6rem; border-bottom: 1px solid var(--border-color); background: var(--bg-card); flex-wrap: wrap; }
                .nb-findbar input { background: var(--bg-secondary); border: 1px solid var(--border-color); border-radius: 6px; color: var(--text-primary); font-size: 0.75rem; padding: 0.3rem 0.45rem; min-width: 120px; }
                .nb-findbar button { background: var(--bg-secondary); border: 1px solid var(--border-color); color: var(--text-secondary); border-radius: 6px; font-size: 0.7rem; padding: 0.3rem 0.5rem; cursor: pointer; }
                .nb-findbar span { font-size: 0.7rem; color: var(--text-secondary); }
                .nb-editor-wrap { flex: 1; min-height: 0; overflow-y: auto; }
                .nb-editor { max-width: 820px; margin: 0 auto; padding: 1.5rem 1.25rem 4rem; width: 100%; }
                .nb-prose { min-height: 55vh; color: var(--text-primary); font-size: 0.95rem; line-height: 1.75; }
                .nb-prose p.is-editor-empty:first-child::before { content: attr(data-placeholder); float: left; color: var(--text-secondary); opacity: 0.6; pointer-events: none; height: 0; }
                .nb-prose h1 { font-size: 1.8rem; margin: 1.2rem 0 0.6rem; line-height: 1.25; }
                .nb-prose h2 { font-size: 1.4rem; margin: 1.1rem 0 0.5rem; line-height: 1.3; }
                .nb-prose h3 { font-size: 1.15rem; margin: 1rem 0 0.4rem; }
                .nb-prose p { margin: 0 0 0.7rem; }
                .nb-prose ul, .nb-prose ol { padding-left: 1.4rem; margin: 0 0 0.7rem; }
                .nb-prose ul[data-type='taskList'] { list-style: none; padding-left: 0.2rem; }
                .nb-prose ul[data-type='taskList'] li { display: flex; gap: 0.45rem; align-items: flex-start; }
                .nb-prose ul[data-type='taskList'] li > label { margin-top: 0.2rem; }
                .nb-prose blockquote { margin: 0.8rem 0; padding-left: 0.8rem; border-left: 3px solid var(--accent-color); color: var(--text-secondary); }
                .nb-prose code { background: var(--bg-secondary); border: 1px solid var(--border-color); border-radius: 4px; padding: 0.1rem 0.3rem; font-size: 0.86em; }
                .nb-prose pre { background: var(--bg-secondary); border: 1px solid var(--border-color); border-radius: 10px; padding: 0.8rem 1rem; overflow-x: auto; margin: 0.8rem 0; }
                .nb-prose pre code { border: none; background: transparent; padding: 0; }
                .nb-callout { border: 1px solid var(--border-color); border-left: 4px solid var(--accent-color); border-radius: 10px; background: color-mix(in srgb, var(--accent-color) 8%, var(--bg-secondary)); padding: 0.7rem 0.9rem; margin: 0.8rem 0; }
                .nb-callout.tip { border-left-color: #22c55e; background: color-mix(in srgb, #22c55e 10%, var(--bg-secondary)); }
                .nb-callout.warning { border-left-color: #f59e0b; background: color-mix(in srgb, #f59e0b 10%, var(--bg-secondary)); }
                .nb-callout.success { border-left-color: #10b981; background: color-mix(in srgb, #10b981 10%, var(--bg-secondary)); }
                .nb-callout.danger { border-left-color: var(--danger-color); background: color-mix(in srgb, var(--danger-color) 10%, var(--bg-secondary)); }
                .nb-callout.selected { outline: 2px solid var(--accent-color); outline-offset: 1px; }
                .nb-callout-head { display: flex; align-items: center; gap: 0.4rem; font-size: 0.78rem; font-weight: 700; color: var(--text-primary); margin-bottom: 0.3rem; }
                .nb-callout-body > *:last-child { margin-bottom: 0; }
                .nb-callout-types { margin-left: auto; display: none; gap: 0.2rem; }
                .nb-callout:hover .nb-callout-types, .nb-callout.selected .nb-callout-types { display: inline-flex; }
                .nb-callout-types button { background: var(--bg-card); border: 1px solid var(--border-color); color: var(--text-secondary); border-radius: 999px; font-size: 0.62rem; font-weight: 700; padding: 0.12rem 0.45rem; cursor: pointer; }
                .nb-callout-types button.active { color: var(--accent-color); border-color: var(--accent-color); }
                .tok-keyword { color: #c792ea; }
                .tok-string { color: #a5d6a7; }
                .tok-comment { color: #7d8aa0; font-style: italic; }
                .tok-number { color: #ffb86c; }
                .tok-type { color: #82aaff; }
                .nb-math-block, .nb-mermaid-block { position: relative; background: var(--bg-secondary); border: 1px solid var(--border-color); border-radius: 10px; padding: 0.9rem 1rem; margin: 0.8rem 0; overflow-x: auto; }
                .nb-math-block.selected, .nb-mermaid-block.selected { outline: 2px solid var(--accent-color); outline-offset: 1px; }
                .nb-math-rendered { text-align: center; color: var(--text-primary); overflow-x: auto; }
                .nb-math-fallback, .nb-mermaid-fallback { margin: 0; white-space: pre-wrap; }
                .nb-mermaid-rendered { background: #ffffff; border-radius: 8px; padding: 0.6rem; text-align: center; overflow-x: auto; }
                .nb-mermaid-rendered svg { max-width: 100%; height: auto; }
                .nb-mermaid-error { color: var(--text-primary); font-size: 0.85rem; }
                .nb-mermaid-error span { display: block; color: var(--text-secondary); margin: 0.25rem 0; word-break: break-word; }
                .nb-mermaid-error pre { margin: 0.5rem 0 0; white-space: pre-wrap; }
                .nb-rich-block-edit { position: absolute; top: 0.45rem; right: 0.45rem; display: inline-flex; align-items: center; gap: 0.3rem; background: var(--bg-card); color: var(--text-secondary); border: 1px solid var(--border-color); border-radius: 999px; padding: 0.22rem 0.55rem; font-size: 0.72rem; cursor: pointer; opacity: 0; transition: opacity 0.15s ease; }
                .nb-math-block:hover .nb-rich-block-edit, .nb-mermaid-block:hover .nb-rich-block-edit, .nb-math-block.selected .nb-rich-block-edit, .nb-mermaid-block.selected .nb-rich-block-edit { opacity: 1; }
                .nb-rich-block-editor { display: grid; gap: 0.35rem; }
                .nb-rich-block-textarea { width: 100%; box-sizing: border-box; background: var(--bg-card); color: var(--text-primary); border: 1px solid var(--border-color); border-radius: 8px; padding: 0.55rem 0.7rem; font-size: 0.86rem; resize: vertical; }
                .nb-rich-block-textarea.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
                .nb-rich-block-hint { font-size: 0.7rem; color: var(--text-secondary); }
                .nb-inline-math { cursor: pointer; }
                .nb-inline-math-fallback.error { color: var(--accent-color); border-bottom: 1px dashed var(--accent-color); }
                .nb-math-fallback.error { color: var(--accent-color); }
                .nb-inline-math.editing input { background: var(--bg-card); color: var(--text-primary); border: 1px solid var(--accent-color); border-radius: 6px; padding: 0.1rem 0.4rem; font-size: 0.9em; min-width: 9rem; }
                .nb-prose img { max-width: 100%; border-radius: 10px; margin: 0.6rem 0; display: block; }
                .nb-prose a { color: var(--accent-color); }
                .nb-prose hr { border: none; border-top: 1px solid var(--border-color); margin: 1.2rem 0; }
                .nb-prose table { border-collapse: collapse; width: 100%; margin: 0.8rem 0; table-layout: fixed; }
                .nb-prose th, .nb-prose td { border: 1px solid var(--border-color); padding: 0.4rem 0.55rem; vertical-align: top; }
                .nb-prose th { background: var(--bg-secondary); font-weight: 600; }
                .nb-prose mark { background: color-mix(in srgb, var(--accent-color) 30%, transparent); color: inherit; padding: 0 0.15rem; border-radius: 3px; }
                .nb-wikilink { color: var(--accent-color); text-decoration: underline; text-decoration-style: dotted; cursor: pointer; }
                .nb-wikilink-missing { color: var(--danger-color); text-decoration-style: dashed; }
                .nb-source { width: 100%; min-height: 65vh; resize: none; border: 1px solid var(--border-color); border-radius: 10px; background: var(--bg-secondary); color: var(--text-primary); padding: 1rem; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.85rem; line-height: 1.7; }
                .nb-statusbar { display: flex; align-items: center; gap: 0.9rem; padding: 0.35rem 0.75rem; border-top: 1px solid var(--border-color); background: var(--bg-secondary); font-size: 0.68rem; color: var(--text-secondary); overflow-x: auto; white-space: nowrap; }
                .nb-status-btn { background: transparent; border: none; color: inherit; font-size: inherit; cursor: pointer; padding: 0; }
                .nb-status-btn:disabled { opacity: 0.45; cursor: default; }
                .nb-status-folder { margin-left: auto; }
                .nb-info { width: 290px; flex-shrink: 0; border-left: 1px solid var(--border-color); background: var(--bg-secondary); overflow-y: auto; padding: 0.75rem; }
                .nb-info-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 0.5rem; }
                .nb-info-head h3 { margin: 0; font-size: 0.82rem; }
                .nb-field { display: flex; flex-direction: column; gap: 0.3rem; margin-bottom: 0.8rem; font-size: 0.7rem; color: var(--text-secondary); }
                .nb-field input, .nb-field select { background: var(--bg-card); border: 1px solid var(--border-color); border-radius: 7px; padding: 0.35rem 0.45rem; color: var(--text-primary); font-size: 0.76rem; }
                .nb-field-row { display: flex; gap: 0.35rem; margin-bottom: 0.8rem; }
                .nb-field-row .nb-secondary-btn { flex: 1; }
                .nb-tag-edit { display: flex; flex-wrap: wrap; gap: 0.3rem; align-items: center; }
                .nb-tag-edit input { flex: 1; min-width: 90px; background: var(--bg-card); border: 1px solid var(--border-color); border-radius: 6px; padding: 0.28rem 0.4rem; color: var(--text-primary); font-size: 0.72rem; }
                .nb-tag-pill { display: inline-flex; align-items: center; gap: 0.2rem; background: color-mix(in srgb, var(--accent-color) 14%, transparent); color: var(--accent-color); border: 1px solid color-mix(in srgb, var(--accent-color) 35%, transparent); border-radius: 999px; padding: 0.15rem 0.4rem; font-size: 0.68rem; cursor: pointer; }
                .nb-info-stats { display: flex; gap: 0.5rem; flex-wrap: wrap; font-size: 0.68rem; color: var(--text-secondary); border-top: 1px solid var(--border-color); border-bottom: 1px solid var(--border-color); padding: 0.5rem 0; margin-bottom: 0.8rem; }
                .nb-backlinks h4 { font-size: 0.74rem; font-weight: 600; margin: 0.9rem 0 0.4rem; color: var(--text-secondary); }
                .nb-backlink { display: flex; flex-direction: column; gap: 0.2rem; width: 100%; text-align: left; background: var(--bg-card); border: 1px solid var(--border-color); border-radius: 7px; padding: 0.45rem 0.5rem; margin-bottom: 0.35rem; cursor: pointer; }
                .nb-backlink strong { font-size: 0.76rem; color: var(--text-primary); }
                .nb-backlink span { font-size: 0.68rem; color: var(--text-secondary); line-height: 1.4; }
                .nb-backlink.broken strong { color: var(--danger-color); }
                .nb-outline-item { display: block; width: 100%; text-align: left; border: none; background: transparent; color: var(--text-secondary); font-size: 0.72rem; padding: 0.2rem 0.35rem; border-radius: 5px; cursor: pointer; }
                .nb-outline-item:hover { background: var(--bg-card); color: var(--text-primary); }
                .nb-empty-state, .nb-locked { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; gap: 0.6rem; padding: 2rem; color: var(--text-secondary); }
                .nb-empty-state h2, .nb-locked h2 { margin: 0; font-size: 1.1rem; color: var(--text-primary); }
                .nb-empty-state p, .nb-locked p { margin: 0; font-size: 0.84rem; max-width: 340px; line-height: 1.5; }
                .nb-empty-actions { display: flex; gap: 0.5rem; margin-top: 0.4rem; }
                .nb-empty-actions .nb-primary-btn, .nb-empty-actions .nb-secondary-btn { flex: 0 0 auto; }
                .nb-locked form { display: flex; flex-direction: column; gap: 0.5rem; width: min(320px, 90%); margin-top: 0.4rem; }
                .nb-locked input { background: var(--bg-card); border: 1px solid var(--border-color); border-radius: 8px; padding: 0.55rem 0.65rem; color: var(--text-primary); font-size: 0.85rem; }
                .nb-error { color: var(--danger-color); font-size: 0.72rem; }
                .nb-popover { position: absolute; right: 0; top: 36px; background: var(--bg-card); border: 1px solid var(--border-color); border-radius: 10px; box-shadow: 0 12px 30px rgba(0,0,0,0.25); padding: 0.35rem; z-index: 20; min-width: 160px; display: flex; flex-direction: column; }
                .nb-popover button { text-align: left; background: transparent; border: none; color: var(--text-primary); font-size: 0.78rem; padding: 0.45rem 0.55rem; border-radius: 6px; cursor: pointer; }
                .nb-popover button:hover { background: var(--bg-secondary); }
                .nb-menu-wrap { position: relative; }
                .nb-slash-menu, .nb-wikilink-menu { width: 280px; background: var(--bg-card); border: 1px solid var(--border-color); border-radius: 12px; box-shadow: 0 18px 44px rgba(0,0,0,0.35); padding: 0.4rem; display: flex; flex-direction: column; gap: 0.3rem; }
                .nb-slash-menu input, .nb-wikilink-menu input { background: var(--bg-secondary); border: 1px solid var(--border-color); border-radius: 8px; padding: 0.45rem 0.55rem; color: var(--text-primary); font-size: 0.78rem; }
                .nb-slash-list, .nb-wikilink-list { display: flex; flex-direction: column; gap: 1px; max-height: 260px; overflow-y: auto; }
                .nb-slash-list button, .nb-wikilink-list button { display: flex; align-items: center; gap: 0.5rem; text-align: left; background: transparent; border: none; color: var(--text-secondary); padding: 0.4rem 0.5rem; border-radius: 7px; cursor: pointer; }
                .nb-slash-list button.active, .nb-slash-list button:hover, .nb-wikilink-list button:hover { background: var(--bg-secondary); color: var(--text-primary); }
                .nb-slash-list button span { display: flex; flex-direction: column; }
                .nb-slash-list strong { font-size: 0.78rem; color: var(--text-primary); }
                .nb-slash-list small { font-size: 0.66rem; color: var(--text-secondary); }
                .nb-wikilink-list button span { flex: 1; font-size: 0.78rem; color: var(--text-primary); }
                .nb-wikilink-list button em { font-style: normal; font-size: 0.64rem; color: var(--text-secondary); }
                .nb-wikilink-list button.create { color: var(--accent-color); }
                .nb-slash-empty { font-size: 0.72rem; color: var(--text-secondary); padding: 0.4rem; }
                .nb-graph-overlay, .nb-modal { position: fixed; inset: 0; z-index: 3100; background: rgba(0,0,0,0.55); display: flex; align-items: center; justify-content: center; padding: 1rem; }
                .nb-graph-panel { width: min(980px, 96vw); height: min(760px, 92vh); background: var(--bg-primary); border: 1px solid var(--border-color); border-radius: 14px; display: flex; flex-direction: column; overflow: hidden; }
                .nb-graph-panel header { display: flex; align-items: center; justify-content: space-between; gap: 0.6rem; padding: 0.6rem 0.8rem; border-bottom: 1px solid var(--border-color); background: var(--bg-secondary); flex-wrap: wrap; }
                .nb-graph-title { display: flex; align-items: center; gap: 0.45rem; font-size: 0.82rem; }
                .nb-graph-title span { font-size: 0.68rem; color: var(--text-secondary); }
                .nb-graph-controls { display: flex; align-items: center; gap: 0.3rem; flex-wrap: wrap; }
                .nb-graph-controls button { background: var(--bg-card); border: 1px solid var(--border-color); color: var(--text-secondary); border-radius: 6px; font-size: 0.7rem; padding: 0.25rem 0.5rem; cursor: pointer; }
                .nb-graph-controls button.active { color: var(--accent-color); border-color: var(--accent-color); }
                .nb-graph-controls input[type='search'] { background: var(--bg-card); border: 1px solid var(--border-color); border-radius: 6px; color: var(--text-primary); font-size: 0.72rem; padding: 0.25rem 0.45rem; width: 130px; }
                .nb-graph-toggle { display: flex; align-items: center; gap: 0.3rem; font-size: 0.7rem; color: var(--text-secondary); }
                .nb-graph-canvas { flex: 1; overflow: hidden; cursor: grab; touch-action: none; position: relative; }
                .nb-graph-canvas:active { cursor: grabbing; }
                .nb-graph-canvas svg { width: 100%; height: 100%; }
                .nb-graph-edge { stroke: var(--border-color); stroke-width: 1.2; opacity: 0.8; }
                .nb-graph-node circle { fill: color-mix(in srgb, var(--accent-color) 55%, var(--bg-card)); stroke: var(--accent-color); stroke-width: 1.5; cursor: pointer; }
                .nb-graph-node text { fill: var(--text-secondary); font-size: 10px; text-anchor: middle; pointer-events: none; }
                .nb-graph-node.focus circle { fill: var(--accent-color); stroke: var(--text-primary); stroke-width: 2; }
                .nb-graph-node.focus text { fill: var(--text-primary); font-weight: 700; }
                .nb-graph-node.dimmed { opacity: 0.25; }
                .nb-graph-panel footer { display: flex; justify-content: space-between; gap: 0.5rem; padding: 0.45rem 0.8rem; border-top: 1px solid var(--border-color); font-size: 0.68rem; color: var(--text-secondary); background: var(--bg-secondary); }
                .nb-graph-empty { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: var(--text-secondary); font-size: 0.85rem; }
                .nb-modal-card { background: var(--bg-primary); border: 1px solid var(--border-color); border-radius: 14px; width: min(620px, 94vw); max-height: 86vh; overflow-y: auto; padding: 1rem 1.1rem; }
                .nb-modal-card header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 0.6rem; }
                .nb-modal-card h3 { margin: 0; font-size: 1rem; }
                .nb-template-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 0.5rem; }
                .nb-format-toggle { display: flex; gap: 0.35rem; margin-bottom: 0.4rem; }
                .nb-format-btn { display: inline-flex; align-items: center; gap: 0.4rem; flex: 1; justify-content: center; background: var(--bg-secondary); border: 1px solid var(--border-color); color: var(--text-secondary); border-radius: 9px; padding: 0.5rem 0.6rem; font-size: 0.78rem; font-weight: 600; cursor: pointer; }
                .nb-format-btn.active { background: color-mix(in srgb, var(--accent-color) 16%, var(--bg-card)); border-color: var(--accent-color); color: var(--accent-color); }
                .nb-format-hint { margin: 0 0 0.7rem; font-size: 0.72rem; color: var(--text-secondary); }
                .nb-version-list { display: flex; flex-direction: column; gap: 0.45rem; max-height: 55vh; overflow-y: auto; }
                .nb-version-row { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; background: var(--bg-secondary); border: 1px solid var(--border-color); border-radius: 10px; padding: 0.55rem 0.7rem; }
                .nb-version-main { flex: 1; min-width: 160px; display: flex; flex-direction: column; gap: 0.1rem; text-align: left; background: transparent; border: none; color: var(--text-primary); cursor: pointer; }
                .nb-version-main span { font-size: 0.7rem; color: var(--text-secondary); }
                .nb-version-preview { flex-basis: 100%; font-size: 0.75rem; color: var(--text-secondary); background: var(--bg-card); border: 1px solid var(--border-color); border-radius: 8px; padding: 0.55rem 0.7rem; white-space: pre-wrap; }
                .nb-doc-icon { color: var(--accent-color); flex-shrink: 0; }
                .nb-pin-icon { color: var(--accent-color); flex-shrink: 0; }
                .nb-template-grid button { display: flex; flex-direction: column; align-items: flex-start; gap: 0.3rem; text-align: left; background: var(--bg-secondary); border: 1px solid var(--border-color); border-radius: 10px; padding: 0.7rem; color: var(--text-secondary); cursor: pointer; }
                .nb-template-grid button:hover { border-color: var(--accent-color); color: var(--text-primary); }
                .nb-template-grid strong { font-size: 0.8rem; color: var(--text-primary); }
                .nb-template-grid span { font-size: 0.7rem; line-height: 1.4; }
                .nb-lock-form { display: flex; flex-direction: column; gap: 0.55rem; width: min(380px, 94vw); }
                .nb-lock-form p { margin: 0; font-size: 0.76rem; color: var(--text-secondary); line-height: 1.5; }
                .nb-lock-form input { background: var(--bg-secondary); border: 1px solid var(--border-color); border-radius: 8px; padding: 0.5rem 0.6rem; color: var(--text-primary); font-size: 0.82rem; }
                .nb-check { display: flex; align-items: center; gap: 0.45rem; font-size: 0.75rem; color: var(--text-secondary); }
                .nb-notice { position: fixed; bottom: 1.2rem; left: 50%; transform: translateX(-50%); z-index: 3300; background: var(--bg-card); border: 1px solid var(--border-color); border-radius: 999px; padding: 0.55rem 0.9rem; font-size: 0.78rem; color: var(--text-primary); box-shadow: 0 10px 30px rgba(0,0,0,0.3); }
                .nb-scrim { display: none; }
                @media (max-width: 1099px) {
                    .nb-info { position: fixed; right: 0; top: 0; bottom: 0; z-index: 3050; box-shadow: -12px 0 30px rgba(0,0,0,0.3); }
                    .nb-info-scrim { display: block; position: fixed; inset: 0; z-index: 3040; background: rgba(0,0,0,0.35); border: none; }
                }
                @media (max-width: 900px) {
                    .nb-shell { padding-top: var(--safe-top); }
                    .nb-rail { display: none; }
                    .nb-sidebar { position: fixed; left: var(--safe-left); top: var(--safe-top); right: auto; bottom: var(--safe-bottom); height: auto; z-index: 3060; transform: translateX(-102%); transition: transform 0.2s ease; width: min(320px, 86vw); box-shadow: 12px 0 30px rgba(0,0,0,0.3); }
                    .nb-sidebar.open { transform: translateX(0); }
                    .nb-body.sidebar-hidden .nb-sidebar { display: flex; }
                    .nb-sidebar-close { display: inline-flex; }
                    .nb-scrim { display: block; position: fixed; inset: 0; z-index: 3050; background: rgba(0,0,0,0.35); border: none; }
                    .nb-save-state { display: none; }
                    .nb-editor { padding: 1rem 0.85rem 3rem; }
                    .nb-topbar { gap: 0.25rem; padding: 0.4rem 0.5rem; margin-bottom: 0 !important; text-align: left; }
                    .nb-topbar-actions { gap: 0; }
                    .nb-title-input { font-size: 0.92rem; }
                    .nb-toolbar { padding: 0.35rem 0.45rem; }
                    .nb-statusbar { gap: 0.6rem; padding: 0.3rem 0.5rem; }
                    main.nb-main { width: auto !important; max-width: none !important; gap: 0 !important; }
                    .nb-sidebar-scroll { padding-bottom: calc(6rem + var(--safe-bottom)); }
                    .nb-editor-wrap { touch-action: pan-y; }
                }
                @media (max-width: 560px) {
                    .nb-topbar { flex-wrap: wrap; row-gap: 0.25rem; }
                    .nb-title-input { flex: 1 1 55%; }
                    .nb-topbar-actions { width: 100%; overflow-x: auto; scrollbar-width: none; justify-content: flex-start; }
                    .nb-topbar-actions::-webkit-scrollbar { display: none; }
                    .nb-statusbar span:nth-child(2), .nb-statusbar span:nth-child(4) { display: none; }
                }
            `}</style>
            {pdfViewerFile && (
                <Suspense fallback={null}>
                    <PdfViewerLazy
                        file={pdfViewerFile.file}
                        name={pdfViewerFile.name}
                        onClose={closePdfViewer}
                    />
                </Suspense>
            )}
            {wordTargetId && (
                <Suspense fallback={null}>
                    <WordWorkspaceLazy
                        initialId={wordTargetId}
                        onClose={async () => {
                            setWordTargetId(null);
                            try {
                                const local = await loadLocalNotes();
                                notesRef.current = local;
                                setNotes(local);
                                const active = local.find((note) => String(note.id) === String(activeIdRef.current));
                                if (!active || parseNoteContent(active.content).meta.kind === 'document') {
                                    const firstNote = local.find(
                                        (note) =>
                                            parseNoteContent(note.content).meta.kind !== 'document' &&
                                            !parseNoteContent(note.content).meta.trashed
                                    );
                                    setActiveId(firstNote?.id || null);
                                }
                            } catch {
                                // keep current list
                            }
                        }}
                    />
                </Suspense>
            )}
        </div>
    );
};

export default NotesWorkspace;
