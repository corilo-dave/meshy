"use strict";

// Two separate choices, kept on this device. The theme only changes colours. The level
// changes what is shown, and the shapes and sizes that suit it. This runs before the page is
// drawn, so nothing flashes.

const THEME = localStorage.getItem("theme") === "dark" ? "dark" : "light";
const LEVEL = localStorage.getItem("level") === "advanced" ? "advanced" : "simple";
const ADVANCED = LEVEL === "advanced";
document.documentElement.dataset.theme = THEME;
document.documentElement.dataset.level = LEVEL;
document.querySelector("meta[name=theme-color]").content = THEME === "dark" ? "#14171a" : "#ffffff";

// The level was just changed with the mouse on the pigeon: where that was (switchLevel in simple.js).
const switchedAt = sessionStorage.getItem("switched at");
sessionStorage.removeItem("switched at");
if (switchedAt) document.documentElement.dataset.switched = "";

// The browser keeps this page, so that it opens without the computer (offline.js). So ask first of
// all whether there is a newer one. This is here, on its own, so that a fault elsewhere in an old
// page cannot keep it from being replaced.
const PAGE_VERSION = document.documentElement.dataset.page;
const startHash = location.hash; // with the access code, if it was scanned
function newerPage(version) {
  if (!version || version === PAGE_VERSION || sessionStorage.getItem("newer page") === version) return false;
  sessionStorage.setItem("newer page", version);
  if (startHash.startsWith("#code=")) history.replaceState(null, "", startHash);
  location.reload();
  return true;
}
fetch("/page", { cache: "no-store", signal: AbortSignal.timeout ? AbortSignal.timeout(5000) : undefined }).then(async (answer) => answer.ok && newerPage(await answer.text())).catch(() => {});
