"use strict";

// What every other script of the page uses: making elements, talking to the PC, times, sheets
// and short notes. Loaded right after theme.js.
//
// Names and messages come from strangers on the mesh. Only ever show them with textContent,
// which is what make() does.

const $ = (id) => document.getElementById(id);

function make(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "data") Object.assign(element.dataset, value);
    else element[key] = value;
  }
  element.append(...children);
  return element;
}

function draw(tag, props = {}, ...children) {
  const element = document.createElementNS(document.querySelector("svg").namespaceURI, tag);
  for (const [key, value] of Object.entries(props)) element.setAttribute(key, value);
  element.append(...children);
  return element;
}

/** A drawing of one line, in the colour of the words beside it. */
const lineIcon = (d, props = {}) => draw("svg", { viewBox: "0 0 24 24", "aria-hidden": "true", ...props }, draw("path", { d }));

const batteryWords = (volts) => (volts < 3.5 ? "nearly empty" : volts < 3.7 ? "getting low" : "fine");
/** How full the battery of a radio is, as a picture: from 3.3 to 4.2 V, which is empty to full for one lithium
 *  cell. No percentage: it would promise more than a voltage can tell. */
function batteryIcon(volts, when_ = "") {
  const words = `Battery ${batteryWords(volts)}, ${volts.toFixed(2)} V${when_}`;
  const icon = make("span", { className: `battery ${volts < 3.5 ? "bad" : volts < 3.7 ? "poor" : "good"}`, role: "img", ariaLabel: words, title: words }, make("i"));
  icon.firstChild.style.width = `${Math.max(0.06, Math.min(1, (volts - 3.3) / 0.9)) * 100}%`;
  return icon;
}

// Parts of the page are drawn again while someone is using them. What had the focus, by its
// data-focus, gets it back.
const focusedIn = (box) => (box.contains(document.activeElement) ? document.activeElement.dataset.focus : undefined);
const refocus = (box, key) => key && box.querySelector(`[data-focus="${CSS.escape(key)}"]`)?.focus();

const contactBy = (key) => state?.people.contacts.find((p) => p.public_key === key);
const chatBy = (id) => state?.conversations.find((c) => c.id === id);
/** Whom a private chat is with, by the id of the chat. */
const contactIn = (chat) => (chat?.startsWith("dm-") ? contactBy(chat.slice(3)) : undefined);

// crypto.randomUUID() needs HTTPS, and this page is plain HTTP.
function uuid() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

// Talking to the PC

class Unreachable extends Error {
  constructor() {
    super("Can’t reach the PC. Check your Wi-Fi.");
  }
}

/** `really` also asks the PC while the page is offline. */
async function api(method, path, body, really = false) {
  if (offline && !really) return askCopy(method, path);
  let response;
  try {
    response = await fetch("/api" + path, {
      method,
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined,
    });
  } catch {
    setReachable(false);
    throw new Unreachable();
  }
  setReachable(true);
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (response.ok) return data;
  if (response.status === 401 && path !== "/login") showLogin();
  throw new Error(data.error?.message || "Something went wrong on the PC.");
}

// Times

// Making one of these is slow, and a long chat needs hundreds of times.
const TIME = new Intl.DateTimeFormat([], { hour: "numeric", minute: "2-digit" });
const DATE = new Intl.DateTimeFormat([], { day: "numeric", month: "short" });
const DATE_AND_YEAR = new Intl.DateTimeFormat([], { day: "numeric", month: "short", year: "numeric" });
const DAY = 86400;

let clockGap = 0; // how far this device's clock is behind the PC's
const now = () => Date.now() / 1000 + clockGap;

// Everything is kept in UTC and shown in the time of this device. Some browsers hide their time zone
// and say that they are in UTC. Then it is the time of the PC, which is in the same home.
let zoneGap = 0; // seconds
const setZone = (offset) => (zoneGap = new Date().getTimezoneOffset() === 0 ? offset * 60 : 0);
const clock = (seconds) => TIME.format((seconds + zoneGap) * 1000);

function dayName(seconds) {
  const date = new Date((seconds + zoneGap) * 1000);
  const today = new Date(Date.now() + zoneGap * 1000);
  const days = Math.round((new Date(today).setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 864e5);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return (date.getFullYear() === today.getFullYear() ? DATE : DATE_AND_YEAR).format(date);
}

function ago(seconds) {
  const passed = Math.max(0, Math.round(now() - seconds));
  if (passed < 5) return "just now";
  if (passed < 60) return `${passed} s ago`;
  if (passed < 3600) return `${Math.floor(passed / 60)} min ago`;
  return `${dayName(seconds)} at ${clock(seconds)}`;
}

/** For something that one waits for: "at 3:27 pm, 2 hours ago", with the day if it was not today. */
function since(seconds) {
  const hours = Math.floor((now() - seconds) / 3600);
  const day = dayName(seconds);
  const passed = hours < 1 ? ago(seconds) : hours < 48 ? `${hours} ${hours === 1 ? "hour" : "hours"} ago` : `${Math.floor(hours / 24)} days ago`;
  return `${day === "Today" ? "" : `${day === "Yesterday" ? "yesterday" : `on ${day}`} `}at ${clock(seconds)}, ${passed}`;
}

// Tips: what explains itself once, until somebody has seen it on this device. The settings bring them back.
const TIPS = ["advanced", "got it"];
const knows = (tip) => localStorage.getItem(`knows ${tip}`) !== null;
const learn = (tip) => localStorage.setItem(`knows ${tip}`, "yes");

const quiet = (textContent) => make("p", { className: "quiet", textContent });

function choice(title, about, onclick) {
  const button = make("button", { type: "button", className: "choice", onclick }, ...[title].flat());
  if (about) button.append(make("small", { textContent: about }));
  return button;
}

const HOLD_FOR = 3000; // as long as the colour takes to fill it (app.css)

/** A button for what should not happen by accident. It says “Press and hold to …” and then `what`, such as
 *  “remove Ann”, and below it `about` has what that means (the owner’s wish). It fills with colour while it is held,
 *  and acts once it is full. Letting go stops it, and a short press says how it works. The space
 *  bar or Enter can be held as well. It takes the place of a page that asks "Are you sure?". */
function holdChoice(what, about, action) {
  const words = make("small", { textContent: about });
  words.setAttribute("role", "status");
  const button = make("button", { type: "button", className: "hold", textContent: `Press and hold to ${what}` });
  let timer = 0;
  const stop = () => {
    if (!timer) return;
    clearTimeout(timer);
    timer = 0;
    button.classList.remove("holding");
    words.textContent = "Nothing happened. Press and hold for 3 seconds, until it is full.";
  };
  const start = () => {
    if (timer || button.disabled) return;
    words.style.minHeight = `${words.offsetHeight}px`; // or the page moves, and the button with it from under the finger
    button.classList.add("holding");
    words.textContent = "Keep holding…";
    timer = setTimeout(async () => {
      timer = 0;
      if (!button.isConnected) return;
      button.disabled = true;
      words.textContent = "One moment…";
      try {
        await action();
      } catch (error) {
        words.textContent = error.message;
      }
      button.disabled = false;
      button.classList.remove("holding");
    }, HOLD_FOR);
  };
  button.onpointerdown = (event) => event.button === 0 && start();
  button.onpointerup = button.onpointerleave = button.onpointercancel = button.onblur = stop;
  // On a phone a finger never keeps still. Without these, that would scroll and end the press, or
  // bring up a menu.
  button.addEventListener("touchstart", (event) => event.cancelable && event.preventDefault(), { passive: false });
  button.oncontextmenu = (event) => event.preventDefault();
  button.onkeydown = (event) => {
    if (event.key !== " " && event.key !== "Enter") return;
    event.preventDefault();
    start();
  };
  button.onkeyup = stop;
  return make("div", { className: "hold-box" }, button, words);
}

/** While the computer or the radio works on it, the button says so, and after some seconds that it can
 *  take longer. Returns what ends it. A quick answer changes nothing, so that nothing flickers. */
function atWork(button) {
  const words = button.textContent;
  const busy = /^Save/.test(words) ? "Saving…" : "One moment…";
  const note = make("p", { className: "looking", role: "status", textContent: "Still waiting for an answer. This can take a minute." });
  const timers = [setTimeout(() => {
    if (!button.children.length) button.textContent = busy; // or its icon would go
    button.ariaBusy = "true";
  }, 300), setTimeout(() => button.after(note), 5000)];
  return () => {
    timers.forEach(clearTimeout);
    note.remove();
    button.ariaBusy = null;
    if (button.textContent === busy) button.textContent = words;
  };
}

/** A form that shows what went wrong, and calls done() with the answer. */
function sheetForm(label, fields, action, done) {
  const error = make("p", { className: "error" });
  error.setAttribute("role", "alert");
  const button = make("button", { className: "primary", textContent: label });
  const form = make("form", {}, ...fields, error, button);
  form.onsubmit = async (event) => {
    event.preventDefault();
    button.disabled = true;
    error.textContent = "";
    const rest = atWork(button);
    try {
      done(await action());
    } catch (problem) {
      error.textContent = problem.message;
    } finally {
      rest();
      button.disabled = false;
    }
  };
  return form;
}

function field(label, props = {}) {
  const input = make("input", { autocapitalize: "off", autocomplete: "off", spellcheck: false, ...props });
  return { input, row: make("label", {}, label, input) };
}

/** A button below a message. What goes wrong is said above the message box. */
function act(label, action) {
  const button = make("button", { type: "button", textContent: label });
  button.onclick = async () => {
    button.disabled = true;
    $("send-error").textContent = "";
    try {
      await action();
    } catch (error) {
      $("send-error").textContent = error.message;
      button.disabled = false;
    }
  };
  return button;
}

const toastFailed = (error) => toast(error.message, null, null, "failed");

/** A short message below the title bar. What went wrong looks different from good news, and stays longer.
 *  In Basic it is a small card with a sign. In Advanced it is a readout: the time, a pulse that runs
 *  along it once, and a line that says how long it stays (the owner's wish). Those are only to look
 *  at: a screen reader gets the words alone. */
let toastTimer = 0;
function toast(text, label, action, kind = text.startsWith("Saved") ? "saved" : "news") {
  clearTimeout(toastTimer);
  const box = $("toast");
  const stay = label ? 10000 : kind === "failed" ? 8000 : 4000;
  box.hidden = true; // so that a second one is seen to come
  box.className = kind;
  box.style.setProperty("--stay", `${stay}ms`);
  const sign = kind === "saved" ? lineIcon("M5 12.5l4.5 4.5L19 7") : kind === "failed" ? lineIcon(ADVANCED ? "M12 4l9 16H3zM12 10v4.5M12 17.3v.01" : "M12 6v7.5M12 18v.01") : ADVANCED ? lineIcon(MAST) : draw("svg", { viewBox: "0 0 132 100", class: "bird", "aria-hidden": "true" }, draw("use", { href: "#pigeon" }));
  const shown_ = (className, ...content) => make("i", { className, ariaHidden: "true" }, ...content);
  box.replaceChildren(shown_("toast-sign", sign), make("span", { textContent: text }));
  if (label) {
    const button = make("button", { type: "button", className: "plain", textContent: label });
    button.onclick = () => action().catch(toastFailed);
    box.append(button);
  }
  if (ADVANCED) box.append(shown_("toast-time", new Date().toLocaleTimeString("sv")), shown_("toast-stay"), // as 22:41:07
    draw("svg", { class: "toast-pulse", viewBox: "0 0 200 40", preserveAspectRatio: "none", "aria-hidden": "true" }, draw("path", { pathLength: 100, d: "M0 38H34l3-6 3 6h6l5-34 5 34h3l3-14 3 14h40l3-6 3 6h6l5-34 5 34h3l3-14 3 14H200" })));
  void box.offsetWidth;
  box.hidden = false;
  toastTimer = setTimeout(() => {
    box.classList.add("leaving");
    toastTimer = setTimeout(() => (box.hidden = true), 200); // as long as it takes to fade (app.css)
  }, stay);
}
