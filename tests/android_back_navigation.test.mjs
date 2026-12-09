import assert from 'node:assert/strict';
import test from 'node:test';
import { getNotesBackAction, getNotesSidebarBackAction } from '../frontend/src/components/notes/notesBackAction.js';
import { dispatchBackHandlers, registerBackHandler } from '../frontend/src/utils/backNavigation.js';

test('Android back dispatches to the highest-priority visible layer first', () => {
    const calls = [];
    const removeNotes = registerBackHandler(() => {
        calls.push('notes');
        return true;
    }, 10);
    const removeSettings = registerBackHandler(() => {
        calls.push('settings');
        return true;
    }, 100);

    try {
        assert.equal(dispatchBackHandlers(100), true);
        assert.deepEqual(calls, ['settings']);
        calls.length = 0;
        assert.equal(dispatchBackHandlers(101), false);
        assert.deepEqual(calls, []);
    } finally {
        removeSettings();
        removeNotes();
    }
});

test('Notes back is consumed by a sidebar edit before the workspace', () => {
    const calls = [];
    const removeWorkspace = registerBackHandler(() => {
        calls.push('workspace');
        return true;
    }, 10);
    const removeSidebar = registerBackHandler(() => {
        calls.push('sidebar');
        return true;
    }, 30);

    try {
        assert.equal(dispatchBackHandlers(), true);
        assert.deepEqual(calls, ['sidebar']);
    } finally {
        removeSidebar();
        removeWorkspace();
    }
});

test('Android back falls through after a layer declines and unregisters removed layers', () => {
    const calls = [];
    const removeParent = registerBackHandler(() => {
        calls.push('parent');
        return true;
    }, 1);
    const removeChild = registerBackHandler(() => {
        calls.push('child');
        return false;
    }, 2);

    try {
        assert.equal(dispatchBackHandlers(), true);
        assert.deepEqual(calls, ['child', 'parent']);
        removeParent();
        calls.length = 0;
        assert.equal(dispatchBackHandlers(), false);
        assert.deepEqual(calls, ['child']);
    } finally {
        removeChild();
        removeParent();
    }
});

test('Notes back closes its most-local surface before closing the workspace', () => {
    assert.equal(getNotesBackAction({ graphOpen: true, historyOpen: true }), 'graph');
    assert.equal(getNotesBackAction({ historyOpen: true }), 'history');
    assert.equal(getNotesBackAction({}), 'workspace');
    assert.equal(getNotesSidebarBackAction({ renamingTag: true }), 'tag');
    assert.equal(getNotesSidebarBackAction({ renamingFolder: true }), 'folder');
    assert.equal(getNotesSidebarBackAction({}), null);
});
