// Gallery front end: drive the path-routed detail viewer over the works baked
// into the page. The index grid and each work page are static HTML generated at
// build time; this script powers the close-up viewer, keeps the URL truthful as
// the visitor moves between works, and reports views to analytics.
//
// Routing is path based: each work lives at <root>/<slug>/, and a work's
// alternate rendition is the same page with a #alternate fragment. The index is
// the full grid; a work page is a lean, single-subject page that this script
// upgrades into the same interactive viewer.

import { parseRoute, locationAction, closeAction } from './routing.js';
import { isHlsUrl, canPlayHlsNatively, loadShaka } from './hls.js';
import { physicalOrientation } from './orientation.js';

const viewer = document.getElementById('viewer');
const viewerImg = viewer.querySelector('.viewer__img');
const viewerVideo = viewer.querySelector('.viewer__video');
const viewerTitle = viewer.querySelector('.viewer__title');
const viewerDate = viewer.querySelector('.viewer__date');
const viewerAttribution = viewer.querySelector('.viewer__attribution');
const viewerAlt = viewer.querySelector('[data-alt]');

// The site name (e.g. "Gallery"), baked into every page as a meta tag. Used as
// the document title for the index and as the suffix for a work's title.
const siteNameMeta = document.querySelector('meta[name="application-name"]');
const SITE_NAME = siteNameMeta ? siteNameMeta.content : document.title;

// The document title for a work, matching the format its dedicated page uses so
// the tab, bookmarks, and history read the same whether the work was opened in
// the SPA or loaded cold.
function workDocTitle(item) {
  return `"${item.title}" · ${SITE_NAME}`;
}

// The dist root as an absolute URL, derived from this module's own URL so it is
// correct at any page depth and under any base path (no hard-coded site path).
// index.html loads app.js as "app.js"; a work page loads it as "../../app.js";
// both resolve to <root>/app.js, so import.meta.url yields the same root.
const ROOT = new URL('.', import.meta.url);
const ROOT_PATH = ROOT.pathname;
const INDEX_URL = ROOT.href;

// The index document carries the grid; a work document does not. This tells the
// close control whether it can hide the overlay in place or must navigate.
const isIndexDoc = !!document.getElementById('grid');

const state = {
  items: readManifest(),
  current: -1,
  rendition: 'main', // 'main' | 'alternate' — which rendition of `current` is shown
  lastFocus: null,
};

// The manifest is baked into the page as a JSON script element, so the viewer
// has its data with no fetch and no failure path.
function readManifest() {
  const el = document.getElementById('gallery-manifest');
  try {
    return JSON.parse(el.textContent);
  } catch {
    return [];
  }
}

function init() {
  window.addEventListener('popstate', onPopState);

  viewer.querySelector('[data-close]').addEventListener('click', close);
  viewer.querySelector('[data-prev]').addEventListener('click', () => step(-1));
  viewer.querySelector('[data-next]').addEventListener('click', () => step(1));
  viewerAlt.addEventListener('click', toggleRendition);
  viewer.addEventListener('click', (e) => {
    if (e.target === viewer) close();
  });
  document.addEventListener('keydown', onKeydown);
  // Fires when the device rotates, not when a desktop window is resized.
  if (screen.orientation) {
    screen.orientation.addEventListener('change', onOrientationChange);
  }
  document.addEventListener('fullscreenchange', onFullscreenChange);
  viewerVideo.addEventListener('loadedmetadata', onClipMetadata);

  // On the index, grid items are real links to work URLs; intercept clicks to
  // open the viewer in place instead of loading the standalone page.
  const grid = document.getElementById('grid');
  if (grid) grid.addEventListener('click', onGridClick);

  // Honor the current route on load: a work page opens straight into its work.
  // Nobody clicked, so a video does not autoplay, but it buffers so play is quick.
  syncToLocation('preload');
}

// ---- URL helpers -------------------------------------------------------

function assetUrl(rel) {
  return new URL(rel, ROOT).href;
}

function workUrl(slug) {
  return new URL(encodeURIComponent(slug) + '/', ROOT).href;
}

function indexOfSlug(slug) {
  return state.items.findIndex((it) => it.slug === slug);
}

// ---- Neighbor preloading -----------------------------------------------

// Images already asked for, and a hold on the Image objects so the browser does
// not collect them before the responses are cached.
const preloaded = new Set();
const preloadHold = [];

function preload(url) {
  if (!url || preloaded.has(url)) return;
  preloaded.add(url);
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  preloadHold.push(img);
}

// Warm the images the viewer is most likely to show next: the neighbors (which
// step to) and, for a work with an alternate, whichever rendition is not on
// screen (which the toggle swaps to). A neighbor that is a video contributes its
// poster still (`full`); clips themselves are never preloaded.
function preloadNeighbors(idx, rendition) {
  const n = state.items.length;
  if (n === 0) return;
  const cur = state.items[idx];
  preload(assetUrl(state.items[(idx + 1) % n].full));
  preload(assetUrl(state.items[(idx - 1 + n) % n].full));
  if (cur.alternate) {
    preload(assetUrl(rendition === 'main' ? cur.alternate.full : cur.full));
  }
}

// Run `cb` once the image has pixels: immediately if already cached, else on load.
function whenLoaded(img, cb) {
  if (img.complete && img.naturalWidth > 0) cb();
  else img.addEventListener('load', cb, { once: true });
}

// ---- Routing -----------------------------------------------------------

// Open or close the viewer to match the current location. On a work document
// that resolves to the index (e.g. the back button after the page was reloaded
// on a deep link, which fires popstate in this document instead of loading the
// index), there is no grid here to show, so load the real index rather than just
// hiding the overlay, which would strip back to the baked static figure.
// `clipMode` says how a video work starts (see attachClip).
function syncToLocation(clipMode) {
  const { slug, rendition } = parseRoute(location.pathname, location.hash, ROOT_PATH);
  const idx = slug ? indexOfSlug(slug) : -1;
  const action = locationAction(idx >= 0, isIndexDoc);
  if (action === 'open') {
    open(idx, rendition, clipMode);
    trackView();
  } else if (action === 'navigate') {
    location.replace(INDEX_URL); // replace, so the forward entry to the work survives
  } else {
    hide();
    trackView();
  }
}

// Back/forward is often a quick skim through history: a video landed on this way
// neither plays nor downloads until asked.
function onPopState() {
  syncToLocation('lazy');
}

function onGridClick(e) {
  // Let the browser handle modified clicks (new tab/window) and non-primary buttons.
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
    return;
  }
  const a = e.target.closest('a.work');
  if (!a) return;
  const { slug } = parseRoute(new URL(a.href).pathname, '', ROOT_PATH);
  if (!slug) return;
  const idx = indexOfSlug(slug);
  if (idx < 0) return;

  e.preventDefault();
  // Tag this entry so close() knows the (live) index is directly behind it.
  history.pushState({ indexBehind: true }, '', workUrl(slug));
  open(idx, 'main', 'autoplay');
  trackView();
}

// Report the current view to Google Analytics. Path routing via pushState never
// reloads the page, so the tag's automatic page_view is disabled (see the
// templates) and we send one per route ourselves, using the document title we
// just set. A no-op if the tag is absent.
function trackView() {
  if (typeof window.gtag !== 'function') return;
  window.gtag('event', 'page_view', {
    page_location: location.href,
    page_title: document.title,
  });
}

// ---- Detail viewer -----------------------------------------------------

// `clipMode` says how a video work starts: 'autoplay', 'preload' or 'lazy' (see
// attachClip). Image works ignore it.
function open(idx, rendition, clipMode = 'lazy') {
  const item = state.items[idx];
  if (!item) return;

  if (state.current === -1) {
    state.lastFocus = document.activeElement;
  }
  state.current = idx;
  state.rendition = rendition;

  // Stop and detach whatever was showing before swapping media in.
  resetViewerMedia();

  const showingAlt = rendition === 'alternate' && item.alternate;
  // Describe the media by the work's full a11y-text; the title is shown in the
  // caption below.
  const label = item.a11yText;

  if (item.video) {
    // Video entry: `full` is the poster still, shown until the clip plays. The
    // clip itself is attached once the viewer is up (below). The poster's
    // dimensions size the box so the still is not letterboxed, and fix its
    // width (still capped by the CSS max-width) so it never follows the decoded
    // frame: an adaptive stream switching renditions would otherwise resize the
    // player mid-play.
    viewerVideo.poster = assetUrl(item.full);
    viewerVideo.style.aspectRatio = `${item.width} / ${item.height}`;
    viewerVideo.style.width = `${item.width}px`;
    viewerVideo.setAttribute('aria-label', label);
    viewerVideo.hidden = false;
    viewerImg.hidden = true;
  } else {
    viewerImg.src = assetUrl(showingAlt ? item.alternate.full : item.full);
    viewerImg.alt = label;
    viewerImg.hidden = false;
    viewerVideo.hidden = true;
  }

  viewerTitle.textContent = `"${item.title}"`;
  viewerDate.textContent = item.date;
  viewerAttribution.textContent = item.attribution || '';

  // The toggle only exists for works that declare an alternate (never a video).
  // Its label is fixed; aria-pressed and the active style say which is live.
  viewerAlt.hidden = !item.alternate;
  viewerAlt.setAttribute('aria-pressed', showingAlt ? 'true' : 'false');

  // Keep the tab/bookmark/history title in step with the shown work, matching
  // the format the work's dedicated page uses.
  document.title = workDocTitle(item);

  viewer.hidden = false;
  document.body.classList.add('viewer-open');
  // Focus the clip, so the keyboard drives its controls (space plays and
  // pauses); otherwise the close button.
  (item.video ? viewerVideo : viewer.querySelector('[data-close]')).focus();

  if (item.video) attachClip(item.video, clipMode);

  // Once the focused media is ready, warm the neighbors so stepping and toggling
  // are instant, without competing with the focused image's own load. A video's
  // poster has no load event to wait on and is cheap, so warm immediately.
  if (item.video) preloadNeighbors(idx, rendition);
  else whenLoaded(viewerImg, () => preloadNeighbors(idx, rendition));
}

// Swap between the main rendition and the alternate by pushing a URL with (or
// without) the #alternate fragment, which re-opens the viewer in place. Pushing
// keeps the URL truthful and lets the back button undo the toggle. It does not
// carry the indexBehind tag, so close() still lands on the index rather than
// merely undoing the toggle.
function toggleRendition() {
  if (state.current === -1) return;
  const item = state.items[state.current];
  if (!item.alternate) return;
  const goingAlt = state.rendition === 'main';
  const url = new URL(location.href);
  url.hash = goingAlt ? 'alternate' : '';
  history.pushState({}, '', url.href);
  open(state.current, goingAlt ? 'alternate' : 'main');
  trackView();
}

// Stop and detach whichever medium was showing, so a clip never keeps playing
// or downloading once the viewer navigates away or closes.
function resetViewerMedia() {
  if (!viewerVideo.paused) viewerVideo.pause();
  viewerVideo.removeAttribute('poster');
  const player = clip && clip.player;
  if (clip) clip.abort.abort();
  clip = null;
  if (player) {
    // Shaka built the element's source (a MediaSource); let it take that down.
    const teardown = player
      .destroy()
      .catch((err) => console.error(err))
      .then(() => {
        if (shakaTeardown === teardown) shakaTeardown = null;
      });
    shakaTeardown = teardown;
  } else {
    viewerVideo.removeAttribute('src');
    viewerVideo.load(); // flush the media element so buffering stops
  }
  viewerImg.removeAttribute('src');
}

function hide() {
  document.title = SITE_NAME; // back to the index: restore the site title
  if (state.current === -1) return;
  state.current = -1;
  state.rendition = 'main';
  viewer.hidden = true;
  document.body.classList.remove('viewer-open');
  resetViewerMedia();
  if (state.lastFocus && document.contains(state.lastFocus)) {
    state.lastFocus.focus();
  }
  state.lastFocus = null;
}

// Close returns the visitor to the index. How depends on how they arrived
// (see closeAction): pop back to a live index entry, hide the overlay over the
// live grid, or navigate for real from a cold-loaded work page.
function close() {
  const action = closeAction(isIndexDoc, !!(history.state && history.state.indexBehind));
  if (action === 'navigate') {
    location.assign(INDEX_URL);
    return;
  }
  if (action === 'back') {
    history.back(); // onPopState hides the overlay and records the index view
    return;
  }
  if (location.href !== INDEX_URL) {
    history.pushState({}, '', INDEX_URL);
  }
  hide();
  trackView();
}

// Move to a neighbor (wrapping). Replace rather than push so the history depth
// stays flat while stepping and close() still returns straight to the index;
// preserve the indexBehind tag so that remains true after stepping.
function step(delta) {
  if (state.current === -1) return;
  const count = state.items.length;
  const nextIdx = (state.current + delta + count) % count;
  const carry = { indexBehind: !!(history.state && history.state.indexBehind) };
  history.replaceState(carry, '', workUrl(state.items[nextIdx].slug));
  open(nextIdx, 'main', 'autoplay'); // the visitor chose to move here, like a grid click
  trackView();
}

function onKeydown(e) {
  if (state.current === -1) return;
  if (e.key === 'Escape') close();
  else if (e.key === 'ArrowLeft') step(-1);
  else if (e.key === 'ArrowRight') step(1);
}

// Rotating to landscape while a clip is up takes it fullscreen; rotating back to
// portrait leaves. The Fullscreen spec lets a user-generated orientation change
// stand in for a click, so no gesture is needed. iPhone Safari has no element
// fullscreen, only the video's own webkitEnterFullscreen.
function onOrientationChange() {
  if (state.current === -1 || viewerVideo.hidden) return;
  const landscape = screen.orientation.type.startsWith('landscape');
  if (landscape && !clipFullscreen()) enterClipFullscreen();
  else if (!landscape && clipFullscreen()) exitClipFullscreen();
}

function clipFullscreen() {
  return document.fullscreenElement === viewerVideo || !!viewerVideo.webkitDisplayingFullscreen;
}

// Chromium on Android (Chrome, Brave, ...) locks the screen to landscape when a
// landscape video goes fullscreen, and mostly holds that lock until fullscreen
// ends. Turning the phone upright then neither rotates the screen nor fires an
// orientation change, so onOrientationChange could never leave. When rotation
// is what took the clip fullscreen, auto-rotate is evidently on, so release that
// lock and let the screen follow the device again. Fullscreen entered from the
// player's own button keeps the lock, so the clip still fills the screen there.
let rotatedIntoFullscreen = false;

function enterClipFullscreen() {
  try {
    if (viewerVideo.requestFullscreen) {
      viewerVideo
        .requestFullscreen()
        .then(() => {
          rotatedIntoFullscreen = true;
          releaseOrientationLock();
        })
        .catch(() => {});
    } else if (viewerVideo.webkitEnterFullscreen) {
      viewerVideo.webkitEnterFullscreen();
    }
  } catch {
    // Refused (e.g. no permission without a gesture): the inline player stays.
  }
}

// Chromium takes its lock in its own fullscreenchange handler, or on
// loadedmetadata if the clip had none yet; the timeout lands after either.
function releaseOrientationLock() {
  setTimeout(() => {
    if (!rotatedIntoFullscreen || document.fullscreenElement !== viewerVideo) return;
    try {
      screen.orientation.unlock();
    } catch {
      // No Screen Orientation API: there is no lock to release either.
    }
  }, 0);
}

function exitClipFullscreen() {
  try {
    if (document.fullscreenElement === viewerVideo) document.exitFullscreen().catch(() => {});
    else if (viewerVideo.webkitDisplayingFullscreen) viewerVideo.webkitExitFullscreen();
  } catch {
    // Already gone: nothing to undo.
  }
}

// Whatever way fullscreen was entered, also watch how the device is physically
// held, and leave when it turns from landscape to portrait. This covers the
// player's button, where Chromium's landscape lock stays in place. Browsers that
// withhold motion sensors (Brave) never fire this, so it is a supplement to the
// lock release above, not a replacement. Only that turn counts: entering
// fullscreen while the phone is still upright must not throw the visitor
// straight back out.
let heldAs = null;

function onFullscreenChange() {
  if (document.fullscreenElement === viewerVideo) {
    heldAs = null;
    window.addEventListener('deviceorientation', onDeviceOrientation);
  } else {
    rotatedIntoFullscreen = false;
    window.removeEventListener('deviceorientation', onDeviceOrientation);
  }
}

// A clip that had no metadata yet when it went fullscreen gets Chromium's lock
// only now; release it again if rotation is what took it fullscreen.
function onClipMetadata() {
  if (rotatedIntoFullscreen) releaseOrientationLock();
}

function onDeviceOrientation(e) {
  const now = physicalOrientation(e.beta, e.gamma);
  if (!now) return; // flat or diagonal: keep the last clear reading
  if (heldAs === 'landscape' && now === 'portrait') exitClipFullscreen();
  heldAs = now;
}

// ---- Clips -------------------------------------------------------------

// The clip on screen, if any: an AbortController that cancels setup still in
// flight once the viewer moves on, and the Shaka player driving the clip, if
// it is HLS in a browser that needs one.
let clip = null;

// While a Shaka player is still letting go of the video element, a promise that
// settles once it has; otherwise null. Giving the element a new source waits on
// it, so a teardown still finishing cannot clear the source of the clip that
// replaced it.
let shakaTeardown = null;

// Give the viewer's video element its clip. `mode` says how it starts:
//   'autoplay': play now. The visitor clicked or stepped to this work, so the
//               browser allows sound.
//   'preload':  buffer the start, but wait for the play button.
//   'lazy':     load nothing until the play button is pressed.
function attachClip(url, mode) {
  const session = { abort: new AbortController(), player: null };
  clip = session;
  viewerVideo.preload = mode === 'lazy' ? 'none' : 'auto';
  const start = () => {
    if (session.abort.signal.aborted) return;
    if (isHlsUrl(url) && !canPlayHlsNatively(viewerVideo)) {
      attachHls(url, session, mode);
      return;
    }
    viewerVideo.src = url;
    if (mode === 'autoplay') viewerVideo.play().catch(() => {}); // blocked: the visitor presses play
  };
  // Start synchronously when nothing is tearing down, so an autoplay call to
  // play() lands inside the click that asked for it, as Safari requires.
  if (shakaTeardown) shakaTeardown.then(start);
  else start();
}

// Play an HLS clip through Shaka Player. Attaching sets up Media Source
// Extensions, so the native controls work right away. In 'lazy' mode the
// playlist and its segments are not fetched until the visitor presses play;
// otherwise loading starts at once, and 'autoplay' then plays.
async function attachHls(url, session, mode) {
  const { signal } = session.abort;
  try {
    const shaka = await loadShaka();
    if (signal.aborted) return;
    if (!shaka.Player.isBrowserSupported()) {
      viewerVideo.src = url; // nothing better to try; the browser reports its own error
      return;
    }
    const player = new shaka.Player();
    session.player = player;
    player.addEventListener('error', (e) => console.error('HLS playback error', e.detail));
    await player.attach(viewerVideo);
    if (signal.aborted) return;
    if (mode === 'lazy' && viewerVideo.paused && !(await playRequested(signal))) return;
    await player.load(url);
    if (signal.aborted) return;
    // 'lazy' only got here because play was pressed. In 'preload', a press
    // during the load leaves the element unpaused, so it plays without help.
    if (mode !== 'preload' && viewerVideo.paused) viewerVideo.play().catch(() => {});
  } catch (err) {
    if (signal.aborted) return;
    console.error(err);
    // If Shaka never took the element, hand it the playlist anyway so the
    // browser shows its own "cannot play" state instead of a dead play button.
    if (!session.player) viewerVideo.src = url;
  }
}

// Resolves true when the video starts playing, or false if `signal` aborts first.
function playRequested(signal) {
  return new Promise((resolve) => {
    viewerVideo.addEventListener('play', () => resolve(true), { once: true, signal });
    signal.addEventListener('abort', () => resolve(false), { once: true });
  });
}

// Kick off last, once every module-level binding above (including the preload
// state) is initialized: on a work page, init() can synchronously open the
// viewer over an already-cached image and reach preload() during evaluation.
init();
