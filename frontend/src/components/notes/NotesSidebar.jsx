import {
    CalendarDays,
    FilePlus2,
    FileText,
    FolderClosed,
    Network,
    Plus,
    Search,
    Star,
    Tag as TagIcon,
    Trash2,
    X
} from 'lucide-react';
import { getNoteExcerpt, getNoteMeta, getNoteTitle } from '../../utils/noteMeta.js';

const VIEWS = [
    { id: 'all', label: 'All notes', icon: FileText },
    { id: 'favorites', label: 'Favorites', icon: Star },
    { id: 'daily', label: 'Daily notes', icon: CalendarDays },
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
    onTag,
    onOpen,
    onCreate,
    onCreateDaily,
    onOpenGraph,
    onRestore,
    onDeleteForever,
    mobileOpen,
    onCloseMobile
}) => {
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
                        className="nb-icon-btn"
                        onClick={onCreateDaily}
                        title="Open today's daily note"
                        aria-label="Open today's daily note"
                    >
                        <CalendarDays size={16} />
                    </button>
                    <button
                        type="button"
                        className="nb-icon-btn"
                        onClick={onOpenGraph}
                        title="Knowledge graph"
                        aria-label="Open knowledge graph"
                    >
                        <Network size={16} />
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
                                        if (id === 'daily') return Boolean(meta.daily);
                                        return true;
                                    }).length
                                }
                            </em>
                        </button>
                    ))}
                </div>

                <section className="nb-side-section">
                    <h4>
                        <FolderClosed size={14} />
                        Folders
                    </h4>
                    <div className="nb-chip-list">
                        <button
                            type="button"
                            className={`nb-tree-item${!folder && !tag ? ' active' : ''}`}
                            onClick={() => onView('all')}
                        >
                            <span>Inbox &amp; all</span>
                        </button>
                        {folders.map((entry) => (
                            <button
                                key={entry.folder}
                                type="button"
                                className={`nb-tree-item${folder === entry.folder ? ' active' : ''}`}
                                onClick={() => onFolder(entry.folder)}
                            >
                                <span>{entry.folder}</span>
                                <em>{entry.count}</em>
                            </button>
                        ))}
                    </div>
                </section>

                <section className="nb-side-section">
                    <h4>
                        <TagIcon size={14} />
                        Tags
                    </h4>
                    {tags.length === 0 ? (
                        <p className="nb-side-empty">Type #tag inside a note to organise it.</p>
                    ) : (
                        <div className="nb-tag-cloud">
                            {tags.map((entry) => (
                                <button
                                    key={entry.tag}
                                    type="button"
                                    className={`nb-tag${tag === entry.tag ? ' active' : ''}`}
                                    onClick={() => onTag(entry.tag)}
                                >
                                    #{entry.tag}
                                    <em>{entry.count}</em>
                                </button>
                            ))}
                        </div>
                    )}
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
                                        <button type="button" className="nb-note-open" onClick={() => onOpen(note.id)}>
                                            <span className="nb-note-title">
                                                {meta.favorite && <Star size={12} className="nb-star" />}
                                                {getNoteTitle(note)}
                                            </span>
                                            <span className="nb-note-excerpt">
                                                {getNoteExcerpt(note, 90) || 'Empty note'}
                                            </span>
                                            <span className="nb-note-meta">
                                                <em>{meta.folder}</em>
                                                {meta.daily && <em>{meta.daily}</em>}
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
