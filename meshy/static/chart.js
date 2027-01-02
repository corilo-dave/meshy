"use strict";

// One's circle on the advanced screen, as a chart (the owner's wish): who answered, and how far away each
// one is. Every group or person is an arc around it, with its people inside. The further from the
// middle, the more repeaters are between. The basic screen has the plainer ring (circle.js). And what the
// side panel shows for each of the three cards at its top. Loaded before app.js.

const CHART = 150; // the middle, in the units of the drawing
const HOP_RINGS = [[0, 52], [2, 74], [Infinity, 96]]; // at most so many repeaters, and how far out

const chartSpot = (angle, far) => [CHART + far * Math.cos(radians(angle)), CHART + far * Math.sin(radians(angle))].map((n) => n.toFixed(1));

/** What is known of one person: [for the drawing, in words]. A radio that confirmed is not yet a person who read it. */
function personState(node, p) {
  const { message } = node;
  if (!p.in) return ["absent", "invited, but not heard here yet"];
  if (!message) return ["idle", "nothing sent in the last three days"];
  if (isPerson(node) ? p.seen : p.got) return ["answered", "got it"];
  if (p.got) return ["arrived", "it arrived, but no answer yet"];
  return message.status === "failed" ? ["lost", "it may not have arrived"] : ["waits", "no answer yet"];
}

function chartArc(from, to, far, backwards = false) {
  const [a, b] = backwards ? [to, from] : [from, to];
  return `M${chartSpot(a, far).join(" ")}A${far} ${far} 0 ${Math.abs(to - from) > 180 ? 1 : 0} ${backwards ? 0 : 1} ${chartSpot(b, far).join(" ")}`;
}

function circleChart() {
  const slots = myNodes.reduce((sum, node) => sum + Math.max(1, node.people.length), 0);
  const gap = myNodes.length > 1 ? 8 : 4;
  const each = (360 - gap * myNodes.length) / slots;
  const size = slots > 16 ? 8 : slots > 9 ? 11 : 14;
  const [answered, all] = answeredOf(myNodes);
  const sent = myNodes.some((node) => node.message);
  const [rings, arcs, spokes, people] = [[], [], [], []];
  for (const [, far] of HOP_RINGS) rings.push(draw("circle", { cx: CHART, cy: CHART, r: far, class: "hop-ring" }));
  let angle = -90 - (each * Math.max(1, myNodes[0].people.length)) / 2;
  myNodes.forEach((node, n) => {
    const width = each * Math.max(1, node.people.length);
    const states = node.people.filter((p) => p.in).map((p) => personState(node, p)[0]);
    const whole = states.length && states.every((one) => one === "answered");
    const tone = whole ? "answered" : states.includes("answered") || states.includes("arrived") ? "some" : node.message?.status === "failed" ? "lost" : "waits";
    arcs.push(draw("path", { class: `chart-arc ${tone}`, d: chartArc(angle, angle + width, 120) }));
    const middle = (((angle + width / 2) % 360) + 360) % 360;
    const below = middle > 0 && middle < 180; // there the words would stand on their head
    const room = Math.max(4, Math.floor((width * 2.3) / 7));
    const title = [...node.title];
    arcs.push(draw("path", { id: `chart-name-${n}`, class: "chart-line", d: chartArc(angle, angle + width, below ? 138 : 129, below) }),
      draw("text", { class: "chart-name" }, draw("textPath", { href: `#chart-name-${n}`, startOffset: "50%" }, title.length > room ? `${title.slice(0, room - 1).join("")}…` : node.title)));
    node.people.forEach((p, i) => {
      const at = angle + (i + 0.5) * each;
      const contact = p.public_key && contactBy(p.public_key);
      const hops = contact?.hops ?? null;
      const far = hops === null ? HOP_RINGS[2][1] : HOP_RINGS.find(([most]) => hops <= most)[1];
      const [state_, words] = personState(node, p);
      const [x, y] = chartSpot(at, far);
      spokes.push(draw("path", { class: `chart-spoke ${state_}`, d: `M${chartSpot(at, 36).join(" ")}L${chartSpot(at, far - size).join(" ")}` }));
      const say_ = `${p.name}: ${words}${contact ? `. ${hops === null ? "Route not known" : hopWords(hops)}. ${heardWords(contact)}` : ""}`;
      const dot = draw("g", { class: `chart-person ${state_}${hops === null ? " unknown" : ""}`, transform: `translate(${x} ${y})`, ...(contact ? { role: "button", tabindex: 0, "aria-label": say_, "data-focus": `chart ${node.id} ${p.public_key}` } : {}) },
        draw("title", {}, say_), draw("circle", { r: size }), draw("text", { "font-size": size * 0.85, dy: ".36em" }, initialsOf(p.name)),
        ...(state_ === "answered" ? [draw("path", { class: "chart-tick", transform: `translate(${size * 0.72} ${-size * 0.72})`, d: "M-5 0a5 5 0 1 0 10 0a5 5 0 1 0-10 0M-2.2 .2l1.6 1.6 2.9-3.2" })] : []));
      if (contact) {
        dot.addEventListener("click", () => showPerson(contact));
        dot.addEventListener("keydown", (event) => (event.key === "Enter" || event.key === " ") && (event.preventDefault(), showPerson(contact)));
      }
      people.push(dot);
    });
    angle += width + gap;
  });
  const total = sent ? `${answered}/${all}` : String(all);
  return draw("svg", { viewBox: "0 0 300 300", class: "circle-chart", role: "group", "aria-label": sent ? `${answered} of ${all} have answered` : `${countWords(all, "person", "people")} in your circle` },
    ...rings, ...arcs, ...spokes, draw("circle", { cx: CHART, cy: CHART, r: 33, class: `chart-middle${sent && all && answered === all ? " whole" : ""}` }),
    draw("text", { x: CHART, y: CHART + 3, class: "chart-count" }, total), draw("text", { x: CHART, y: CHART + 16, class: "chart-words" }, sent ? "answered" : all === 1 ? "person" : "people"), ...people);
}

/** The chart, what its signs mean, and one line for each part of the circle. */
function chartParts() {
  const sign = (state_, words) => make("li", {}, draw("svg", { viewBox: "-8 -8 16 16", "aria-hidden": "true" }, draw("g", { class: `chart-person ${state_}` }, draw("circle", { r: 6 }))), words);
  const sent = myNodes.some((node) => node.message);
  return [circleChart(),
    make("ul", { className: "chart-key" }, ...(sent ? [sign("answered", "Got it"), sign("arrived", "Arrived"), sign("waits", "No answer yet")] : [sign("idle", "Nothing sent lately")])),
    quiet("The further out, the more repeaters are between: direct, up to 2, and more or not known.")];
}

// The side panel of each card: what one looks at. What one does is on the page beside it (the owner's wish).

/** Only changes this panel, and not the page beside it: one can look up a chat and go on (the owner's wish). The
 *  card of that page brings its own panel back. */
const allChats = () => make("button", { type: "button", className: "all-chats", data: { focus: "all chats" }, onclick: () => showChats(true) }, lineIcon("M4 5h16v11.5H10L5.5 20v-3.5H4z"), make("span", { textContent: "All chats" }), lineIcon("M9 6h11M9 12h11M9 18h11M4.5 6v.01M4.5 12v.01M4.5 18v.01"));
const showChats = (on) => $("app").classList.toggle("side-chats", on);

/** A card whose page is open already: it brings back its panel, and the page stays as it is. */
function panelBack(card) {
  const on = (name) => $("app").classList.contains(name);
  const open = card.startsWith("me-row") ? on("on-me") : !on("on-me") && on(card.startsWith("circle-card") ? "circling" : "homing");
  if (!open || !on("side-chats")) return false;
  showChats(false);
  return true;
}

/** Called when a page opens or closes, and when something in it is new. */
function drawSides() {
  if (!ADVANCED || !state || !emergency) return;
  const on = (name) => $("app").classList.contains(name);
  const fill = (id, open, parts) => {
    const box = $(id);
    if (!open) return box.replaceChildren();
    const focused = focusedIn(box);
    box.replaceChildren(...parts());
    refocus(box, focused);
  };
  const beside = roomForHome.matches;
  fill("side-me", beside && on("on-me"), () => [allChats(), equipmentFold("code", "My code", 1, "", null, "", ...myCode()), equipmentFold("meshy", "Share Meshy", 1, "", null, "", ...shareMeshyParts())]);
  fill("side-circle", beside && on("circling") && !on("on-me"), () => [allChats(), make("h3", { textContent: "Who responded" }), ...(myNodes.length ? chartParts() : [quiet("Once somebody is in your circle, you see here who answered.")])]);
}
