"use strict";

// The open chat: its frame, its messages, what is new in it, and writing.

const PAGE = 50;
let shown = new Map(); // its messages by id
let hasOlder = false;
let sending = false;
let pending = null; // {id, text, clientId}: reused if a send has to be repeated

let chatGroupsOf = null; // the chat that the groups are shown for

function drawChatFrame() {
  const c = conversation();
  $("open-chat").hidden = !c;
  drawPinned();
  drawChatCircle();
  $("no-chat").hidden = Boolean(c);
  if (!c) return;
  const person = c.kind === "dm" && contactBy(c.public_key);
  $("chat-title").textContent = c.title;
  const group = c.active && c.channel_kind === "private";
  $("chat-title").classList.toggle("only-heard", Boolean(person)); // a button shows it
  if ($("show-group").hidden && group) countGroup();
  if (chatGroupsOf !== c.id) {
    chatGroupsOf = c.id;
    [openPin, allPinned] = [null, false];
    $("chat-groups").hidden = true; // those of somebody else
    drawChatGroups();
  }
  $("show-group").hidden = !group;
  $("edit-name").hidden = !person || !$("name-edit").hidden;
  $("edit-name").replaceChildren(...nameWithPencil(c.title));
  $("edit-name").ariaLabel = `${c.title}. Change name`;
  const about = {
    public: "Public channel · anyone can read it",
    hashtag: "Open channel · anyone who knows the name can read it",
    private: `Private group${groupWaits.id === c.id ? groupWaits.words : ""}`,
  };
  const device = deviceOf(c);
  $("chat-about").textContent = c.device ? `${c.device === "room" ? "Room" : "Sensor"} · ${device ? deviceWords(device) : "no longer in your contacts"}` : c.kind === "dm" ? (c.radio_name && c.radio_name !== c.title ? `Radio name: ${c.radio_name}` : "Direct message") : c.active ? about[c.channel_kind] : `You left this ${groupWord(c)}`;
  $("open-channel").hidden = c.device ? !device : c.kind === "channel" ? false : !c.can_send;
  $("device-login").hidden = !device || device.kind !== "room" || c.can_send;
  $("composer").hidden = offline || !c.can_send;
  $("read-only").hidden = !offline && c.can_send;
  $("read-only").textContent = offline ? `You are offline. This is how it was ${since(offlineCopy.at)}.` : c.device ? (!device ? "Your radio no longer knows it." : c.device === "sensor" ? "Its alerts appear here. You can’t write to a sensor." : device.logged_in_at ? "This room lets you read, but not write." : "Log in to read and write here.") : c.kind === "dm" ? "This person is not in your contacts, so you can’t write to them. Add them under People." : `You left this ${groupWord(c)}. Its history is kept here.`;
  fitText();
}

let loaded = ""; // what the last load showed, if nothing was drawn since: then the same again changes nothing

async function loadChat() {
  const id = current;
  if (!conversation()) {
    // An unknown sender's chat moves when they become a known person.
    const moved = state.conversations.find((c) => id.length === 15 && c.id.startsWith(id));
    history.replaceState(history.state, "", moved ? `#${moved.id}` : "/");
    return followAddress();
  }
  drawChatFrame();
  if (newAfter === undefined) newAfter = conversation().unread ? conversation().read_to : null;
  if (filter && !filter.found) findMessages();
  if (conversation().unsaved) return drawMessages();
  const stay = shown.size > 0 && !atBottom();
  const { messages } = await api("GET", `/conversations/${encodeURIComponent(id)}/messages?limit=${PAGE}`);
  if (id !== current) return;
  const newest = Math.max(0, ...shown.keys());
  const gap = messages.length === PAGE && messages[0].id > newest;
  if (gap || shown.size === 0) {
    shown = new Map();
    hasOlder = messages.length === PAGE;
  }
  // Drop what is gone from this page, such as a message cancelled on another phone.
  const first = messages[0]?.id ?? 0;
  for (const key of shown.keys()) if (key >= first) shown.delete(key);
  for (const message of messages) shown.set(message.id, message);
  // The rows also have the names and places of people and repeaters.
  const { contacts, repeaters } = state.people;
  const all = JSON.stringify([messages, contacts.map((p) => [p.name, p.radio_name, p.lat, p.lon]), repeaters, me()]);
  if (all !== loaded) drawMessages();
  loaded = all;
  if (stay && !gap) $("new-below").hidden = !messages.some((m) => m.id > newest && m.direction === "in");
  else {
    toBottom();
    // With more than a screen of news, start where it starts.
    const line = $("messages").querySelector(".new-line");
    if (line && line.getBoundingClientRect().top < $("scroll").getBoundingClientRect().top) line.scrollIntoView();
  }
  markRead();
}

const atBottom = () => $("scroll").scrollHeight - $("scroll").scrollTop - $("scroll").clientHeight < 60;

function toBottom() {
  $("scroll").scrollTop = $("scroll").scrollHeight;
  $("new-below").hidden = true;
}

function addMessages(messages) {
  if (filter) {
    for (const message of messages) shown.set(message.id, message);
    return findMessages();
  }
  const follow = atBottom() || messages.some((m) => m.direction === "out");
  // What only comes at the end is added there. The rest can change what is above it.
  const last = Math.max(0, ...shown.keys());
  const atEnd = shown.size > 0 && messages.every((m) => m.id > last && m.direction === "in" && !m.receipt && !m.service);
  for (const message of messages) shown.set(message.id, message);
  countGroup(); // it may be from a new name
  if (atEnd) {
    $("messages").append(...messageRows(messages));
    hushOlder();
    messagesDrawn();
  } else drawMessages();
  if (follow) toBottom();
  else $("new-below").hidden = false;
  markRead();
}

/** "Got it" is below the newest: where it was before, it steps back. */
function hushOlder() {
  for (const row of $("messages").querySelectorAll(".message.in")) {
    const m = shown.get(Number(row.dataset.id));
    if (m) row.querySelector(".got-it:not(.aside, .heard-by)")?.classList.toggle("hushed", !isGotInSight(m));
  }
}

let drawnTo = { day: "", lined: false }; // where the rows end: the last day, and whether "New" is above

/** The rows of these messages, to come after what is there, with a line for each day and for
 *  where the news starts. */
function messageRows(messages) {
  const channel = conversation()?.kind === "channel";
  const room = conversation()?.device === "room";
  const rows = [];
  for (const m of messages) {
    if (isQuietReceipt(m)) continue;
    const day = dayName(m.created_at);
    if (day !== drawnTo.day) rows.push(make("li", { className: "day", textContent: day }));
    const fresh = typeof newAfter === "number" && m.direction === "in" && m.id > newAfter;
    if (fresh && !drawnTo.lined) rows.push(make("li", { className: "new-line", textContent: "New" }));
    drawnTo = { day, lined: drawnTo.lined || fresh };
    const row = drawMessage(m, channel, room);
    row.classList.toggle("fresh", fresh);
    rows.push(row);
  }
  return rows;
}

function drawMessages() {
  if (filter) return drawFiltered();
  const follow = atBottom();
  const channel = conversation()?.kind === "channel";
  drawnTo = { day: "", lined: false };
  $("messages").replaceChildren(...messageRows([...shown.values()].sort((a, b) => a.id - b.id)));
  $("older").hidden = !hasOlder;
  $("no-messages").hidden = shown.size > 0;
  $("no-messages").textContent = justJoined && justJoined === current
    ? "You’re in. Send the hello below, so that they know: MeshCore does not tell them."
    : channel
    ? "No messages here since Meshy started keeping them. New ones appear by themselves."
    : "No messages yet. Write the first one below.";
  messagesDrawn();
  if (follow) $("scroll").scrollTop = $("scroll").scrollHeight;
}

/** What goes with the messages, elsewhere on the page. */
function messagesDrawn() {
  loaded = "";
  drawPickedBar();
  relateMap();
  markShown();
}

// What Meshy draws in another way than it was sent. Everybody else reads only the words, so each of
// these can be seen as them, too (the owner's wish).
const asText = new Set(); // the messages that are shown as they were sent

/** Whether Meshy made something of it: a card, a label, or only the name of who wrote it. */
function drawnAs(m) {
  if (m.invite || m.service || m.receipt || readHello(m.text) || sharedContact(m.text)) return "card";
  const { writer, words } = writerOf(m.text);
  const { label, loud } = labelOf(words);
  return label || loud ? "label" : writer ? "name" : "";
}

/** The words that were sent. Of an invitation Meshy does not show the key. */
const sentText = (m) => (m.invite ? m.text.replace(/meshcore:\/\/\S+/i, "[a link with the key of the group]") : m.text);

/** A small pigeon at the end of the line below a message: Meshy drew this. Pressing it shows the words.
 *  With only a name it stays out of sight until one points at the message or presses it. */
function drawnMark(m) {
  const how = drawnAs(m);
  if (!how) return [];
  const button = pigeonSwitch(asText.has(m.id), `view ${m.id}`, () => {
    if (!asText.delete(m.id)) asText.add(m.id);
    drawPicked(); // in place, with the focus kept
  });
  button.classList.toggle("hushed", how === "name" && !asText.has(m.id) && pressedMessage !== m.id);
  return [button];
}

/** From how Meshy draws something to what was sent, and back. Also for what one is writing (tell.js). */
function pigeonSwitch(text, focus, onclick) {
  const words = text ? "This is what was sent. Show it as Meshy draws it" : "Drawn by Meshy. View as text";
  return make("button", { type: "button", className: `drawn${text ? " as-sent" : ""}`, title: words, ariaLabel: words, ariaPressed: String(text), data: { focus }, onclick }, draw("svg", { viewBox: "0 0 132 100", "aria-hidden": "true" }, draw("use", { href: "#pigeon" })), ...(text ? ["As sent"] : []));
}

/** What a card is, with its picture. */
const cardKind = (path, words) => make("small", { className: "card-kind" }, lineIcon(path), words);

function drawMessage(m, channel, room) {
  const row = make("li", { className: `message ${m.direction}`, data: { id: String(m.id) } });
  if (m.direction === "in" && (channel || room)) {
    const name = m.sender_name;
    row.append(make("p", { className: "sender" }, ...(name && channel ? [linkButton(who(name), "Who is this?", () => showMention(name)), ...whoParts(name).slice(1)] : withRadio(name || "Unknown", m.signed))));
  }
  const raw = asText.has(m.id);
  const plain = !raw && !m.invite && !m.service && !m.receipt;
  const { writer, words } = plain ? writerOf(m.text) : { writer: "", words: m.text };
  // Several people can write with one radio: the name is beside that of the radio.
  if (writer && row.firstChild) row.firstChild.append(` (${writer})`);
  else if (writer && (m.direction === "in" || writer !== signer())) row.append(make("p", { className: "sender", textContent: `${m.direction === "in" ? conversation().title : state.radio.name} (${writer})` }));
  const said = plain ? labelOf(words) : { label: "", rest: words };
  row.classList.toggle("picked", confirming.has(m.id));
  row.classList.toggle("spotlit", Boolean(spotlight) && isFrom(m, spotlight));
  row.append(...(raw ? [make("div", { className: "bubble as-sent", textContent: sentText(m) })] : m.invite ? inviteCard(m) : m.service ? [chatReport(m)] : m.receipt ? [receiptNote(m)] : readHello(m.text) ? [helloCard(m)] : sharedContact(m.text) ? [contactCard(sharedContact(m.text), m.direction === "out")] : [make("div", { className: "bubble" }, ...quoteOf(m), ...labelParts(said), ...typedWords(said, richText(said.rest)), ...spotMap(said.rest, m.id))]));
  const time = make("time", { textContent: clock(m.created_at) });
  const meta = make("p", { className: "meta" }, time, ...(m.direction === "in" ? signalDetail(m) : []));
  if (m.direction === "out") {
    // "Not confirmed" would be wrong for a channel, which never confirms.
    const label = m.status === "failed" && channel ? "Not sent" : room && m.status === "delivered" ? "Posted" : STATUS[m.status];
    meta.append(` · ${label}`);
    const passed = passedWords(m);
    if (passed) meta.append(make("span", { className: "passed", title: "Your radio heard it being repeated, so it got out", textContent: ` · ${passed}` }));
    row.classList.toggle("failed", m.status === "failed");
    if (m.error) meta.title = m.error;
    // The reason matters more here: having left the group is not a radio problem.
    if (m.invite_to && m.status === "failed" && m.error) row.append(make("p", { className: "reason", textContent: m.error }));
    if (m.status === "failed" && conversation()?.can_send) {
      meta.append(" · ", act("Retry", () => api("POST", `/messages/${m.id}/retry`)));
    }
    if (m.status === "queued") {
      meta.append(" · ", act("Cancel", () => api("DELETE", `/messages/${m.id}`)));
    }
  }
  if (canConfirm(m) || drawnAs(m) === "name") row.onclick = (event) => event.target.closest(".bubble") && pressMessage(m, event);
  const [got, below] = receiptParts(m);
  meta.append(...got);
  meta.append(...drawnMark(m));
  row.append(meta, ...(below.length ? [make("div", { className: "receipts" }, ...below)] : []));
  return row;
}

/** A received invite, in place of its raw link. Nothing is joined until the button is pressed. */
function inviteCard({ id, text, invite }) {
  const words = text.replace(/meshcore:\/\/\S+/i, "").trim();
  const joinedAlready = state.conversations.find((c) => c.id === invite.group && c.active);
  const card = make(
    "div",
    { className: "bubble invite" },
    cardKind("M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M19 8v6M16 11h6", `Invitation to a ${groupWord(invite)}`),
    make("b", { textContent: invite.name }),
  );
  if (invite.region) card.append(make("small", { textContent: REGION }));
  const button = joinedAlready
    ? make("button", { type: "button", textContent: "Open", onclick: () => openChat(invite.group) })
    : act("Join", () => acceptInvite(id));
  button.className = joinedAlready ? "secondary" : "primary";
  card.append(button);
  return words ? [make("div", { className: "bubble", textContent: words }), card] : [card];
}

const REGION = "This group uses a region setting, which Meshy doesn’t support. Some repeaters may not pass its messages on.";

// What was new when the chat was opened stays marked until it is left or answered. The
// count goes once someone had time to look, or leaves.
const READING_TIME = 10000;
let newAfter; // the last message read before; null if nothing is new, undefined if not known yet
let seenTo = 0;
let readTimer = 0;

const tellRead = (id, message_id) => api("POST", `/conversations/${encodeURIComponent(id)}/read`, { message_id }).catch(() => {});

function markRead() {
  if (filter) return; // some may be out of sight
  const c = conversation();
  if (!c?.unread || document.hidden || !atBottom()) return;
  seenTo = Math.max(0, ...shown.keys());
  if (newAfter === null) return tellRead(c.id, seenTo);
  readTimer ||= setTimeout(() => {
    readTimer = 0;
    if (c.id === current && seenTo) tellRead(c.id, seenTo);
  }, READING_TIME);
}

function leaveChat() {
  clearPicked();
  spotlight = null;
  drawSpotlight();
  if (filter) filter.found = null; // it stays on for the next chat
  if (readTimer && seenTo) tellRead(current, seenTo);
  clearTimeout(readTimer);
  [newAfter, seenTo, readTimer] = [undefined, 0, 0];
}

$("scroll").onscroll = () => {
  if (!atBottom()) return;
  $("new-below").hidden = true;
  markRead();
};
$("new-below").onclick = () => {
  toBottom();
  markRead();
};
$("older").onclick = async () => {
  const id = current;
  $("older").disabled = true;
  try {
    const first = Math.min(...shown.keys());
    const { messages } = await api("GET", `/conversations/${encodeURIComponent(id)}/messages?limit=${PAGE}&before=${first}`);
    if (id !== current) return;
    const fromEnd = $("scroll").scrollHeight - $("scroll").scrollTop;
    for (const message of messages) shown.set(message.id, message);
    hasOlder = messages.length === PAGE;
    drawMessages();
    $("scroll").scrollTop = $("scroll").scrollHeight - fromEnd;
  } catch (error) {
    $("send-error").textContent = error.message;
  } finally {
    $("older").disabled = false;
  }
};

// Writing

/** What goes out: with my name, unless a sensor gets it. "Please confirm" comes last. It is only
 *  words, so that anyone can ask it and everyone understands. */
function withRequest(text) {
  if (conversation()?.device !== "sensor") text = signed(text, (conversation()?.limit ?? 160) - ($("ask-confirm").querySelector("input").checked ? 16 : 0));
  const wanted = answersIn(conversation()) && $("ask-confirm").querySelector("input").checked && text.trim() && !PLEASE.test(text.trim());
  return wanted ? `${text.trim().replace(/[.!?]?$/, (end) => end || ".")} Please confirm` : text;
}

function fitText() {
  const box = $("text");
  const follow = atBottom();
  box.style.height = "auto";
  box.style.height = `${box.scrollHeight + 2}px`;
  box.placeholder = myName() && myName() !== state?.radio.name && conversation()?.device !== "sensor" ? `Message from ${myName()}` : "Message";
  const limit = conversation()?.limit ?? 0;
  const left = limit - new TextEncoder().encode(withRequest(box.value)).length;
  $("ask-confirm").hidden = !answersIn(conversation()) || !box.value.trim() || PLEASE.test(box.value.trim());
  $("counter").hidden = left > 30;
  $("counter").textContent = left < 0 ? `${-left} over the limit` : `${left} left`;
  $("counter").classList.toggle("over", left < 0);
  warnOfAlarm($("send-alarm"), $("send"), Boolean(state) && isLoud(box.value), isMine(current));
  $("send").ariaLabel = $("send").title = $("send").classList.contains("with-sound") ? "Send, and play a sound" : "Send";
  $("send").disabled = sending || left < 0 || !box.value.trim();
  if (follow) $("scroll").scrollTop = $("scroll").scrollHeight;
}

function saveDraft(id, text) {
  if (text) localStorage.setItem(draftKey(id), text);
  else localStorage.removeItem(draftKey(id));
}

$("text").oninput = () => {
  saveDraft(current, $("text").value);
  $("send-error").textContent = "";
  fitText();
};
$("text").onkeydown = (event) => {
  // Enter sends from a real keyboard. On a phone it starts a new line.
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  if (!matchMedia("(hover: hover) and (pointer: fine)").matches) return;
  event.preventDefault();
  if (!$("send").disabled) $("composer").requestSubmit();
};
// Keep the keyboard open when Send is tapped.
$("send").onpointerdown = (event) => event.preventDefault();

$("composer").onsubmit = async (event) => {
  event.preventDefault();
  if ($("send").disabled) return;
  const id = current;
  const written = $("text").value;
  const text = withRequest(written);
  if (pending?.id !== id || pending.text !== text) pending = { id, text, clientId: uuid() };
  sending = true;
  fitText();
  try {
    const message = await api("POST", `/conversations/${encodeURIComponent(id)}/messages`, { client_id: pending.clientId, text });
    pending = null;
    if (localStorage.getItem(draftKey(id)) === written) saveDraft(id, "");
    if (id === current) {
      if ($("text").value === written) {
        $("text").value = "";
        $("ask-confirm").querySelector("input").checked = false;
      }
      $("send-error").textContent = "";
      if (!shown.has(message.id)) addMessages([message]);
    }
  } catch (error) {
    if (id === current) $("send-error").textContent = `Not sent. ${error.message}`;
  } finally {
    sending = false;
    fitText();
  }
};

const conversation = () => chatBy(current);
const draftKey = (id) => `draft ${id}`;

function openChat(id) {
  $("sheet").close();
  uncover();
  if (id === current) return;
  openPage(id);
}
$("ask-confirm").onchange = fitText;
$("add-bulletin").onclick = () => addBulletin({ conversation_id: current, fixed: true });

$("device-login").onclick = () => showDevice(conversation().public_key);
$("open-channel").onclick = () => {
  const c = conversation();
  if (c.device) return showDevice(c.public_key);
  const rows = [];
  if (c.kind === "channel" && !c.active) {
    return openSheet(`Delete ${c.title}?`, sheetForm("Delete its history", [quiet("You left it, so nothing new arrives. This deletes its messages from Meshy for everyone at home, and can’t be undone.")], () => api("DELETE", `/conversations/${encodeURIComponent(c.id)}`), () => $("sheet").close()));
  }
  if (c.kind === "dm") {
    const remove = removeContact(c);
    const rename = choice("Change name", "Your own name for them, which only you see", () => {
      $("sheet").close();
      editChatName();
    });
    const person = contactBy(c.public_key);
    const about = choice("About them", "When they were last heard, and why they are here", () => showPerson(person));
    return openSheet(c.title, make("div", {}, ...(person ? [about] : []), rename, choice("Send them my card", "They need it to read your messages", () => showCard()), remove));
  }
  if (c.channel_kind === "private") rows.push(choice("Invite someone", "In a direct message, or with a QR code", () => showInvite(c)));
  if (c.channel_kind === "private") rows.push(choice("People in this group", "What each of them wrote, and what is known", () => showGroup(c)));
  rows.push(choice(`Leave this ${groupWord(c)}`, "Its messages stay under Left, until you delete them", () => showLeave(c)));
  openSheet(c.title, make("div", {}, ...rows));
};

function showLeave(c) {
  const warning = c.channel_kind === "private" ? "You need its key to come back. Save the key first if you might want to." : "You can join again at any time.";
  const form = sheetForm(`Leave ${groupWord(c)}`, [quiet(warning)], () => api("DELETE", `/channels/${c.id}`), () => $("sheet").close());
  openSheet(`Leave ${c.title}?`, form);
}
