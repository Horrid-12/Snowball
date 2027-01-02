import {
    ChevronDown,
    ChevronRight,
    Clock,
    FilePlus2,
    FileText,
    FolderClosed,
    Pencil,
    Pin,
    Plus,
    Search,
    Star,
    Tag as TagIcon,
    Trash2,
    X
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildFolderTree, getNoteMeta, getNoteTitle } from '../../utils/noteMeta.js';
import { registerBackHandler } from '../../utils/backNavigation.js';
import { getNotesSidebarBackAction } from './notesBackAction.js';
import { getTagColor, loadTagColors } from '../../utils/tagColors.js';
import { getVirtualRows } from '../../utils/virtualRows.js';

const VIEWS = [
    { id: 'all', label: 'All notes', icon: FileText },
    { id: 'favorites', label: 'Favorites', icon: Star },
    { id: 'pinned', label: 'Pinned', icon: Pin },
    { id: 'recent', label: 'Recent (7 days)', icon: Clock },
    { id: 'trash', label: 'Trash', icon: Trash2 }
];

const COLLAPSED_KEY = 'snowball_notes_collapsed_sections';

const loadCollapsed = () => {
    try {
        const parsed = JSON.parse(localStorage.getItem(COLLAPSED_KEY) || '[]');
        return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : [];
    } catch {
        return [];
    }
};

const NotesSidebar = ({
    notes,
    filtered,
    activeId,
    view,
    folder,
    tag,
    search,
    sort,
    folders,
    tags,
    onSearch,
    onSort,
    onView,
    onFolder,
    onRenameFolder,
    onRenameTag,
    onTag,
    onOpen,
    onCreate,
    onRestore,
    onDeleteForever,
    onEmptyTrash,
    mobileOpen,
    onCloseMobile
}) => {
    const [collapsed, setCollapsed] = useState(loadCollapsed);
    const [subjectColors] = useState(() => loadTagColors());
    const [renamingFolder, setRenamingFolder] = useState(null);
    const [renameValue, setRenameValue] = useState('');

    const commitFolderRename = (oldName) => {
        const next = renameValue.trim();
        setRenamingFolder(null);
        if (next && next !== oldName) onRenameFolder?.(oldName, next);
    };

    const [renamingTag, setRenamingTag] = useState(null);
    const [renameTagValue, setRenameTagValue] = useState('');
    const [visibleRange, setVisibleRange] = useState({ start: 0, end: 40 });
    const noteListRef = useRef(null);
    const backHandlerRef = useRef(null);
    const frameRef = useRef(null);
    const pendingFocusRef = useRef(null);

    const noteRows = useMemo(
        () => filtered.map((note) => ({ note, meta: getNoteMeta(note), title: getNoteTitle(note) })),
        [filtered]
    );
    const viewCounts = useMemo(() => {
        const counts = { all: 0, favorites: 0, pinned: 0, recent: 0, trash: 0 };
        const recentCutoff = Date.now() - 7 * 24 * 3600 * 1000;
        for (const note of notes) {
            const meta = getNoteMeta(note);
            if (meta.trashed) {
                counts.trash++;
                continue;
            }
            counts.all++;
            if (meta.favorite) counts.favorites++;
            if (meta.pinned) counts.pinned++;
            if ((note.updatedAt || 0) >= recentCutoff) counts.recent++;
        }
        return counts;
    }, [notes]);

    const virtualized = view !== 'trash' && noteRows.length > 40;
    const range = virtualized
        ? {
              start: Math.min(visibleRange.start, noteRows.length),
              end: Math.min(Math.max(visibleRange.start, visibleRange.end), noteRows.length),
              offsetTop: Math.min(visibleRange.start, noteRows.length) * 36,
              offsetBottom: Math.max(0, noteRows.length - Math.min(visibleRange.end, noteRows.length)) * 36
          }
        : { start: 0, end: noteRows.length, offsetTop: 0, offsetBottom: 0 };

    const updateVisibleRange = useCallback(() => {
        const list = noteListRef.current;
        if (!list || view === 'trash' || noteRows.length <= 40) return;
        const next = getVirtualRows({
            scrollOffset: list.scrollTop,
            viewportSize: list.clientHeight,
            itemCount: noteRows.length,
            itemSize: 36,
            overscan: 8
        });
        setVisibleRange((current) => (current.start === next.start && current.end === next.end ? current : next));
    }, [noteRows.length, view]);

    const queueRangeUpdate = useCallback(() => {
        if (frameRef.current !== null) return;
        frameRef.current = requestAnimationFrame(() => {
            frameRef.current = null;
            updateVisibleRange();
        });
    }, [updateVisibleRange]);

    useEffect(() => {
        const list = noteListRef.current;
        if (!list) return;
        let lastTouchY = null;

        const handleTouchStart = (event) => {
            lastTouchY = event.touches.length === 1 ? event.touches[0].clientY : null;
        };
        const handleTouchMove = (event) => {
            if (event.touches.length !== 1 || lastTouchY === null) return;
            const y = event.touches[0].clientY;
            const delta = lastTouchY - y;
            lastTouchY = y;
            if (Math.abs(delta) < 1 || list.scrollHeight <= list.clientHeight) return;

            event.preventDefault();
            list.scrollTop = Math.max(0, Math.min(list.scrollHeight - list.clientHeight, list.scrollTop + delta));
        };
        const resetTouch = () => {
            lastTouchY = null;
        };

        list.addEventListener('touchstart', handleTouchStart, { passive: true });
        list.addEventListener('touchmove', handleTouchMove, { passive: false });
        list.addEventListener('touchend', resetTouch, { passive: true });
        list.addEventListener('touchcancel', resetTouch, { passive: true });

        const handleWheel = (event) => {
            if (event.ctrlKey || event.metaKey || event.deltaY === 0) return;
            const maxScroll = list.scrollHeight - list.clientHeight;
            if (maxScroll <= 0) return;

            const lineHeight = Number.parseFloat(getComputedStyle(list).lineHeight) || 16;
            const multiplier = event.deltaMode === 1 ? lineHeight : event.deltaMode === 2 ? list.clientHeight : 1;
            const nextScrollTop = Math.max(0, Math.min(maxScroll, list.scrollTop + event.deltaY * multiplier));
            event.preventDefault();
            list.scrollTop = nextScrollTop;
        };

        list.addEventListener('wheel', handleWheel, { passive: false });
        return () => {
            list.removeEventListener('touchstart', handleTouchStart);
            list.removeEventListener('touchmove', handleTouchMove);
            list.removeEventListener('touchend', resetTouch);
            list.removeEventListener('touchcancel', resetTouch);
            list.removeEventListener('wheel', handleWheel);
        };
    }, [noteRows.length, view]);

    useEffect(() => {
        if (!virtualized) return;
        updateVisibleRange();
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(queueRangeUpdate);
        if (noteListRef.current) observer?.observe(noteListRef.current);
        return () => {
            observer?.disconnect();
            if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
        };
    }, [collapsed, queueRangeUpdate, updateVisibleRange, virtualized]);

    useEffect(() => {
        const index = pendingFocusRef.current;
        if (index === null) return;
        pendingFocusRef.current = null;
        document.getElementById(`nb-note-row-${index}`)?.focus();
    }, [visibleRange]);

    const handleNoteTab = (event, index) => {
        if (event.key !== 'Tab' || !virtualized) return;
        const nextIndex = index + (event.shiftKey ? -1 : 1);
        const crossesWindow = event.shiftKey ? nextIndex < range.start : nextIndex >= range.end;
        if (!crossesWindow || nextIndex < 0 || nextIndex >= noteRows.length) return;

        event.preventDefault();
        pendingFocusRef.current = nextIndex;
        setVisibleRange(
            getVirtualRows({
                scrollOffset: nextIndex * 36,
                viewportSize: noteListRef.current?.clientHeight || 360,
                itemCount: noteRows.length,
                itemSize: 36,
                overscan: 8
            })
        );
    };

    const commitTagRename = (oldName) => {
        const next = renameTagValue.trim().replace(/^#/, '');
        setRenamingTag(null);
        if (next && next !== oldName) onRenameTag?.(oldName, next);
    };

    backHandlerRef.current = () => {
        const action = getNotesSidebarBackAction({ renamingTag, renamingFolder });
        if (!action) return false;
        if (action === 'tag') setRenamingTag(null);
        else setRenamingFolder(null);
        return true;
    };

    useEffect(() => {
        return registerBackHandler(() => backHandlerRef.current?.() === true, 30);
    }, []);

    const toggleSection = (id) => {
        setCollapsed((prev) => {
            const next = prev.includes(id) ? prev.filter((entry) => entry !== id) : [...prev, id];
            try {
                localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next));
            } catch {
                // Storage unavailable; collapse just won't persist.
            }
            return next;
        });
    };

    const subjectColorFor = (name) => {
        if (!name) return null;
        const key = Object.keys(subjectColors).find((entry) => entry.toLowerCase() === String(name).toLowerCase());
        return key ? getTagColor(key, subjectColors) : null;
    };

    const sectionHead = (id, Icon, title, count) => (
        <h4>
            <button
                type="button"
                className="nb-side-toggle"
                onClick={() => toggleSection(id)}
                aria-expanded={!collapsed.includes(id)}
                title={collapsed.includes(id) ? `Expand ${title}` : `Minimize ${title}`}
            >
                {collapsed.includes(id) ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                <Icon size={14} />
                {title}
            </button>
            {typeof count === 'number' ? <em>{count}</em> : null}
        </h4>
    );

    const folderTree = useMemo(() => buildFolderTree(folders), [folders]);

    const renderFolderNodes = (nodes, depth = 0) =>
        nodes.flatMap((node) => {
            const sectionKey = `folder:${node.path}`;
            const hasChildren = node.children.length > 0;
            const isCollapsed = collapsed.includes(sectionKey);
            const dot = subjectColorFor(node.path);

            if (renamingFolder === node.path) {
                return [
                    <input
                        key={`rename-${node.path}`}
                        className="nb-folder-rename-input"
                        style={{ marginLeft: `${depth * 12}px` }}
                        value={renameValue}
                        onChange={(event) => setRenameValue(event.target.value)}
                        onFocus={(event) => event.currentTarget.select()}
                        onBlur={() => commitFolderRename(node.path)}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                                event.preventDefault();
                                commitFolderRename(node.path);
                            } else if (event.key === 'Escape') {
                                setRenamingFolder(null);
                            }
                        }}
                        // biome-ignore lint/a11y/noAutofocus: rename input mounted by the rename click
                        autoFocus
                        aria-label="Folder path"
                    />
                ];
            }

            const rows = [
                <div key={node.path} className="nb-tree-row" style={{ paddingLeft: `${depth * 12}px` }}>
                    {hasChildren ? (
                        <button
                            type="button"
                            className="nb-tree-toggle"
                            onClick={() => toggleSection(sectionKey)}
                            aria-expanded={!isCollapsed}
                            aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${node.path}`}
                        >
                            {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                        </button>
                    ) : (
                        <span className="nb-tree-toggle" aria-hidden="true" />
                    )}
                    <button
                        type="button"
                        className={`nb-tree-item${folder === node.path ? ' active' : ''}`}
                        onClick={() => onFolder(node.path)}
                        title={node.path}
                    >
                        <span className="nb-tree-label">
                            {dot && <span className="nb-subject-dot" style={{ background: dot }} aria-hidden="true" />}
                            {node.name}
                        </span>
                        <em>{node.count}</em>
                    </button>
                    <button
                        type="button"
                        className="nb-tree-rename"
                        onClick={() => {
                            setRenamingFolder(node.path);
                            setRenameValue(node.path);
                        }}
                        title="Rename folder (subfolders follow)"
                        aria-label={`Rename folder ${node.path}`}
                    >
                        <Pencil size={12} />
                    </button>
                </div>
            ];

            if (!isCollapsed) rows.push(...renderFolderNodes(node.children, depth + 1));
            return rows;
        });

    return (
        <aside className={`nb-sidebar${mobileOpen ? ' open' : ''}`} aria-label="Notes navigation">
            <div className="nb-sidebar-head">
                <div className="nb-sidebar-actions">
                    <button type="button" className="nb-primary-btn" onClick={() => onCreate()} title="New note">
                        <Plus size={16} />
                        New
                    </button>
                    <button
                        type="button"
                        className="nb-icon-btn nb-sidebar-close"
                        onClick={onCloseMobile}
                        aria-label="Close navigation"
                    >
                        <X size={16} />
                    </button>
                </div>

                <label className="nb-search">
                    <Search size={15} />
                    <input
                        id="nb-search-input"
                        type="search"
                        value={search}
                        onChange={(event) => onSearch(event.target.value)}
                        placeholder="Search notes, tags, links"
                        aria-label="Search notes"
                    />
                </label>
            </div>

            <div className="nb-sidebar-scroll">
                <div className="nb-view-list">
                    {VIEWS.map(({ id, label, icon: Icon }) => (
                        <button
                            key={id}
                            type="button"
                            className={`nb-view${view === id && !folder && !tag ? ' active' : ''}`}
                            onClick={() => onView(id)}
                        >
                            <Icon size={15} />
                            <span>{label}</span>
                            <em>{viewCounts[id]}</em>
                        </button>
                    ))}
                </div>

                <section className="nb-side-section">
                    {sectionHead('folders', FolderClosed, 'Folders')}
                    {!collapsed.includes('folders') && (
                        <div className="nb-chip-list">
                            <div className="nb-tree-row">
                                <span className="nb-tree-toggle" aria-hidden="true" />
                                <button
                                    type="button"
                                    className={`nb-tree-item${!folder && !tag ? ' active' : ''}`}
                                    onClick={() => onView('all')}
                                >
                                    <span>Inbox &amp; all</span>
                                </button>
                            </div>
                            {renderFolderNodes(folderTree)}
                        </div>
                    )}
                </section>

                <section className="nb-side-section">
                    {sectionHead('tags', TagIcon, 'Tags')}
                    {!collapsed.includes('tags') &&
                        (tags.length === 0 ? (
                            <p className="nb-side-empty">Type #tag inside a note to organise it.</p>
                        ) : (
                            <div className="nb-tag-cloud">
                                {tags.map((entry) => {
                                    if (renamingTag === entry.tag) {
                                        return (
                                            <input
                                                key={entry.tag}
                                                className="nb-folder-rename-input"
                                                value={renameTagValue}
                                                onChange={(event) => setRenameTagValue(event.target.value)}
                                                onFocus={(event) => event.currentTarget.select()}
                                                onBlur={() => commitTagRename(entry.tag)}
                                                onKeyDown={(event) => {
                                                    if (event.key === 'Enter') {
                                                        event.preventDefault();
                                                        commitTagRename(entry.tag);
                                                    } else if (event.key === 'Escape') {
                                                        setRenamingTag(null);
                                                    }
                                                }}
                                                // biome-ignore lint/a11y/noAutofocus: rename input mounted by the rename click
                                                autoFocus
                                                aria-label="Tag name"
                                            />
                                        );
                                    }
                                    return (
                                        <span key={entry.tag} className="nb-tree-row">
                                            <button
                                                type="button"
                                                className={`nb-tag${tag === entry.tag ? ' active' : ''}`}
                                                onClick={() => onTag(entry.tag)}
                                            >
                                                #{entry.tag}
                                                <em>{entry.count}</em>
                                            </button>
                                            <button
                                                type="button"
                                                className="nb-tree-rename"
                                                onClick={() => {
                                                    setRenamingTag(entry.tag);
                                                    setRenameTagValue(entry.tag);
                                                }}
                                                title="Rename tag"
                                                aria-label={`Rename tag ${entry.tag}`}
                                            >
                                                <Pencil size={11} />
                                            </button>
                                        </span>
                                    );
                                })}
                            </div>
                        ))}
                </section>

                <section className="nb-side-section nb-results">
                    <div className="nb-results-head">
                        <h4>
                            <FilePlus2 size={14} />
                            {view === 'trash' ? 'Deleted notes' : 'Notes'}
                            <em>{filtered.length}</em>
                        </h4>
                        <select value={sort} onChange={(event) => onSort(event.target.value)} aria-label="Sort notes">
                            <option value="updated">Updated</option>
                            <option value="created">Created</option>
                            <option value="title">Title</option>
                        </select>
                    </div>

                    {view === 'trash' && viewCounts.trash > 0 && (
                        <button
                            type="button"
                            className="nb-empty-trash"
                            onClick={() => onEmptyTrash?.()}
                            title="Permanently delete all notes in Trash"
                        >
                            <Trash2 size={12} />
                            Empty trash
                        </button>
                    )}

                    {filtered.length === 0 ? (
                        <p className="nb-side-empty">
                            {search
                                ? 'No notes match this search.'
                                : view === 'trash'
                                  ? 'Trash is empty.'
                                  : 'Nothing here yet. Create a note to start.'}
                        </p>
                    ) : (
                        <div
                            ref={noteListRef}
                            className={`nb-note-list${view === 'trash' ? ' trash' : ''}`}
                            onScroll={virtualized ? queueRangeUpdate : undefined}
                        >
                            {virtualized && (
                                <div
                                    className="nb-note-spacer"
                                    style={{ height: range.offsetTop }}
                                    aria-hidden="true"
                                />
                            )}
                            {noteRows.slice(range.start, range.end).map(({ note, meta, title }, rowOffset) => {
                                const rowIndex = range.start + rowOffset;
                                return (
                                    <div
                                        key={note.id}
                                        className={`nb-note-item${view !== 'trash' ? ' compact' : ''}${String(note.id) === String(activeId) ? ' active' : ''}`}
                                    >
                                        <button
                                            id={`nb-note-row-${rowIndex}`}
                                            type="button"
                                            className="nb-note-open"
                                            onClick={() => onOpen(note.id)}
                                            onKeyDown={(event) => handleNoteTab(event, rowIndex)}
                                            title={title}
                                        >
                                            <span className="nb-note-title">
                                                {meta.kind === 'document' && (
                                                    <FileText size={12} className="nb-doc-icon" />
                                                )}
                                                {meta.pinned && <Pin size={12} className="nb-pin-icon" />}
                                                {meta.favorite && <Star size={12} className="nb-star" />}
                                                {title}
                                            </span>
                                        </button>
                                        {view === 'trash' && (
                                            <div className="nb-note-actions">
                                                <button
                                                    type="button"
                                                    onClick={() => onRestore(note.id)}
                                                    title="Restore note"
                                                >
                                                    Restore
                                                </button>
                                                <button
                                                    type="button"
                                                    className="danger"
                                                    onClick={() => onDeleteForever(note.id)}
                                                    title="Delete permanently"
                                                >
                                                    Delete
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                            {virtualized && (
                                <div
                                    className="nb-note-spacer"
                                    style={{ height: range.offsetBottom }}
                                    aria-hidden="true"
                                />
                            )}
                        </div>
                    )}
                </section>
            </div>
        </aside>
    );
};

export default NotesSidebar;
