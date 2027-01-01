"use strict";

// The two cards on top of the basic screen: practising is a flock of pigeons that one sends out,
// and being ready is a nest with two eggs, and room for more (the owner's idea). The words
// say the same without the pictures. Loaded before app.js, which provides the helpers used here.

const FEATHERS = ["#9dbda4", "#b9a7c4", "#8fb3c4", "#d9b48f", "#a8b58a"];

const bird = (kind, x, y, width, colour, mirrored = false) => draw("g", { transform: `translate(${mirrored ? x + width : x} ${y}) scale(${((mirrored ? -1 : 1) * width) / 132} ${width / 132})`, color: FEATHERS[colour] }, draw("use", { href: `#${kind}`, width: 132, height: 100 }));
const picture = (...parts) => draw("svg", { viewBox: "0 0 160 100", "aria-hidden": "true" }, ...parts);
/** The birds are drawn for a lower picture than the nest. */
const sky = (...parts) => picture(draw("g", { transform: "translate(0 14)" }, ...parts));
const wire = () => draw("path", { fill: "none", stroke: "#7d8a84", "stroke-width": 1.6, d: "M0 64q80 8 160-2" });

/** On the wire until they are sent, in the air until somebody answers, and then home again. */
function flockPicture(state_) {
  if (state_ === "out") return sky(bird("flying", 96, 20, 46, 0), bird("flying", 52, 4, 34, 1), bird("flying", 50, 44, 34, 2), bird("flying", 14, 0, 26, 3), bird("flying", 8, 52, 26, 4));
  if (state_ === "home") return sky(wire(), bird("sitting", 104, 34.5, 34, 0), bird("sitting", 74, 36, 34, 1), bird("flying", 34, 14, 36, 2), bird("flying", 2, 0, 28, 3));
  return sky(wire(), ...[0, 1, 2, 3, 4].map((n) => bird("sitting", 1 + n * 30.5, [34.6, 36.4, 37.2, 36.8, 35.2][n], 34, n, n === 3)));
}

// Where the eggs lie, how they are turned, and how large they are: first the two that it takes, and
// then room for more.
const EGGS = [[69, 49, -16, 1.3], [93, 51, 14, 1.3], [82, 27, 78, 0.95], [60, 72, 42, 0.95], [100, 75, -48, 0.95]];

/** The twigs of the nest. Always the same ones, so that it does not change while one looks. */
const twigs = (() => {
  let seed = 1;
  const some = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const at = (angle, far) => [80 + far * 1.12 * Math.cos(angle), 50 + far * Math.sin(angle)].map((n) => n.toFixed(1)).join(" ");
  return [[26, 38, 47, 0.75, "#7f5a38", 2.2], [26, 36, 46, 0.65, "#c79a6b", 1.7], [12, 44, 49, 0.5, "#8d6641", 1.9]].map(([count, near, far, long, stroke, width]) => {
    let d = "";
    for (let i = 0; i < count; i++) {
      const [angle, from] = [(i / count) * Math.PI * 2 + some() * 0.3, near + some() * (far - near)];
      const to = from + (some() - 0.5) * 6;
      d += `M${at(angle, from)}Q${at(angle + long * 0.45, (from + to) / 2 + 2.5)} ${at(angle + long * (0.7 + some() * 0.6), to)}`;
    }
    return { fill: "none", stroke, "stroke-width": width, "stroke-linecap": "round", d };
  });
})();

/** From above: an outline for each of the two that are needed, and an egg once it is there. Only then
 *  the nest shows that there is room for more. */
function nestPicture() {
  const ready = !eggsLeft().length;
  const eggs = Object.keys(EGGS_OF).flatMap((part, i) => {
    const whole = isDone[part]();
    if (!whole && !ready && !(part in NEST)) return [];
    const [x, y, turned, size] = EGGS[i];
    const shell = whole ? { fill: "#fff6df", stroke: "#c9a56a", "stroke-width": 1.3 } : { fill: "#fff6df", "fill-opacity": 0.1, stroke: "#fff6df", "stroke-opacity": 0.75, "stroke-width": 1.2, "stroke-dasharray": "2.6 2.6" };
    const speckles = whole ? [[-2.5, -3], [2.5, 1], [-1, 4.5]].map(([cx, cy]) => draw("circle", { cx, cy, r: 0.85, fill: "#c9a56a" })) : [];
    return [draw("g", { transform: `translate(${x} ${y}) rotate(${turned}) scale(${size})` }, draw("ellipse", { rx: 8, ry: 10.5, ...shell }), ...speckles)];
  });
  return picture(draw("ellipse", { cx: 80, cy: 50, rx: 50, ry: 45, fill: "#a5794f" }), draw("ellipse", { cx: 80, cy: 50, rx: 39, ry: 35, fill: "#6e4d31" }), ...twigs.map((one) => draw("path", one)), ...eggs);
}

const homeCard = (className, image, title, words, onclick) => make("button", { type: "button", className: `home-card ${className}`, data: { focus: `card ${title}` }, onclick }, image, make("b", { textContent: title }), make("small", { textContent: words }));

/** Never beside a call for help. While something is really going on, nothing asks for a practice. */
function drawTwo() {
  const box = $("plain-two");
  const { practice, active, people } = emergency;
  box.hidden = noRadio() || people.some((p) => p.help);
  if (box.hidden) return;
  const last = practice.last_try;
  const out = last && !last.answer && now() - last.created_at < 2 * DAY;
  const { last_success: success, due } = practice;
  const words = out ? `Sent ${since(last.created_at)}. Waiting for ${listed.format(last.parts.filter((one) => !one.answer).map((one) => one.to))}` : !success ? "Send a test message, to see that it finds your people" : due ? "It is time to try it again" : `It got through to every part of your circle ${since(success.at)}`;
  const focused = focusedIn(box);
  const cards = [];
  if (myCircle().length) cards.push(homeCard(due && !out && !active ? "due" : "", flockPicture(out ? "out" : success && !due ? "home" : "wire"), "Practise", words, () => showGuide("practice", { from: showCircle })));
  if (!state.looking_around) {
    const [next] = eggsLeft();
    const more = eggsLeft(MORE_EGGS).length;
    const words_ = next ? `Next: ${NEST[next][0].replace(/^(A|Your) /, (word) => word.toLowerCase())}` : !more ? "You’re ready, and it is full" : state.plan.includes("rest") ? "You’re ready" : "You’re ready. There is room for more eggs";
    cards.push(homeCard("", nestPicture(), "Your nest", words_, () => showGuide("plan", { from: showCircle })));
  }
  box.replaceChildren(...cards);
  refocus(box, focused);
}
