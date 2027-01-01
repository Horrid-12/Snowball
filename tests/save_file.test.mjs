import assert from 'node:assert/strict';
import test from 'node:test';

import { saveFileWithDialog } from '../frontend/src/utils/saveFile.js';

test('Tauri desktop prompts save dialog with extension filters and writes binary bytes', async () => {
    const calls = [];
    const payload = new Blob([new Uint8Array([37, 80, 68, 70])], { type: 'application/pdf' });

    const result = await saveFileWithDialog(payload, 'Study Notes.pdf', {
        platform: {
            isTauriDesktop: true,
            saveDialog: async (opts) => {
                calls.push({ type: 'dialog', opts });
                return 'C:\\Users\\Swar\\Documents\\Study Notes.pdf';
            },
            writeFile: async (path, bytes) => {
                calls.push({ type: 'write', path, bytes: Array.from(bytes) });
            }
        }
    });

    assert.deepEqual(result, {
        saved: true,
        cancelled: false,
        location: 'C:\\Users\\Swar\\Documents\\Study Notes.pdf',
        method: 'tauri'
    });
    assert.deepEqual(calls, [
        {
            type: 'dialog',
            opts: {
                defaultPath: 'Study Notes.pdf',
                filters: [{ name: 'PDF Document', extensions: ['pdf'] }]
            }
        },
        {
            type: 'write',
            path: 'C:\\Users\\Swar\\Documents\\Study Notes.pdf',
            bytes: [37, 80, 68, 70]
        }
    ]);
});

test('Tauri desktop returns cancelled without writing when user dismisses save dialog', async () => {
    let wrote = false;

    const result = await saveFileWithDialog(new Blob(['# Hello'], { type: 'text/markdown;charset=utf-8' }), 'note.md', {
        platform: {
            isTauriDesktop: true,
            saveDialog: async () => null,
            writeFile: async () => {
                wrote = true;
            }
        }
    });

    assert.deepEqual(result, { saved: false, cancelled: true, location: null, method: 'tauri' });
    assert.equal(wrote, false);
});

test('Native Android uses DocumentSaver.saveTextFile for text formats and strips charset params', async () => {
    const calls = [];
    const blob = new Blob(['# Title\nBody'], { type: 'text/markdown;charset=utf-8' });

    const result = await saveFileWithDialog(blob, 'Title.md', {
        platform: {
            isTauriDesktop: false,
            isNativeAndroid: true,
            documentSaver: {
                saveTextFile: async (args) => {
                    calls.push(args);
                    return { uri: 'content://documents/document/42' };
                }
            }
        }
    });

    assert.deepEqual(calls, [
        {
            suggestedName: 'Title.md',
            mimeType: 'text/markdown',
            content: '# Title\nBody'
        }
    ]);
    assert.deepEqual(result, {
        saved: true,
        cancelled: false,
        location: 'content://documents/document/42',
        method: 'android'
    });
});

test('Native Android uses DocumentSaver.saveBase64File for binary formats and handles cancel', async () => {
    const calls = [];
    const bytes = new Uint8Array([80, 75, 3, 4]);
    const blob = new Blob([bytes], {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    });

    const savedResult = await saveFileWithDialog(blob, 'Doc.docx', {
        platform: {
            isTauriDesktop: false,
            isNativeAndroid: true,
            documentSaver: {
                saveBase64File: async (args) => {
                    calls.push(args);
                    return { uri: 'content://documents/document/99' };
                }
            }
        }
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].suggestedName, 'Doc.docx');
    assert.equal(calls[0].mimeType, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    assert.equal(Buffer.from(calls[0].content, 'base64').equals(Buffer.from(bytes)), true);
    assert.equal(savedResult.saved, true);

    const cancelledResult = await saveFileWithDialog(blob, 'Doc.docx', {
        platform: {
            isTauriDesktop: false,
            isNativeAndroid: true,
            documentSaver: {
                saveBase64File: async () => undefined
            }
        }
    });
    assert.deepEqual(cancelledResult, { saved: false, cancelled: true, location: null, method: 'android' });
});

test('Native Android falls back to browser download only if saveBase64File is unimplemented', async () => {
    const fallbackCalls = [];
    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'application/pdf' });

    const result = await saveFileWithDialog(blob, 'Note.pdf', {
        platform: {
            isTauriDesktop: false,
            isNativeAndroid: true,
            documentSaver: {
                saveBase64File: async () => {
                    const err = new Error('DocumentSaver.saveBase64File() is not implemented on android');
                    err.code = 'UNIMPLEMENTED';
                    throw err;
                }
            },
            fallbackDownload: async (passedBlob, passedName) => {
                fallbackCalls.push({ size: passedBlob.size, passedName });
            }
        }
    });

    assert.deepEqual(fallbackCalls, [{ size: 3, passedName: 'Note.pdf' }]);
    assert.deepEqual(result, { saved: true, cancelled: false, location: null, method: 'fallback' });
});

test('Browser showSaveFilePicker strips charset parameters, handles AbortError cancel, and falls back on SecurityError', async () => {
    const pickerCalls = [];
    const written = [];
    let closed = false;

    const okResult = await saveFileWithDialog(new Blob(['hello'], { type: 'text/plain;charset=utf-8' }), 'plain.txt', {
        platform: {
            isTauriDesktop: false,
            isNativeAndroid: false,
            showSaveFilePicker: async (opts) => {
                pickerCalls.push(opts);
                return {
                    name: 'plain.txt',
                    createWritable: async () => ({
                        write: async (chunk) => written.push(chunk),
                        close: async () => {
                            closed = true;
                        }
                    })
                };
            }
        }
    });

    assert.deepEqual(pickerCalls[0], {
        suggestedName: 'plain.txt',
        types: [{ description: 'Text Document', accept: { 'text/plain': ['.txt'] } }]
    });
    assert.equal(written.length, 1);
    assert.equal(closed, true);
    assert.deepEqual(okResult, { saved: true, cancelled: false, location: 'plain.txt', method: 'picker' });

    let fallbackRan = false;
    const cancelled = await saveFileWithDialog('{"a":1}', 'backup.json', {
        platform: {
            isTauriDesktop: false,
            isNativeAndroid: false,
            showSaveFilePicker: async () => {
                const err = new Error('Aborted');
                err.name = 'AbortError';
                throw err;
            },
            fallbackDownload: async () => {
                fallbackRan = true;
            }
        }
    });
    assert.deepEqual(cancelled, { saved: false, cancelled: true, location: null, method: 'picker' });
    assert.equal(fallbackRan, false);

    const securityFallbacks = [];
    const securityResult = await saveFileWithDialog('{"a":1}', 'backup.json', {
        platform: {
            isTauriDesktop: false,
            isNativeAndroid: false,
            showSaveFilePicker: async () => {
                const err = new Error('User gesture expired');
                err.name = 'SecurityError';
                throw err;
            },
            fallbackDownload: async (_blob, fileName) => {
                securityFallbacks.push(fileName);
            }
        }
    });
    assert.deepEqual(securityFallbacks, ['backup.json']);
    assert.deepEqual(securityResult, { saved: true, cancelled: false, location: null, method: 'fallback' });
});
