"use strict";

// Turns the slides of slides.html and meshy.html. The number in the address is the slide, so a reload or a
// link opens the same one. Nothing here needs the radio, the access code or the internet.

const $ = (id) => document.getElementById(id);
const slides = [...document.querySelectorAll("#canvas section")];
let at = 0;
// Meshy goes on where one left it: watchSlides in setup.js.
const settingUp = sessionStorage.getItem("open guide") === "radio";
if (settingUp) document.querySelector("header a").textContent = "Skip to setting up";
const { onward, onwardWords } = document.body.dataset; // the first slideshow leads to the second

if (localStorage.getItem("theme") === "dark") document.documentElement.dataset.theme = "dark";

for (const part of document.querySelectorAll("[data-at]")) {
  const [left, top, width] = part.dataset.at.split(" ");
  part.style.left = `${left}px`;
  part.style.top = `${top}px`;
  if (width) part.style.width = `${width}px`;
}

function show(number) {
  at = Math.min(Math.max(number, 0), slides.length - 1);
  slides.forEach((slide, i) => { slide.hidden = i !== at; });
  $("words").replaceChildren(...slides[at].querySelector(".words").cloneNode(true).children);
  $("count").textContent = `${at + 1} of ${slides.length}`;
  $("back").disabled = at === 0;
  $("next").textContent = at < slides.length - 1 ? "Next" : onwardWords ? onwardWords : settingUp ? "Set up my two-way radio" : "Back to Meshy";
  history.replaceState(null, "", `#${at + 1}`);
}

const fromAddress = () => show((parseInt(location.hash.slice(1), 10) || 1) - 1);

/** The slide is as large as its place allows, and in the middle of a full screen. */
function fit() {
  const { clientWidth: width, clientHeight: height } = $("stage");
  const scale = Math.min(width / 1920, height / 1080);
  $("canvas").style.transform = `translate(${(width - 1920 * scale) / 2}px, ${(height - 1080 * scale) / 2}px) scale(${scale})`;
}

$("back").onclick = () => show(at - 1);
$("next").onclick = () => (at < slides.length - 1 ? show(at + 1) : (location.href = onward ?? "/"));
$("full").hidden = !document.fullscreenEnabled; // an iPhone has none
$("full").onclick = () => $("stage").requestFullscreen().catch(() => {});

const KEYS = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 };
addEventListener("keydown", (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey) return; // Alt and an arrow is the browser's own way back
  const step = KEYS[event.key] ?? (event.key === " " && document.fullscreenElement ? 1 : 0);
  if (!step) return;
  event.preventDefault();
  show(at + step);
});

let touched = null;
$("stage").addEventListener("touchstart", (event) => {
  const [finger] = event.touches;
  touched = event.touches.length === 1 ? [finger.clientX, finger.clientY] : null; // two fingers zoom
}, { passive: true });
$("stage").addEventListener("touchend", (event) => {
  if (!touched) return;
  const [finger] = event.changedTouches;
  const across = finger.clientX - touched[0];
  if (Math.abs(across) > 40 && Math.abs(across) > 2 * Math.abs(finger.clientY - touched[1])) show(at + (across < 0 ? 1 : -1));
  touched = null;
}, { passive: true });
$("stage").onclick = () => { if (document.fullscreenElement) show(at + 1); };

new ResizeObserver(fit).observe($("stage"));
addEventListener("hashchange", fromAddress);
fromAddress();
fit();
