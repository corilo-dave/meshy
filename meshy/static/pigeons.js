"use strict";

// A pigeon for every person, on the basic screen: feathers, crest and eyes, made up from who they
// are (the owner's idea). Only for fun and only on this device: nothing of
// it is ever sent. Loaded before app.js, which provides the helpers used here.

const pigeonsOn = () => !ADVANCED && localStorage.getItem("pigeons") !== "off";

// Body, darker parts, neck and beak. Far apart, so that one tells them from each other in a small circle.
const PLUMAGE = [
  ["#8fb79a", "#5e8a6b", "#e896ae", "#e0a043"], ["#a58cc7", "#6f5796", "#7fd0b5", "#f0c25a"], ["#6fa8cf", "#3c6f96", "#f2a65a", "#f4d35e"], ["#d98f5c", "#a05c2e", "#5fb0a8", "#5a3a22"],
  ["#d3d7da", "#8b949b", "#8f6fd1", "#e58a7b"], ["#4d5b6b", "#2b3541", "#4fc0a0", "#f0c25a"], ["#fbf4e8", "#d9c7a5", "#e2718f", "#e0a043"], ["#c75f77", "#8d3049", "#f0c25a", "#f6e3c0"],
  ["#c9b458", "#8d7a28", "#5f8fd0", "#a8542c"], ["#7c5a45", "#4c3427", "#9ad0a0", "#f0c25a"], ["#5fb5b0", "#2f7f7c", "#f08fb0", "#fdf1d6"], ["#f0b7c4", "#c97f92", "#6f9f7c", "#a8345f"],
];
// Feathers on the head, how the face is marked, and the eyes.
const CRESTS = ["none", "tuft", "curl", "crown", "swept", "fan"];
const FACE_MARKS = ["none", "mask", "cheek", "stripes", "half", "speckles"];
const EYES = ["round", "sleepy", "ring", "wink"];

/** A number from some words, always the same one. */
function numberFrom(words) {
  let n = 2166136261;
  for (const letter of words) n = Math.imul(n ^ letter.codePointAt(0), 16777619);
  n = Math.imul(n ^ (n >>> 15), 2246822507);
  return (n ^ (n >>> 13)) >>> 0;
}

/** One of 3,456 pigeons, as [plumage, crest, mark, eyes, looks left]. */
function hatch(id, turn) {
  const n = numberFrom(`${id} ${turn}`);
  return [n % 12, (n >>> 5) % 6, (n >>> 10) % 6, (n >>> 15) % 4, (n >>> 20) % 2];
}

let nests = null; // by person: which try it was. Kept, so that nobody's pigeon changes

/** Nobody has the same feathers and crest as somebody else, as long as there are enough. The first
 *  twelve even have a colour of their own. */
function turnOf(id, another = false) {
  nests ??= JSON.parse(localStorage.getItem("pigeons of people") ?? "{}");
  if (id in nests && !another) return nests[id];
  const others = Object.entries(nests).filter(([one]) => one !== id).map(([one, turn]) => hatch(one, turn));
  const [colours, looks] = [new Set(others.map((one) => one[0])), new Set(others.map((one) => one.slice(0, 2).join()))];
  const first = another ? (nests[id] ?? 0) + 1 : 0;
  const taken = (turn) => (colours.size < PLUMAGE.length ? colours.has(hatch(id, turn)[0]) : looks.has(hatch(id, turn).slice(0, 2).join()));
  let turn = first;
  while (turn < first + 400 && taken(turn)) turn++;
  nests[id] = turn;
  localStorage.setItem("pigeons of people", JSON.stringify(nests));
  return turn;
}

/** A contact keeps their pigeon under another name. Somebody who is none only has a name. */
function pigeonId(name) {
  const known = state?.people.contacts.filter((p) => p.name === name || p.radio_name === name) ?? [];
  return known.length === 1 ? known[0].public_key.slice(0, 16) : name.toLowerCase();
}

function pigeonHead(id, turn = turnOf(id)) {
  const [plumage, crest, mark, eye, left] = hatch(id, turn);
  const [light, dark, sheen, beak] = PLUMAGE[plumage];
  const night = "#1f2a25";
  const path = (fill, d, more = {}) => draw("path", { fill, d, ...more });
  const line = (stroke, d, width = 3) => draw("path", { fill: "none", stroke, "stroke-width": width, "stroke-linecap": "round", d });
  const dot = (cx, cy, r, fill, more = {}) => draw("circle", { cx, cy, r, fill, ...more });
  const crests = {
    none: [],
    tuft: [path(dark, "M40 22q-6-16 4-20 0 8 6 11 1-9 9-11-3 10 1 20z")],
    curl: [line(dark, "M46 20Q38 4 52 4q9 1 6 9", 5)],
    crown: [line(dark, "M36 20 30 5M46 17V1M56 18l7-15", 4), dot(30, 5, 3.6, sheen), dot(46, 2, 3.6, sheen), dot(63, 4, 3.6, sheen)],
    swept: [path(dark, "M58 15Q34 8 10 14q12 3 14 8-8 0-14 6 14-2 22 6z")],
    fan: [path(dark, "M28 26Q14 8 30 8q2-9 13-6 8-8 16 2 12 0 6 18z")],
  }[CRESTS[crest]];
  const marks = {
    none: [],
    mask: [path(dark, "M50 34q18-12 28 4-4 14-18 14-14-2-10-18z")],
    cheek: [dot(50, 56, 9, sheen, { "fill-opacity": 0.85 })],
    stripes: [line(dark, "M26 34q8-4 14-2M23 44q8-3 14 0M23 54q8-2 13 2", 4)],
    half: [path(dark, "M20 50Q16 16 48 16 34 30 38 72L20 76z")],
    speckles: [dot(32, 32, 2.8, dark), dot(42, 26, 2.8, dark), dot(28, 46, 2.8, dark), dot(40, 42, 2.8, dark), dot(36, 58, 2.8, dark)],
  }[FACE_MARKS[mark]];
  const eyes = {
    round: [dot(62, 40, 8, "#fff"), dot(63, 40, 5.2, night), dot(65, 38, 1.8, "#fff")],
    sleepy: [dot(62, 41, 8, "#fff"), dot(63, 43, 4.6, night), path(dark, "M53 41q0-10 9-10t9 10z")],
    ring: [dot(62, 40, 9.5, beak), dot(62, 40, 5.4, night), dot(64, 38, 1.8, "#fff")],
    wink: [line(FACE_MARKS[mark] === "mask" || plumage === 5 ? "#fff" : night, "M54 42q8-8 16 0", 3.6)],
  }[EYES[eye]];
  return draw("svg", { viewBox: "-3 -6 106 106", "aria-hidden": "true" }, draw("g", left ? { transform: "translate(100 0) scale(-1 1)" } : {},
    ...crests,
    path(light, "M10 104Q12 78 22 64 14 14 48 14q32 0 30 34-1 14 8 56z"),
    ...marks,
    path(sheen, "M20 68q28 14 58 0l8 36H10q2-22 10-36z"), path(dark, "M15 82q34 14 67 1l2 9q-36 12-71-1z", { "fill-opacity": 0.4 }),
    path(beak, "M76 42q17 3 21 12-9 7-21 2z"), path("#fff", "M75 38q9 0 10 6-5 4-11 1z", { "fill-opacity": 0.9 }), ...eyes));
}

function pigeonFace(name, id = pigeonId(name)) {
  return make("span", { className: "face bird", ariaHidden: "true" }, pigeonHead(id));
}

const MOST_TRIED = 8;
/** The pigeons that one tried for somebody, by their turn. Only until the page is closed. */
const triedFor = (id) => JSON.parse(sessionStorage.getItem(`tried pigeons ${id}`) ?? "[]");

/** The pigeon of oneself or of a person. Pressing it brings another one, and the ones before wait
 *  beside it, to go back to (the owner's wish: no words about it). `beside` is what goes next to it,
 *  such as the name. */
function pigeonCard(id, name, ...beside) {
  if (!pigeonsOn()) return beside;
  let head = make("span");
  const row = make("div", { className: "tried", role: "group", ariaLabel: "Pigeons you tried" });
  const box = make("div", { className: "my-pigeon" }, head, make("div", {}, ...beside, row));
  const wear = (turn) => {
    nests[id] = turn;
    localStorage.setItem("pigeons of people", JSON.stringify(nests));
  };
  const fill = () => {
    const now_ = turnOf(id);
    const tried = triedFor(id);
    const change = (action) => () => {
      action();
      fill();
      drawPlain();
    };
    const another = make("button", { type: "button", className: "another", title: "Another pigeon", ariaLabel: "Another pigeon", data: { focus: "another pigeon" }, onclick: change(() => {
      turnOf(id, true);
      const all = [...new Set([...(tried.length ? tried : [now_]), nests[id]])];
      if (all.length > MOST_TRIED) all.splice(1, all.length - MOST_TRIED); // the first one always stays
      sessionStorage.setItem(`tried pigeons ${id}`, JSON.stringify(all));
    }) }, pigeonFace(name, id), make("i", { ariaHidden: "true" }, lineIcon("M19.5 12a7.5 7.5 0 1 1-2.3-5.4M19.5 3.5v4.5h-4.5")));
    const before = tried.map((turn, i) => make("button", { type: "button", ariaPressed: String(turn === now_), ariaLabel: `Pigeon ${i + 1} of ${tried.length}`, title: turn === now_ ? "This one" : "Take this one again", data: { focus: `pigeon ${turn}` }, onclick: change(() => wear(turn)) }, make("span", { className: "face bird" }, pigeonHead(id, turn))));
    const focused = focusedIn(box);
    head.replaceWith((head = another));
    row.replaceChildren(...before); // what is beside it keeps its words and its focus
    row.hidden = !before.length;
    refocus(box, focused);
  };
  fill();
  return [box];
}
const myPigeon = (...beside) => pigeonCard("me", myName() || "Me", ...beside);
