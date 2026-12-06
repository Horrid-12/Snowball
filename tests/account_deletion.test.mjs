import assert from 'node:assert/strict';
import test from 'node:test';

import { schemas } from '../backend/middleware/validate.js';

test('deleteAccount accepts an empty body and defaults both fields', () => {
    const parsed = schemas.deleteAccount.parse({});
    assert.equal(parsed.password, '');
    assert.equal(parsed.confirm, '');
});

test('deleteAccount accepts password or username confirmation', () => {
    assert.equal(schemas.deleteAccount.parse({ password: 'hunter2hunter2' }).password, 'hunter2hunter2');
    assert.equal(schemas.deleteAccount.parse({ confirm: 'snowballer' }).confirm, 'snowballer');
});

test('deleteAccount rejects oversized confirmation strings', () => {
    assert.equal(schemas.deleteAccount.safeParse({ confirm: 'x'.repeat(129) }).success, false);
    assert.equal(schemas.deleteAccount.safeParse({ password: 'x'.repeat(129) }).success, false);
});
