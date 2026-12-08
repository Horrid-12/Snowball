import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    expandInlineMathHtml,
    getDisplayMathLatex,
    getRichBlockKind,
    splitInlineMath
} from '../frontend/src/utils/mathSyntax.js';

describe('rich block kinds', () => {
    it('detects math fence languages', () => {
        assert.equal(getRichBlockKind('math'), 'math');
        assert.equal(getRichBlockKind('LaTeX'), 'math');
        assert.equal(getRichBlockKind(' tex '), 'math');
    });

    it('detects mermaid fence languages', () => {
        assert.equal(getRichBlockKind('mermaid'), 'mermaid');
        assert.equal(getRichBlockKind('mmd'), 'mermaid');
        assert.equal(getRichBlockKind('MermaidJS'), 'mermaid');
    });

    it('leaves other languages as plain code', () => {
        assert.equal(getRichBlockKind('js'), null);
        assert.equal(getRichBlockKind(''), null);
        assert.equal(getRichBlockKind(undefined), null);
    });
});

describe('splitInlineMath', () => {
    it('returns a single text segment when there is no math', () => {
        assert.deepEqual(splitInlineMath('plain text'), [{ type: 'text', value: 'plain text' }]);
    });

    it('splits math surrounded by text', () => {
        assert.deepEqual(splitInlineMath('area is $x^2$ done'), [
            { type: 'text', value: 'area is ' },
            { type: 'math', value: 'x^2' },
            { type: 'text', value: ' done' }
        ]);
    });

    it('handles multiple formulas and no trailing text', () => {
        assert.deepEqual(splitInlineMath('$a$ and $b$'), [
            { type: 'math', value: 'a' },
            { type: 'text', value: ' and ' },
            { type: 'math', value: 'b' }
        ]);
    });

    it('ignores empty, escaped, and unclosed dollars', () => {
        assert.deepEqual(splitInlineMath('cost $5 and $6'), [{ type: 'text', value: 'cost $5 and $6' }]);
        assert.deepEqual(splitInlineMath('price \\$9'), [{ type: 'text', value: 'price \\$9' }]);
        assert.deepEqual(splitInlineMath('open $x'), [{ type: 'text', value: 'open $x' }]);
    });

    it('does not span newlines', () => {
        assert.deepEqual(splitInlineMath('$a\nb$'), [{ type: 'text', value: '$a\nb$' }]);
    });

    it('handles empty and nullish input', () => {
        assert.deepEqual(splitInlineMath(''), []);
        assert.deepEqual(splitInlineMath(null), []);
    });
});

describe('getDisplayMathLatex', () => {
    it('extracts a display math paragraph', () => {
        assert.equal(getDisplayMathLatex('  $$\\int_0^1 x\\,dx$$  '), '\\int_0^1 x\\,dx');
    });

    it('supports multiline display math', () => {
        assert.equal(getDisplayMathLatex('$$\na = b\n$$'), 'a = b');
    });

    it('rejects inline or mixed content', () => {
        assert.equal(getDisplayMathLatex('$x$'), null);
        assert.equal(getDisplayMathLatex('text $$x$$'), null);
        assert.equal(getDisplayMathLatex('$$x$$ trailing'), null);
        assert.equal(getDisplayMathLatex(''), null);
    });
});

describe('expandInlineMathHtml', () => {
    it('turns rendered math spans back into dollar source', () => {
        assert.equal(
            expandInlineMathHtml(
                '<p>area <span data-inline-math="true" class="nb-inline-math" data-latex="x^2"></span> now</p>'
            ),
            '<p>area $x^2$ now</p>'
        );
    });

    it('handles attribute order and escaped latex', () => {
        assert.equal(
            expandInlineMathHtml('<span data-latex="a &lt; b &amp; c" data-inline-math="true"></span>'),
            '$a < b & c$'
        );
    });

    it('leaves other empty spans untouched', () => {
        assert.equal(expandInlineMathHtml('<span class="nb-x"></span>'), '<span class="nb-x"></span>');
        assert.equal(expandInlineMathHtml(''), '');
    });
});
