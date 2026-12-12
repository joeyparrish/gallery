import { test } from 'node:test';
import assert from 'node:assert/strict';

import { physicalOrientation } from '../src/orientation.js';

test('physicalOrientation reads an upright phone as portrait', () => {
  assert.equal(physicalOrientation(90, 0), 'portrait');
  assert.equal(physicalOrientation(-90, 0), 'portrait'); // upside down
});

test('physicalOrientation reads a phone tilted back as still portrait', () => {
  assert.equal(physicalOrientation(45, 0), 'portrait');
  assert.equal(physicalOrientation(60, 10), 'portrait');
});

test('physicalOrientation reads a phone on its side as landscape', () => {
  assert.equal(physicalOrientation(0, 90), 'landscape');
  assert.equal(physicalOrientation(0, -90), 'landscape');
  assert.equal(physicalOrientation(10, 50), 'landscape'); // tilted back, as when watching
  assert.equal(physicalOrientation(180, 70), 'landscape'); // beta flips past vertical
});

test('physicalOrientation gives no answer for a phone lying flat', () => {
  assert.equal(physicalOrientation(0, 0), null);
  assert.equal(physicalOrientation(10, 10), null);
  assert.equal(physicalOrientation(180, 0), null); // face down
});

test('physicalOrientation gives no answer when held diagonally', () => {
  assert.equal(physicalOrientation(60, 60), null);
});

test('physicalOrientation gives no answer without a sensor reading', () => {
  assert.equal(physicalOrientation(null, null), null);
  assert.equal(physicalOrientation(undefined, 0), null);
});
