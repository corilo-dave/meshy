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
  const save = (change) => saveSigns({ set: "own", labels, pins, ...change }).catch((error) => toast(error.message));
  const choose = (key) => {
    if (key === "protest") return showProtest();
    if (key !== "own") saveSigns({ set: key, ...sets[key] }).catch((error) => toast(error.message));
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
    make("div", { className: "sign-lists" },
      list("On messages", "Few is best: one has to choose in a hurry.", Object.keys(words), labels, "labels", ["ok", "help"]),
      list("On bulletins", "The pins to choose from.", every, pins, "pins")));
  refocus(box, focused);
}

/** It is meant to be hard to end up here by accident. */
function showProtest() {
  const shares = state.radio.status === "connected" && state.radio.shares_position;
  openSheet("Change to the protest set?",
    quiet("It offers people, police, who is watching, ways out, medics and the air, to everyone at home. You still see every label and bulletin that others send."),
    make("h3", { textContent: "Before you rely on it" }),
    make("ul", { className: "steps" },
      make("li", { textContent: "In an open channel, everyone can read what you write, police too. Use a private group, and only invite people you trust. Anyone in it can pass its key on." }),
      make("li", { textContent: "While a radio sends, it can be located, whatever it says. Send little, and not from where you must not be found." }),
      make("li", { textContent: "Your radio’s name goes with all you send. Give it one that does not point to you, and never write who somebody is." }),
      make("li", { textContent: "Report what you see yourself, and give it a short time under More options: things change within the hour." })),
    ...(shares ? [make("p", { className: "warning", textContent: "Your radio tells its position when it announces itself." }), other("Turn that off", () => changeRadio(activeRadio(), "position"))] : []),
    doing(big("Change to Protest"), async () => {
      await saveSigns({ set: "protest", ...state.signs.sets.protest });
      showSigns();
    }),
    other("Keep it as it is", () => showSigns()));
}
