/* global importScripts, chrome, InstaSpeedCore */
importScripts("shared/core.js");

const { STORAGE_KEY, normalizeSettings, formatBadge } = InstaSpeedCore;

function updateBadge(settings) {
  const { text, color } = formatBadge(settings);
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color });
  if (chrome.action.setBadgeTextColor) {
    chrome.action.setBadgeTextColor({ color: "#ffffff" });
  }
}

async function initSettings() {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  const normalized = normalizeSettings(stored[STORAGE_KEY]);
  if (!stored[STORAGE_KEY]) {
    await chrome.storage.local.set({ [STORAGE_KEY]: normalized });
  }
  updateBadge(normalized);
}

chrome.runtime.onInstalled.addListener(() => {
  initSettings().catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  initSettings().catch(() => {});
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local" || !changes[STORAGE_KEY]) return;
  const next = normalizeSettings(changes[STORAGE_KEY].newValue);
  updateBadge(next);
});

// Ensure badge stays synchronized whenever the service worker wakes up.
initSettings().catch(() => {});
