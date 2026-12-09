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
import { useState } from 'react';
import { buildFolderTree, getNoteExcerpt, getNoteMeta, getNoteTitle, getSearchSnippet } from '../../utils/noteMeta.js';
import { getTagColor, loadTagColors } from '../../utils/tagColors.js';

const VIEWS = [
    { id: 'all', label: 'All notes', icon: FileText },
    { id: 'favorites', label: 'Favorites', icon: Star },
    { id: 'pinned', label: 'Pinned', icon: Pin },
    { id: 'recent', label: 'Recent (7 days)', icon: Clock },
    { id: 'trash', label: 'Trash', icon: Trash2 }
];

const formatDate = (value) => {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const today = new Date();
    const sameDay = date.toDateString() === today.toDateString();
    if (sameDay) return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
};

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
    onAddFolderToNote,
    onTag,
    onOpen,
    onCreate,
    onRestore,
    onDeleteForever,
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
    const [dragOverFolder, setDragOverFolder] = useState(null);

    const commitTagRename = (oldName) => {
        const next = renameTagValue.trim().replace(/^#/, '');
        setRenamingTag(null);
        if (next && next !== oldName) onRenameTag?.(oldName, next);
    };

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

    const folderTree = buildFolderTree(folders);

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
                        className={`nb-tree-item${folder === node.path ? ' active' : ''}${dragOverFolder === node.path ? ' drop-target' : ''}`}
                        onClick={() => onFolder(node.path)}
                        title={node.path}
                        onDragOver={(event) => {
                            event.preventDefault();
                            setDragOverFolder(node.path);
                        }}
                        onDragLeave={() => setDragOverFolder(null)}
                        onDrop={(event) => {
                            event.preventDefault();
                            setDragOverFolder(null);
                            const noteId = event.dataTransfer.getData('text/snowball-note-id');
                            if (noteId) onAddFolderToNote?.(noteId, node.path);
                        }}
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
                            <em>
                                {
                                    notes.filter((note) => {
                                        const meta = getNoteMeta(note);
                                        if (id === 'trash') return meta.trashed;
                                        if (meta.trashed) return false;
                                        if (id === 'favorites') return meta.favorite;
                                        if (id === 'pinned') return meta.pinned;
                                        if (id === 'recent')
                                            return Date.now() - (note.updatedAt || 0) <= 7 * 24 * 3600 * 1000;
                                        return true;
                                    }).length
                                }
                            </em>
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

                    {filtered.length === 0 ? (
                        <p className="nb-side-empty">
                            {search ? 'No notes match this search.' : 'Nothing here yet. Create a note to start.'}
                        </p>
                    ) : (
                        <div className="nb-note-list">
                            {filtered.map((note) => {
                                const meta = getNoteMeta(note);
                                return (
                                    <div
                                        key={note.id}
                                        className={`nb-note-item${String(note.id) === String(activeId) ? ' active' : ''}`}
                                    >
                                        <button
                                            type="button"
                                            className="nb-note-open"
                                            onClick={() => onOpen(note.id)}
                                            draggable
                                            onDragStart={(event) => {
                                                event.dataTransfer.setData('text/snowball-note-id', String(note.id));
                                                event.dataTransfer.effectAllowed = 'copy';
                                            }}
                                            title="Drag onto a folder to add it"
                                        >
                                            <span className="nb-note-title">
                                                {meta.kind === 'document' && (
                                                    <FileText size={12} className="nb-doc-icon" />
                                                )}
                                                {meta.pinned && <Pin size={12} className="nb-pin-icon" />}
                                                {meta.favorite && <Star size={12} className="nb-star" />}
                                                {getNoteTitle(note)}
                                            </span>
                                            <span className="nb-note-excerpt">
                                                {search
                                                    ? getSearchSnippet(note, search, 110)
                                                    : getNoteExcerpt(note, 90) || 'Empty note'}
                                            </span>
                                            <span className="nb-note-meta">
                                                <em title={(meta.folders || [meta.folder]).join(', ')}>
                                                    {(meta.folders || [meta.folder]).join(' · ')}
                                                </em>
                                                <time>{formatDate(note.updatedAt)}</time>
                                            </span>
                                        </button>
                                        {view === 'trash' ? (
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
                                        ) : null}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </section>
            </div>
        </aside>
    );
};

export default NotesSidebar;
