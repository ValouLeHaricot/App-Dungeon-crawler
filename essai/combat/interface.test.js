import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pressOnce } from './interface.js';

test('bouton tenu plus d\'une seconde : une seule action (le click du même contact est ignoré)', () => {
  let n = 0;
  const p = pressOnce(() => n++);
  p.down();
  p.click();          // arrive au relâcher, même 1,2 s plus tard
  assert.equal(n, 1);
  p.down();
  p.click();
  assert.equal(n, 2);
});

test('click sans contact (clavier) : l\'action part', () => {
  let n = 0;
  const p = pressOnce(() => n++);
  p.click();
  p.click();
  assert.equal(n, 2);
});
