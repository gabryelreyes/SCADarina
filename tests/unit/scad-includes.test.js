import test from 'node:test';
import assert from 'node:assert/strict';
import { includeLineFor } from '../../scadarina/static/js/scad-includes.js';

const code = '// box\ninclude <BOSL2/std.scad>\nuse <brokenlib/broken.scad>\ncube(1);\n';

test('matches the statement whose path ends the file path', () => {
  assert.equal(includeLineFor(code, 'brokenlib/broken.scad'), 3);
  assert.equal(includeLineFor(code, '/somewhere/libraries/BOSL2/std.scad'), 2);
});

test('falls back to the first include or use line', () => {
  assert.equal(includeLineFor(code, 'other/deep.scad'), 2);
});

test('no include or use line: null', () => {
  assert.equal(includeLineFor('cube(1);\n', 'x.scad'), null);
});

test('statements in comments are ignored', () => {
  assert.equal(includeLineFor('// use <a.scad>\nuse <a.scad>\n', 'a.scad'), 2);
  assert.equal(includeLineFor('/*\nuse <a.scad>\n*/\nuse <a.scad>\n', 'a.scad'), 4);
});

test('a file name that only ends the same way is not a match', () => {
  assert.equal(includeLineFor('use <first.scad>\nuse <lib.scad>\n', 'mylib.scad'), 1);
});
