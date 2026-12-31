"use strict";

// Two separate choices, kept on this device. The theme only changes colours. The level
// changes what is shown, and the shapes and sizes that suit it. This runs before the page is
// drawn, so nothing flashes.

const THEME = localStorage.getItem("theme") === "dark" ? "dark" : "light";
const LEVEL = localStorage.getItem("level") === "advanced" ? "advanced" : "simple";
const ADVANCED = LEVEL === "advanced";
// Bulletins need the map to be of real use, so the basic screen only has them if somebody wants.
const BULLETINS = ADVANCED || localStorage.getItem("basic bulletins") === "on";
document.documentElement.dataset.theme = THEME;
document.documentElement.dataset.level = LEVEL;
const topic = () => (localStorage.getItem("bulletins") === "protest" ? "protest" : "emergency");
document.documentElement.dataset.bulletins = BULLETINS ? "on" : "off";
document.documentElement.dataset.topic = topic(); // the pigeons dress for it
document.querySelector("meta[name=theme-color]").content = THEME === "dark" ? "#14171a" : "#ffffff";
