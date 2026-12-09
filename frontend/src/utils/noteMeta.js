import { stripHtmlTags } from './htmlUtils.js';

// Note metadata rides in an HTML comment at the top of the stored content.
// This keeps the existing `notes` table and API untouched (no migration), and
// older notes without the comment keep working with default metadata.
export const NOTE_META_PREFIX = '<!--snowball-meta:';
const NOTE_META_RE = /^<!--snowball-meta:([\s\S]*?)-->\s*/;
const LOCKED_PREFIX = '__SNOWBALL_LOCKED_NOTE_V1__';

export const DEFAULT_FOLDER = 'Inbox';
export const DEFAULT_NOTE_META = {
    kind: 'note',
    page: 'a4',
    orientation: 'portrait',
    margin: 'normal',
    archived: false,
    folder: DEFAULT_FOLDER,
    folders: [],
    tags: [],
    pinned: false,
    favorite: false,
    trashed: false,
    daily: null,
    createdAt: null
};

export const compareText = (a) =>
    String(a || '')
        .trim()
        .toLocaleLowerCase()
        .replace(/\s+/g, ' ');

const uniqueStrings = (values, { limit = 40, maxLength = 60 } = {}) => {
    const seen = new Set();
    const result = [];
    for (const value of Array.isArray(values) ? values : []) {
        const text = String(value || '').trim();
        if (!text || text.length > maxLength) continue;
        const key = text.toLocaleLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        result.push(text);
        if (result.length >= limit) break;
    }
    return result;
};

// Values live inside a JSON comment, so strip sequences that could close it.
const escapeForComment = (value) => String(value).replace(/-->/g, '--\u200b>');

export const sanitizeMeta = (meta = {}) => {
    const merged = { ...DEFAULT_NOTE_META, ...(meta && typeof meta === 'object' ? meta : {}) };
    // Multi-folder: `folders` is the source of truth when present. Legacy
    // payloads have no `folders` key (or an empty one from defaults), so those
    // derive from the single `folder`. `folder` mirrors folders[0] in the
    // output so older builds/search still see a sensible primary folder.
    // (Appending `folder` unconditionally would resurrect a renamed primary
    // folder as a second membership.)
    const hasFolders = Array.isArray(merged.folders) && merged.folders.length > 0;
    const folders = uniqueStrings(hasFolders ? merged.folders : [merged.folder], {
        limit: 20,
        maxLength: 120
    }).map(escapeForComment);
    const finalFolders = folders.length > 0 ? folders : [DEFAULT_FOLDER];
    return {
        kind: merged.kind === 'document' ? 'document' : 'note',
        page: ['a4', 'letter'].includes(merged.page) ? merged.page : 'a4',
        orientation: merged.orientation === 'landscape' ? 'landscape' : 'portrait',
        margin: ['narrow', 'normal', 'wide'].includes(merged.margin) ? merged.margin : 'normal',
        archived: Boolean(merged.archived),
        folder: finalFolders[0],
        folders: finalFolders,
        tags: uniqueStrings(merged.tags, { limit: 30, maxLength: 60 }).map(escapeForComment),
        pinned: Boolean(merged.pinned),
        favorite: Boolean(merged.favorite),
        trashed: Boolean(merged.trashed),
        daily: merged.daily ? escapeForComment(merged.daily).slice(0, 40) : null,
        createdAt: Number.isFinite(Number(merged.createdAt)) ? Number(merged.createdAt) : null
    };
};

/**
 * Split stored note content into metadata and body. Locked notes keep their
 * metadata outside the encrypted payload so titles/folders stay searchable.
 *
 * @param {string} content
 * @returns {{ meta: typeof DEFAULT_NOTE_META, body: string, locked: boolean, lockedPayload: string|null }}
 */
export const parseNoteContent = (content) => {
    const raw = typeof content === 'string' ? content : '';
    const match = raw.match(NOTE_META_RE);
    let meta = { ...DEFAULT_NOTE_META };
    let body = raw;

    if (match) {
        body = raw.slice(match[0].length);
        try {
            meta = sanitizeMeta(JSON.parse(match[1]));
        } catch {
            // Malformed metadata should never hide the note body.
            meta = { ...DEFAULT_NOTE_META };
        }
    }

    const lockIndex = body.indexOf(LOCKED_PREFIX);
    const locked = lockIndex !== -1;

    return {
        meta,
        body,
        locked,
        lockedPayload: locked ? body.slice(lockIndex) : null
    };
};

/**
 * Compose stored content from metadata plus body. When the note is locked the
 * caller passes the encrypted payload as `body` and `locked: true`.
 */
export const serializeNoteContent = (meta, body, { locked = false } = {}) => {
    const safeMeta = sanitizeMeta(meta);
    const payload = typeof body === 'string' ? body : '';
    const effectiveBody = locked && !payload.startsWith(LOCKED_PREFIX) ? `${LOCKED_PREFIX}${payload}` : payload;
    return `${NOTE_META_PREFIX}${JSON.stringify(safeMeta)}-->${effectiveBody}`;
};

export const getNoteTitle = (note) => String(note?.title || 'Untitled').trim() || 'Untitled';

const textOf = (value) => {
    const raw = typeof value === 'string' ? value : '';
    if (!raw) return '';
    if (/<[a-z!/][\s\S]*>/i.test(raw)) {
        return stripHtmlTags(raw.replace(/<\/(p|div|li|h[1-6]|blockquote|tr)>/gi, '\n$&'));
    }
    return raw;
};

const WIKILINK_RE = /\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]/g;
const TAG_RE = /(^|[\s(])#([\p{L}\p{N}_][\p{L}\p{N}_/-]{0,59})/gu;

/**
 * Extract `[[Target#Section|Alias]]` links from HTML or Markdown.
 * @returns {{ title: string, section: string|null, alias: string|null }[]}
 */
export const extractWikilinks = (content) => {
    const text = textOf(content);
    const links = [];
    WIKILINK_RE.lastIndex = 0;
    for (let match = WIKILINK_RE.exec(text); match; match = WIKILINK_RE.exec(text)) {
        const title = match[1].trim();
        if (!title) continue;
        links.push({
            title,
            section: match[2] ? match[2].trim() : null,
            alias: match[3] ? match[3].trim() : null
        });
    }
    return links;
};

/**
 * Extract hashtags from content. Code is not specially excluded, matching
 * Obsidian's behaviour where `#tag` only counts when preceded by whitespace.
 * @returns {string[]}
 */
export const extractTags = (content) => {
    const text = textOf(content);
    const tags = [];
    const seen = new Set();
    TAG_RE.lastIndex = 0;
    for (let match = TAG_RE.exec(text); match; match = TAG_RE.exec(text)) {
        const tag = match[2];
        // Pasted CSS/HTML makes hex colors (#0a0a0c, #ffffff) and bare numbers
        // (#272) look like hashtags; neither is a usable tag. Short all-letter
        // tokens (#abc, #cafe) stay valid tags; 6/8-char hex is always a color.
        const core = tag.replace(/\/+$/, '');
        if (/^\d+$/.test(core)) continue;
        if (
            /^[0-9a-fA-F]+$/.test(core) &&
            ([6, 8].includes(core.length) || ([3, 4].includes(core.length) && /\d/.test(core)))
        )
            continue;
        const key = tag.toLocaleLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        tags.push(tag);
    }
    return tags;
};

export const getNoteMeta = (note) => parseNoteContent(note?.content).meta;

/**
 * Rename a tag (and its nested children) in a tag list, deduping merges:
 * `old` → `next`, `old/sub` → `next/sub`.
 */
export const renameTagInList = (tags, oldName, newName) => {
    const oldKey = compareText(oldName);
    const renamed = (Array.isArray(tags) ? tags : []).map((tag) => {
        const key = compareText(tag);
        if (key === oldKey) return newName;
        if (key.startsWith(`${oldKey}/`)) return `${newName}${String(tag).trim().slice(String(oldName).trim().length)}`;
        return tag;
    });
    return uniqueStrings(renamed, { limit: 30, maxLength: 60 });
};

/**
 * Rewrite `#old` hashtags in body HTML/text to `#new`, including nested
 * `#old/sub` → `#new/sub`. Longer tags merely starting with `old` are kept.
 */
export const renameTagInBody = (body, oldName, newName) => {
    const escaped = String(oldName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return String(body || '').replace(new RegExp(`#${escaped}(?![\\w-])`, 'g'), `#${newName}`);
};

export const getAllNoteTags = (notes) => {
    const counts = new Map();
    (notes || []).forEach((note) => {
        const { meta, body, locked } = parseNoteContent(note?.content);
        const tags = locked ? meta.tags : [...new Set([...meta.tags, ...extractTags(body)])];
        tags.forEach((tag) => {
            const key = String(tag).toLocaleLowerCase();
            const entry = counts.get(key) || { tag: String(tag), count: 0 };
            entry.count += 1;
            counts.set(key, entry);
        });
    });
    return [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
};

export const getAllNoteFolders = (notes) => {
    const counts = new Map();
    (notes || []).forEach((note) => {
        const meta = parseNoteContent(note?.content).meta;
        if (meta.trashed) return;
        const folders = meta.folders?.length > 0 ? meta.folders : [meta.folder || DEFAULT_FOLDER];
        folders.forEach((folder) => {
            counts.set(folder, (counts.get(folder) || 0) + 1);
        });
    });
    return [...counts.entries()]
        .map(([folder, count]) => ({ folder, count }))
        .sort((a, b) => a.folder.localeCompare(b.folder));
};

/** True when `entry` is `target` itself or a subfolder of it (`Work/Projects`). */
export const isFolderWithin = (entry, target) => {
    const key = compareText(entry);
    const base = compareText(target);
    return Boolean(base) && (key === base || key.startsWith(`${base}/`));
};

/**
 * Turn flat `Work/Projects` folder paths into a nested tree. Parent folders that
 * only exist implicitly still get a node so they are clickable, with counts
 * rolled up from their descendants.
 */
export const buildFolderTree = (folders = []) => {
    const nodes = new Map();
    const roots = [];

    const ensure = (path) => {
        if (nodes.has(path)) return nodes.get(path);
        const segments = path.split('/');
        const node = { name: segments[segments.length - 1], path, count: 0, ownCount: 0, children: [] };
        nodes.set(path, node);
        if (segments.length === 1) {
            roots.push(node);
        } else {
            ensure(segments.slice(0, -1).join('/')).children.push(node);
        }
        return node;
    };

    (folders || []).forEach(({ folder, count } = {}) => {
        const path = String(folder || '').trim();
        const amount = Number(count) || 0;
        if (!path) return;
        ensure(path).ownCount += amount;
        let ancestor = path;
        while (ancestor) {
            ensure(ancestor).count += amount;
            const cut = ancestor.lastIndexOf('/');
            ancestor = cut === -1 ? '' : ancestor.slice(0, cut);
        }
    });

    const sortNodes = (list) => {
        list.sort((a, b) => a.name.localeCompare(b.name));
        list.forEach((node) => {
            sortNodes(node.children);
        });
    };
    sortNodes(roots);
    return roots;
};

export const getBacklinkSources = (notes, targetNote) => {
    if (!targetNote) return [];
    const targetKey = compareText(getNoteTitle(targetNote));
    const targetId = String(targetNote.id);

    const results = [];
    for (const note of notes || []) {
        if (String(note.id) === targetId) continue;
        const { meta } = parseNoteContent(note.content);
        if (meta.trashed) continue;
        const links = extractWikilinks(note.content);
        const match = links.find((link) => compareText(link.title) === targetKey);
        if (!match) continue;

        const text = textOf(parseNoteContent(note.content).body).replace(/\s+/g, ' ').trim();
        const needle = `[[${match.title}`;
        const index = text.toLocaleLowerCase().indexOf(needle.toLocaleLowerCase());
        const start = Math.max(0, index - 60);
        const context = index === -1 ? text.slice(0, 140) : text.slice(start, start + 180);

        results.push({
            id: String(note.id),
            title: getNoteTitle(note),
            folder: meta.folder,
            context: `${start > 0 ? '…' : ''}${context}${context.length >= 140 ? '…' : ''}`
        });
    }
    return results;
};

export const buildGraph = (notes, { focusId = null } = {}) => {
    const live = (notes || []).filter((note) => !parseNoteContent(note.content).meta.trashed);
    const byTitle = new Map();
    live.forEach((note) => {
        byTitle.set(compareText(getNoteTitle(note)), note);
    });

    const nodes = new Map();
    const edges = [];
    const edgeKeys = new Set();

    const ensureNode = (note) => {
        const id = String(note.id);
        if (!nodes.has(id)) {
            nodes.set(id, { id, title: getNoteTitle(note), degree: 0, missing: false });
        }
        return nodes.get(id);
    };

    live.forEach((note) => {
        ensureNode(note);
    });

    live.forEach((note) => {
        const source = ensureNode(note);
        extractWikilinks(parseNoteContent(note.content).body).forEach((link) => {
            const targetNote = byTitle.get(compareText(link.title));
            if (!targetNote) return;
            const target = ensureNode(targetNote);
            if (source.id === target.id) return;
            const key = [source.id, target.id].sort().join('::');
            if (edgeKeys.has(key)) return;
            edgeKeys.add(key);
            edges.push({ source: source.id, target: target.id });
            source.degree += 1;
            target.degree += 1;
        });
    });

    if (focusId) {
        const focus = String(focusId);
        const neighborIds = new Set([focus]);
        edges.forEach((edge) => {
            if (edge.source === focus) neighborIds.add(edge.target);
            if (edge.target === focus) neighborIds.add(edge.source);
        });
        return {
            nodes: [...nodes.values()].filter((node) => neighborIds.has(node.id)),
            edges: edges.filter((edge) => neighborIds.has(edge.source) && neighborIds.has(edge.target))
        };
    }

    return { nodes: [...nodes.values()], edges };
};

export const getLinkedTitles = (notes) => {
    const live = (notes || []).filter((note) => !parseNoteContent(note.content).meta.trashed);
    const byTitle = new Map(live.map((note) => [compareText(getNoteTitle(note)), note]));
    const broken = new Map();
    live.forEach((note) => {
        extractWikilinks(parseNoteContent(note.content).body).forEach((link) => {
            if (byTitle.has(compareText(link.title))) return;
            const key = compareText(link.title);
            const entry = broken.get(key) || { title: link.title, sources: [] };
            entry.sources.push(String(note.id));
            broken.set(key, entry);
        });
    });
    return [...broken.values()];
};

/**
 * Filter notes by sidebar view, search text, and optional folder/tag.
 * Search covers title, body text, tags, folder, and linked titles.
 */
export const filterNotes = (notes, { view = 'all', folder = null, tag = null, search = '' } = {}) => {
    const query = compareText(search);
    return (notes || []).filter((note) => {
        const { meta, body, locked } = parseNoteContent(note.content);
        if (view === 'trash') {
            if (!meta.trashed) return false;
        } else if (meta.trashed) {
            return false;
        }

        if (view === 'favorites' && !meta.favorite) return false;
        if (view === 'pinned' && !meta.pinned) return false;
        if (view === 'recent' && Date.now() - (note.updatedAt || 0) > 7 * 24 * 3600 * 1000) return false;
        if (view === 'folder' && folder) {
            const folders = meta.folders?.length > 0 ? meta.folders : [meta.folder || DEFAULT_FOLDER];
            const target = compareText(folder);
            // Selecting a parent folder in the tree also shows its subfolders.
            if (!folders.some((entry) => isFolderWithin(entry, target))) return false;
        }
        if (view === 'tag' && tag) {
            const tags = locked ? meta.tags : [...meta.tags, ...extractTags(body)];
            if (!tags.some((entry) => compareText(entry) === compareText(tag))) return false;
        }

        if (!query) return true;
        const haystack = [
            getNoteTitle(note),
            meta.folder,
            ...(meta.folders || []),
            ...meta.tags,
            locked ? '' : stripHtmlTags(body),
            locked ? '' : extractTags(body).join(' '),
            locked
                ? ''
                : extractWikilinks(body)
                      .map((link) => link.title)
                      .join(' ')
        ]
            .join(' ')
            .toLocaleLowerCase();
        return haystack.includes(query);
    });
};

export const sortNotes = (notes, sort = 'updated') => {
    const copy = [...(notes || [])];
    switch (sort) {
        case 'created':
            return copy.sort(
                (a, b) =>
                    (getNoteMeta(b).createdAt || b.updatedAt || 0) - (getNoteMeta(a).createdAt || a.updatedAt || 0)
            );
        case 'title':
            return copy.sort((a, b) => getNoteTitle(a).localeCompare(getNoteTitle(b)));
        default:
            return copy.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    }
};

export const getNoteExcerpt = (note, length = 120) => {
    const { body, locked } = parseNoteContent(note?.content);
    if (locked) return 'Locked note';
    const text = stripHtmlTags(body).replace(/\s+/g, ' ').trim();
    return text.length > length ? `${text.slice(0, length)}…` : text;
};

/**
 * Excerpt that starts at the search hit so the sidebar shows the matched text
 * instead of the first 90 characters of the note.
 */
export const getSearchSnippet = (note, query, length = 110) => {
    const needle = compareText(query);
    if (!needle) return getNoteExcerpt(note, length);
    if (compareText(getNoteTitle(note)).includes(needle)) return getNoteExcerpt(note, length);

    const { body, locked } = parseNoteContent(note?.content);
    if (locked) return 'Locked note';
    const text = stripHtmlTags(body).replace(/\s+/g, ' ').trim();
    const index = text.toLocaleLowerCase().indexOf(needle);
    if (index === -1) return getNoteExcerpt(note, length);

    const start = Math.max(0, index - Math.floor(length / 3));
    const end = Math.min(text.length, start + length);
    return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
};

export const NOTE_TEMPLATES = [
    {
        id: 'blank',
        label: 'Blank note',
        description: 'An empty note in the Inbox.',
        folder: 'Inbox',
        body: '<h1>Untitled</h1><p></p>'
    },
    {
        id: 'lecture',
        label: 'Lecture notes',
        description: 'Topic, key points, questions, and summary.',
        folder: 'Lectures',
        body: [
            '<h2>Lecture</h2>',
            '<p><strong>Subject:</strong> </p>',
            '<p><strong>Date:</strong> </p>',
            '<h3>Key points</h3><ul><li></li></ul>',
            '<h3>Questions</h3><ul><li></li></ul>',
            '<h3>Summary</h3><p></p>'
        ].join('')
    },
    {
        id: 'revision',
        label: 'Revision notes',
        description: 'Topics to review, weak spots, and practice.',
        folder: 'Revision',
        body: [
            '<h2>Revision</h2>',
            '<h3>Topics</h3><ul><li></li></ul>',
            '<h3>Weak spots</h3><ul><li></li></ul>',
            '<h3>Practice</h3><ul><li></li></ul>'
        ].join('')
    },
    {
        id: 'meeting',
        label: 'Meeting notes',
        description: 'Attendees, agenda, decisions, and actions.',
        folder: 'Meetings',
        body: [
            '<h2>Meeting</h2>',
            '<p><strong>Attendees:</strong> </p>',
            '<h3>Agenda</h3><ul><li></li></ul>',
            '<h3>Decisions</h3><ul><li></li></ul>',
            '<h3>Actions</h3><ul data-type="taskList"><li data-type="taskItem" data-checked="false">Action</li></ul>'
        ].join('')
    },
    {
        id: 'project',
        label: 'Project notes',
        description: 'Goal, scope, milestones, and links.',
        folder: 'Projects',
        body: [
            '<h2>Project</h2>',
            '<p><strong>Goal:</strong> </p>',
            '<h3>Scope</h3><p></p>',
            '<h3>Milestones</h3><ul><li></li></ul>',
            '<h3>Links</h3><ul><li></li></ul>'
        ].join('')
    },
    {
        id: 'research',
        label: 'Research',
        description: 'Question, sources, findings, and follow-ups.',
        folder: 'Research',
        body: [
            '<h2>Research</h2>',
            '<p><strong>Question:</strong> </p>',
            '<h3>Sources</h3><ul><li></li></ul>',
            '<h3>Findings</h3><p></p>',
            '<h3>Follow-ups</h3><ul><li></li></ul>'
        ].join('')
    }
];

export const getTemplate = (id) => NOTE_TEMPLATES.find((template) => template.id === id) || NOTE_TEMPLATES[0];
