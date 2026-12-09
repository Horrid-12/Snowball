import assert from 'node:assert/strict';
import test from 'node:test';

import {
    buildFolderTree,
    buildGraph,
    compareText,
    DEFAULT_NOTE_META,
    extractTags,
    extractWikilinks,
    filterNotes,
    getAllNoteFolders,
    getAllNoteTags,
    getBacklinkSources,
    getLinkedTitles,
    getNoteExcerpt,
    getSearchSnippet,
    isFolderWithin,
    NOTE_TEMPLATES,
    parseNoteContent,
    renameTagInBody,
    renameTagInList,
    serializeNoteContent,
    sortNotes
} from '../frontend/src/utils/noteMeta.js';
import { parseLockedNoteContent } from '../frontend/src/utils/noteSecurity.js';

const note = (id, content, title = id, updatedAt = 0) => ({ id, title, content, updatedAt });

test('legacy notes keep their body and get default metadata', () => {
    const { meta, body, locked } = parseNoteContent('<p>Hello</p>');
    assert.equal(body, '<p>Hello</p>');
    assert.equal(locked, false);
    assert.deepEqual(meta, DEFAULT_NOTE_META);
});

test('metadata round-trips without altering the body', () => {
    const content = serializeNoteContent(
        { folder: 'Lectures', tags: ['cs', 'week1'], favorite: true, createdAt: 123 },
        '<h1>Title</h1>'
    );
    const parsed = parseNoteContent(content);
    assert.equal(parsed.body, '<h1>Title</h1>');
    assert.equal(parsed.meta.folder, 'Lectures');
    assert.deepEqual(parsed.meta.tags, ['cs', 'week1']);
    assert.equal(parsed.meta.favorite, true);
    assert.equal(parsed.meta.createdAt, 123);
});

test('malformed metadata never hides the note body', () => {
    const parsed = parseNoteContent('<!--snowball-meta:{not json}--><p>Body</p>');
    assert.equal(parsed.body, '<p>Body</p>');
    assert.equal(parsed.meta.folder, DEFAULT_NOTE_META.folder);
});

test('metadata stays readable outside a locked payload', () => {
    const payload = '__SNOWBALL_LOCKED_NOTE_V1__{"version":1,"type":"password","salt":"a","cipherText":"b","iv":"c"}';
    const content = serializeNoteContent({ folder: 'Private', tags: ['secret'] }, payload, { locked: true });
    const parsed = parseNoteContent(content);

    assert.equal(parsed.locked, true);
    assert.equal(parsed.meta.folder, 'Private');
    assert.deepEqual(parsed.meta.tags, ['secret']);
    const lockedPayload = parseLockedNoteContent(content);
    assert.equal(lockedPayload.type, 'password');
    assert.equal(lockedPayload.cipherText, 'b');
});

test('wikilinks support aliases, sections, and spacing', () => {
    const links = extractWikilinks('<p>See [[Algorithms]] and [[Linear Algebra#Matrices|matrices]].</p>');
    assert.deepEqual(links, [
        { title: 'Algorithms', section: null, alias: null },
        { title: 'Linear Algebra', section: 'Matrices', alias: 'matrices' }
    ]);
});

test('hashtags ignore URL fragments and deduplicate', () => {
    const tags = extractTags('<p>#cs and #cs/review, see https://example.com/page#section and #os</p>');
    assert.deepEqual(tags, ['cs', 'cs/review', 'os']);
});

test('hashtag extraction ignores pasted hex colors and bare numbers', () => {
    const tags = extractTags('<p>#cs #000000 #0a0a0c #272 #3 (#ffffff) #0048E0/ #daily #a1b2c3 #abc</p>');
    assert.deepEqual(tags, ['cs', 'daily', 'abc']);
});

test('tag rename rewrites lists (incl. nested + merge dedupe) and body hashtags', () => {
    assert.deepEqual(renameTagInList(['cs', 'cs/review', 'os'], 'cs', 'comp-sci'), [
        'comp-sci',
        'comp-sci/review',
        'os'
    ]);
    assert.deepEqual(renameTagInList(['cs', 'comp-sci'], 'cs', 'comp-sci'), ['comp-sci']);
    assert.equal(
        renameTagInBody('<p>#cs and #cs/review and #cstream</p>', 'cs', 'comp-sci'),
        '<p>#comp-sci and #comp-sci/review and #cstream</p>'
    );
});

test('pinned and recent views filter by meta and updatedAt', () => {
    const now = Date.now();
    const notes = [
        note('a', serializeNoteContent({ pinned: true }, '<p>A</p>'), 'A', now),
        note('b', serializeNoteContent({}, '<p>B</p>'), 'B', now - 8 * 24 * 3600 * 1000),
        note('c', serializeNoteContent({}, '<p>C</p>'), 'C', now)
    ];
    assert.deepEqual(
        filterNotes(notes, { view: 'pinned' }).map((entry) => entry.id),
        ['a']
    );
    assert.deepEqual(
        filterNotes(notes, { view: 'recent' })
            .map((entry) => entry.id)
            .sort(),
        ['a', 'c']
    );
});

test('kind and page settings round-trip; legacy notes are notes', () => {
    const doc = parseNoteContent(
        serializeNoteContent(
            { kind: 'document', page: 'letter', orientation: 'landscape', margin: 'wide' },
            '<p>Doc</p>'
        )
    );
    assert.equal(doc.meta.kind, 'document');
    assert.equal(doc.meta.page, 'letter');
    assert.equal(doc.meta.orientation, 'landscape');
    assert.equal(doc.meta.margin, 'wide');

    const legacy = parseNoteContent('<p>Old note</p>');
    assert.equal(legacy.meta.kind, 'note');
    assert.equal(legacy.meta.page, 'a4');

    const bogus = parseNoteContent(serializeNoteContent({ kind: 'spreadsheet', page: 'tabloid' }, '<p>x</p>'));
    assert.equal(bogus.meta.kind, 'note');
    assert.equal(bogus.meta.page, 'a4');
});

test('notes can belong to multiple folders; legacy folder derives folders', () => {
    const multi = serializeNoteContent({ folders: ['CS', 'Math'], folder: 'CS' }, '<p>Both</p>');
    const parsed = parseNoteContent(multi);
    assert.deepEqual(parsed.meta.folders, ['CS', 'Math']);
    assert.equal(parsed.meta.folder, 'CS');

    const legacy = parseNoteContent(serializeNoteContent({ folder: 'Lectures' }, '<p>Old</p>'));
    assert.deepEqual(legacy.meta.folders, ['Lectures']);

    // Renaming the primary folder must not resurrect the old name via the
    // legacy `folder` mirror.
    const renamed = parseNoteContent(serializeNoteContent({ folders: ['New'], folder: 'Old' }, '<p>R</p>'));
    assert.deepEqual(renamed.meta.folders, ['New']);
    assert.equal(renamed.meta.folder, 'New');

    const notes = [
        note('a', multi, 'A'),
        note('b', serializeNoteContent({ folder: 'Math', trashed: true }, '<p>Trash</p>'), 'B'),
        note('c', serializeNoteContent({ folder: 'Math' }, '<p>Math only</p>'), 'C')
    ];
    assert.deepEqual(getAllNoteFolders(notes), [
        { folder: 'CS', count: 1 },
        { folder: 'Math', count: 2 }
    ]);
    assert.deepEqual(
        filterNotes(notes, { view: 'folder', folder: 'CS' }).map((entry) => entry.id),
        ['a']
    );
    assert.deepEqual(
        filterNotes(notes, { view: 'folder', folder: 'Math' }).map((entry) => entry.id),
        ['a', 'c']
    );
});

test('backlinks find the source note and its context', () => {
    const notes = [
        note('a', serializeNoteContent({ folder: 'Inbox', tags: [] }, '<p>[[Target]] is useful</p>'), 'Source'),
        note('b', '<p>Target content</p>', 'Target')
    ];
    const backlinks = getBacklinkSources(notes, notes[1]);
    assert.equal(backlinks.length, 1);
    assert.equal(backlinks[0].title, 'Source');
    assert.match(backlinks[0].context, /Target/);
});

test('graph links notes by title and excludes trash', () => {
    const notes = [
        note('a', '<p>[[B]]</p>', 'A'),
        note('b', '<p>[[A]]</p>', 'B'),
        note('c', serializeNoteContent({ trashed: true }, '<p>[[A]]</p>'), 'C')
    ];
    const graph = buildGraph(notes);
    assert.deepEqual(graph.nodes.map((entry) => entry.title).sort(), ['A', 'B']);
    assert.equal(graph.edges.length, 1);

    const local = buildGraph(notes, { focusId: 'a' });
    assert.deepEqual(local.nodes.map((entry) => entry.title).sort(), ['A', 'B']);
});

test('broken links are reported with their sources', () => {
    const notes = [note('a', '<p>[[Missing Note]]</p>', 'A'), note('b', '<p>[[Missing Note]]</p>', 'B')];
    const broken = getLinkedTitles(notes);
    assert.equal(broken.length, 1);
    assert.equal(broken[0].title, 'Missing Note');
    assert.deepEqual(broken[0].sources.sort(), ['a', 'b']);
});

test('tag counts merge properties and inline hashtags', () => {
    const notes = [note('a', serializeNoteContent({ tags: ['cs'] }, '<p>#cs #os</p>')), note('b', '<p>#os</p>')];
    const tags = getAllNoteTags(notes);
    assert.equal(tags.find((entry) => entry.tag === 'cs').count, 1);
    assert.equal(tags.find((entry) => entry.tag === 'os').count, 2);
});

test('filters cover trash, favorites, folders, tags, and search', () => {
    const notes = [
        note('a', serializeNoteContent({ folder: 'CS', tags: ['algo'], favorite: true }, '<p>Graphs</p>'), 'Graphs'),
        note('b', serializeNoteContent({ folder: 'Math' }, '<p>Matrices</p>'), 'Matrices'),
        note('c', serializeNoteContent({ trashed: true }, '<p>Old</p>'), 'Old')
    ];

    assert.deepEqual(
        filterNotes(notes).map((entry) => entry.id),
        ['a', 'b']
    );
    assert.deepEqual(
        filterNotes(notes, { view: 'trash' }).map((entry) => entry.id),
        ['c']
    );
    assert.deepEqual(
        filterNotes(notes, { view: 'favorites' }).map((entry) => entry.id),
        ['a']
    );
    assert.deepEqual(
        filterNotes(notes, { view: 'folder', folder: 'Math' }).map((entry) => entry.id),
        ['b']
    );
    assert.deepEqual(
        filterNotes(notes, { view: 'tag', tag: 'algo' }).map((entry) => entry.id),
        ['a']
    );
    assert.deepEqual(
        filterNotes(notes, { search: 'matrices' }).map((entry) => entry.id),
        ['b']
    );
    assert.deepEqual(
        filterNotes(notes, { search: 'algo' }).map((entry) => entry.id),
        ['a']
    );
});

test('sorting is stable for updated, created, and title', () => {
    const notes = [
        note('a', serializeNoteContent({ createdAt: 10 }, '<p>A</p>'), 'Zulu', 5),
        note('b', serializeNoteContent({ createdAt: 20 }, '<p>B</p>'), 'Alpha', 9)
    ];
    assert.deepEqual(
        sortNotes(notes, 'updated').map((entry) => entry.id),
        ['b', 'a']
    );
    assert.deepEqual(
        sortNotes(notes, 'created').map((entry) => entry.id),
        ['b', 'a']
    );
    assert.deepEqual(
        sortNotes(notes, 'title').map((entry) => entry.id),
        ['b', 'a']
    );
});

test('every template has a unique id and real body', () => {
    const ids = new Set();
    NOTE_TEMPLATES.forEach((template) => {
        assert.ok(template.label);
        assert.ok(template.body.length > 0);
        assert.equal(ids.has(template.id), false);
        ids.add(template.id);
    });
});

test('compareText normalises case and whitespace', () => {
    assert.equal(compareText('  Linear   Algebra '), 'linear algebra');
});

test('folder tree nests on slashes and rolls counts up', () => {
    const tree = buildFolderTree([
        { folder: 'Work', count: 1 },
        { folder: 'Work/Projects', count: 2 },
        { folder: 'Work/Projects/Snowball', count: 3 },
        { folder: 'Home', count: 1 }
    ]);
    assert.deepEqual(
        tree.map((node) => node.path),
        ['Home', 'Work']
    );
    const work = tree[1];
    assert.equal(work.count, 6);
    assert.equal(work.ownCount, 1);
    assert.deepEqual(
        work.children.map((node) => node.path),
        ['Work/Projects']
    );
    assert.equal(work.children[0].count, 5);
    assert.equal(work.children[0].children[0].path, 'Work/Projects/Snowball');
});

test('selecting a parent folder includes subfolders', () => {
    const notes = [
        note('a', serializeNoteContent({ folders: ['Work'] }, '<p>A</p>'), 'A'),
        note('b', serializeNoteContent({ folders: ['Work/Projects'] }, '<p>B</p>'), 'B'),
        note('c', serializeNoteContent({ folders: ['Workshop'] }, '<p>C</p>'), 'C')
    ];
    assert.deepEqual(
        filterNotes(notes, { view: 'folder', folder: 'Work' }).map((entry) => entry.id),
        ['a', 'b']
    );
    assert.deepEqual(
        filterNotes(notes, { view: 'folder', folder: 'Work/Projects' }).map((entry) => entry.id),
        ['b']
    );
    assert.equal(isFolderWithin('Work/Projects', 'Work'), true);
    assert.equal(isFolderWithin('Workshop', 'Work'), false);
});

test('search snippets start at the match', () => {
    const long = `${'filler '.repeat(30)}eigenvalue decomposition${' tail'.repeat(20)}`;
    const entry = note('a', serializeNoteContent({ folders: ['Math'] }, `<p>${long}</p>`), 'Linear algebra');
    const snippet = getSearchSnippet(entry, 'eigenvalue', 60);
    assert.match(snippet, /eigenvalue decomposition/);
    assert.ok(snippet.startsWith('…'));
    assert.ok(snippet.endsWith('…'));
    // Title hits fall back to the plain excerpt.
    assert.equal(getSearchSnippet(entry, 'linear', 10), getNoteExcerpt(entry, 10));
    assert.equal(getSearchSnippet(entry, '', 10), getNoteExcerpt(entry, 10));
});
