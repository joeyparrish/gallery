// HLS playback support. Browsers that play HLS natively (Safari, and Chrome on
// every platform these days) get the playlist URL as the video's src, like any
// other clip. Browsers that do not (in practice, Firefox) get Shaka Player, which
// plays HLS through Media Source Extensions. Shaka is fetched on demand, only the
// first time such a browser opens an HLS work, so no other visit pays for it.

// The HLS-only build of Shaka Player (no DASH parser), in its ES2021 flavor:
// every browser that needs it runs ES2021, and it is smaller than the ES5 build.
// Pinned to an exact version and checked with Subresource Integrity, so a change
// on the CDN cannot alter what runs here. To upgrade, update both together; the
// hash is the file's sha384, base64 encoded.
export const SHAKA_URL =
  'https://cdn.jsdelivr.net/npm/shaka-player@5.3.8/dist/shaka-player.hls-es2021.js';
export const SHAKA_INTEGRITY =
  'sha384-L4EqWuHex4FpkMTgclvGw9pYd/3L86WGIMAy9u3aQuOLjabHDvn/I0KqhBTko0k0';

// True if the URL names an HLS playlist (its path ends in .m3u8, whatever the
// case, ignoring any query or fragment). Relative URLs are judged the same way.
export function isHlsUrl(url) {
  if (typeof url !== 'string' || url === '') return false;
  let pathname;
  try {
    pathname = new URL(url, 'https://base.invalid/').pathname;
  } catch {
    return false;
  }
  return pathname.toLowerCase().endsWith('.m3u8');
}

// True if this browser's media element plays HLS by itself.
export function canPlayHlsNatively(video) {
  return video.canPlayType('application/vnd.apple.mpegurl') !== '';
}

// Load Shaka Player once, resolving to the `shaka` namespace it defines. A failed
// load is forgotten, so the next HLS work tries again rather than inheriting the
// failure.
let shakaPromise = null;

export function loadShaka() {
  if (!shakaPromise) {
    shakaPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = SHAKA_URL;
      script.integrity = SHAKA_INTEGRITY;
      script.crossOrigin = 'anonymous'; // required for the integrity check
      script.async = true;
      script.addEventListener('load', () => {
        const { shaka } = window;
        if (!shaka) {
          reject(new Error('Shaka Player loaded but did not define `shaka`'));
          return;
        }
        shaka.polyfill.installAll();
        resolve(shaka);
      });
      script.addEventListener('error', () => {
        script.remove();
        reject(new Error(`Failed to load Shaka Player from ${SHAKA_URL}`));
      });
      document.head.appendChild(script);
    }).catch((err) => {
      shakaPromise = null;
      throw err;
    });
  }
  return shakaPromise;
}
