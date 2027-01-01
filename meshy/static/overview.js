"use strict";

// What the overview of the advanced level opens with: whether this home is ready, in figures and
// short lines, and what is still to be done. The basic level tells the same with a nest and a
// flock (flock.js). Loaded before app.js, which provides the helpers used here.

/** The latest practice, and when Meshy reminds of the next. */
function practiceTile({ last_try: last, last_success: success, due, remind_at: at }) {
  const days = Math.max(1, Math.round((at - now()) / DAY));
  const next = due ? "Another one is due" : `Reminder in ${countWords(days, "day", "days")}`;
  if (last && !last.answer) return ["Last practice", last.status === "failed" ? "Not sent" : "No answer yet", `Sent ${ago(last.created_at)}`, "late"];
  if (!success) return ["Last practice", "Never", "Try it once with your circle", "late"];
  return ["Last practice", ago(success.at), next, due ? "late" : "good"];
}

/** Whom one reaches first, and who confirmed what one last wrote there. */
function circleTile() {
  const all = myCircle();
  if (!all.length) return ["Your circle", "Not chosen", "Your check-ins go nowhere yet", "late"];
  const whole = wholeCircle();
  const words = whole?.message ? middleWords({ ...whole, unread: 0, mentioned_at: null })[1] : "Nothing sent lately";
  return ["Your circle", all.length === 1 ? all[0].title : [["channel", "group", "groups"], ["dm", "person", "people"]].map(([kind, ...words]) => [all.filter((one) => one.kind === kind).length, ...words]).filter(([n]) => n).map((one) => countWords(...one)).join(", "), words, ""];
}

function newsTile() {
  const waiting = state.conversations.filter((c) => c.active && c.unread);
  const called = circles.filter((c) => c.mentioned_at).map((c) => c.title);
  return ["Unread", waiting.length ? countWords(waiting.length, "chat", "chats") : "None", called.length ? `You were mentioned in ${listed.format(called)}` : "", called.length ? "late" : ""];
}

function drawOverview() {
  const box = $("overview-state");
  box.hidden = !state || !emergency || noRadio();
  if (box.hidden) return;
  const { practice, mine } = emergency;
  const [left, more] = state.looking_around ? [[], []] : [eggsLeft(), eggsLeft(MORE_EGGS)]; // a simulation cannot be set up
  const ready = isReady();
  const tiles = [practiceTile(practice), circleTile(), newsTile(),
    ...(state.looking_around ? [] : [["Your nest", left.length ? "Not complete" : "Complete", left.length ? "" : more.length ? "Room for more eggs" : "And full", left.length ? "late" : "good"]])];
  const todo = [
    ...(mine?.status === "failed" ? [["Your last check-in may not have arrived", mine.text, () => openTarget(mine.parts.find((one) => one.status === "failed").conversation_id)]] : []),
    ...(practice.due && !left.includes("practice") ? [["Practise a check-in", practice.last_success ? "The last one was a while ago" : "None has worked yet", () => showGuide("practice")]] : []),
    ...left.map((part) => [NEST[part][0], NEST[part][1], () => doPart(part)]),
  ];
  const extras = more.map((part) => [MORE_EGGS[part][0], MORE_EGGS[part][1], () => doPart(part)]);
  const lists = [["Outstanding", todo], ["Put more eggs in your nest", ready ? extras : []]].filter(([, rows]) => rows.length);
  const focused = focusedIn(box);
  box.replaceChildren(
    make("header", {}, make("h2", { id: "overview-title", textContent: ready ? "Ready" : "Not ready yet" }), make("button", { type: "button", className: "secondary", textContent: "Practise now", data: { focus: "practise" }, onclick: () => showGuide("practice") })),
    make("div", { className: "tiles" }, ...tiles.map(([label, value, note, tone]) => make("div", { className: `tile ${tone}` }, make("span", { textContent: label }), make("b", { textContent: value }), make("small", { textContent: note })))),
    quiet(ready ? "Your radio works, you have a circle, and a practice reached it." : READY_WORDS),
    ...lists.map(([title, rows]) => make("div", { className: "todo" }, make("h3", { textContent: title }), make("ul", {}, ...rows.map(([words, why, onclick]) => make("li", {}, make("button", { type: "button", data: { focus: `todo ${words}` }, onclick }, make("b", { textContent: words }), make("small", { textContent: why }))))))));
  refocus(box, focused);
}
