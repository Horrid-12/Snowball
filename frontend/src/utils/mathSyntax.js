export const MATH_LANGUAGES = ['math', 'latex', 'tex'];
export const MERMAID_LANGUAGES = ['mermaid', 'mermaidjs', 'mmd'];

const mathSet = new Set(MATH_LANGUAGES);
const mermaidSet = new Set(MERMAID_LANGUAGES);

/** 'math' | 'mermaid' | null for a fenced code block language. */
export const getRichBlockKind = (language) => {
    const key = String(language || '')
        .trim()
        .toLocaleLowerCase();
    if (mathSet.has(key)) return 'math';
    if (mermaidSet.has(key)) return 'mermaid';
    return null;
};

// Obsidian-compatible rule: no space directly inside the delimiters, so
// prices like "$5 and $6" stay plain text instead of becoming math.
const INLINE_MATH_PATTERN = /\$(?!\s)([^$\\\n]+?)(?<!\s)\$/g;

/**
 * Split text into plain and inline-math segments so `$x^2$` can become an
 * inline-math node while surrounding text stays untouched.
 * Returns [{ type: 'text' | 'math', value }]; unclosed `$` stays the text.
 */
export const splitInlineMath = (text) => {
    const source = String(text ?? '');
    const segments = [];
    let lastIndex = 0;
    INLINE_MATH_PATTERN.lastIndex = 0;
    for (let match = INLINE_MATH_PATTERN.exec(source); match; match = INLINE_MATH_PATTERN.exec(source)) {
        if (match.index > lastIndex) {
            segments.push({ type: 'text', value: source.slice(lastIndex, match.index) });
        }
        segments.push({ type: 'math', value: match[1] });
        lastIndex = match.index + match[0].length;
    }
    if (lastIndex < source.length) segments.push({ type: 'text', value: source.slice(lastIndex) });
    return segments;
};

/** LaTeX from a `$$…$$` display paragraph, or null when it is not one. */
export const getDisplayMathLatex = (paragraphText) => {
    const match = String(paragraphText ?? '')
        .trim()
        .match(/^\$\$([\s\S]+?)\$\$$/);
    return match ? match[1].trim() : null;
};

const unescapeAttribute = (value) =>
    String(value)
        .replace(/&quot;/g, '"')
        .replace(/&#0*39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&');

/**
 * Replace rendered inline-math spans with their `$latex$` source so exported
 * HTML/TXT keeps the formula instead of an empty span.
 */
export const expandInlineMathHtml = (html) =>
    String(html ?? '').replace(/<span([^>]*)><\/span>/g, (match, attributes) => {
        if (!/data-inline-math/.test(attributes)) return match;
        const latex = attributes.match(/data-latex="([^"]*)"/);
        return latex ? `$${unescapeAttribute(latex[1])}$` : match;
    });
