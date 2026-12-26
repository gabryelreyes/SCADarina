import test from 'node:test';
import assert from 'node:assert/strict';
import { readDraft, writeDraft, clearDraft } from '../../scadarina/static/js/draft.js';

const memory = () => {
  const items = new Map();
  return {
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => items.set(key, String(value)),
    removeItem: (key) => items.delete(key)
  };
};
const pick = (obj, ...keys) => Object.fromEntries(keys.map((key) => [key, obj[key]]));

test('write, read, clear', () => {
  const storage = memory();
  assert.equal(writeDraft({ code: 'cube(1);', path: 'a/b.scad', name: 'b.scad' }, storage), true);
  const draft = readDraft(storage);
  assert.deepEqual(pick(draft, 'code', 'path', 'name'), { code: 'cube(1);', path: 'a/b.scad', name: 'b.scad' });
  assert.equal(typeof draft.savedAt, 'number');
  clearDraft(storage);
  assert.equal(readDraft(storage), null);
});

test('a draft of code that was never saved has no path', () => {
  const storage = memory();
  writeDraft({ code: 'cube(2);', path: null, name: 'standard' }, storage);
  assert.equal(readDraft(storage).path, null);
});

test('storage that throws never breaks the caller', () => {
  const broken = {
    getItem() { throw new Error('blocked'); },
    setItem() { throw new Error('full'); },
    removeItem() { throw new Error('blocked'); }
  };
  assert.equal(writeDraft({ code: 'x', path: null, name: 'n' }, broken), false);
  assert.equal(readDraft(broken), null);
  clearDraft(broken);
});

test('no storage at all: nothing is kept and nothing breaks', () => {
  // Node has no localStorage unless asked for one: the default argument finds nothing.
  assert.equal(writeDraft({ code: 'x', path: null, name: 'n' }, null), false);
  assert.equal(readDraft(null), null);
  clearDraft(null);
});

test('garbage in storage is not a draft', () => {
  for (const value of ['not json', '{"code":5}', 'null', '[]', '{"code":"x","path":7,"name":"n","savedAt":1}']) {
    const storage = memory();
    storage.setItem('scadarina_draft', value);
    assert.equal(readDraft(storage), null, value);
  }
});
