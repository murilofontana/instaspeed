/* global chrome, InstaSpeedCore */
(function () {
  "use strict";

  const {
    PRESETS,
    STORAGE_KEY,
    DEFAULT_SETTINGS,
    normalizeSettings,
    stepSpeed,
    setSpeedState,
    toggleSpeedState,
    formatSpeed,
    isInstagramUrl
  } = InstaSpeedCore;

  let settings = normalizeSettings(DEFAULT_SETTINGS);
  let activeTab = null;
  let tabStatus = null;

  const els = {
    enabledToggle: document.getElementById("enabledToggle"),
    statusDot: document.getElementById("statusDot"),
    statusText: document.getElementById("statusText"),
    speedCard: document.getElementById("speedCard"),
    decBtn: document.getElementById("decBtn"),
    incBtn: document.getElementById("incBtn"),
    speedToggleBtn: document.getElementById("speedToggleBtn"),
    speedSlider: document.getElementById("speedSlider"),
    presetsGrid: document.getElementById("presetsGrid"),
    scopeAllBtn: document.getElementById("scopeAllBtn"),
    scopeStoriesBtn: document.getElementById("scopeStoriesBtn"),
    overlayToggle: document.getElementById("overlayToggle"),
    resetPosBtn: document.getElementById("resetPosBtn"),
    shortcutsToggle: document.getElementById("shortcutsToggle"),
    pitchToggle: document.getElementById("pitchToggle"),
    stepChoices: document.getElementById("stepChoices")
  };

  function buildPresets() {
    els.presetsGrid.textContent = "";
    for (const value of PRESETS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "preset-btn";
      btn.dataset.preset = String(value);
      btn.textContent = formatSpeed(value);
      btn.addEventListener("click", () => {
        saveSettings(setSpeedState(settings, value));
      });
      els.presetsGrid.appendChild(btn);
    }
  }

  function renderStatus() {
    els.statusDot.classList.remove("active", "standby");

    if (!activeTab || !isInstagramUrl(activeTab.url)) {
      els.statusText.textContent = "Inativo nesta aba — só atua no Instagram";
      return;
    }

    if (!settings.enabled) {
      els.statusDot.classList.add("standby");
      els.statusText.textContent = "Instagram detectado — extensão desativada";
      return;
    }

    if (tabStatus) {
      if (!tabStatus.scopeActive) {
        els.statusDot.classList.add("standby");
        els.statusText.textContent = "Aguardando Stories (escopo: Apenas Stories)";
        return;
      }
      els.statusDot.classList.add("active");
      const area = tabStatus.isStories ? "Stories" : "Instagram";
      const videos =
        tabStatus.videoCount === 1
          ? "1 vídeo"
          : tabStatus.videoCount > 1
            ? `${tabStatus.videoCount} vídeos`
            : "pronto";
      els.statusText.textContent = `Ativo em ${area} • ${videos}`;
      return;
    }

    els.statusDot.classList.add("active");
    els.statusText.textContent = "Ativo no Instagram (recarregue a aba se abriu antes)";
  }

  function render() {
    els.enabledToggle.checked = settings.enabled;
    els.speedCard.classList.toggle("disabled", !settings.enabled);

    els.speedToggleBtn.textContent = formatSpeed(settings.speed);
    els.speedToggleBtn.classList.toggle(
      "boosted",
      settings.enabled && Math.abs(settings.speed - 1.0) > 0.001
    );
    els.speedSlider.value = String(settings.speed);

    for (const btn of els.presetsGrid.querySelectorAll(".preset-btn")) {
      const val = Number(btn.dataset.preset);
      btn.classList.toggle("active", Math.abs(val - settings.speed) <= 0.001);
    }

    els.scopeAllBtn.classList.toggle("active", settings.scope === "all");
    els.scopeStoriesBtn.classList.toggle("active", settings.scope === "stories");

    els.overlayToggle.checked = settings.showOverlay;
    els.resetPosBtn.classList.toggle("hidden", !settings.overlayPosition);
    els.shortcutsToggle.checked = settings.shortcutsEnabled;
    els.pitchToggle.checked = settings.preservePitch;

    for (const chip of els.stepChoices.querySelectorAll(".mini-chip")) {
      const stepVal = Number(chip.dataset.step);
      chip.classList.toggle("active", Math.abs(stepVal - settings.step) <= 0.001);
    }

    renderStatus();
  }

  function saveSettings(next) {
    settings = normalizeSettings(next);
    render();
    chrome.storage.local.set({ [STORAGE_KEY]: settings }).catch(() => {});
  }

  async function refreshTabStatus() {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      activeTab = tab || null;
      tabStatus = null;
      if (activeTab && activeTab.id && isInstagramUrl(activeTab.url)) {
        try {
          tabStatus = await chrome.tabs.sendMessage(activeTab.id, { type: "GET_STATUS" });
        } catch {
          tabStatus = null;
        }
      }
    } catch {
      activeTab = null;
      tabStatus = null;
    }
    renderStatus();
  }

  function bindEvents() {
    els.enabledToggle.addEventListener("change", () => {
      saveSettings({ ...settings, enabled: els.enabledToggle.checked });
    });

    els.decBtn.addEventListener("click", () => {
      saveSettings(setSpeedState(settings, stepSpeed(settings.speed, -settings.step)));
    });

    els.incBtn.addEventListener("click", () => {
      saveSettings(setSpeedState(settings, stepSpeed(settings.speed, settings.step)));
    });

    els.speedToggleBtn.addEventListener("click", () => {
      saveSettings(toggleSpeedState(settings));
    });

    els.speedSlider.addEventListener("input", () => {
      saveSettings(setSpeedState(settings, Number(els.speedSlider.value)));
    });

    els.scopeAllBtn.addEventListener("click", () => {
      saveSettings({ ...settings, scope: "all" });
      setTimeout(refreshTabStatus, 80);
    });

    els.scopeStoriesBtn.addEventListener("click", () => {
      saveSettings({ ...settings, scope: "stories" });
      setTimeout(refreshTabStatus, 80);
    });

    els.overlayToggle.addEventListener("change", () => {
      saveSettings({ ...settings, showOverlay: els.overlayToggle.checked });
    });

    els.resetPosBtn.addEventListener("click", () => {
      saveSettings({ ...settings, overlayPosition: null, showOverlay: true });
      if (activeTab && activeTab.id && isInstagramUrl(activeTab.url)) {
        chrome.tabs.sendMessage(activeTab.id, { type: "RESET_OVERLAY_POSITION" }).catch(() => {});
      }
    });

    els.shortcutsToggle.addEventListener("change", () => {
      saveSettings({ ...settings, shortcutsEnabled: els.shortcutsToggle.checked });
    });

    els.pitchToggle.addEventListener("change", () => {
      saveSettings({ ...settings, preservePitch: els.pitchToggle.checked });
    });

    for (const chip of els.stepChoices.querySelectorAll(".mini-chip")) {
      chip.addEventListener("click", () => {
        saveSettings({ ...settings, step: Number(chip.dataset.step) });
      });
    }

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local" || !changes[STORAGE_KEY]) return;
      settings = normalizeSettings(changes[STORAGE_KEY].newValue);
      render();
    });
  }

  async function init() {
    buildPresets();
    bindEvents();

    try {
      const stored = await chrome.storage.local.get(STORAGE_KEY);
      if (stored && stored[STORAGE_KEY]) {
        settings = normalizeSettings(stored[STORAGE_KEY]);
      }
    } catch {
      // Fallback to defaults
    }

    render();
    await refreshTabStatus();
  }

  init();
})();
