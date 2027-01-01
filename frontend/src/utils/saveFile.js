import { isTauriDesktop } from '../config.js';

const FILE_TYPE_SPECS = {
    md: { name: 'Markdown', extensions: ['md'], mime: 'text/markdown', isText: true },
    markdown: { name: 'Markdown', extensions: ['md', 'markdown'], mime: 'text/markdown', isText: true },
    txt: { name: 'Text Document', extensions: ['txt'], mime: 'text/plain', isText: true },
    html: { name: 'HTML Document', extensions: ['html', 'htm'], mime: 'text/html', isText: true },
    htm: { name: 'HTML Document', extensions: ['html', 'htm'], mime: 'text/html', isText: true },
    docx: {
        name: 'Word Document',
        extensions: ['docx'],
        mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        isText: false
    },
    pdf: { name: 'PDF Document', extensions: ['pdf'], mime: 'application/pdf', isText: false },
    pptx: {
        name: 'PowerPoint Presentation',
        extensions: ['pptx'],
        mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        isText: false
    },
    json: { name: 'JSON', extensions: ['json'], mime: 'application/json', isText: true }
};

let cachedDocumentSaver = null;

const detectNativeAndroidRuntime = () =>
    typeof window !== 'undefined' &&
    Boolean(window.Capacitor) &&
    typeof window.Capacitor.isNativePlatform === 'function' &&
    window.Capacitor.isNativePlatform() &&
    typeof window.Capacitor.getPlatform === 'function' &&
    window.Capacitor.getPlatform() === 'android';

const stripMimeParams = (mime) =>
    String(mime || '')
        .split(';')[0]
        .trim()
        .toLowerCase();

const getExtension = (fileName) => {
    const base = String(fileName || '').trim();
    const dot = base.lastIndexOf('.');
    if (dot <= 0 || dot === base.length - 1) return '';
    return base.slice(dot + 1).toLowerCase();
};

const resolveFileSpec = (fileName, data, options = {}) => {
    const ext = getExtension(fileName);
    const known = FILE_TYPE_SPECS[ext] || null;
    const rawMime =
        options.mimeType ||
        (typeof data === 'object' && data && 'type' in data && data.type) ||
        known?.mime ||
        'application/octet-stream';
    const baseMime = stripMimeParams(rawMime) || 'application/octet-stream';
    const extensions =
        Array.isArray(options.extensions) && options.extensions.length > 0
            ? options.extensions.map((item) => String(item).replace(/^\./, '').toLowerCase()).filter(Boolean)
            : known?.extensions || (ext ? [ext] : []);
    const name = options.description || known?.name || (ext ? `${ext.toUpperCase()} File` : 'File');
    const isText = known
        ? known.isText
        : typeof data === 'string' || baseMime.startsWith('text/') || baseMime === 'application/json';
    const blobMime =
        options.mimeType ||
        (typeof data === 'object' && data && 'type' in data && data.type) ||
        (isText ? `${baseMime};charset=utf-8` : baseMime);

    return { name, extensions, baseMime, blobMime, isText };
};

const toBytes = async (data) => {
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (typeof data === 'string') return new TextEncoder().encode(data);
    if (data && typeof data.arrayBuffer === 'function') {
        return new Uint8Array(await data.arrayBuffer());
    }
    if (typeof Response !== 'undefined') {
        return new Uint8Array(await new Response(data).arrayBuffer());
    }
    throw new Error('Unsupported file payload.');
};

const toText = async (data) => {
    if (typeof data === 'string') return data;
    if (data && typeof data.text === 'function') return data.text();
    const bytes = await toBytes(data);
    return new TextDecoder().decode(bytes);
};

const toBlob = (data, mimeType) => {
    if (typeof Blob !== 'undefined' && data instanceof Blob) return data;
    return new Blob([data], { type: mimeType });
};

const bytesToBase64 = (bytes) => {
    if (typeof btoa === 'function') {
        const chunkSize = 0x8000;
        const parts = [];
        for (let offset = 0; offset < bytes.length; offset += chunkSize) {
            const slice = bytes.subarray(offset, offset + chunkSize);
            parts.push(String.fromCharCode(...slice));
        }
        return btoa(parts.join(''));
    }
    return Buffer.from(bytes).toString('base64');
};

const isUnimplementedPluginError = (error) =>
    error?.code === 'UNIMPLEMENTED' || /not implemented/i.test(String(error?.message || ''));

const getDefaultDocumentSaver = async () => {
    if (!cachedDocumentSaver) {
        const { registerPlugin } = await import('@capacitor/core');
        cachedDocumentSaver = registerPlugin('DocumentSaver');
    }
    return cachedDocumentSaver;
};

const triggerBrowserDownload = async (data, fileName, blobMime, fallbackDownload) => {
    const blob = toBlob(data, blobMime);
    if (fallbackDownload) {
        await fallbackDownload(blob, fileName);
        return { saved: true, cancelled: false, location: null, method: 'fallback' };
    }
    const { saveAs } = await import('file-saver');
    saveAs(blob, fileName);
    return { saved: true, cancelled: false, location: null, method: 'fallback' };
};

/**
 * Prompts the user for a destination when supported by the current runtime
 * (Tauri save dialog, Android DocumentSaver SAF picker, or File System Access
 * `showSaveFilePicker`) and falls back to a standard browser download.
 *
 * @param {Blob|string|Uint8Array|ArrayBuffer} data
 * @param {string} fileName
 * @param {object} [options]
 * @returns {Promise<{saved: boolean, cancelled: boolean, location: string|null, method: string}>}
 */
export async function saveFileWithDialog(data, fileName, options = {}) {
    const targetName = String(fileName || 'download').trim() || 'download';
    const spec = resolveFileSpec(targetName, data, options);
    const platform = options.platform || {};

    const onTauri = platform.isTauriDesktop ?? isTauriDesktop;
    if (onTauri) {
        const saveDialog = platform.saveDialog || (await import('@tauri-apps/plugin-dialog')).save;
        const writeBinary = platform.writeFile || (await import('@tauri-apps/plugin-fs')).writeFile;
        const filters = spec.extensions.length ? [{ name: spec.name, extensions: spec.extensions }] : undefined;
        const targetPath = await saveDialog({
            defaultPath: targetName,
            filters
        });
        if (!targetPath) {
            return { saved: false, cancelled: true, location: null, method: 'tauri' };
        }
        const bytes = await toBytes(data);
        await writeBinary(targetPath, bytes);
        return { saved: true, cancelled: false, location: targetPath, method: 'tauri' };
    }

    const onAndroid = platform.isNativeAndroid ?? detectNativeAndroidRuntime();
    if (onAndroid) {
        const documentSaver = platform.documentSaver || (await getDefaultDocumentSaver());
        if (spec.isText) {
            const content = await toText(data);
            const result = await documentSaver.saveTextFile({
                suggestedName: targetName,
                mimeType: spec.baseMime,
                content
            });
            if (!result?.uri) {
                return { saved: false, cancelled: true, location: null, method: 'android' };
            }
            return { saved: true, cancelled: false, location: result.uri, method: 'android' };
        }

        const base64 = bytesToBase64(await toBytes(data));
        try {
            const result = await documentSaver.saveBase64File({
                suggestedName: targetName,
                mimeType: spec.baseMime,
                content: base64
            });
            if (!result?.uri) {
                return { saved: false, cancelled: true, location: null, method: 'android' };
            }
            return { saved: true, cancelled: false, location: result.uri, method: 'android' };
        } catch (error) {
            if (isUnimplementedPluginError(error)) {
                return triggerBrowserDownload(data, targetName, spec.blobMime, platform.fallbackDownload);
            }
            throw error;
        }
    }

    const picker =
        platform.showSaveFilePicker !== undefined
            ? platform.showSaveFilePicker
            : typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function'
              ? window.showSaveFilePicker.bind(window)
              : null;

    if (picker) {
        const pickerOptions = { suggestedName: targetName };
        if (spec.extensions.length && spec.baseMime !== 'application/octet-stream') {
            pickerOptions.types = [
                {
                    description: spec.name,
                    accept: {
                        [spec.baseMime]: spec.extensions.map((ext) => `.${ext}`)
                    }
                }
            ];
        }

        let handle = null;
        try {
            handle = await picker(pickerOptions);
        } catch (error) {
            if (error?.name === 'AbortError') {
                return { saved: false, cancelled: true, location: null, method: 'picker' };
            }
            if (error?.name !== 'SecurityError' && error?.name !== 'NotAllowedError') {
                throw error;
            }
        }

        if (handle) {
            const writable = await handle.createWritable();
            try {
                await writable.write(typeof data === 'string' ? data : toBlob(data, spec.blobMime));
                await writable.close();
            } catch (error) {
                await writable.abort?.().catch(() => {});
                throw error;
            }
            return {
                saved: true,
                cancelled: false,
                location: handle.name || targetName,
                method: 'picker'
            };
        }
    }

    return triggerBrowserDownload(data, targetName, spec.blobMime, platform.fallbackDownload);
}
