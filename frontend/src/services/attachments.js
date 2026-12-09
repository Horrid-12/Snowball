import { apiFetch } from '../utils/apiClient.js';
import { canInlineFallback, validateImageFile } from '../utils/attachmentPolicy.js';

// Images are uploaded to Supabase Storage (see backend/routes/attachments.js).
// When the cloud is unreachable, small images still embed inline so offline
// notes keep working; larger ones surface a clear message instead of bloating
// the note past the sync cap.

const readAsDataUrl = (file) =>
    new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(reader.error || new Error('Could not read the image.'));
        reader.readAsDataURL(file);
    });

const errorFromResponse = async (response) => {
    let message = `Upload failed (HTTP ${response.status})`;
    try {
        const payload = await response.json();
        if (typeof payload?.error === 'string') message = payload.error;
        else if (typeof payload?.error?.message === 'string') message = payload.error.message;
    } catch {
        // keep the HTTP message
    }
    const error = new Error(message);
    error.status = response.status;
    return error;
};

export const uploadImageAttachment = async (file, noteId = '') => {
    const dataUrl = await readAsDataUrl(file);
    const comma = dataUrl.indexOf(',');
    const data = comma === -1 ? '' : dataUrl.slice(comma + 1);
    if (!data) throw new Error('Could not read the image.');

    const response = await apiFetch('/api/attachments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            filename: file.name || 'image',
            contentType: file.type,
            noteId: String(noteId || ''),
            data
        })
    });
    if (!response.ok) throw await errorFromResponse(response);

    const payload = await response.json();
    if (!payload?.url) throw new Error('Upload did not return an image URL.');
    return payload.url;
};

/**
 * Resolve the `src` to insert for a picked image: a Storage URL when possible,
 * an inline data URL for small images while offline.
 */
export const resolveImageSource = async (file, noteId = '') => {
    const problem = validateImageFile(file);
    if (problem) throw new Error(problem);

    try {
        return await uploadImageAttachment(file, noteId);
    } catch (error) {
        if (!canInlineFallback(error, file.size)) {
            if (!Number(error?.status)) {
                throw new Error('Cloud upload unavailable and the image is too large to embed offline (max 480 KB).');
            }
            throw error;
        }
        return readAsDataUrl(file);
    }
};
