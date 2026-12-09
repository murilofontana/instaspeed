/* global chrome, InstaSpeedCore */
(function () {
  "use strict";

  if (window.__instaspeedLoaded) return;
  window.__instaspeedLoaded = true;

  const {
    STORAGE_KEY,
    DEFAULT_SETTINGS,
    normalizeSettings,
    stepSpeed,
    setSpeedState,
    toggleSpeedState,
    formatSpeed,
    isStoriesPath,
    shouldApplyOnPath,
    getEffectiveSpeed,
    isEditableTarget,
    createRateLimiter,
    applyPlaybackRateSafe
  } = InstaSpeedCore;

  let settings = normalizeSettings(DEFAULT_SETTINGS);
  let settingsLoaded = false;
  let lastPathname = location.pathname;
  let wasScopeActive = false;

  const trackedVideos = new Set();
  const applyingVideos = new WeakSet();
  const rateLimiter = createRateLimiter({ windowMs: 5000, maxHits: 80, maxViolations: 3 });

  let mutationObserver = null;
  let overlayRefreshTimer = null;
  let toastTimer = null;

  // Overlay DOM references (isolated inside Shadow DOM)
  let hostEl = null;
  let shadowRoot = null;
  let pillEl = null;
  let speedBtnEl = null;
  let toastEl = null;

  function persistSettings(nextSettings) {
    settings = normalizeSettings(nextSettings);
    onSettingsUpdated();
    try {
      chrome.storage.local.set({ [STORAGE_KEY]: settings }).catch(() => {});
    } catch {
      // Ignore if extension context was invalidated after reload
    }
  }

  function isVideoElement(node) {
    return Boolean(node && node.nodeType === 1 && node.tagName === "VIDEO");
  }

  function applyToVideo(video, forcedSpeed) {
    if (!isVideoElement(video) || !video.isConnected) return;
    if (applyingVideos.has(video)) return;

    const target =
      typeof forcedSpeed === "number" ? forcedSpeed : getEffectiveSpeed(settings, location.pathname);

    applyingVideos.add(video);
    try {
      applyPlaybackRateSafe(video, target, settings.preservePitch, rateLimiter);
    } finally {
      applyingVideos.delete(video);
    }
  }

  function pruneDisconnectedVideos() {
    for (const video of trackedVideos) {
      if (!video.isConnected) {
        trackedVideos.delete(video);
      }
    }
  }

  function isScopeCurrentlyActive() {
    return settingsLoaded && shouldApplyOnPath(settings, location.pathname);
  }

  function scanExistingVideos(root) {
    const scope = root && typeof root.getElementsByTagName === "function" ? root : document;
    if (!scope || typeof scope.getElementsByTagName !== "function") return;
    const videos = scope.getElementsByTagName("video");
    const active = isScopeCurrentlyActive();
    for (let i = 0; i < videos.length; i += 1) {
      const video = videos[i];
      if (!trackedVideos.has(video)) {
        trackedVideos.add(video);
      }
      if (active) {
        applyToVideo(video);
      }
    }
  }

  function registerVideo(video) {
    if (!isVideoElement(video)) return;
    const isNew = !trackedVideos.has(video);
    if (isNew) {
      trackedVideos.add(video);
    }
    if (isScopeCurrentlyActive()) {
      applyToVideo(video);
    }
    if (isNew) {
      scheduleOverlayRefresh();
    }
  }

  function applyToAllVideos() {
    pruneDisconnectedVideos();
    scanExistingVideos(document);
    if (!isScopeCurrentlyActive()) return;
    for (const video of trackedVideos) {
      applyToVideo(video);
    }
  }

  function restoreNormalSpeed() {
    pruneDisconnectedVideos();
    scanExistingVideos(document);
    for (const video of trackedVideos) {
      rateLimiter.reset(video);
      applyToVideo(video, 1.0);
    }
  }

  function hasVisibleVideo() {
    pruneDisconnectedVideos();
    for (const video of trackedVideos) {
      if (!video.isConnected) continue;
      const rect = video.getBoundingClientRect();
      if (rect.width > 20 && rect.height > 20) {
        return true;
      }
    }
    return false;
  }

  function onSettingsUpdated() {
    const nowActive = isScopeCurrentlyActive();
    if (nowActive) {
      applyToAllVideos();
    } else if (wasScopeActive) {
      restoreNormalSpeed();
    }
    wasScopeActive = nowActive;
    updateOverlayUI();
  }

  function checkRouteChange() {
    if (location.pathname === lastPathname) return;
    lastPathname = location.pathname;
    const nowActive = isScopeCurrentlyActive();
    if (nowActive) {
      applyToAllVideos();
    } else if (wasScopeActive) {
      restoreNormalSpeed();
    }
    wasScopeActive = nowActive;
    scheduleOverlayRefresh();
  }

  // Capture media lifecycle events across the entire document.
  // Media events do not bubble, so capture: true catches every <video> reliably.
  const MEDIA_EVENTS = [
    "loadstart",
    "loadedmetadata",
    "loadeddata",
    "canplay",
    "play",
    "playing",
    "durationchange",
    "ratechange",
    "waiting",
    "emptied"
  ];

  function handleMediaEvent(event) {
    const target = event.target;
    if (!isVideoElement(target)) return;

    checkRouteChange();

    if (event.type === "emptied" || event.type === "loadstart") {
      // Instagram often recycles the same <video> node when advancing to the next story.
      rateLimiter.reset(target);
    }

    if (!trackedVideos.has(target)) {
      trackedVideos.add(target);
      scheduleOverlayRefresh();
    }

    if (isScopeCurrentlyActive()) {
      applyToVideo(target);
    }
  }

  for (const eventName of MEDIA_EVENTS) {
    document.addEventListener(eventName, handleMediaEvent, true);
  }

  // Lightweight MutationObserver to catch newly inserted <video> tags immediately.
  function startMutationObserver() {
    if (mutationObserver || !document.documentElement) return;
    mutationObserver = new MutationObserver((mutations) => {
      let foundMediaChange = false;
      for (let i = 0; i < mutations.length; i += 1) {
        const m = mutations[i];
        for (let j = 0; j < m.addedNodes.length; j += 1) {
          const node = m.addedNodes[j];
          if (node.nodeType !== 1) continue;
          if (node.tagName === "VIDEO") {
            registerVideo(node);
            foundMediaChange = true;
          } else if (typeof node.getElementsByTagName === "function") {
            const nested = node.getElementsByTagName("video");
            for (let k = 0; k < nested.length; k += 1) {
              registerVideo(nested[k]);
              foundMediaChange = true;
            }
          }
        }
        if (m.removedNodes.length > 0 && trackedVideos.size > 0) {
          foundMediaChange = true;
        }
      }
      if (foundMediaChange) {
        pruneDisconnectedVideos();
        scheduleOverlayRefresh();
      }
    });

    mutationObserver.observe(document.documentElement, {
      childList: true,
      subtree: true
    });
  }

  // =========================================================================
  // Isolated Shadow DOM Overlay + Toast (never mutates Instagram's React tree)
  // =========================================================================

  const OVERLAY_CSS = `
    :host {
      all: initial;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    }

    .pill {
      position: fixed;
      left: 16px;
      bottom: 16px;
      z-index: 2147483647;
      display: inline-flex;
      align-items: center;
      gap: 2px;
      height: 32px;
      padding: 0 5px;
      border-radius: 999px;
      background: rgba(18, 18, 22, 0.82);
      border: 1px solid rgba(255, 255, 255, 0.14);
      box-shadow: 0 6px 20px rgba(0, 0, 0, 0.38);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      color: #f4f4f5;
      opacity: 0.72;
      transition: opacity 150ms ease, border-color 150ms ease, transform 120ms ease;
      user-select: none;
      -webkit-user-select: none;
      touch-action: none;
      cursor: grab;
    }

    .pill:hover,
    .pill.dragging {
      opacity: 1;
      border-color: rgba(255, 255, 255, 0.28);
    }

    .pill.dragging {
      cursor: grabbing;
    }

    .pill.boosted {
      border-color: rgba(225, 48, 108, 0.55);
    }

    .pill.hidden {
      display: none;
    }

    .btn {
      all: unset;
      box-sizing: border-box;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      height: 24px;
      min-width: 24px;
      padding: 0 5px;
      border-radius: 999px;
      color: #e4e4e7;
      font-size: 13px;
      font-weight: 600;
      line-height: 1;
      cursor: pointer;
      transition: background 120ms ease, color 120ms ease;
    }

    .btn:hover {
      background: rgba(255, 255, 255, 0.14);
      color: #ffffff;
    }

    .btn:active {
      background: rgba(255, 255, 255, 0.22);
    }

    .speed-btn {
      min-width: 44px;
      padding: 0 7px;
      font-variant-numeric: tabular-nums;
      letter-spacing: -0.01em;
    }

    .pill.boosted .speed-btn {
      color: #ff6b9d;
    }

    .close-btn {
      min-width: 20px;
      width: 20px;
      height: 20px;
      font-size: 12px;
      color: rgba(244, 244, 245, 0.45);
      margin-left: 1px;
    }

    .pill:hover .close-btn {
      color: rgba(244, 244, 245, 0.85);
    }

    .toast {
      position: fixed;
      top: 22px;
      left: 50%;
      transform: translateX(-50%) translateY(-6px);
      z-index: 2147483647;
      padding: 6px 14px;
      border-radius: 999px;
      background: rgba(18, 18, 22, 0.88);
      border: 1px solid rgba(255, 255, 255, 0.18);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      color: #ffffff;
      font-size: 13px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      letter-spacing: 0.01em;
      pointer-events: none;
      opacity: 0;
      transition: opacity 140ms ease, transform 140ms ease;
    }

    .toast.visible {
      opacity: 1;
      transform: translateX(-50%) translateY(0);
    }
  `;

  function clampPositionToViewport(x, y, el) {
    const rect = el ? el.getBoundingClientRect() : { width: 120, height: 32 };
    const width = rect.width || 120;
    const height = rect.height || 32;
    const margin = 8;
    const maxX = Math.max(margin, window.innerWidth - width - margin);
    const maxY = Math.max(margin, window.innerHeight - height - margin);
    return {
      x: Math.round(Math.min(maxX, Math.max(margin, x))),
      y: Math.round(Math.min(maxY, Math.max(margin, y)))
    };
  }

  function applyOverlayPosition() {
    if (!pillEl) return;
    if (settings.overlayPosition) {
      const clamped = clampPositionToViewport(
        settings.overlayPosition.x,
        settings.overlayPosition.y,
        pillEl
      );
      pillEl.style.left = `${clamped.x}px`;
      pillEl.style.top = `${clamped.y}px`;
      pillEl.style.bottom = "auto";
    } else {
      pillEl.style.left = "16px";
      pillEl.style.top = "auto";
      pillEl.style.bottom = "16px";
    }
  }

  function stopEventPropagation(e) {
    e.stopPropagation();
  }

  function ensureOverlayMounted() {
    if (hostEl && hostEl.isConnected) return true;
    if (!document.documentElement) return false;

    hostEl = document.createElement("div");
    hostEl.id = "instaspeed-host";
    hostEl.style.cssText = "all: initial; position: fixed; z-index: 2147483647; pointer-events: none;";
    shadowRoot = hostEl.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = OVERLAY_CSS;

    pillEl = document.createElement("div");
    pillEl.className = "pill hidden";
    pillEl.style.pointerEvents = "auto";

    const decBtn = document.createElement("button");
    decBtn.type = "button";
    decBtn.className = "btn";
    decBtn.textContent = "−";
    decBtn.title = "Diminuir velocidade (S)";

    speedBtnEl = document.createElement("button");
    speedBtnEl.type = "button";
    speedBtnEl.className = "btn speed-btn";
    speedBtnEl.textContent = formatSpeed(settings.speed);
    speedBtnEl.title = "Alternar 1x / velocidade favorita (R)";

    const incBtn = document.createElement("button");
    incBtn.type = "button";
    incBtn.className = "btn";
    incBtn.textContent = "+";
    incBtn.title = "Aumentar velocidade (D)";

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "btn close-btn";
    closeBtn.textContent = "×";
    closeBtn.title = "Ocultar controle (pressione V para reexibir)";

    pillEl.append(decBtn, speedBtnEl, incBtn, closeBtn);

    toastEl = document.createElement("div");
    toastEl.className = "toast";

    shadowRoot.append(style, pillEl, toastEl);
    document.documentElement.appendChild(hostEl);

    // Prevent clicks on the pill from ever pausing/advancing Instagram Stories.
    for (const evt of ["mousedown", "mouseup", "click", "dblclick", "touchstart", "pointerup"]) {
      pillEl.addEventListener(evt, stopEventPropagation);
    }

    let dragState = null;

    pillEl.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      if (e.button !== 0) return;
      const rect = pillEl.getBoundingClientRect();
      dragState = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        originLeft: rect.left,
        originTop: rect.top,
        moved: false
      };
    });

    window.addEventListener(
      "pointermove",
      (e) => {
        if (!dragState || e.pointerId !== dragState.pointerId) return;
        const dx = e.clientX - dragState.startX;
        const dy = e.clientY - dragState.startY;
        if (!dragState.moved && Math.hypot(dx, dy) > 5) {
          dragState.moved = true;
          pillEl.classList.add("dragging");
        }
        if (dragState.moved) {
          const clamped = clampPositionToViewport(
            dragState.originLeft + dx,
            dragState.originTop + dy,
            pillEl
          );
          pillEl.style.left = `${clamped.x}px`;
          pillEl.style.top = `${clamped.y}px`;
          pillEl.style.bottom = "auto";
        }
      },
      true
    );

    window.addEventListener(
      "pointerup",
      (e) => {
        if (!dragState || e.pointerId !== dragState.pointerId) return;
        const wasMoved = dragState.moved;
        dragState = null;
        pillEl.classList.remove("dragging");
        if (wasMoved) {
          const rect = pillEl.getBoundingClientRect();
          const clamped = clampPositionToViewport(rect.left, rect.top, pillEl);
          persistSettings({ ...settings, overlayPosition: clamped });
          // Swallow the trailing click right after a drag gesture
          pillEl.dataset.justDragged = "1";
          setTimeout(() => {
            if (pillEl) delete pillEl.dataset.justDragged;
          }, 80);
        }
      },
      true
    );

    window.addEventListener(
      "pointercancel",
      (e) => {
        if (!dragState || e.pointerId !== dragState.pointerId) return;
        dragState = null;
        pillEl.classList.remove("dragging");
      },
      true
    );

    decBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (pillEl.dataset.justDragged) return;
      adjustSpeed(-settings.step, false);
    });

    incBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (pillEl.dataset.justDragged) return;
      adjustSpeed(settings.step, false);
    });

    speedBtnEl.addEventListener("click", (e) => {
      e.stopPropagation();
      if (pillEl.dataset.justDragged) return;
      toggleFavoriteSpeed(false);
    });

    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (pillEl.dataset.justDragged) return;
      persistSettings({ ...settings, showOverlay: false });
      showToast("Controle oculto (V para mostrar)");
    });

    applyOverlayPosition();
    return true;
  }

  function shouldShowOverlay() {
    if (!settingsLoaded || !settings.showOverlay) return false;
    if (!isScopeCurrentlyActive()) return false;
    // Keep pill steady throughout /stories/* even across photo stories (prevents flicker).
    if (isStoriesPath(location.pathname)) return true;
    return hasVisibleVideo();
  }

  function updateOverlayUI() {
    if (!ensureOverlayMounted()) return;
    const visible = shouldShowOverlay();
    pillEl.classList.toggle("hidden", !visible);

    const effective = getEffectiveSpeed(settings, location.pathname);
    speedBtnEl.textContent = formatSpeed(effective);
    pillEl.classList.toggle("boosted", Math.abs(effective - 1.0) > 0.001);
    applyOverlayPosition();
  }

  function scheduleOverlayRefresh() {
    if (overlayRefreshTimer) return;
    overlayRefreshTimer = setTimeout(() => {
      overlayRefreshTimer = null;
      updateOverlayUI();
    }, 120);
  }

  function showToast(text) {
    if (!ensureOverlayMounted()) return;
    toastEl.textContent = text;
    toastEl.classList.add("visible");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastTimer = null;
      if (toastEl) toastEl.classList.remove("visible");
    }, 850);
  }

  // =========================================================================
  // Speed Actions + Safe Keyboard Shortcuts
  // =========================================================================

  function adjustSpeed(delta, notify) {
    const nextVal = stepSpeed(settings.speed, delta);
    const next = setSpeedState(settings, nextVal);
    persistSettings(next);
    if (notify) {
      showToast(formatSpeed(next.speed));
    }
  }

  function toggleFavoriteSpeed(notify) {
    const next = toggleSpeedState(settings);
    persistSettings(next);
    if (notify) {
      showToast(formatSpeed(next.speed));
    }
  }

  function handleKeyDown(e) {
    if (!settings.shortcutsEnabled || !settings.enabled) return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    if (!isScopeCurrentlyActive()) return;

    const path = typeof e.composedPath === "function" ? e.composedPath() : null;
    if (isEditableTarget(e.target, path) || isEditableTarget(document.activeElement)) {
      return;
    }

    // Only intercept shortcuts when watching Stories or when a video is on screen.
    if (!isStoriesPath(location.pathname) && !hasVisibleVideo()) {
      return;
    }

    const code = e.code;
    if (code === "KeyS") {
      e.preventDefault();
      e.stopPropagation();
      adjustSpeed(-settings.step, true);
    } else if (code === "KeyD") {
      e.preventDefault();
      e.stopPropagation();
      adjustSpeed(settings.step, true);
    } else if (code === "KeyR") {
      e.preventDefault();
      e.stopPropagation();
      toggleFavoriteSpeed(true);
    } else if (code === "KeyV") {
      e.preventDefault();
      e.stopPropagation();
      const nextVisible = !settings.showOverlay;
      persistSettings({ ...settings, showOverlay: nextVisible });
      showToast(nextVisible ? `Controle visível (${formatSpeed(settings.speed)})` : "Controle oculto");
    }
  }

  window.addEventListener("keydown", handleKeyDown, true);
  window.addEventListener("popstate", checkRouteChange);
  window.addEventListener("hashchange", checkRouteChange);
  window.addEventListener("resize", () => {
    if (pillEl && !pillEl.classList.contains("hidden")) {
      applyOverlayPosition();
    }
  });

  // Gentle heartbeat (500ms when tab is visible): detects SPA route changes and re-enforces speed
  // if Instagram silently resets a video element after buffering/unmuting.
  setInterval(() => {
    if (document.hidden || !settingsLoaded) return;
    checkRouteChange();
    if (isScopeCurrentlyActive()) {
      applyToAllVideos();
    }
    updateOverlayUI();
  }, 500);

  // Sync live changes coming from popup or another Instagram tab.
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local" || !changes[STORAGE_KEY]) return;
    settingsLoaded = true;
    settings = normalizeSettings(changes[STORAGE_KEY].newValue);
    onSettingsUpdated();
  });

  // Answer live status requests from the extension popup.
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== "object") return false;
    if (msg.type === "GET_STATUS") {
      pruneDisconnectedVideos();
      scanExistingVideos(document);
      sendResponse({
        pathname: location.pathname,
        isStories: isStoriesPath(location.pathname),
        videoCount: trackedVideos.size,
        hasVisibleVideo: hasVisibleVideo(),
        scopeActive: isScopeCurrentlyActive(),
        effectiveSpeed: getEffectiveSpeed(settings, location.pathname)
      });
      return true;
    }
    if (msg.type === "RESET_OVERLAY_POSITION") {
      persistSettings({ ...settings, overlayPosition: null, showOverlay: true });
      showToast("Posição restaurada");
      sendResponse({ ok: true });
      return true;
    }
    return false;
  });

  // Bootstrap settings & DOM observer as early as possible.
  function bootstrapDom() {
    startMutationObserver();
    scanExistingVideos(document);
    updateOverlayUI();
  }

  if (document.documentElement) {
    bootstrapDom();
  } else {
    document.addEventListener("DOMContentLoaded", bootstrapDom, { once: true });
  }

  chrome.storage.local
    .get(STORAGE_KEY)
    .then((stored) => {
      if (stored && stored[STORAGE_KEY]) {
        settings = normalizeSettings(stored[STORAGE_KEY]);
      }
      settingsLoaded = true;
      onSettingsUpdated();
    })
    .catch(() => {
      settingsLoaded = true;
      onSettingsUpdated();
    });
})();
