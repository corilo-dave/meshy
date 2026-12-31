"use strict";

// The two cards on top of the basic screen: practising is a flock of pigeons that one sends out,
// and setting up is a nest with an egg for each part of the plan (the owner's idea). The words
// say the same without the pictures. Loaded before app.js, which provides the helpers used here.

const FEATHERS = ["#9dbda4", "#b9a7c4", "#8fb3c4", "#d9b48f", "#a8b58a"];

const bird = (kind, x, y, width, colour, mirrored = false) => draw("g", { transform: `translate(${mirrored ? x + width : x} ${y}) scale(${((mirrored ? -1 : 1) * width) / 132} ${width / 132})`, color: FEATHERS[colour] }, draw("use", { href: `#${kind}`, width: 132, height: 100 }));
const picture = (...parts) => draw("svg", { viewBox: "0 0 160 78", "aria-hidden": "true" }, ...parts);
const wire = () => draw("path", { fill: "none", stroke: "#7d8a84", "stroke-width": 1.6, d: "M0 64q80 8 160-2" });

/** On the wire until they are sent, in the air until somebody answers, and then home again. */
function flockPicture(state_) {
  if (state_ === "out") return picture(bird("flying", 96, 20, 46, 0), bird("flying", 52, 4, 34, 1), bird("flying", 50, 44, 34, 2), bird("flying", 14, 0, 26, 3), bird("flying", 8, 52, 26, 4));
  if (state_ === "home") return picture(wire(), bird("sitting", 104, 34.5, 34, 0), bird("sitting", 74, 36, 34, 1), bird("flying", 34, 14, 36, 2), bird("flying", 2, 0, 28, 3));
  return picture(wire(), ...[0, 1, 2, 3, 4].map((n) => bird("sitting", 1 + n * 30.5, [34.6, 36.4, 37.2, 36.8, 35.2][n], 34, n, n === 3)));
}

/** As many eggs as the plan has parts, and those that are done are whole. */
function nestPicture(done) {
  const eggs = done.map((whole, i) => {
    const [x, y] = [32 + i * 16, 44 - [0, 3.5, 5.6, 6.3, 5.6, 3.5, 0][i]];
    return draw("ellipse", { cx: x, cy: y, rx: 8.5, ry: 11, transform: `rotate(${(i - 3) * 7} ${x} ${y})`, ...(whole ? { fill: "#fff6df", stroke: "#c9a56a", "stroke-width": 1.4 } : { fill: "none", stroke: "currentColor", "stroke-opacity": 0.5, "stroke-width": 1.3, "stroke-dasharray": "2.5 2.5" }) });
  });
  const twigs = (stroke, width, d) => draw("path", { fill: "none", stroke, "stroke-width": width, "stroke-linecap": "round", d });
  return picture(...eggs, draw("path", { fill: "#a5794f", d: "M12 46q68 16 136 0c-2 20-28 30-68 30S14 66 12 46z" }),
    twigs("#7f5a38", 2, "M8 48q40 14 78 11M152 47q-34 15-76 13M18 58q44 14 92 8M142 58q-40 16-88 10M34 69q40 9 84-1M4 44l22 9M156 43l-24 10"),
    twigs("#c79a6b", 1.6, "M22 52q50 12 104 2M46 72q30 5 70-4"));
}

const homeCard = (className, image, title, words, onclick) => make("button", { type: "button", className: `home-card ${className}`, data: { focus: `card ${title}` }, onclick }, image, make("b", { textContent: title }), make("small", { textContent: words }));

/** Never beside a call for help, nor while something is really going on. */
function drawTwo() {
  const box = $("plain-two");
  const { practice, active, people } = emergency;
  box.hidden = noRadio() || active || people.some((p) => p.help);
  if (box.hidden) return;
  const last = practice.last_try;
  const out = last && !last.answer && now() - last.created_at < 2 * DAY;
  const { last_success: success, due } = practice;
  const words = out ? `The flock is out, since ${clock(last.created_at)}` : !success ? "Send the flock out, to see that it finds your people" : due ? "Time to let the flock out again" : `All home again. The last flight was ${ago(success.at)}`;
  const focused = focusedIn(box);
  const cards = [homeCard(due && !out ? "due" : "", flockPicture(out ? "out" : success && !due ? "home" : "wire"), "Practise", words, () => showGuide("practice"))];
  if (!state.looking_around) {
    const left = planLeft();
    const done = Object.keys(PLAN).map((part) => !left.includes(part));
    const next = left.length && !state.plan.includes("rest") ? PLAN[left[0]][0].replace(/^(A|The|Your) /, (word) => word.toLowerCase()) : "";
    cards.unshift(homeCard("", nestPicture(done), "Set up", left.length ? `${7 - left.length} of 7 done${next ? `. Next: ${next}` : ""}` : "Your nest is ready. Bring others in", () => showGuide("plan")));
  }
  box.replaceChildren(...cards);
  refocus(box, focused);
}
