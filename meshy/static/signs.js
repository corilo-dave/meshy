"use strict";

// The core list of labels and pins (signs.py): a word, a colour and a picture for each. A home
// chooses which of them its forms offer. All of them are always shown, whoever sends them.
// Loaded before app.js, which provides the helpers used here.

/** What only a message can say. The rest have the picture of their pin (SYMBOLS in services.js). */
const LABEL_ICONS = {
  ok: "M4.5 12.5l5 5L19.5 7", help: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM5.6 5.6l3.9 3.9M14.5 14.5l3.9 3.9M18.4 5.6l-3.9 3.9M9.5 14.5l-3.9 3.9",
  can: "M12 20C5 15.5 3 12 3 8.8A4.6 4.6 0 0 1 12 7a4.6 4.6 0 0 1 9 1.8c0 3.2-2 6.7-9 11.2z", way: "M4 12h14M13 6.5l6 5.5-6 5.5", ask: "M8.5 9a3.5 3.5 0 1 1 5.2 3c-1.2.8-1.7 1.4-1.7 2.8M12 18.5v.01", test: "M5 21V4M5 5h13l-3 4 3 4H5",
};
/** Title, colour, and what to write with it. */
const SIGNS = {
  ok: ["I’m OK", "#2f8f57", "Where you are, who is with you"], help: ["I need help", "#d3362c", "What you need, and where you are"],
  heads: ["Heads up", "#e1ad01", "What they should know"], warning: ["Warning", "#f08a24", "What is dangerous, and where"],
  risk: ["Risk", "#b8862b", "What could happen, and when"], clear: ["All clear", "#4fae8b", "What is over"],
  update: ["Update", "#2f80c8", "What has changed?"], info: ["Note", "#5b7f95", "Something to know"],
  can: ["I can help", "#c0578a", "What you have, or can do"], way: ["On my way", "#8a5cd6", "Where to, and when you will be there"],
  people: ["Meet here", "#4b63c9", "Where, and when"], ask: ["Question", "#6b7780", "What would you like to know?"],
  medical: ["Medical", "#c2405f", "Who is hurt, and how"], fire: ["Fire", "#d9541e", "Where, and which way it moves"],
  power: ["Power", "#c99a00", "On or out, since when"], water: ["Water", "#2487b8", "Running, out, or safe to drink"],
  food: ["Food", "#a8693a", "What there is, and where"], shelter: ["Shelter", "#7a5aa0", "Where, and is there room"],
  phone: ["Phones", "#3f8894", ""], road: ["Road", "#66727b", "Open or closed, and where"], bridge: ["Bridge", "#7b6f63", ""], tree: ["Tree", "#3b7d48", ""],
  shop: ["Store", "#a05f9a", ""], weather: ["Weather", "#4f86b3", "What is coming"], police: ["Police", "#3559a8", "Where, and what they do"],
  eye: ["Watching", "#7b52c4", ""], exit: ["Way out", "#268a63", "Which way is open"], air: ["Air", "#7e8a52", "Smoke or gas, and where"],
  pin: ["Plain pin", "#5b6a62", ""], test: ["Practice", "#6b7780", ""],
};
const signWord = (key) => (key === "test" ? "TEST" : state.signs.words[key]);
const signIcon = (key) => lineIcon(LABEL_ICONS[key] ?? SYMBOLS[key][1]);

/** Dark or light words, whichever can be read on it. */
function inkOn(colour) {
  const [r, g, b] = [1, 3, 5].map((i) => (parseInt(colour.slice(i, i + 2), 16) / 255) ** 2.2);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? "#17130a" : "#ffffff";
}

const SPEAKER = "M4 9.5v5h3.5L12 19V5L7.5 9.5zM15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11";
/** A sound is a way to be noticed, and nothing to be afraid of (the owner): one small orange line, the
 *  same everywhere, and its sign on the button. Nobody else's plays, so elsewhere the line says that. */
function warnOfAlarm(note, button, loud, toCircle) {
  note.hidden = !loud;
  if (loud) note.replaceChildren(make("span", { textContent: toCircle ? "Loud, in their homes. They may not hear it." : "A sound only plays in your circle." }), ...(toCircle ? [hearIt()] : []));
  button.classList.toggle("with-sound", loud && toCircle);
}
/** What they would hear, for a few seconds and only here. Nothing is sent. */
const hearIt = () => make("button", { type: "button", title: "Play it here for a few seconds. Nothing is sent", onclick: tryAlarm }, lineIcon(SPEAKER), "Hear it");
/** Only the sign, in front of a message: words would take the place of what was said. */
const soundMark = () => make("span", { className: "sound-mark", title: "With a sound", role: "img", ariaLabel: "With a sound" }, lineIcon(SPEAKER));
/** The same reading as on the PC (signs.py), also of what is typed by hand. */
const isLoud = (text) => labelOf(writerOf(text.trim()).words.replace(/^@\[[^\]\n]{1,40}\]\s*/, "")).loud;

function signChip(key) {
  const [title, colour] = SIGNS[key];
  const chip = make("span", { className: "sign" }, signIcon(key), title);
  chip.style.background = colour;
  chip.style.color = inkOn(colour);
  chip.classList.toggle("on-dark", inkOn(colour) === "#ffffff"); // white words look bolder than black ones
  return chip;
}

/** The label at the start of a message, whether it is an alarm, and the words after it. */
function labelOf(words) {
  const [all, word = "", loud = "", rest = ""] = /^\[([A-Z ]{2,10})?(!)?\](?:\s+([\s\S]*))?$/.exec(words) ?? [];
  const label = word === "TEST" ? "test" : Object.keys(state.signs.words).find((one) => state.signs.words[one] === word) ?? "";
  return all && (label || (!word && loud)) ? { label, loud: Boolean(loud), rest } : { label: "", loud: false, rest: words };
}

/** In front of the words of a message. */
const labelParts = ({ label, loud }) => [...(loud ? [soundMark()] : []), ...(label ? [signChip(label), " "] : [])];

/** The words that somebody typed beside a label, as from a typewriter: the label is drawn by Meshy, and
 *  these are not (the owner's wish). Without a label they look as always. */
const typedWords = ({ label, loud }, words) => (label || loud ? [make("span", { className: "typed" }, ...words)] : words);

/** Meshy Markup, which is how Meshy draws what goes out as Meshy Markdown: "[OK] Home by six" (the owner's
 *  names for the two). A label is the heading of its message: its picture on a round of its colour, and its
 *  word. The box it is in has a breath of the same colour. `parts` come first, such as a quote. */
function drawLabelled(box, said, words, ...parts) {
  box.append(...parts);
  if (said.label) {
    const [title, colour] = SIGNS[said.label];
    box.classList.add("labelled");
    box.style.setProperty("--tone", colour);
    const round = make("i", {}, signIcon(said.label));
    round.style.color = inkOn(colour);
    box.append(make("div", { className: "label-head" }, round, bold(title), ...(said.loud ? [soundMark()] : [])));
  } else if (said.loud) box.append(soundMark());
  box.append(...typedWords(said, words));
  return box;
}

/** For a line in a list: "I'm OK: Home by six". */
function labelInWords(words) {
  const { label, loud, rest } = labelOf(words);
  const title = [label ? SIGNS[label][0] : "", loud ? (label ? "with a sound" : "With a sound") : ""].filter(Boolean).join(", ");
  return title ? `${title}${rest ? `: ${rest}` : ""}` : words;
}

const SET_TITLES = { emergency: "Emergency", protest: "Protest", own: "My own" };
const saveSigns = (signs) => api("PUT", "/signs", signs);

/** Both lists as they will look, to switch each entry on or off. For everyone at home. */
function showSigns() {
  const box = make("div", { className: "sign-page" });
  openSheet("Labels and bulletins", box);
  drawSigns();
}

function drawSigns() {
  const box = $("sheet").open && $("sheet-body").querySelector(".sign-page");
  if (!box) return;
  const { set, labels, pins, sets, words, all_pins: every } = state.signs;
  const focused = focusedIn(box);
  const save = (change) => saveSigns({ set: "own", labels, pins, ...change }).catch((error) => toastFailed(error));
  const choose = (key) => {
    if (key !== "own") saveSigns({ set: key, ...sets[key] }).catch((error) => toastFailed(error));
  };
  const list = (title, about, options, chosen, name, fixed = []) => make("section", {}, make("h3", { textContent: `${title} (${chosen.length})` }), quiet(about),
    make("ul", {}, ...options.map((key) => {
      const on = chosen.includes(key);
      const row = make("button", { type: "button", className: `sign-row${on ? " on" : ""}`, ariaPressed: String(on), disabled: fixed.includes(key), title: fixed.includes(key) ? "Always there, so that anyone can call for help and say that they are fine" : "", data: { focus: `${name} ${key}` }, onclick: () => save({ [name]: on ? chosen.filter((one) => one !== key) : [...chosen, key] }) },
        signChip(key), make("small", { textContent: name === "labels" ? `[${words[key]}]` : "" }), make("i", {}));
      return make("li", {}, row);
    })));
  box.replaceChildren(
    quiet("What everyone at home can choose from. You always see all of them, whoever sends them."),
    pickOne("Set", "sign-sets", Object.keys(SET_TITLES).filter((key) => key !== "own" || set === "own").map((key) => ({ key, words: SET_TITLES[key], content: SET_TITLES[key] })), set, choose),
    // "Who is watching" is only in the protest set, so this stays when one changes that set.
    ...(set === "protest" || (set === "own" && pins.includes("eye")) ? [protestCare()] : []),
    make("div", { className: "sign-lists" },
      list("On messages", "Few is best: one has to choose in a hurry.", Object.keys(words), labels, "labels", ["ok", "help"]),
      list("On bulletins", "The pins to choose from.", every, pins, "pins")));
  refocus(box, focused);
}

/** What matters at a protest, on the page itself as long as that set is chosen (the owner's wish: no
 *  question in between). */
function protestCare() {
  const { radio } = state;
  const point = (path, title, words) => make("li", {}, lineIcon(path), make("div", {}, bold(title), make("small", { textContent: words })));
  const stop = async () => {
    const [lat, lon] = radio.position;
    await api("PUT", `/radios/${activeRadio().id}/position`, { lat, lon, share: false });
    await reload();
    drawSigns();
  };
  return make("section", { className: "care" }, make("h3", { textContent: "Stay safe at a protest" }),
    make("ul", {},
      point("M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3", "Use a private group", "Everyone can read an open channel, police too"),
      point("M12 11v10M12 8.5v.01M8.5 12a5 5 0 1 1 7 0M5.5 15a9 9 0 1 1 13 0", "Send little", "A radio can be located while it sends"),
      point("M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5a7.5 7.5 0 0 1 15 0", "Name nobody", "Your radio’s name goes with all you send, so choose a neutral one"),
      point("M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7.5V12l3 2", "Report what you see", "And give it a short time: things change within the hour")),
    ...(radio.status === "connected" && radio.shares_position && radio.position ? [make("div", { className: "sound-note" }, make("span", { textContent: "Your radio shares its location when announcing." }), doing(make("button", { type: "button", textContent: "Turn off" }), stop))] : []));
}
