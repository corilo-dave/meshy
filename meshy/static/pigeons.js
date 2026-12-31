"use strict";

// A pigeon for every person, on the basic screen: feathers, eyes and a hat with their letter,
// made up from who they are (the owner's idea). Only for fun and only on this device: nothing of
// it is ever sent. Loaded before app.js, which provides the helpers used here.

const pigeonsOn = () => !ADVANCED && localStorage.getItem("pigeons") !== "off";

const PLUMAGE = [["#9dbda4", "#6f957c"], ["#b9a7c4", "#8a7599"], ["#8fb3c4", "#5f8a9e"], ["#d9b48f", "#b08760"], ["#c3c8cc", "#8d969c"], ["#a8b58a", "#7a8a58"], ["#efe6da", "#c4b49c"], ["#8c97a6", "#5f6b7b"]]; // light, dark
const SHEENS = ["#e896ae", "#7fb8a0", "#a48fc9", "#e2b45c"];
const HAT_COLOURS = [["#a8345f", "#fff"], ["#2f6f9f", "#fff"], ["#f0c25a", "#25332c"], ["#33614a", "#fff"], ["#c2500a", "#fff"], ["#7a3fb4", "#fff"], ["#25332c", "#fff"], ["#f3b6c6", "#25332c"]]; // the hat and its letter
/** Each hat: what is filled with its colour, what is a shade darker, and where the letter goes. */
const HATS = [
  { fill: "M20 45Q18 7 50 7T80 45Z", dark: "M15 38h70q4 0 4 5t-4 5H15q-4 0-4-5t4-5zM50 0a6 6 0 1 0 .1 0z", y: 34, size: 27 }, // a woollen one
  { fill: "M27 2h46l-3 38H30z", dark: "M13 39h74q3 0 3 4t-3 4H13q-3 0-3-4t3-4z", y: 32, size: 31 }, // a top hat
  { fill: "M20 45Q20 8 50 8t30 37z", dark: "M20 38h62q16 1 17 8-10 3-26 2H20z", y: 35, size: 28 }, // a cap
  { fill: "M12 14q38-22 76 0L78 36H22z", dark: "M22 35h56v7H22zM24 42q26 10 52 0l5 6q-31 9-62 0z", y: 31, size: 25 }, // a captain's
  { fill: "M50-6 80 46H20z", dark: "M20 41h60v7H20zM50-12a6 6 0 1 0 .1 0z", y: 38, size: 24 }, // for a party
  { fill: "M27 42Q25 8 50 8t23 34z", dark: "M2 45q48-14 96 0-48 12-96 0z", y: 35, size: 27 }, // for the sun
  { fill: "M20 46V10l15 13L50 3l15 20 15-13v36z", dark: "M20 41h60v7H20z", y: 39, size: 22 }, // a crown
  { fill: "M25 41Q23 10 50 10t25 31z", dark: "M10 37q3 7 40 7t40-7q2 11-40 11T10 37z", y: 36, size: 27 }, // a bowler
];
const EYES = ["round", "sleepy", "glasses", "wink"];

/** A number from some words, always the same one. */
function numberFrom(words) {
  let n = 2166136261;
  for (const letter of words) n = Math.imul(n ^ letter.codePointAt(0), 16777619);
  n = Math.imul(n ^ (n >>> 15), 2246822507);
  return (n ^ (n >>> 13)) >>> 0;
}

/** One of 32,768 pigeons, as [plumage, sheen, hat, colour of the hat, eyes, looks left]. */
function hatch(id, turn) {
  const n = numberFrom(`${id} ${turn}`);
  return [n & 7, (n >>> 3) & 3, (n >>> 5) & 7, (n >>> 8) & 7, (n >>> 11) & 3, (n >>> 13) & 1];
}

let nests = null; // by person: which try it was. Kept, so that nobody's pigeon changes

/** Nobody has the same hat in the same colour as somebody else, as long as there are enough. */
function turnOf(id, another = false) {
  nests ??= JSON.parse(localStorage.getItem("pigeons of people") ?? "{}");
  if (id in nests && !another) return nests[id];
  const hats = new Set(Object.entries(nests).filter(([one]) => one !== id).map(([one, turn]) => hatch(one, turn).slice(2, 4).join()));
  const first = another ? (nests[id] ?? 0) + 1 : 0;
  let turn = first;
  while (turn < first + 200 && hats.has(hatch(id, turn).slice(2, 4).join())) turn++;
  nests[id] = turn;
  localStorage.setItem("pigeons of people", JSON.stringify(nests));
  return turn;
}

/** A contact keeps their pigeon under another name. Somebody who is none only has a name. */
function pigeonId(name) {
  const known = state?.people.contacts.filter((p) => p.name === name || p.radio_name === name) ?? [];
  return known.length === 1 ? known[0].public_key.slice(0, 16) : name.toLowerCase();
}

function pigeonHead(id, name) {
  const [plumage, sheen, hat, hatColour, eye, left] = hatch(id, turnOf(id));
  const [light, dark] = PLUMAGE[plumage];
  const [cloth, ink] = HAT_COLOURS[hatColour];
  const { fill, dark: band, y, size } = HATS[hat];
  const letters = initialsOf(name).slice(0, 1);
  const line = { fill: "none", stroke: "#25332c", "stroke-width": 3, "stroke-linecap": "round" };
  const eyes = {
    round: [draw("circle", { cx: 62, cy: 59, r: 5.5, fill: "#25332c" }), draw("circle", { cx: 64, cy: 57, r: 1.9, fill: "#fff" })],
    sleepy: [draw("circle", { cx: 62, cy: 60, r: 5.5, fill: "#25332c" }), draw("path", { fill: dark, d: "M55 60q0-8 7-8t7 8z" })],
    glasses: [draw("circle", { cx: 62, cy: 59, r: 4.5, fill: "#25332c" }), draw("circle", { cx: 62, cy: 59, r: 10, ...line, "stroke-width": 2.6 }), draw("path", { ...line, "stroke-width": 2.6, d: "M52 58 32 54" })],
    wink: [draw("path", { ...line, d: "M55 60q7-7 14 0" })],
  }[EYES[eye]];
  // The bird can look the other way. Its hat and the letter cannot.
  const head = draw("g", left ? { transform: "translate(100 0) scale(-1 1)" } : {},
    draw("path", { fill: light, d: "M18 104Q18 84 27 74 20 40 50 40q29 0 27 27-1 12 5 37z" }),
    draw("path", { fill: SHEENS[sheen], d: "M27 75q21 14 49 3l5 26H18q1-19 9-29z" }),
    draw("path", { fill: dark, "fill-opacity": 0.35, d: "M23 84q26 13 56 3l2 7q-32 9-60-2z" }),
    draw("path", { fill: "#e0a043", d: "M75 62q17 2 21 10-9 6-20 3z" }), draw("path", { fill: "#fff6df", d: "M74 57q9 0 10 6-5 4-10 2z" }), ...eyes);
  return draw("svg", { viewBox: "0 -12 100 116", "aria-hidden": "true" }, head,
    draw("path", { fill: cloth, d: fill }), draw("path", { fill: cloth, d: band }), draw("path", { fill: "#000", "fill-opacity": 0.22, d: band }),
    draw("text", { x: 50, y, "text-anchor": "middle", "font-size": size, "font-weight": 800, fill: ink }, letters));
}

const pigeonFace = (name, id = pigeonId(name)) => make("span", { className: "face bird", ariaHidden: "true" }, pigeonHead(id, name));

/** Beside the field with one's own name: its hat has the letter that is being typed. */
function myPigeon(input) {
  if (!pigeonsOn()) return [];
  const box = make("div", { className: "my-pigeon" });
  const fill = () => {
    const another = make("button", { type: "button", className: "plain", textContent: "Another pigeon", onclick: () => {
      turnOf("me", true);
      fill();
      drawPlain();
    } });
    box.replaceChildren(pigeonFace(input.value.trim() || "Me", "me"), make("div", {}, bold("This is your pigeon"), quiet("Only for fun, and only you see it."), another));
  };
  fill();
  input.addEventListener("input", fill);
  return [box];
}
