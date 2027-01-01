"use strict";

// "Got it": a person says that they have seen some messages, in one message for all of them.
// Its shape is in receipts.py. It is only ever sent by hand, because everyone nearby shares
// the airtime. Loaded before app.js, which provides the helpers used here.

const confirming = new Set(); // the messages to confirm next
const MOST_PICKED = 20; // as in receipts.py
const ENOUGH = 3; // answers in an open channel, where strangers may be listening too
const PLEASE = /please confirm[.!]?$/i;
const TICK = "M5 12.5l4.5 4.5L19 7";

const tick = () => lineIcon(TICK);

const isOpenChannel = (c) => c?.kind === "channel" && c.channel_kind !== "private";
/** An open channel is full of strangers who share the airtime, so there it is a setting. */
const answersIn = (c) => !isOpenChannel(c) || localStorage.getItem("got in channels") === "on";

/** Whether "Got it" makes sense: once for each message, unless ours did not get through. */
function canConfirm(m) {
  const c = conversation();
  if (m.direction !== "in" || m.service || m.invite || m.receipt || !c?.can_send || !answersIn(c)) return false;
  if (m.i_got && m.i_got !== "failed") return false;
  return !isOpenChannel(c) || (m.got ?? []).length < ENOUGH;
}

/** Each one takes airtime, so it is only in sight where it helps (the owner's feedback): below a message
 *  with a label, one that asks for it, and the newest, from where "Add all new" takes the others along.
 *  For any other, one presses the message. */
function isGotInSight(m) {
  if (confirming.size || m.id === pressedMessage || PLEASE.test(m.text) || labelOf(writerOf(m.text).words).label) return true;
  return ![...shown.values()].some((other_) => other_.id > m.id && other_.direction === "in" && !other_.receipt && !other_.service);
}
let pressedMessage = null;

/** To press a message, and not a link in it or words that one marks. */
function pressMessage(m, event) {
  if (event.target.closest("a, button") || String(getSelection())) return;
  pressedMessage = pressedMessage === m.id ? null : m.id;
  drawPicked();
}

/** One that is shown with the messages it is about needs no line of its own. */
const isQuietReceipt = (m) => m.receipt && !m.unknown && (m.direction === "in" || ["sent", "delivered"].includes(m.status));

const receiptWords = (m) => (m.receipt.length === 1 ? "Got it" : `Got ${m.receipt.length} messages`);

function receiptNote(m) {
  return make("div", { className: "bubble bulletin-note", title: m.text }, tick(), make("span", { textContent: receiptWords(m) + (m.unknown ? ", of before Meshy kept them" : "") }));
}

/** The way to say that one got it, for the line below a message, and what belongs under that: who did,
 *  and how it arrived there. One that asks to be confirmed has its button there, where it stands out. */
function receiptParts(m) {
  const parts = [];
  const names = (m.got ?? []).map((name) => who(name) || conversation()?.title || "someone");
  if (m.i_got && m.i_got !== "failed") names.unshift("you");
  if (names.length) parts.push(make("span", { className: "got" }, tick(), `Got by ${listed.format(names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names)}`));
  if (m.i_got === "failed") parts.push(make("span", { className: "got late", textContent: "Your “Got it” was not confirmed" }));
  if (canConfirm(m)) {
    const on = confirming.has(m.id);
    const asked = PLEASE.test(m.text);
    const button = make("button", { type: "button", className: `got-it${asked ? " asked" : ""}${isGotInSight(m) ? "" : " hushed"}`, ariaPressed: String(on), data: { focus: `got ${m.id}` } }, tick(), on ? "Chosen" : "Got it");
    button.onclick = () => {
      if (on) confirming.delete(m.id);
      else if (confirming.size >= MOST_PICKED) return toast(`At most ${MOST_PICKED} at once.`);
      else confirming.add(m.id);
      drawPicked();
    };
    return [asked ? [] : [button], [...parts, ...(asked ? [button] : []), ...telemetryParts(m)]];
  }
  return [[], [...parts, ...telemetryParts(m)]];
}

/** The repeaters that we heard passing on a message of ours. */
function passedWords(m) {
  if (!m.passed?.length) return "";
  return `passed on by ${m.passed.length === 1 ? "a repeater" : `${m.passed.length} repeaters`}`;
}

function drawPicked() {
  const keep = focusedIn($("messages"));
  const top = $("scroll").scrollTop;
  drawMessages();
  $("scroll").scrollTop = top;
  drawPickedBar();
  refocus($("messages"), keep);
}

/** What a "Got it" looks like to others, before it goes. `about` is what theirs shows it below. */
function gotPreview(text, chat, about, words) {
  const readers = chat.kind === "dm" ? `Only ${chat.title} gets it.` : `Everyone in ${chat.title} can read it.`;
  return make("div", { className: "got-preview" },
    make("div", {}, `In Meshy, ${about} shows: `, make("span", { className: "got" }, tick(), words)),
    make("div", { textContent: "Other apps show this message:" }),
    make("p", { className: "key", textContent: text }),
    ...(/\(you are in my circle\) \[/.test(text) ? [make("small", { className: "quiet", textContent: "It also tells them that this chat is in your circle, so they know that they can play a sound in your home." })] : []),
    make("small", { className: "quiet", textContent: `${readers} Nothing is sent until you press Send.` }));
}

let previewOf = ""; // the choice that the bar shows the message of

async function previewPicked() {
  const chat = conversation();
  const ids = [...confirming].sort((a, b) => a - b);
  const now_ = `${chat.id} ${ids.join(" ")}`;
  if (now_ === previewOf) return;
  previewOf = now_;
  const answer = await api("POST", `/conversations/${encodeURIComponent(chat.id)}/got`, { message_ids: ids }).catch((error) => ({ error }));
  if (now_ !== previewOf) return; // chosen differently since
  if (answer.error) previewOf = ""; // to try again
  $("picked-preview").replaceChildren(answer.error ? make("p", { className: "error", textContent: answer.error.message }) : gotPreview(answer.text, chat, ids.length === 1 ? "their message" : "each of their messages", `Got by ${state.radio.name}`));
}

function drawPickedBar() {
  const all = [...shown.values()].filter(canConfirm);
  for (const id of confirming) if (!all.some((m) => m.id === id)) confirming.delete(id);
  $("picked").hidden = !confirming.size;
  if (!confirming.size) {
    previewOf = "";
    $("picked-preview").replaceChildren();
    return;
  }
  previewPicked();
  const fresh = typeof newAfter === "number" ? all.filter((m) => m.id > newAfter && !confirming.has(m.id)) : [];
  $("picked-count").textContent = confirming.size === 1 ? "1 message" : `${confirming.size} messages, one answer`;
  $("pick-new").hidden = !fresh.length;
  $("pick-new").textContent = `Add all new (${Math.min(fresh.length, MOST_PICKED - confirming.size)})`;
  $("pick-new").onclick = () => {
    for (const m of fresh.slice(0, MOST_PICKED - confirming.size)) confirming.add(m.id);
    drawPicked();
  };
}

function clearPicked() {
  confirming.clear();
  drawPickedBar();
}

async function sendPicked() {
  const id = current;
  $("send-picked").disabled = true;
  try {
    await api("POST", `/conversations/${encodeURIComponent(id)}/got`, { message_ids: [...confirming], client_id: uuid() });
    clearPicked();
    if (id === current) await loadChat();
  } catch (error) {
    toast(error.message);
  } finally {
    $("send-picked").disabled = false;
  }
}
