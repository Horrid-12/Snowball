// Pure rules for note images: validation runs before any network call, and the
// fallback decision is separated so offline behaviour is unit-testable.

export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
export const MAX_INLINE_BYTES = 480 * 1024;

export const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'];

export const validateImageFile = ({ type = '', size = 0 } = {}) => {
    if (!ALLOWED_IMAGE_TYPES.includes(type)) {
        return 'Use a PNG, JPEG, WebP, GIF or AVIF image.';
    }
    if (!Number.isFinite(size) || size <= 0) {
        return 'That file is empty.';
    }
    if (size > MAX_ATTACHMENT_BYTES) {
        return `Image is larger than ${MAX_ATTACHMENT_BYTES / (1024 * 1024)} MB.`;
    }
    return '';
};

/**
 * Can an upload failure fall back to embedding the image inline? Only real
 * connectivity/server failures may; a rejected file (4xx) must surface.
 */
export const canInlineFallback = (error, size) => {
    if (!Number.isFinite(size) || size <= 0 || size > MAX_INLINE_BYTES) return false;
    const status = Number(error?.status) || 0;
    if (!status) return true;
    return status === 408 || status === 429 || status >= 500;
};
