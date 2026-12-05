import assert from 'node:assert/strict';
import test from 'node:test';
import { isEffectivelyEmptyHtml, stripHtmlTags } from '../frontend/src/utils/htmlUtils.js';

test('stripHtmlTags removes nested/malformed tag sequences completely', () => {
    assert.equal(stripHtmlTags('<p>Hello <b>world</b></p>'), 'Hello world');
    assert.equal(stripHtmlTags('<scr<script>ipt>alert(1)</script>'), 'iptalert(1)');
    assert.equal(stripHtmlTags('<<img src=x>>text'), 'text');
    assert.equal(stripHtmlTags('plain < text'), 'plain  text');
    assert.equal(stripHtmlTags('plain > text'), 'plain  text');
    assert.equal(stripHtmlTags(''), '');
    assert.equal(stripHtmlTags(null), '');
});

test('isEffectivelyEmptyHtml treats blank HTML and &nbsp; as empty while preserving content tags', () => {
    assert.equal(isEffectivelyEmptyHtml(''), true);
    assert.equal(isEffectivelyEmptyHtml('<p><br></p>'), true);
    assert.equal(isEffectivelyEmptyHtml('<p>&nbsp;&nbsp;</p>'), true);
    assert.equal(isEffectivelyEmptyHtml('<<script>></script>'), true);
    assert.equal(isEffectivelyEmptyHtml('<p>Note</p>'), false);
    assert.equal(isEffectivelyEmptyHtml('<p><img src="a.png"></p>'), false);
    assert.equal(isEffectivelyEmptyHtml('<hr>'), false);
});
