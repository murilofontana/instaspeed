(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.InstaSpeedCore = api;
})(typeof globalThis !== "undefined" ? globalThis : self, function () {
  "use strict";

  const MIN_SPEED = 0.25;
  const MAX_SPEED = 4.0;
  const PRESETS = Object.freeze([1, 1.25, 1.5, 1.75, 2, 2.5, 3]);
  const STORAGE_KEY = "instaspeed_settings";

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    speed: 1.5,
    lastActiveSpeed: 1.5,
    step: 0.25,
    scope: "all", // "all" | "stories"
    showOverlay: true,
    shortcutsEnabled: true,
    preservePitch: true,
    overlayPosition: null
  });

  function clampSpeed(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return 1.0;
    const clamped = Math.min(MAX_SPEED, Math.max(MIN_SPEED, num));
    return Math.round(clamped * 100) / 100;
  }

  function clampStep(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return DEFAULT_SETTINGS.step;
    const clamped = Math.min(1.0, Math.max(0.05, num));
    return Math.round(clamped * 100) / 100;
  }

  function normalizeOverlayPosition(pos) {
    if (!pos || typeof pos !== "object") return null;
    const x = Number(pos.x);
    const y = Number(pos.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x: Math.round(x), y: Math.round(y) };
  }

  function normalizeSettings(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const speed = clampSpeed(src.speed !== undefined ? src.speed : DEFAULT_SETTINGS.speed);
    const lastCandidate = clampSpeed(
      src.lastActiveSpeed !== undefined ? src.lastActiveSpeed : DEFAULT_SETTINGS.lastActiveSpeed
    );
    const lastActiveSpeed = Math.abs(lastCandidate - 1.0) > 0.001 ? lastCandidate : 1.5;

    return {
      enabled: typeof src.enabled === "boolean" ? src.enabled : DEFAULT_SETTINGS.enabled,
      speed,
      lastActiveSpeed,
      step: clampStep(src.step !== undefined ? src.step : DEFAULT_SETTINGS.step),
      scope: src.scope === "stories" ? "stories" : "all",
      showOverlay: typeof src.showOverlay === "boolean" ? src.showOverlay : DEFAULT_SETTINGS.showOverlay,
      shortcutsEnabled:
        typeof src.shortcutsEnabled === "boolean" ? src.shortcutsEnabled : DEFAULT_SETTINGS.shortcutsEnabled,
      preservePitch: typeof src.preservePitch === "boolean" ? src.preservePitch : DEFAULT_SETTINGS.preservePitch,
      overlayPosition: normalizeOverlayPosition(src.overlayPosition)
    };
  }

  function stepSpeed(currentSpeed, delta) {
    return clampSpeed(clampSpeed(currentSpeed) + Number(delta || 0));
  }

  function setSpeedState(settings, nextSpeed) {
    const normalized = normalizeSettings(settings);
    const speed = clampSpeed(nextSpeed);
    const lastActiveSpeed = Math.abs(speed - 1.0) > 0.001 ? speed : normalized.lastActiveSpeed;
    return {
      ...normalized,
      speed,
      lastActiveSpeed
    };
  }

  function toggleSpeedState(settings) {
    const normalized = normalizeSettings(settings);
    if (Math.abs(normalized.speed - 1.0) > 0.001) {
      return {
        ...normalized,
        speed: 1.0,
        lastActiveSpeed: normalized.speed
      };
    }
    const target = Math.abs(normalized.lastActiveSpeed - 1.0) > 0.001 ? normalized.lastActiveSpeed : 1.5;
    return {
      ...normalized,
      speed: clampSpeed(target),
      lastActiveSpeed: clampSpeed(target)
    };
  }

  function formatSpeed(value) {
    const clean = clampSpeed(value);
    return `${Number(clean.toFixed(2))}x`;
  }

  function formatBadge(settings) {
    const normalized = normalizeSettings(settings);
    if (!normalized.enabled) {
      return { text: "OFF", color: "#52525b" };
    }
    const s = normalized.speed;
    if (Math.abs(s - 1.0) <= 0.001) {
      return { text: "1x", color: "#3f3f46" };
    }
    const full = formatSpeed(s);
    const text = full.length <= 4 ? full : String(Number(s.toFixed(2))).slice(0, 4);
    return { text, color: "#e1306c" };
  }

  function isInstagramHost(hostname) {
    const host = String(hostname || "").toLowerCase();
    return host === "www.instagram.com" || host === "instagram.com";
  }

  function isInstagramUrl(url) {
    if (!url || typeof url !== "string") return false;
    try {
      const parsed = new URL(url);
      return (parsed.protocol === "https:" || parsed.protocol === "http:") && isInstagramHost(parsed.hostname);
    } catch {
      return false;
    }
  }

  function isStoriesPath(pathname) {
    return /^\/stories(\/|$)/i.test(String(pathname || ""));
  }

  function shouldApplyOnPath(settings, pathname) {
    const normalized = normalizeSettings(settings);
    if (!normalized.enabled) return false;
    if (normalized.scope === "stories") {
      return isStoriesPath(pathname);
    }
    return true;
  }

  function getEffectiveSpeed(settings, pathname) {
    const normalized = normalizeSettings(settings);
    return shouldApplyOnPath(normalized, pathname) ? normalized.speed : 1.0;
  }

  const EDITABLE_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);
  const EDITABLE_ROLES = new Set(["textbox", "searchbox", "combobox"]);
  const EDITABLE_SELECTOR =
    'input, textarea, select, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"], [role="textbox"], [role="searchbox"], [role="combobox"]';

  function isSingleNodeEditable(node) {
    if (!node || typeof node !== "object") return false;
    const tag = typeof node.tagName === "string" ? node.tagName.toUpperCase() : "";
    if (EDITABLE_TAGS.has(tag)) {
      const inputType = typeof node.type === "string" ? node.type.toLowerCase() : "";
      if (tag === "INPUT" && (inputType === "range" || inputType === "button" || inputType === "checkbox" || inputType === "radio")) {
        return false;
      }
      return true;
    }
    if (node.isContentEditable === true) return true;
    if (typeof node.getAttribute === "function") {
      const ce = node.getAttribute("contenteditable");
      if (ce === "" || ce === "true" || ce === "plaintext-only") return true;
      const role = (node.getAttribute("role") || "").toLowerCase();
      if (EDITABLE_ROLES.has(role)) return true;
    }
    if (typeof node.closest === "function") {
      try {
        if (node.closest(EDITABLE_SELECTOR)) return true;
      } catch {
        // Ignore non-Element nodes
      }
    }
    return false;
  }

  function isEditableTarget(target, composedPath) {
    if (Array.isArray(composedPath)) {
      for (const node of composedPath) {
        if (isSingleNodeEditable(node)) return true;
      }
    }
    return isSingleNodeEditable(target);
  }

  function createRateLimiter(options) {
    const cfg = options || {};
    const windowMs = typeof cfg.windowMs === "number" ? cfg.windowMs : 5000;
    const maxHits = typeof cfg.maxHits === "number" ? cfg.maxHits : 80;
    const maxViolations = typeof cfg.maxViolations === "number" ? cfg.maxViolations : 3;
    const now = typeof cfg.now === "function" ? cfg.now : Date.now;

    const stateMap = new WeakMap();

    function check(elem) {
      if (!elem || typeof elem !== "object") return true;
      let state = stateMap.get(elem);
      if (!state) {
        state = { bucket: 0, count: 0, violations: 0, banned: false };
        stateMap.set(elem, state);
      }
      if (state.banned) return true;

      const bucket = Math.floor(now() / windowMs);
      if (state.bucket !== bucket) {
        state.bucket = bucket;
        state.count = 1;
        return false;
      }

      state.count += 1;
      if (state.count > maxHits) {
        if (state.count === maxHits + 1) {
          state.violations += 1;
          if (state.violations >= maxViolations) {
            state.banned = true;
          }
        }
        return true;
      }
      return false;
    }

    function reset(elem) {
      if (elem && typeof elem === "object") {
        stateMap.delete(elem);
      }
    }

    return { check, reset };
  }

  function applyPlaybackRateSafe(video, targetSpeed, preservePitch, rateLimiter) {
    if (!video || typeof video !== "object") {
      return { changed: false, limited: false };
    }

    const speed = clampSpeed(targetSpeed);
    const desiredPitch = Boolean(preservePitch);

    const rateDiff = Math.abs(Number(video.playbackRate) - speed) > 0.001;
    const defaultDiff = Math.abs(Number(video.defaultPlaybackRate) - speed) > 0.001;

    let changed = false;

    if (rateDiff || defaultDiff) {
      if (rateLimiter && rateLimiter.check(video)) {
        return { changed: false, limited: true };
      }

      if (defaultDiff) {
        try {
          video.defaultPlaybackRate = speed;
          changed = true;
        } catch {
          // Ignore detached or restricted media state
        }
      }

      if (rateDiff) {
        try {
          video.playbackRate = speed;
          changed = true;
        } catch {
          // Ignore detached or restricted media state
        }
      }
    }

    try {
      if ("preservesPitch" in video && video.preservesPitch !== desiredPitch) {
        video.preservesPitch = desiredPitch;
      }
      if ("webkitPreservesPitch" in video && video.webkitPreservesPitch !== desiredPitch) {
        video.webkitPreservesPitch = desiredPitch;
      }
      if ("mozPreservesPitch" in video && video.mozPreservesPitch !== desiredPitch) {
        video.mozPreservesPitch = desiredPitch;
      }
    } catch {
      // Optional browser property
    }

    return { changed, limited: false };
  }

  return {
    MIN_SPEED,
    MAX_SPEED,
    PRESETS,
    STORAGE_KEY,
    DEFAULT_SETTINGS,
    clampSpeed,
    clampStep,
    normalizeSettings,
    stepSpeed,
    setSpeedState,
    toggleSpeedState,
    formatSpeed,
    formatBadge,
    isInstagramHost,
    isInstagramUrl,
    isStoriesPath,
    shouldApplyOnPath,
    getEffectiveSpeed,
    isEditableTarget,
    createRateLimiter,
    applyPlaybackRateSafe
  };
});
