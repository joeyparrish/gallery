import { test } from 'node:test';
import assert from 'node:assert/strict';

import { isHlsUrl, SHAKA_URL, SHAKA_INTEGRITY } from '../src/hls.js';

test('isHlsUrl recognizes an absolute .m3u8 playlist', () => {
  assert.equal(isHlsUrl('https://cdn.example/clips/a/master.m3u8'), true);
});

test('isHlsUrl ignores case in the extension', () => {
  assert.equal(isHlsUrl('https://cdn.example/a.M3U8'), true);
});

test('isHlsUrl ignores a query string and fragment', () => {
  assert.equal(isHlsUrl('https://cdn.example/a.m3u8?token=abc#t=5'), true);
});

test('isHlsUrl judges a relative URL by its path', () => {
  assert.equal(isHlsUrl('clips/a.m3u8'), true);
  assert.equal(isHlsUrl('clips/a.mp4'), false);
});

test('isHlsUrl rejects other clips', () => {
  assert.equal(isHlsUrl('https://cdn.example/a.mp4'), false);
  assert.equal(isHlsUrl('https://cdn.example/a.webm'), false);
});

test('isHlsUrl is not fooled by .m3u8 outside the path', () => {
  assert.equal(isHlsUrl('https://cdn.example/a.mp4?src=b.m3u8'), false);
  assert.equal(isHlsUrl('https://cdn.example/a.mp4#b.m3u8'), false);
  assert.equal(isHlsUrl('https://a.m3u8/clip.mp4'), false);
});

test('isHlsUrl rejects empty and non-string input', () => {
  assert.equal(isHlsUrl(''), false);
  assert.equal(isHlsUrl(null), false);
  assert.equal(isHlsUrl(undefined), false);
});

test('Shaka is pinned to an exact version with a sha384 integrity hash', () => {
  assert.match(SHAKA_URL, /^https:\/\/cdn\.jsdelivr\.net\/npm\/shaka-player@\d+\.\d+\.\d+\/dist\/shaka-player\.hls/);
  assert.match(SHAKA_INTEGRITY, /^sha384-[A-Za-z0-9+/]{64}$/);
});
