"use strict";

// What a message answers, and finding what somebody wrote. MeshCore only sends a name, so the
// earlier message is a guess (replies.py), and the words here must not promise more.
// Loaded before app.js, which provides the helpers used here.

let spotlight = null; // the name whose messages are highlighted

const sameName = (a, b) => Boolean(a && b) && a.trim().toLowerCase() === b.trim().toLowerCase();
const isFrom = (m, name) => (m.direction === "out" ? sameName(name, state.radio.name) : sameName(m.signed || m.sender_name, name));
const plainMentions = (text) => text.replace(/@\[([^\]\n]{1,40})\]/g, "@$1").replace(/\s+/g, " ").trim();
const dayAndTime = (at) => (dayName(at) === dayName(now()) ? clock(at) : `${dayName(at)}, ${clock(at)}`);

/** Above a reply: the message that it is probably about. */
function quoteOf(m) {
  const { answers } = m;
  if (!answers) return [];
  const name = sameName(answers.name, state.radio.name) ? "You" : answers.name;
  return [make("button", { type: "button", className: "quote", title: "Probably about this: their latest message before the reply. Press to go there", onclick: () => goToMessage(answers.id) },
    make("small", {}, "Probably to ", make("b", { textContent: name === "You" ? "you" : name }), ` ${dayAndTime(answers.created_at)}`), make("span", { textContent: plainMentions(answers.text) }))];
}

/** Shows a message of the open chat, wherever it is in its history. */
async function goToMessage(id) {
  const chat = current;
  if ($("sheet").open) $("sheet").close();
  if (filter) closeFilter();
  try {
    for (let page = 0; !shown.has(id) && page < 10; page++) {
      const { messages } = await api("GET", `/conversations/${encodeURIComponent(chat)}/messages?limit=200&before=${Math.min(...shown.keys())}`);
      if (chat !== current) return;
      for (const message of messages) shown.set(message.id, message);
      hasOlder = messages.length === 200;
      if (!hasOlder) break;
    }
  } catch (error) {
    return toast(error.message);
  }
  drawMessages();
  const row = $("messages").querySelector(`[data-id="${id}"]`);
  if (!row) return toast("That message is too far back, or no longer kept.");
  row.scrollIntoView({ block: "center" });
  row.classList.add("jumped-to");
  setTimeout(() => $("messages").querySelector(".jumped-to")?.classList.remove("jumped-to"), 2500);
}

function highlight(name) {
  if ($("sheet").open) $("sheet").close();
  spotlight = name;
  drawSpotlight();
  drawMessages();
}

function drawSpotlight() {
  $("spotlight").hidden = !spotlight;
  if (spotlight) $("spotlight-name").textContent = `Messages from ${spotlight} are highlighted`;
}

/** In the sheet about a name: what they wrote here. */
function writtenBy(name) {
  const box = make("div", {}, quiet("Looking for their messages…"));
  const id = current;
  api("GET", `/conversations/${encodeURIComponent(id)}/from?name=${encodeURIComponent(name)}`).then(({ messages }) => {
    if (!messages.length) return box.replaceChildren(quiet("Your radio has not received a message from that name in this chat."));
    box.replaceChildren(make("h3", { textContent: "Their latest messages here" }),
      ...messages.map((m) => choice(plainMentions(m.text), dayAndTime(m.created_at), () => goToMessage(m.id))),
      make("button", { type: "button", className: "secondary highlight-all", textContent: "Highlight all their messages", onclick: () => highlight(name) }));
  }, (error) => box.replaceChildren(quiet(error.message)));
  return box;
}
