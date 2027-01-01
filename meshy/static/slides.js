"use strict";

// Turns the slides of slides.html and meshy.html. The number in the address is the slide, so a reload or a
// link opens the same one. Nothing here needs the radio, the access code or the internet.

const $ = (id) => document.getElementById(id);
const slides = [...document.querySelectorAll("#canvas section")];
let at = 0;
// Meshy goes on where one left it: watchSlides in setup.js.
const settingUp = sessionStorage.getItem("open guide") === "radio";
if (settingUp) document.querySelector("header a").textContent = "Skip to setting up";
// The story leads to the first slideshow, and that to the second. But whoever is setting up has seen
// enough after the story.
const { onward, onwardWords, short } = document.body.dataset;
const enough = settingUp && Boolean(short);
// On the page on the web (tools/make_site.py) there is no Meshy to go back to, or to try.
const onWeb = Boolean(document.documentElement.dataset.site);
const HOME = onWeb ? "index.html" : "/";
const TRY = "Try it with pretend people";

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
  $("next").textContent = at < slides.length - 1 ? "Next" : enough ? TRY : onwardWords ? onwardWords : settingUp ? "Set up my two-way radio" : "Back to Meshy";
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
$("next").onclick = () => {
  if (at < slides.length - 1) return show(at + 1);
  if (enough) sessionStorage.setItem("open guide", "pretend");
  location.href = enough ? HOME : onward ?? HOME;
};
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

// On a phone held upright, a slide is too small to read. There it is a story to scroll through.
const upright = matchMedia("(max-width: 47.99rem) and (orientation: portrait)");

function tellStory() {
  const element = (tag, className, ...children) => {
    const made = document.createElement(tag);
    made.className = className;
    made.append(...children);
    return made;
  };
  const windows = [];
  const panels = slides.map((slide) => {
    const titles = [...slide.querySelectorAll(".covertext :is(h1, h2), .head h2")]; // the last slide has two
    const sub = slide.querySelector(".covertext .sub, .head .sub");
    const inside = slide.cloneNode(true);
    inside.hidden = false;
    inside.removeAttribute("id");
    inside.querySelector(".words").remove();
    const part = element("div", "window", element("div", "canvas", inside));
    part.ariaHidden = "true"; // the words say it
    windows.push([part, slide.dataset.phone.split(" ").map(Number)]);
    const words = slide.querySelector(".words");
    const more = element("details", "", element("summary", "", "Tell me more"), ...[...words.querySelectorAll("p")].map((p) => p.cloneNode(true)));
    const no911 = slide.querySelector(".n911");
    return element("article", `panel ${slide.className}`, ...titles.map((one) => one.cloneNode(true)), ...(sub ? [sub.cloneNode(true)] : []), part, ...(no911 ? [no911.cloneNode(true)] : []), more);
  });
  const end = (words, first, address, step) => {
    const button = element("button", first ? "first" : "", words);
    button.onclick = () => {
      if (step) sessionStorage.setItem("open guide", step); // Meshy goes on there
      location.href = address;
    };
    return button;
  };
  const home = settingUp ? "Set up my two-way radio" : "Back to Meshy";
  $("story").append(...panels, element("div", "story-end", ...(enough ? [end(TRY, true, HOME, "pretend"), end(home, false, HOME), end(onwardWords, false, onward)] : short && !onWeb && !sessionStorage.getItem("offline") ? [end(TRY, true, HOME, "pretend"), end(onwardWords, false, onward), end(home, false, HOME)] : onward ? [end(onwardWords, true, onward), end(home, false, HOME)] : [end(home, true, HOME)])));
  const size = () => {
    for (const [part, [x, y, width, height]] of windows) {
      const scale = $("story").clientWidth / width;
      part.style.height = `${height * scale}px`;
      part.firstChild.style.transform = `scale(${scale}) translate(${-x}px, ${-y}px)`;
    }
  };
  new ResizeObserver(size).observe($("story"));
  const seen = new IntersectionObserver((all) => all.forEach((one) => one.isIntersecting && one.target.classList.add("seen")), { threshold: 0.3 });
  for (const [part] of windows) seen.observe(part);
  const read = () => document.body.style.setProperty("--read", Math.min(1, scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight)));
  addEventListener("scroll", read, { passive: true });
}

function choose() {
  const scrolls = upright.matches;
  if (scrolls && !$("story").children.length) tellStory();
  document.body.classList.toggle("scrolls", scrolls);
  $("story").hidden = !scrolls;
  if (scrolls) return;
  fromAddress();
  fit();
}
new ResizeObserver(fit).observe($("stage"));
addEventListener("hashchange", () => upright.matches || fromAddress());
upright.addEventListener("change", choose);
choose();
