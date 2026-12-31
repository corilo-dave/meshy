"use strict";

// Two separate choices, kept on this device. The theme only changes colours. The level
// changes what is shown, and the shapes and sizes that suit it. This runs before the page is
// drawn, so nothing flashes.

const THEME = localStorage.getItem("theme") === "dark" ? "dark" : "light";
const LEVEL = localStorage.getItem("level") === "advanced" ? "advanced" : "simple";
const ADVANCED = LEVEL === "advanced";
document.documentElement.dataset.theme = THEME;
document.documentElement.dataset.level = LEVEL;
const topic = () => (localStorage.getItem("bulletins") === "protest" ? "protest" : "emergency");
document.documentElement.dataset.topic = topic(); // the pigeons dress for it
document.querySelector("meta[name=theme-color]").content = THEME === "dark" ? "#14171a" : "#ffffff";

// The level was just changed with the mouse on the pigeon: where that was (switchLevel in simple.js).
const switchedAt = sessionStorage.getItem("switched at");
sessionStorage.removeItem("switched at");
if (switchedAt) document.documentElement.dataset.switched = "";
