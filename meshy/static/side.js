"use strict";

// The side panel of the advanced level. It has the parts of the basic list, in rows with more
// facts. The three cards on top lead to the pages, and My equipment brings its own list along.
// Loaded before app.js, which provides the helpers used here.

/** One light for each person of a group. It is lit once they got our latest message there. */
function lights(circle) {
  const { waiting } = pointsOf(circle);
  const inside = circle.people.filter((p) => p.in);
  const got = inside.filter((p) => waiting && p.got);
  const missing = inside.filter((p) => !got.includes(p)).map((p) => p.name);
  const words = !inside.length ? "Nobody heard here yet"
    : !waiting ? countWords(inside.length, "person", "people")
    : missing.length ? `${got.length} of ${inside.length} got it. Not yet: ${listed.format(missing)}` : "Everyone got it";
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
    make("span", { className: "name" }, ...withRadio(c.title, c.kind === "dm" ? c.radio_name : null), ...circleTag(isMine(c.id) || (c.kind === "dm" && inMyCircle(c.public_key)))),
    make("span", { className: "when", textContent: when }),
    make("span", { className: "last", textContent: preview(c) }), ...unreadBadge(c), ...(circle ? [lights(circle)] : []));
  row.classList.toggle("unread", c.unread > 0);
  row.classList.toggle("current", c.id === current);
  row.classList.toggle("left", !c.active);
  return make("li", {}, row);
}

function unreadBadge(c) {
  if (!c?.unread) return [];
  const count = c.unread > 99 ? "99+" : String(c.unread);
  return [make("span", { className: "badge", textContent: count, ariaLabel: `${count} unread` })];
}

/** What is new comes first, whatever it is. Everything is also in its own part. */
function drawSide() {
  const focused = focusedIn($("side-list"));
  const active = state.conversations.filter((c) => c.active);
  const fill = (name, rows, always = true) => {
    $(`${name}-list`).replaceChildren(...rows.map(chatRow));
    countFold(name, rows.length, always);
  };
  const fresh = active.filter((c) => c.unread);
  $("new-part").hidden = !fresh.length;
  $("new-list").replaceChildren(...fresh.map(chatRow));
  fill("groups", active.filter((c) => c.channel_kind === "private").sort((a, b) => isMine(b.id) - isMine(a.id)));
  // Somebody who is no contact any more still has a chat.
  fill("channels", active.filter((c) => isOpenChannel(c) || c.device || (c.kind === "dm" && !contactBy(c.public_key))));
  fill("left", state.conversations.filter((c) => !c.active && c.last_message), false); // only for its messages
  drawPeople();
  refocus($("side-list"), focused);
}

/** My circle, in rows: a light for each person, and what is known about reaching them. */
function circleTable(circle) {
  const { waiting } = pointsOf(circle);
  const rows = circle.people.map((p) => {
    const contact = p.public_key && contactBy(p.public_key);
    const state_ = !p.in ? "Invited, not heard here" : !waiting ? "" : p.got ? "Got it" : "Not confirmed";
    const name = contact ? make("button", { type: "button", className: "link", textContent: p.name, title: "Write to them", onclick: () => startDirect(contact) }) : p.name;
    return make("tr", {}, make("td", { className: "lights" }, make("i", { className: !p.in ? "faint" : waiting && p.got ? "lit" : "" })), make("th", { scope: "row" }, name),
      make("td", { textContent: state_ }), make("td", { textContent: contact ? heardWords(contact).replace("Heard ", "") : "–" }), make("td", { textContent: !contact || contact.hops === null ? "–" : contact.hops === 0 ? "Direct" : String(contact.hops) }));
  });
  const { message } = circle;
  const inside = circle.people.filter((p) => p.in);
  const got = inside.filter((p) => p.got).length;
  return make("div", { className: "circle-table" },
    make("p", {}, message ? `“${labelInWords(writerOf(message.text).words)}”` : "Nothing sent to them in the last three days."),
    ...(message ? [make("p", { className: "quiet", textContent: `${ago(message.at)} · ${waiting ? `${got} of ${inside.length} got it` : "not sent"}` })] : []),
    ...(waiting && inside.length ? [make("div", { className: "meter", role: "img", ariaLabel: `${got} of ${inside.length} got it` }, ...inside.map((p) => make("i", { className: p.got ? "lit" : "" })))] : []),
    ...(rows.length ? [make("table", {}, make("thead", {}, make("tr", {}, ...["", "Name", "Latest message", "Heard", "Hops"].map((words) => make("th", { textContent: words })))), make("tbody", {}, ...rows))] : [quiet("Nobody was heard here yet.")]),
    other("Open the chat", () => writeTo(circle.id)));
}
