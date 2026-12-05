// Tags that carry content of their own even when they have no text.
const CONTENT_TAGS_RE = /<(img|video|audio|iframe|hr|li|h[1-6]|blockquote|pre|code|table|input|td|th)\b/i;

/**
 * Strip HTML tags iteratively until no tag-like sequences remain, avoiding
 * incomplete multi-character sanitization on nested constructs like `<scr<script>ipt>`.
 *
 * @param {string} html
 * @returns {string}
 */
export function stripHtmlTags(html) {
    let text = typeof html === 'string' ? html : '';
    let previous;
    do {
        previous = text;
        text = text.replace(/<[^>]*>/g, '');
    } while (text !== previous);
    return text.replace(/<|>/g, '');
}

/**
 * Return true when an HTML snippet has neither meaningful content tags nor
 * non-whitespace text.
 *
 * @param {string} html
 * @returns {boolean}
 */
export function isEffectivelyEmptyHtml(html) {
    if (!html) return true;
    if (CONTENT_TAGS_RE.test(html)) return false;
    return (
        stripHtmlTags(html)
            .replace(/&nbsp;/gi, ' ')
            .trim().length === 0
    );
}
