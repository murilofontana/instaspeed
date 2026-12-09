import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, "..");
const EXT_DIR = path.join(ROOT, "extension");
const core = require(path.join(EXT_DIR, "shared", "core.js"));

test("manifest.json restricts injection strictly to Instagram domains and references existing files", () => {
  const manifestPath = path.join(EXT_DIR, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.host_permissions, undefined);
  assert.deepEqual(manifest.content_scripts[0].matches, [
    "https://www.instagram.com/*",
    "https://instagram.com/*"
  ]);

  const referencedFiles = [
    manifest.action.default_popup,
    manifest.background.service_worker,
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
    ...manifest.content_scripts.flatMap((cs) => cs.js)
  ];

  for (const rel of referencedFiles) {
    const abs = path.join(EXT_DIR, rel);
    assert.ok(fs.existsSync(abs), `Missing file referenced in manifest.json: ${rel}`);
  }
});

test("speed clamping, stepping, formatting, and favorite toggle", () => {
  assert.equal(core.clampSpeed(0.1), 0.25);
  assert.equal(core.clampSpeed(9.9), 4.0);
  assert.equal(core.clampSpeed("invalid"), 1.0);
  assert.equal(core.stepSpeed(1.0, 0.25), 1.25);
  assert.equal(core.stepSpeed(1.1, 0.2), 1.3);
  assert.equal(core.formatSpeed(1), "1x");
  assert.equal(core.formatSpeed(1.5), "1.5x");
  assert.equal(core.formatSpeed(1.25), "1.25x");

  let s = core.normalizeSettings({ speed: 1.75, lastActiveSpeed: 1.75 });
  s = core.toggleSpeedState(s);
  assert.equal(s.speed, 1.0);
  assert.equal(s.lastActiveSpeed, 1.75);

  s = core.toggleSpeedState(s);
  assert.equal(s.speed, 1.75);
  assert.equal(s.lastActiveSpeed, 1.75);

  assert.equal(core.formatBadge({ enabled: false, speed: 2 }).text, "OFF");
  assert.equal(core.formatBadge({ enabled: true, speed: 1.25 }).text, "1.25");
  assert.equal(core.formatBadge({ enabled: true, speed: 1.5 }).text, "1.5x");
  assert.ok(core.formatBadge({ enabled: true, speed: 1.75 }).text.length <= 4);
});

test("Instagram URL, Stories path, and scope matching", () => {
  assert.equal(core.isInstagramUrl("https://www.instagram.com/stories/user/123/"), true);
  assert.equal(core.isInstagramUrl("https://instagram.com/reels/abc/"), true);
  assert.equal(core.isInstagramUrl("https://www.youtube.com/watch?v=123"), false);
  assert.equal(core.isInstagramUrl("https://x.com/home"), false);
  assert.equal(core.isInstagramUrl("https://evil-instagram.com/stories/"), false);

  assert.equal(core.isStoriesPath("/stories/user/123/"), true);
  assert.equal(core.isStoriesPath("/stories/highlights/999/"), true);
  assert.equal(core.isStoriesPath("/stories"), true);
  assert.equal(core.isStoriesPath("/reels/123/"), false);
  assert.equal(core.isStoriesPath("/"), false);

  const storiesOnly = core.normalizeSettings({ enabled: true, scope: "stories", speed: 2.0 });
  assert.equal(core.getEffectiveSpeed(storiesOnly, "/stories/user/1/"), 2.0);
  assert.equal(core.getEffectiveSpeed(storiesOnly, "/"), 1.0);

  const disabled = core.normalizeSettings({ enabled: false, scope: "all", speed: 2.0 });
  assert.equal(core.getEffectiveSpeed(disabled, "/stories/user/1/"), 1.0);
});

test("isEditableTarget blocks shortcuts in inputs, textareas, and Instagram contenteditable boxes", () => {
  assert.equal(core.isEditableTarget({ tagName: "INPUT", type: "text" }), true);
  assert.equal(core.isEditableTarget({ tagName: "TEXTAREA" }), true);
  assert.equal(core.isEditableTarget({ tagName: "DIV", isContentEditable: true }), true);
  assert.equal(
    core.isEditableTarget({
      tagName: "DIV",
      getAttribute: (attr) => (attr === "role" ? "textbox" : null)
    }),
    true
  );
  assert.equal(
    core.isEditableTarget(
      { tagName: "SPAN" },
      [{ tagName: "SPAN" }, { tagName: "DIV", getAttribute: (a) => (a === "contenteditable" ? "true" : null) }]
    ),
    true
  );
  assert.equal(core.isEditableTarget({ tagName: "INPUT", type: "range" }), false);
  assert.equal(core.isEditableTarget({ tagName: "VIDEO" }), false);
});

test("applyPlaybackRateSafe avoids redundant writes and enforces rate limiter against fight loops", () => {
  let writes = 0;
  let pitchWrites = 0;
  let _rate = 1.0;
  let _defRate = 1.0;
  let _pitch = true;

  const video = {
    get playbackRate() {
      return _rate;
    },
    set playbackRate(v) {
      writes += 1;
      _rate = v;
    },
    get defaultPlaybackRate() {
      return _defRate;
    },
    set defaultPlaybackRate(v) {
      _defRate = v;
    },
    get preservesPitch() {
      return _pitch;
    },
    set preservesPitch(v) {
      pitchWrites += 1;
      _pitch = v;
    }
  };

  let fakeNow = 10000;
  const limiter = core.createRateLimiter({ windowMs: 1000, maxHits: 3, maxViolations: 2, now: () => fakeNow });

  const first = core.applyPlaybackRateSafe(video, 1.75, true, limiter);
  assert.deepEqual(first, { changed: true, limited: false });
  assert.equal(writes, 1);
  assert.equal(pitchWrites, 0);

  // Calling again with identical rate must not write or consume rate-limiter quota
  for (let i = 0; i < 20; i += 1) {
    const noop = core.applyPlaybackRateSafe(video, 1.75, true, limiter);
    assert.deepEqual(noop, { changed: false, limited: false });
  }
  assert.equal(writes, 1);

  // Simulate hostile page repeatedly resetting playbackRate
  _rate = 1.0;
  assert.equal(core.applyPlaybackRateSafe(video, 1.75, true, limiter).limited, false); // hit 2
  _rate = 1.0;
  assert.equal(core.applyPlaybackRateSafe(video, 1.75, true, limiter).limited, false); // hit 3
  _rate = 1.0;
  assert.equal(core.applyPlaybackRateSafe(video, 1.75, true, limiter).limited, true); // hit 4 -> violation 1

  // Resetting on `emptied` clears ban/quota for recycled <video>
  limiter.reset(video);
  _rate = 1.0;
  assert.equal(core.applyPlaybackRateSafe(video, 1.75, true, limiter).limited, false);
  assert.equal(_rate, 1.75);
});

test("content.js integration: Stories flow, Instagram rate reset recovery, SPA scope switch, and DM typing guard", async () => {
  // Minimal deterministic browser harness for content.js
  const docListeners = new Map();
  const winListeners = new Map();
  const storageListeners = [];
  const messageListeners = [];
  const intervals = [];
  const storageData = {
    [core.STORAGE_KEY]: core.normalizeSettings({ speed: 1.5, scope: "all", enabled: true })
  };

  function addListener(map, type, fn) {
    if (!map.has(type)) map.set(type, []);
    map.get(type).push(fn);
  }
  function dispatch(map, type, event) {
    for (const fn of map.get(type) || []) {
      fn(event);
    }
  }

  function makeElement(tagName) {
    const attrs = new Map();
    const listeners = new Map();
    const classSet = new Set();
    const el = {
      nodeType: 1,
      tagName: tagName.toUpperCase(),
      isConnected: true,
      style: {},
      dataset: {},
      children: [],
      textContent: "",
      className: "",
      classList: {
        add: (...c) => c.forEach((x) => classSet.add(x)),
        remove: (...c) => c.forEach((x) => classSet.delete(x)),
        toggle: (c, force) => {
          if (force === undefined) {
            if (classSet.has(c)) classSet.delete(c);
            else classSet.add(c);
          } else if (force) {
            classSet.add(c);
          } else {
            classSet.delete(c);
          }
        },
        contains: (c) => classSet.has(c)
      },
      append: (...nodes) => el.children.push(...nodes),
      appendChild: (node) => {
        el.children.push(node);
        return node;
      },
      addEventListener: (t, fn) => addListener(listeners, t, fn),
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getBoundingClientRect: () => ({ left: 16, top: 600, width: 360, height: 640 }),
      getElementsByTagName: () => [],
      attachShadow: () => {
        const sr = makeElement("SHADOW-ROOT");
        el.shadowRoot = sr;
        return sr;
      }
    };
    if (el.tagName === "VIDEO") {
      el.playbackRate = 1.0;
      el.defaultPlaybackRate = 1.0;
      el.preservesPitch = true;
    }
    return el;
  }

  const videos = [];
  const docEl = makeElement("HTML");
  const mockLocation = { pathname: "/stories/friend/1001/" };

  const mockDocument = {
    hidden: false,
    activeElement: null,
    documentElement: docEl,
    createElement: (tag) => makeElement(tag),
    addEventListener: (t, fn) => addListener(docListeners, t, fn),
    getElementsByTagName: (tag) => (tag.toLowerCase() === "video" ? videos : [])
  };

  const mockChrome = {
    storage: {
      local: {
        get: async (key) => ({ [key]: storageData[key] }),
        set: async (obj) => {
          Object.assign(storageData, obj);
        }
      },
      onChanged: {
        addListener: (fn) => storageListeners.push(fn)
      }
    },
    runtime: {
      onMessage: {
        addListener: (fn) => messageListeners.push(fn)
      }
    }
  };

  class MockMutationObserver {
    constructor(cb) {
      this.cb = cb;
    }
    observe() {}
  }

  const sandbox = {
    console,
    Math,
    Number,
    String,
    Boolean,
    Object,
    Array,
    Set,
    WeakSet,
    WeakMap,
    Date,
    URL,
    Promise,
    setTimeout,
    clearTimeout,
    setInterval: (fn) => {
      intervals.push(fn);
      return intervals.length;
    },
    clearInterval: () => {},
    MutationObserver: MockMutationObserver,
    document: mockDocument,
    location: mockLocation,
    chrome: mockChrome,
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener: (t, fn) => addListener(winListeners, t, fn)
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(EXT_DIR, "shared", "core.js"), "utf8"), ctx);
  vm.runInContext(fs.readFileSync(path.join(EXT_DIR, "content.js"), "utf8"), ctx);

  // Let initial chrome.storage.local.get promise resolve
  await new Promise((r) => setImmediate(r));

  // 1. Story 1 video starts playing
  const storyVideo = makeElement("video");
  videos.push(storyVideo);
  dispatch(docListeners, "play", { type: "play", target: storyVideo });
  assert.equal(storyVideo.playbackRate, 1.5);
  assert.equal(storyVideo.defaultPlaybackRate, 1.5);

  // 2. Instagram tries to force playbackRate back to 1.0 mid-story
  storyVideo.playbackRate = 1.0;
  dispatch(docListeners, "ratechange", { type: "ratechange", target: storyVideo });
  assert.equal(storyVideo.playbackRate, 1.5);

  // 3. Story 2 recycles the same <video> element (emptied -> loadstart -> play)
  dispatch(docListeners, "emptied", { type: "emptied", target: storyVideo });
  storyVideo.playbackRate = 1.0;
  dispatch(docListeners, "loadstart", { type: "loadstart", target: storyVideo });
  dispatch(docListeners, "play", { type: "play", target: storyVideo });
  assert.equal(storyVideo.playbackRate, 1.5);

  // 4. User presses 'D' to speed up (+0.25x -> 1.75x)
  let prevented = false;
  dispatch(winListeners, "keydown", {
    code: "KeyD",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    isComposing: false,
    target: storyVideo,
    preventDefault: () => {
      prevented = true;
    },
    stopPropagation: () => {}
  });
  assert.equal(prevented, true);
  assert.equal(storyVideo.playbackRate, 1.75);

  // 5. User focuses Instagram Story reply box (contenteditable) and types 's' / 'r' -> MUST NOT trigger
  const replyBox = makeElement("div");
  replyBox.isContentEditable = true;
  mockDocument.activeElement = replyBox;
  let preventedInReply = false;
  dispatch(winListeners, "keydown", {
    code: "KeyS",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    isComposing: false,
    target: replyBox,
    composedPath: () => [replyBox],
    preventDefault: () => {
      preventedInReply = true;
    },
    stopPropagation: () => {}
  });
  assert.equal(preventedInReply, false);
  assert.equal(storyVideo.playbackRate, 1.75);
  mockDocument.activeElement = null;

  // 6. User presses 'R' to toggle 1x, then 'R' again to return to 1.75x
  const pressR = () =>
    dispatch(winListeners, "keydown", {
      code: "KeyR",
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      isComposing: false,
      target: storyVideo,
      preventDefault: () => {},
      stopPropagation: () => {}
    });
  pressR();
  assert.equal(storyVideo.playbackRate, 1.0);
  pressR();
  assert.equal(storyVideo.playbackRate, 1.75);

  // 7. User switches scope to "stories" and leaves Stories to Feed ("/") -> video resets to 1.0x
  const storiesOnly = core.normalizeSettings({ ...storageData[core.STORAGE_KEY], scope: "stories" });
  storageData[core.STORAGE_KEY] = storiesOnly;
  for (const fn of storageListeners) {
    fn({ [core.STORAGE_KEY]: { newValue: storiesOnly } }, "local");
  }
  assert.equal(storyVideo.playbackRate, 1.75); // Still in /stories/

  mockLocation.pathname = "/";
  intervals[0](); // Heartbeat detects SPA navigation to Feed
  assert.equal(storyVideo.playbackRate, 1.0);

  // 8. Re-entering Stories immediately restores 1.75x
  mockLocation.pathname = "/stories/other/2002/";
  intervals[0]();
  assert.equal(storyVideo.playbackRate, 1.75);

  // 9. Disabling extension restores 1.0x and stops overriding ratechange
  const disabledSettings = core.normalizeSettings({ ...storiesOnly, enabled: false });
  storageData[core.STORAGE_KEY] = disabledSettings;
  for (const fn of storageListeners) {
    fn({ [core.STORAGE_KEY]: { newValue: disabledSettings } }, "local");
  }
  assert.equal(storyVideo.playbackRate, 1.0);
  storyVideo.playbackRate = 1.25;
  dispatch(docListeners, "ratechange", { type: "ratechange", target: storyVideo });
  assert.equal(storyVideo.playbackRate, 1.25); // Extension stays hands-off when disabled
});
