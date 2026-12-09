const NOTES_BACK_ACTIONS = [
    ['slash', 'slash'],
    ['wikilink', 'wikilink'],
    ['removeOpen', 'remove'],
    ['lockOpen', 'lock'],
    ['graphOpen', 'graph'],
    ['previewVersionId', 'preview'],
    ['historyOpen', 'history'],
    ['templatesOpen', 'templates'],
    ['findOpen', 'find'],
    ['importOpen', 'import'],
    ['exportOpen', 'export'],
    ['settingsMenuOpen', 'settingsMenu'],
    ['sidebarOpen', 'sidebar'],
    ['outlineOpen', 'outline']
];

export const getNotesBackAction = (state) => NOTES_BACK_ACTIONS.find(([key]) => state[key])?.[1] ?? 'workspace';

export const getNotesSidebarBackAction = ({ renamingTag, renamingFolder }) =>
    renamingTag ? 'tag' : renamingFolder ? 'folder' : null;
