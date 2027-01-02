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

/** What is new from one's own people comes first: in private, in a group, and wherever one was
 *  mentioned (the owner's feedback). Everything is also in its own part, where an open channel has its count. */
/** What is new and meant for us: open channels keep their count to themselves. */
const freshChats = () => state.conversations.filter((c) => c.active && c.unread && (c.mentioned || !(isOpenChannel(c) || c.device)));

function drawSide() {
  const focused = focusedIn($("side-list"));
  const active = state.conversations.filter((c) => c.active);
  const fill = (name, rows, always = true) => {
    $(`${name}-list`).replaceChildren(...rows.map(chatRow));
    countFold(name, rows.length, always);
  };
  const fresh = freshChats();
  $("new-part").hidden = !fresh.length;
  $("new-list").replaceChildren(...fresh.map(chatRow));
  fill("groups", active.filter((c) => c.channel_kind === "private").sort((a, b) => isMine(b.id) - isMine(a.id)));
  // Somebody who is no contact any more still has a chat.
  fill("channels", active.filter((c) => isOpenChannel(c) || c.device || (c.kind === "dm" && !contactBy(c.public_key))));
  fill("left", state.conversations.filter((c) => !c.active && c.last_message), false); // only for its messages
  drawPeople();
  refocus($("side-list"), focused);
}
