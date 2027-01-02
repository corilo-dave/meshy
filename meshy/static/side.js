"use strict";

// The side panel of the advanced level: one row for each thing, of which one is open (the owner's design,
// 2 January 2027). What belongs to oneself comes first, as cards: the equipment, me, my circle. A card says
// how it is, opens its page when pressed, and has a gear for its settings. Then whom one writes to, and
// where. A room is among those, because to people it is a place to talk and no device.
// Loaded before app.js, which provides the helpers used here.

const ROWS = ["equipment", "me", "circle", "bulletins", "people", "groups", "channels", "rooms", "sensors", "left"];
const rowOf = (name) => $(`${name}-fold`);
const isEmptyRow = (name) => rowOf(name).classList.contains("none");
const savedRow = () => {
  const name = localStorage.getItem("side row");
  return ROWS.includes(name) ? name : "equipment";
};
let standsIn = false; // whether the equipment is open only because the row of last time has nothing in it

/** Opens one and closes the others. Each device remembers the last that somebody opened. */
function openRow(name, kept = true) {
  standsIn = false;
  for (const one of ROWS) rowOf(one).open = one === name;
  if (kept) localStorage.setItem("side row", name);
}

/** The row of last time may be empty by now, or not be filled yet. */
function settleRow() {
  const wanted = savedRow();
  if (standsIn && !isEmptyRow(wanted)) return openRow(wanted, false);
  if (rowOf(wanted).open && isEmptyRow(wanted)) {
    openRow("equipment", false);
    standsIn = true;
  }
}

function startRows() {
  for (const name of ROWS) rowOf(name).querySelector("summary").onclick = (event) => {
    if (event.target.closest(".tool")) return;
    event.preventDefault(); // or the browser would only do this one
    if (rowOf(name).open) rowOf(name).open = false;
    else if (!isEmptyRow(name)) openRow(name);
  };
  openRow(savedRow(), false);
}

/** What a closed row has to say: a warning, how many are new, or how things are. Once it is open, what is in it says so. */
function signRow(name, words, tone = "needs-you") {
  const sign = rowOf(name).querySelector(".sign");
  sign.className = `sign${words ? ` ${tone}` : ""}`;
  sign.textContent = words;
}

/** The one design for a card (the owner's choice): what it looks like, its name, how it is, and a gear. */
function sideCard({ key, picture, name, words, chosen = false, open, gear, gearWords = name, more = [], below = [] }) {
  return make("li", { className: `device-card${chosen ? " chosen" : ""}`, onclick: (event) => event.target.closest("button") || open() }, picture,
    make("div", { className: "radio-words" },
      make("button", { type: "button", className: "link", textContent: name, ariaCurrent: String(chosen), data: { focus: `open ${key}` }, onclick: open }),
      make("small", {}, ...[words].flat()), ...more),
    gearButton(gearWords, gear), ...below);
}

/** Me and my circle */
function drawOwnCards() {
  if (!ADVANCED || !state) return;
  const fill = (id, card) => {
    const focused = focusedIn($(id));
    $(id).replaceChildren(card);
    refocus($(id), focused);
  };
  const onMe = sheetsInclude(...Object.values(ME_TABS));
  const beside = roomForHome.matches && !$("sheet").open;
  fill("me-list", sideCard({
    key: "me", picture: badgeFor("people", myName() || "Me", "me"), name: myName() || "Add your name", words: [placeInWords(), state.radio.name].filter(Boolean).join(" · ") || "Who you are to others",
    chosen: onMe, open: chooseMe, gear: () => openPage("settings"), gearWords: "Meshy",
  }));
  const { news, urgent, fresh, picture } = circleNews();
  fill("circle-list", sideCard({
    key: "circle", picture, name: myCircle().length ? circleNames() : "Nobody yet", words: news,
    chosen: beside && ["", "circle"].includes(where.page), open: () => openPage("circle"), gear: showTargets, gearWords: "your circle",
  }));
  signRow("circle", news, urgent ? "needs-you" : fresh ? "fresh-sign" : "quiet-sign");
  signRow("me", myName(), "quiet-sign");
  countFold("me", 0, true, "");
  countFold("circle", myCircle().length, true, "");
}

/** One light for each person of a group. It is lit once they got our latest message there. */
function lights(circle) {
  const { waiting } = pointsOf(circle);
  const inside = circle.people.filter((p) => p.in);
  const got = inside.filter((p) => waiting && p.got);
  const missing = inside.filter((p) => !got.includes(p)).map((p) => p.name);
  const words = !inside.length ? "Nobody heard here yet"
    : !waiting ? countWords(inside.length, "person", "people")
    : missing.length ? `${got.length} of ${inside.length} got it. Not yet: ${listed.format(missing)}` : `All ${inside.length} got it`;
  return make("span", { className: "lights", title: words, role: "img", ariaLabel: words },
    ...circle.people.slice(0, 24).map((p) => make("i", { className: !p.in ? "faint" : waiting && p.got ? "lit" : "" })),
    ...(waiting ? [make("small", { textContent: `${got.length}/${inside.length}` })] : []));
}

function chatRow(c) {
  const last = c.last_message;
  const when = last ? (dayName(last.created_at) === "Today" ? clock(last.created_at) : dayName(last.created_at)) : "";
  const circle = circles.find((one) => one.id === c.id && c.channel_kind === "private");
  const row = make("button", { className: "conversation with-face", data: { focus: `chat ${c.id}` }, onclick: () => openChat(c.id) },
    faceOf(c),
    make("span", { className: "name" }, ...withRadio(c.title, c.kind === "dm" ? c.radio_name : null)),
    make("span", { className: "when", textContent: when }),
    ...(last || !c.active ? [make("span", { className: "last", textContent: preview(c) })] : []), ...unreadBadge(c), ...(circle ? [lights(circle)] : []));
  row.classList.toggle("unread", c.unread > 0);
  row.classList.toggle("current", c.id === current);
  row.classList.toggle("left", !c.active);
  return make("li", {}, row, ...circleMark(isMine(c.id) || (c.kind === "dm" && inMyCircle(c.public_key))));
}

function unreadBadge(c) {
  if (!c?.unread) return [];
  const count = c.unread > 99 ? "99+" : String(c.unread);
  return [make("span", { className: "badge", textContent: count, ariaLabel: `${count} unread` })];
}

/** What is new and meant for us: open channels keep their count to themselves. */
const freshChats = () => state.conversations.filter((c) => c.active && c.unread && (c.mentioned || !(isOpenChannel(c) || c.device)));

const MOST_NEW = 3;

function drawSide() {
  const focused = focusedIn($("side-list"));
  const active = state.conversations.filter((c) => c.active);
  const fill = (name, rows, always = true) => {
    $(`${name}-list`).replaceChildren(...rows.map(chatRow));
    countFold(name, rows.length, always);
  };
  const fresh = freshChats();
  $("new-part").hidden = !fresh.length;
  // A few, so that the rows stay in sight. Each of those says how many are new in it.
  $("new-list").replaceChildren(...fresh.slice(0, MOST_NEW).map(chatRow));
  fill("groups", active.filter((c) => c.channel_kind === "private").sort((a, b) => isMine(b.id) - isMine(a.id)));
  // Somebody who is no contact any more still has a chat.
  // A room or a sensor that the radio forgot is in no other row, but its messages are still here.
  fill("channels", active.filter((c) => isOpenChannel(c) || (c.device ? !deviceOf(c) : c.kind === "dm" && !contactBy(c.public_key))));
  fill("left", state.conversations.filter((c) => !c.active && c.last_message), false); // only for its messages
  drawPeople();
  const unread = (chats) => {
    const count = chats.reduce((sum, c) => sum + c.unread, 0);
    return count ? `${count} new` : "";
  };
  signRow("people", unread(active.filter((c) => c.kind === "dm" && !c.device && contactBy(c.public_key))), "fresh-sign");
  signRow("groups", unread(active.filter((c) => c.channel_kind === "private")), "fresh-sign");
  signRow("channels", unread(active.filter(isOpenChannel)), "fresh-sign");
  signRow("rooms", unread(active.filter((c) => c.device === "room" && deviceOf(c))), "fresh-sign");
  signRow("sensors", unread(active.filter((c) => c.device === "sensor" && deviceOf(c))), "fresh-sign");
  settleRow();
  refocus($("side-list"), focused);
}
