"use strict";

// A group as a circle (the owner's idea): everybody is a point on it, oneself at the bottom. The
// middle writes to all, a face to that person. After a message of ours, the part of the ring at
// each person lights up once they say "Got it", and it closes when everybody has. The words in the
// middle say the same. Loaded before app.js, which provides the helpers used here.

let circles = [];
let circlesTimer = 0;
const MOST_POINTS = 10; // more people than this are one point together

/** Several changes often come together, such as a message and its group. */
function refreshCircles(wait = 400) {
  clearTimeout(circlesTimer);
  circlesTimer = setTimeout(async () => {
    const fresh = await api("GET", "/circles").catch(() => null);
    if (!fresh) return;
    circles = fresh.circles;
    drawCircles();
    if (ADVANCED) {
      drawOverview();
      drawSide();
    } else drawPlain(); // who belongs to it is in the list, too
    const shown_ = $("sheet").open && $("sheet-body").querySelector(".circle");
    if (shown_) shown_.replaceWith(...circleOf(shown_.dataset.id));
  }, wait);
}

const RADIUS = 37; // of 100
const spotOn = (angle) => [50 + RADIUS * Math.cos(radians(angle)), 50 + RADIUS * Math.sin(radians(angle))];

/** The part of the ring at one person. */
function arc(angle, half, className) {
  const [[x, y], [p, q]] = [spotOn(angle - half), spotOn(angle + half)];
  return draw("path", { class: className, d: `M${x} ${y}A${RADIUS} ${RADIUS} 0 ${half > 90 ? 1 : 0} 1 ${p} ${q}` });
}

/** What the middle says, the most important first. */
function middleWords({ id, unread, mentioned_at: called, message, people }) {
  const inside = people.filter((p) => p.in);
  const got = inside.filter((p) => p.got).length;
  if (called) return ["called", "You were mentioned"];
  if (unread) return ["new", `${unread} new`];
  const one = id.startsWith("dm-");
  if (!message) return ["", one ? "Write to them" : "Write to all"];
  if (message.status === "failed") return ["lost", "Not sent"];
  if (message.status === "queued") return ["", "Waiting to be sent"];
  if (!inside.length) return ["", "Nobody heard here yet"];
  if (one) return got ? ["complete", "It arrived"] : ["", "Sent, not confirmed yet"];
  return got === inside.length ? ["complete", "Everyone got it"] : ["", `${got} of ${inside.length} got it`];
}

/** Everybody on it, whether all have it, and whether anybody is waited for. */
function pointsOf({ message, people }) {
  const waiting = Boolean(message) && message.status !== "failed";
  const inside = people.filter((p) => p.in);
  const complete = waiting && inside.length > 0 && inside.every((p) => p.got);
  // Those who were never heard come last, and are the first to be left out of a full circle.
  const sorted = [...inside, ...people.filter((p) => !p.in)];
  const rest = sorted.length > MOST_POINTS ? sorted.splice(MOST_POINTS - 1) : [];
  const me_ = { me: true, name: myName() || "Me", in: true, got: true };
  const points = [me_, ...sorted, ...(rest.length ? [{ more: rest.length, in: true, got: rest.every((p) => p.got || !p.in), name: `${rest.length} more` }] : [])];
  return { points, waiting, complete };
}

function ringOf(circle) {
  const { points, waiting, complete } = pointsOf(circle);
  const step = 360 / points.length;
  return draw("svg", { viewBox: "0 0 100 100", "aria-hidden": "true" },
    ...(points.length === 1 ? [draw("circle", { cx: 50, cy: 50, r: RADIUS, class: "alone" })] : points.map((p, i) => arc(90 + i * step, step / 2 - (complete ? -0.5 : 2.5), complete || (waiting && p.got && p.in) ? "lit" : p.in ? "" : "faint"))));
}

/** Whether somebody is one's circle, or belongs to the group that is. */
function inMyCircle(key) {
  const { target } = emergency ?? {};
  return target?.id === `dm-${key}` || Boolean(circles.find((c) => c.id === target?.id)?.people.some((p) => p.in && p.public_key === key));
}
const circleTag = (on) => (on ? [make("span", { className: "circle-tag", textContent: "My circle" })] : []);

function circlePicture(circle, tagged = false) {
  const { id, title } = circle;
  const [state_, words] = middleWords(circle);
  const { points, waiting, complete } = pointsOf(circle);
  const step = 360 / points.length;
  const box = make("div", { className: `circle ${state_}${complete ? " whole" : ""}${points.length > 5 ? " large" : ""}${points.length > 8 ? " crowd" : ""}`, data: { id } }, ringOf(circle));
  points.forEach((p, i) => {
    const what = p.me ? "You" : !p.in ? `${p.name}, invited but not heard here yet` : waiting ? `${p.name}, ${p.got ? "got it" : "has not confirmed yet"}` : p.name;
    const face = p.more ? make("span", { className: "face", textContent: `+${p.more}` }) : badgeFor("people", p.name, p.me ? "me" : p.public_key?.slice(0, 16));
    const button = make("button", { type: "button", className: `point${p.in ? "" : " faint"}${waiting && !p.me ? (p.got ? " got" : p.in ? " waits" : "") : ""}`, title: p.me || p.more ? what : `${what}. Write to them`, ariaLabel: p.me || p.more ? what : `${what}. Write to them`, data: { focus: `point ${id} ${p.public_key ?? p.name}` }, onclick: () => pressPoint(circle, p) }, face, make("small", { textContent: p.me ? "Me" : p.name }));
    const [x, y] = spotOn(90 + i * step);
    button.style.left = `${x}%`;
    button.style.top = `${y}%`;
    button.classList.toggle("above", y < 40); // its name, so that it stays clear of the middle
    box.append(button);
  });
  box.append(make("button", { type: "button", className: "middle", ariaLabel: `${title}: ${words}. Write to everyone`, data: { focus: `circle ${id}` }, onclick: () => writeTo(id) },
    ...circleTag(tagged), make("b", { textContent: title }), make("span", { textContent: words }), lineIcon(complete ? "M5 12.5l4.5 4.5L19 7" : "M4 12 20 4l-5 16-3.5-6.5z")));
  return box;
}

function writeTo(id) {
  if (!chatBy(id)) return startDirect(contactIn(id)); // nobody wrote yet
  openChat(id);
  $("text").focus();
}

function pressPoint(circle, p) {
  if (p.me) return showMe();
  const contact = p.public_key && contactBy(p.public_key);
  if (contact) return startDirect(contact);
  if (p.more) return showGroup(chatBy(circle.id));
  toast(`Your radio does not have ${p.name} as a contact. Write to the group instead.`);
}

/** One of them, for the page of a group. */
const circleOf = (id) => circles.filter((c) => c.id === id).map((c) => circlePicture(c, isMine(id)));

/** The group that one's messages go to first is one's circle. The other groups are drawn the same
 *  way, whoever calls first, then what is new. On the first page of both levels. */
function drawCircles() {
  if (!state) return;
  const main = circles.filter((c) => c.id === emergency?.target?.id);
  // It is also a group like the others, and comes first among them, with a tag.
  const groups_ = circles.filter((c) => !c.id.startsWith("dm-"))
    .sort((a, b) => main.includes(b) - main.includes(a) || (b.mentioned_at ?? 0) - (a.mentioned_at ?? 0) || Boolean(b.unread) - Boolean(a.unread) || a.title.localeCompare(b.title));
  const part = (title, list) => (list.length ? [headingWithTool("groups", title), make("div", { className: `circles${list.length === 1 ? " one" : ""}` }, ...list.map((c) => circlePicture(c, title !== "" && main.includes(c))))] : []);
  const fill = (id, ...content) => {
    const box = $(id);
    box.hidden = noRadio() || !content.length;
    if (box.hidden) return;
    const focused = focusedIn(box);
    box.replaceChildren(...content);
    refocus(box, focused);
  };
  const groups = groups_.length ? part("Your groups", groups_) : [headingWithTool("groups", "Your groups"), quiet("None yet.")];
  // On its own page in the basic level, the title is there already.
  const heading = ADVANCED ? [make("h2", { textContent: "Your circle" })] : [];
  fill("main-circle", ...(main.length ? [...heading, ...(ADVANCED ? main.map(circleTable) : part("", main).slice(1))] : [...heading, quiet(emergency?.target ? `Your check-ins go to ${emergency.target.title}, an open channel. With a group or one person, you see here who got them.` : "The people you check in with first: a group, or just one person. Choose once, and practise now and then. That is all it takes to be ready."), other("Choose your circle", showTargets)]));
  if (!ADVANCED) fill("plain-circles", ...groups);
  drawTopCards();
}
