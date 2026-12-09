// Document metadata for the Word workspace. Like notes, settings ride in a
// leading HTML-comment envelope so the documents table needs no extra columns
// and legacy/plain-HTML documents parse as defaults.
export const DOC_META_PREFIX = '<!--snowball-doc:';
const DOC_META_RE = /^<!--snowball-doc:([\s\S]*?)-->\s*/;

export const PAGE_SIZES = {
    a4: { label: 'A4', width: 794, height: 1123 },
    letter: { label: 'Letter', width: 816, height: 1056 }
};

export const PAGE_MARGINS = {
    narrow: 48,
    normal: 96,
    wide: 144
};

export const DEFAULT_DOC_META = {
    page: 'a4',
    orientation: 'portrait',
    margin: 'normal',
    trashed: false,
    archived: false
};

const escapeForComment = (value) => String(value).replace(/-->/g, '--\u200b>');

export const sanitizeDocMeta = (meta = {}) => {
    const merged = { ...DEFAULT_DOC_META, ...(meta && typeof meta === 'object' ? meta : {}) };
    return {
        page: PAGE_SIZES[merged.page] ? merged.page : DEFAULT_DOC_META.page,
        orientation: merged.orientation === 'landscape' ? 'landscape' : 'portrait',
        margin: PAGE_MARGINS[merged.margin] ? merged.margin : DEFAULT_DOC_META.margin,
        trashed: Boolean(merged.trashed),
        archived: Boolean(merged.archived)
    };
};

export const parseDocumentContent = (content) => {
    const raw = String(content || '');
    const match = raw.match(DOC_META_RE);
    if (!match) {
        return { meta: sanitizeDocMeta(), body: raw };
    }
    let meta = sanitizeDocMeta();
    try {
        meta = sanitizeDocMeta(JSON.parse(match[1]));
    } catch {
        meta = sanitizeDocMeta();
    }
    return { meta, body: raw.slice(match[0].length) };
};

export const serializeDocumentContent = (meta, body) => {
    const clean = sanitizeDocMeta(meta);
    return `${DOC_META_PREFIX}${escapeForComment(JSON.stringify(clean))}-->${body || ''}`;
};

export const getPageDims = (meta = {}) => {
    const clean = sanitizeDocMeta(meta);
    const size = PAGE_SIZES[clean.page];
    const landscape = clean.orientation === 'landscape';
    const width = landscape ? size.height : size.width;
    const height = landscape ? size.width : size.height;
    const margin = PAGE_MARGINS[clean.margin];
    return {
        width,
        height,
        margin,
        contentWidth: width - margin * 2,
        contentHeight: height - margin * 2
    };
};

export const countPageBreaks = (html) => {
    const matches = String(html || '').match(/data-page-break/gi);
    return matches ? matches.length : 0;
};

export const estimatePages = ({ scrollHeight = 0, pageContentHeight = 1, breaks = 0 } = {}) => {
    const byHeight = Math.ceil(Number(scrollHeight || 0) / Math.max(1, Number(pageContentHeight || 1)));
    return Math.max(1, breaks + 1, byHeight || 1);
};

/**
 * Decide which top-level blocks start a new page. A block that does not fit in
 * the remaining space moves to the next page as a whole, so no line is ever cut
 * by a page boundary. Returns the indices of the blocks that start a page.
 */
export const planPageBreaks = (blockHeights = [], contentHeight = 1) => {
    const limit = Math.max(1, Number(contentHeight) || 1);
    const breaks = [];
    let used = 0;
    (blockHeights || []).forEach((raw, index) => {
        const height = Math.max(0, Number(raw) || 0);
        if (used > 0 && used + height > limit) {
            breaks.push(index);
            used = 0;
        }
        used += height;
    });
    return breaks;
};

export const readingMinutes = (words = 0) => Math.max(1, Math.ceil(Number(words || 0) / 200));
