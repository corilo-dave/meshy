"use strict";

// Names and messages come from strangers on the mesh. Only ever show them with
// textContent, which is what make() does.

const $ = (id) => document.getElementById(id);
const PAGE = 50;
const STATUS = { queued: "Waiting", sending: "Sending", sent: "Sent", delivered: "Delivered", failed: "Not confirmed" };
const RADIO = { connected: "Connected", connecting: "Connecting", disconnected: "Radio offline" };

let state = null;
let current = null; // the open conversation's id
let shown = new Map(); // its messages by id
let hasOlder = false;
let socket = null;
let retryTimer = 0;
let retryDelay = 1000;
let sending = false;
let pending = null; // {id, text, clientId}: reused if a send has to be repeated

function make(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "data") Object.assign(element.dataset, value);
    else element[key] = value;
  }
  element.append(...children);
  return element;
}

function draw(tag, props = {}, ...children) {
  const element = document.createElementNS(document.querySelector("svg").namespaceURI, tag);
  for (const [key, value] of Object.entries(props)) element.setAttribute(key, value);
  element.append(...children);
  return element;
}

// crypto.randomUUID() needs HTTPS, and this page is plain HTTP.
function uuid() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

// Talking to the PC

class Unreachable extends Error {
  constructor() {
    super("Can’t reach the PC. Check your Wi-Fi.");
  }
}

async function api(method, path, body) {
  let response;
  try {
    response = await fetch("/api" + path, {
      method,
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined,
    });
  } catch {
    setReachable(false);
    throw new Unreachable();
  }
  setReachable(true);
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (response.ok) return data;
  if (response.status === 401 && path !== "/login") showLogin();
  throw new Error(data.error?.message || "Something went wrong on the PC.");
}

function setReachable(yes) {
  $("banner").hidden = yes;
  $("banner").textContent = yes ? "" : "Can’t reach the PC. Check your Wi-Fi.";
}

function connect() {
  clearTimeout(retryTimer);
  if (socket) {
    socket.onclose = socket.onmessage = socket.onopen = null;
    socket.close();
  }
  const ws = (socket = new WebSocket(`ws://${location.host}/ws`));
  ws.onopen = async () => {
    retryDelay = 1000;
    // Load after the live updates have started, so nothing falls in between.
    try {
      await reload();
    } catch {
      ws.close();
    }
  };
  ws.onmessage = (event) => {
    const { type, data } = JSON.parse(event.data);
    onUpdate[type]?.(data);
  };
  ws.onclose = async () => {
    socket = null;
    retryTimer = setTimeout(connect, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 15000);
    // Finds out whether the PC is gone or only the login has ended.
    await api("GET", "/state").catch(() => {});
  };
}

const onUpdate = {
  radio(radio) {
    if (!state) return;
    setRadio(radio);
  },
  heard({ signal, heard_count }) {
    if (!state) return;
    state.signals.push(signal);
    if (state.signals.length > 200) state.signals.shift();
    Object.assign(state.radio, { heard_at: signal.at, heard_count });
    drawRadio();
    drawSignals();
    heardOnMap();
  },
  conversation(conversation) {
    if (!state) return;
    const others = state.conversations.filter((c) => c.id !== conversation.id);
    state.conversations = [conversation, ...others];
    drawList();
    if (conversation.id === current) {
      drawChatFrame();
      markRead();
    }
  },
  message(message) {
    if (message.conversation_id === current) addMessages([message]);
  },
  message_status(message) {
    if (message.conversation_id !== current || !shown.has(message.id)) return;
    if (message.status === "cancelled") shown.delete(message.id);
    else shown.set(message.id, message);
    drawMessages();
  },
  // A name may have changed, or an unknown sender may now be a known person.
  contacts() {
    reload().catch(() => {});
  },
};

let reloads = 0;
async function reload() {
  const turn = ++reloads;
  const fresh = await api("GET", "/state");
  if (turn !== reloads) return;
  // Keep a chat that was opened but has no messages yet: the PC has not heard of it.
  const fresher = new Set(fresh.conversations.map((c) => c.id));
  const unsent = state?.conversations.filter((c) => c.unsaved && c.id === current && !fresher.has(c.id)) ?? [];
  fresh.conversations.push(...unsent);
  state = fresh;
  $("login").hidden = true;
  $("app").hidden = false;
  setRadio(state.radio);
  drawList();
  drawPeople();
  drawResults();
  drawSignals();
  updateMap();
  if (current) await loadChat();
}

// Login

function showLogin() {
  state = null;
  clearTimeout(retryTimer);
  if (socket) {
    socket.onclose = null;
    socket.close();
    socket = null;
  }
  if ($("sheet").open) $("sheet").close();
  $("app").hidden = true;
  $("login").hidden = false;
}

$("login-form").onsubmit = async (event) => {
  event.preventDefault();
  $("login-error").textContent = "";
  try {
    await api("POST", "/login", { code: $("code").value });
    $("code").value = "";
    $("code").blur();
    connect();
  } catch (error) {
    $("login-error").textContent = error.message;
  }
};

// Conversation list

function clock(seconds) {
  return new Date(seconds * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

function dayName(seconds) {
  const date = new Date(seconds * 1000);
  const today = new Date();
  const days = Math.round((new Date(today).setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 864e5);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  const year = date.getFullYear() === today.getFullYear() ? undefined : "numeric";
  return date.toLocaleDateString([], { day: "numeric", month: "short", year });
}

let clockGap = 0; // how far this device's clock is behind the PC's

function setRadio(radio) {
  state.radio = radio;
  clockGap = radio.now - Date.now() / 1000;
  drawRadio();
}

function ago(seconds) {
  const passed = Math.max(0, Math.round(Date.now() / 1000 + clockGap - seconds));
  if (passed < 5) return "just now";
  if (passed < 60) return `${passed} s ago`;
  if (passed < 3600) return `${Math.floor(passed / 60)} min ago`;
  return `${dayName(seconds)} at ${clock(seconds)}`;
}

function drawRadio() {
  const { name, status, heard_at } = state.radio;
  let line = RADIO[status];
  if (state.simulated) line += " · simulated";
  if (status === "connected") line += heard_at ? ` · heard ${ago(heard_at)}` : " · listening";
  $("radio-name").textContent = name || "Meshy";
  $("radio-status").replaceChildren(line);
  $("radio-status").dataset.status = status;
  drawListening();
  drawFacts();
}
setInterval(() => {
  if (state && !document.hidden) drawRadio();
}, 5000);

/** Says why the list is empty, until the first message arrives. */
function drawListening() {
  const quietSoFar = !state.conversations.some((c) => c.last_message);
  $("listening").hidden = !quietSoFar;
  if (!quietSoFar) return;
  const { status, heard_at } = state.radio;
  let text = "New messages will appear here. Older ones are only in your phone’s MeshCore app. ";
  if (status !== "connected") text = "Your radio is offline, so no messages can arrive. Meshy keeps trying to reach it.";
  else if (heard_at) text += "Your radio is hearing the mesh, but nobody has written to you or your channels yet.";
  else text += "Your radio has not heard any other radio since Meshy started. If this lasts, try it near a window.";
  if ($("listening").textContent !== text) $("listening").textContent = text;
}

function preview(conversation) {
  const last = conversation.last_message;
  if (!last) return conversation.active ? "No messages yet" : "You left this channel";
  if (last.direction === "out") return `You: ${last.text}`;
  return last.sender_name ? `${last.sender_name}: ${last.text}` : last.text;
}

function drawList() {
  const order = (c) => c.last_message?.id ?? 0;
  state.conversations.sort((a, b) => order(b) - order(a) || a.title.localeCompare(b.title));
  const focused = document.activeElement?.dataset?.id;
  $("conversations").replaceChildren(
    ...state.conversations.map((c) => {
      const last = c.last_message;
      const today = last && dayName(last.created_at) === "Today";
      const when = last ? (today ? clock(last.created_at) : dayName(last.created_at)) : "";
      const row = make(
        "button",
        { className: "conversation", data: { id: c.id }, onclick: () => openChat(c.id) },
        make("span", { className: "name", textContent: c.title }),
        make("span", { className: "when", textContent: when }),
        make("span", { className: "last", textContent: preview(c) }),
      );
      if (c.unread) {
        const count = c.unread > 99 ? "99+" : String(c.unread);
        row.append(make("span", { className: "badge", textContent: count, ariaLabel: `${count} unread` }));
      }
      row.classList.toggle("unread", c.unread > 0);
      row.classList.toggle("current", c.id === current);
      row.classList.toggle("left", !c.active);
      return make("li", {}, row);
    }),
  );
  drawResults();
  if (focused) document.querySelector(`[data-id="${CSS.escape(focused)}"]`)?.focus();
  drawListening();
  const unread = state.conversations.reduce((sum, c) => sum + c.unread, 0);
  document.title = unread ? `(${unread}) Meshy` : "Meshy";
}

// Chat. The open one is in the address, so the phone's back gesture works.

const conversation = () => state?.conversations.find((c) => c.id === current);
const draftKey = (id) => `draft ${id}`;

function openChat(id) {
  if (id === current) return;
  if (location.hash) history.replaceState(history.state, "", `#${id}`);
  else history.pushState({ fromList: true }, "", `#${id}`);
  followAddress();
}

function followAddress() {
  let id = decodeURIComponent(location.hash.slice(1)) || null;
  const mapping = id === "map";
  if (mapping) id = null;
  $("app").classList.toggle("mapping", mapping);
  $("show-map").ariaPressed = String(mapping);
  if (mapping) openMap();
  if (id === current) return;
  current = id;
  shown = new Map();
  hasOlder = false;
  $("app").classList.toggle("chatting", Boolean(id));
  $("messages").replaceChildren();
  $("no-messages").hidden = true;
  $("send-error").textContent = "";
  $("new-below").hidden = true;
  $("text").value = id ? localStorage.getItem(draftKey(id)) || "" : "";
  if (!state) return;
  drawList();
  drawChatFrame();
  if (id) loadChat().catch(() => {});
}

$("back").onclick = $("leave-map").onclick = () => {
  if (history.state?.fromList) return history.back();
  history.replaceState(null, "", "/");
  followAddress();
};
addEventListener("popstate", followAddress);
addEventListener("hashchange", followAddress);

function drawChatFrame() {
  const c = conversation();
  $("open-chat").hidden = !c;
  $("no-chat").hidden = Boolean(c);
  if (!c) return;
  $("chat-title").textContent = c.title;
  const about = {
    public: "Public channel · anyone can read it",
    hashtag: "Open channel · anyone who knows the name can read it",
    private: "Private channel",
  };
  $("chat-about").textContent = c.kind === "dm" ? (c.radio_name && c.radio_name !== c.title ? `Radio name: ${c.radio_name}` : "Direct message") : c.active ? about[c.channel_kind] : "You left this channel";
  $("open-channel").hidden = c.kind === "channel" ? !c.active : !c.can_send;
  $("composer").hidden = !c.can_send;
  $("read-only").hidden = c.can_send;
  $("read-only").textContent = c.kind === "dm" ? "This person is not in your contacts, so you can’t write to them. Add them under People." : "You left this channel. Its history is kept here.";
  fitText();
}

async function loadChat() {
  const id = current;
  if (!conversation()) {
    // An unknown sender's chat moves when they become a known person.
    const moved = state.conversations.find((c) => id.length === 15 && c.id.startsWith(id));
    history.replaceState(history.state, "", moved ? `#${moved.id}` : "/");
    return followAddress();
  }
  drawChatFrame();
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
  drawMessages();
  if (stay && !gap) $("new-below").hidden = !messages.some((m) => m.id > newest && m.direction === "in");
  else toBottom();
  markRead();
}

const atBottom = () => $("scroll").scrollHeight - $("scroll").scrollTop - $("scroll").clientHeight < 60;

function toBottom() {
  $("scroll").scrollTop = $("scroll").scrollHeight;
  $("new-below").hidden = true;
}

function addMessages(messages) {
  const follow = atBottom() || messages.some((m) => m.direction === "out");
  for (const message of messages) shown.set(message.id, message);
  drawMessages();
  if (follow) toBottom();
  else $("new-below").hidden = false;
  markRead();
}

function drawMessages() {
  const follow = atBottom();
  const channel = conversation()?.kind === "channel";
  const rows = [];
  let day = "";
  for (const m of [...shown.values()].sort((a, b) => a.id - b.id)) {
    if (dayName(m.created_at) !== day) {
      day = dayName(m.created_at);
      rows.push(make("li", { className: "day", textContent: day }));
    }
    rows.push(drawMessage(m, channel));
  }
  $("messages").replaceChildren(...rows);
  $("older").hidden = !hasOlder;
  $("no-messages").hidden = shown.size > 0;
  $("no-messages").textContent = channel
    ? "No messages here since Meshy started keeping them. New ones appear by themselves."
    : "No messages yet. Write the first one below.";
  if (follow) $("scroll").scrollTop = $("scroll").scrollHeight;
}

function drawMessage(m, channel) {
  const row = make("li", { className: `message ${m.direction}` });
  if (m.direction === "in" && channel) {
    row.append(make("p", { className: "sender", textContent: m.sender_name || "Unknown" }));
  }
  row.append(make("div", { className: "bubble", textContent: m.text }));
  const meta = make("p", { className: "meta" }, make("time", { textContent: clock(m.created_at) }));
  if (m.direction === "in") meta.append(...signalDetail(m));
  if (m.direction === "out") {
    // "Not confirmed" would be wrong for a channel, which never confirms.
    const label = m.status === "failed" && channel ? "Not sent" : STATUS[m.status];
    meta.append(` · ${label}`);
    row.classList.toggle("failed", m.status === "failed");
    if (m.error) meta.title = m.error;
    if (m.status === "failed" && conversation()?.can_send) {
      meta.append(" · ", act("Retry", () => api("POST", `/messages/${m.id}/retry`)));
    }
    if (m.status === "queued") {
      meta.append(" · ", act("Cancel", () => api("DELETE", `/messages/${m.id}`)));
    }
  }
  row.append(meta);
  return row;
}

function act(label, action) {
  const button = make("button", { type: "button", textContent: label });
  button.onclick = async () => {
    button.disabled = true;
    $("send-error").textContent = "";
    try {
      await action();
    } catch (error) {
      $("send-error").textContent = error.message;
      button.disabled = false;
    }
  };
  return button;
}

function markRead() {
  const c = conversation();
  if (!c?.unread || document.hidden || !atBottom()) return;
  const newest = Math.max(0, ...shown.keys());
  api("POST", `/conversations/${encodeURIComponent(c.id)}/read`, { message_id: newest }).catch(() => {});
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

function fitText() {
  const box = $("text");
  const follow = atBottom();
  box.style.height = "auto";
  box.style.height = `${box.scrollHeight + 2}px`;
  const limit = conversation()?.limit ?? 0;
  const left = limit - new TextEncoder().encode(box.value).length;
  $("counter").hidden = left > 30;
  $("counter").textContent = left < 0 ? `${-left} over the limit` : `${left} left`;
  $("counter").classList.toggle("over", left < 0);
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
  const text = $("text").value;
  if (pending?.id !== id || pending.text !== text) pending = { id, text, clientId: uuid() };
  sending = true;
  fitText();
  try {
    const message = await api("POST", `/conversations/${encodeURIComponent(id)}/messages`, { client_id: pending.clientId, text });
    pending = null;
    if (localStorage.getItem(draftKey(id)) === text) saveDraft(id, "");
    if (id === current) {
      if ($("text").value === text) $("text").value = "";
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

// Sheets

function openSheet(title, ...content) {
  $("sheet-title").textContent = title;
  $("sheet-body").replaceChildren(...content);
  if (!$("sheet").open) $("sheet").showModal();
}
$("close-sheet").onclick = () => $("sheet").close();
$("sheet").onclick = (event) => {
  if (event.target === $("sheet")) $("sheet").close();
};

const quiet = (textContent) => make("p", { className: "quiet", textContent });

function choice(title, about, onclick) {
  const button = make("button", { type: "button", className: "choice", onclick }, title);
  if (about) button.append(make("small", { textContent: about }));
  return button;
}

/** A form that shows what went wrong, and calls done() with the answer. */
function sheetForm(label, fields, action, done) {
  const error = make("p", { className: "error" });
  error.setAttribute("role", "alert");
  const button = make("button", { className: "primary", textContent: label });
  const form = make("form", {}, ...fields, error, button);
  form.onsubmit = async (event) => {
    event.preventDefault();
    button.disabled = true;
    error.textContent = "";
    try {
      done(await action());
    } catch (problem) {
      error.textContent = problem.message;
    } finally {
      button.disabled = false;
    }
  };
  return form;
}

function field(label, props = {}) {
  const input = make("input", { autocapitalize: "off", autocomplete: "off", spellcheck: false, ...props });
  return { input, row: make("label", {}, label, input) };
}

$("open-new").onclick = () =>
  openSheet(
    "New conversation",
    make(
      "div",
      {},
      choice("Add a person", "With their link, or by showing them yours", () => showAdd()),
      choice("Message a person", "Anyone your radio already knows", () => {
        $("sheet").close();
        showList("people");
      }),
      choice("Join a channel", "An open channel, like #hiking", showJoin),
      choice("Create a private channel", "Only people with its key can read it", () => showPrivate(false)),
      choice("Join a private channel", "With a key someone gave you", () => showPrivate(true)),
    ),
  );

// Signal and hops

// The weakest signal LoRa can still read, in dB, by spreading factor.
const FLOOR = { 7: -7.5, 8: -10, 9: -12.5, 10: -15, 11: -17.5, 12: -20 };
const signalFloor = () => FLOOR[state.radio.spreading] ?? -20;
const decibels = (value) => `${String(value).replace("-", "−")} dB`;

/** How far a signal is above the weakest readable one, as 1 to 4 bars and a word. */
function strength(snr) {
  const margin = snr - signalFloor();
  if (margin >= 14) return [4, "Strong"];
  if (margin >= 9) return [3, "Good"];
  if (margin >= 4) return [2, "Fair"];
  return [1, "Weak"];
}

function bars(count) {
  const icon = draw("svg", { viewBox: "0 0 18 14", class: "bars", "aria-hidden": "true" });
  for (let i = 0; i < 4; i++) {
    const height = 5 + i * 3;
    icon.append(draw("rect", { x: i * 4.7, y: 14 - height, width: 3.2, height, class: i < count ? "on" : "off" }));
  }
  return icon;
}

const hopWords = (hops) => (hops === 0 ? "Direct" : `${hops} ${hops === 1 ? "hop" : "hops"}`);

/** The sender, one diamond for each repeater, and you. */
function hopIcon(hops) {
  const repeaters = Math.min(hops, 6);
  const width = 16 + (repeaters + 1) * 11;
  const icon = draw("svg", { viewBox: `0 0 ${width} 12`, width, height: 12, class: "hops", "aria-hidden": "true" });
  icon.append(draw("path", { d: `M8 6H${width - 8}`, class: "path" }));
  for (let i = 1; i <= repeaters; i++) icon.append(draw("path", { d: `M${8 + i * 11} 2l4 4-4 4-4-4z`, class: "repeater" }));
  for (const x of [5, width - 5]) icon.append(draw("circle", { cx: x, cy: 6, r: 3.5, class: "end" }));
  return icon;
}

function route(hops) {
  if (hops === null || hops === undefined) return [make("span", { className: "detail", textContent: "Route not known" })];
  return [make("span", { className: "detail" }, hopIcon(hops), hopWords(hops))];
}

function signalDetail(m) {
  const parts = [];
  if (m.snr !== null) {
    const [count, word] = strength(m.snr);
    const detail = make("span", { className: "detail" }, bars(count), `${word} ${decibels(m.snr)}`);
    detail.title = m.hops ? "Signal from the last repeater to your radio" : "Signal at your radio";
    parts.push(detail);
  }
  if (m.hops !== null) parts.push(...route(m.hops));
  return parts;
}

const SHOWN = 48;
const recentSignals = () => state.signals.filter((s) => s.snr !== null).slice(-SHOWN);

function drawSignals() {
  const recent = recentSignals();
  const low = signalFloor();
  const high = 15;
  const height = (snr) => Math.max(3, Math.min(100, ((snr - low) / (high - low)) * 100));
  const latest = recent.at(-1);
  $("signal-about").textContent = latest
    ? `Last ${recent.length} transmissions heard. Latest: ${strength(latest.snr)[1].toLowerCase()}, ${decibels(latest.snr)}.`
    : "Nothing heard yet.";
  $("signal-bars").ariaLabel = $("signal-about").textContent;
  const columns = recent.map((s) => {
    const column = make("i");
    column.style.height = `${height(s.snr)}%`;
    return column;
  });
  // Empty places on the left, so the newest is always at the right edge.
  $("signal-bars").replaceChildren(...Array.from({ length: SHOWN - recent.length }, () => make("i", { className: "none" })), ...columns);
  $("signal-axis").replaceChildren(
    ...[10, 0, low].map((value) => {
      const tick = make("span", { textContent: value === low ? `${decibels(low)}, unreadable` : decibels(value) });
      tick.style.bottom = `${value === low ? 0 : height(value)}%`;
      return tick;
    }),
  );
  $("signal-tip").hidden = true;

  const table = make("table", {}, make("tr", {}, ...["Time", "Signal", "Power", "Hops"].map((textContent) => make("th", { textContent }))));
  for (const s of recent.slice().reverse()) {
    const cells = [clock(s.at), decibels(s.snr), s.rssi === null ? "" : `${s.rssi} dBm`, s.hops === null ? "Not known" : hopWords(s.hops)];
    table.append(make("tr", {}, ...cells.map((textContent) => make("td", { textContent }))));
  }
  $("signal-table").replaceChildren(table);

  const counted = state.signals.filter((s) => s.hops !== null);
  const groups = [0, 1, 2, 3, 4, 5].map((hops) => [hopWords(hops), counted.filter((s) => s.hops === hops).length]);
  groups.push(["6 or more", counted.filter((s) => s.hops >= 6).length]);
  const most = Math.max(1, ...groups.map(([, count]) => count));
  $("hops-about").textContent = counted.length
    ? `Repeaters passed by the last ${counted.length} transmissions that say.`
    : "Nothing heard yet that says how far it came.";
  $("hops-bars").replaceChildren(
    ...groups.map(([label, count]) => {
      const bar = make("i");
      bar.style.width = `${(count / most) * 100}%`;
      return make("li", {}, make("span", { textContent: label }), make("span", { className: "track" }, bar, make("b", { textContent: count })));
    }),
  );
}

function pointAt(index) {
  const all = [...$("signal-bars").children];
  const recent = recentSignals();
  const place = Math.max(all.length - recent.length, Math.min(all.length - 1, index));
  const signal = recent[place - (all.length - recent.length)];
  for (const column of all) column.classList.remove("picked");
  if (!signal) return;
  all[place].classList.add("picked");
  const parts = [clock(signal.at), `${strength(signal.snr)[1]} ${decibels(signal.snr)}`];
  if (signal.rssi !== null) parts.push(`${signal.rssi} dBm`);
  if (signal.hops !== null) parts.push(hopWords(signal.hops));
  $("signal-tip").textContent = parts.join(" · ");
  $("signal-tip").hidden = false;
}
let picked = SHOWN - 1;
$("signal-bars").onpointermove = $("signal-bars").onpointerdown = (event) => {
  const box = $("signal-bars").getBoundingClientRect();
  pointAt((picked = Math.floor(((event.clientX - box.left) / box.width) * SHOWN)));
};
$("signal-bars").onkeydown = (event) => {
  const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
  if (!step) return;
  event.preventDefault();
  picked = Math.max(SHOWN - recentSignals().length, Math.min(SHOWN - 1, picked + step));
  pointAt(picked);
};
$("signal-bars").onpointerleave = $("signal-bars").onblur = () => {
  $("signal-tip").hidden = true;
  for (const column of $("signal-bars").children) column.classList.remove("picked");
};

// People

function showList(name) {
  clearFind();
  for (const list of ["chats", "people"]) {
    $(list).hidden = list !== name;
    $(`show-${list}`).ariaPressed = String(list === name);
  }
}
$("show-chats").onclick = () => showList("chats");
$("show-people").onclick = () => showList("people");
$("show-map").onclick = () => {
  if (location.hash === "#map") return $("leave-map").onclick();
  if (location.hash) history.replaceState(history.state, "", "#map");
  else history.pushState({ fromList: true }, "", "#map");
  followAddress();
};

const shortKey = (p) => p.public_key.slice(0, 8);

const DAY = 86400;
const now = () => Date.now() / 1000 + clockGap;

/** MeshCore has no "online". This is the last sign of their radio, whatever it was. */
function heardWords(p) {
  if (!p.last_heard) return "Not heard yet";
  const days = (now() - p.last_heard) / DAY;
  if (days < 1) return `Heard ${ago(p.last_heard)}`;
  if (days < 45) return `Heard ${Math.max(1, Math.round(days))} day${days < 1.5 ? "" : "s"} ago`;
  return `Not heard for ${Math.round(days / 30.4)} months`;
}

function personRow(p) {
  const recent = p.last_heard && now() - p.last_heard < DAY;
  const row = make(
    "button",
    { className: "conversation", onclick: () => startDirect(p) },
    make("span", { className: "name", textContent: p.name || "No name" }),
    make("span", { className: "when" }, ...(p.hops === null ? [] : route(p.hops))),
    make("span", { className: `last${recent ? " recent" : ""}`, textContent: heardWords(p) + (p.name === p.radio_name ? "" : ` · ${p.radio_name}`) }),
  );
  const about = make("button", { type: "button", className: "icon", ariaLabel: `About ${p.name}`, onclick: () => showPerson(p) });
  about.append(draw("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, draw("path", { d: "M12 11v6M12 7.5h.01M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z" })));
  return make("li", { className: "person" }, row, about);
}

function showPerson(p) {
  const home = me();
  const facts = [
    ["Last heard", p.last_heard ? (now() - p.last_heard < DAY ? ago(p.last_heard) : `${dayName(p.last_heard)} at ${clock(p.last_heard)}`) : "Never"],
    ["Route", p.hops === null ? "Not known yet" : hopWords(p.hops)],
  ];
  if (home && p.lat !== null) facts.push(["Distance", `${kilometres(distance(home, p))} ${compass(bearing(home, p))}, from the position they share`]);
  facts.push(["Radio name", p.radio_name], ["Key", shortKey(p)]);
  const list = make("dl");
  for (const [name, value] of facts) list.append(make("dt", { textContent: name }), make("dd", { textContent: value }));
  const why = p.added_at
    ? `You added them in Meshy on ${dayName(p.added_at)}.`
    : "They were already saved on your radio. Either you added them in the MeshCore app, or your radio saved them by itself when it heard them announce. It does not record which.";
  const chat = { id: `dm-${p.public_key}`, public_key: p.public_key, title: p.name, radio_name: p.radio_name };
  openSheet(
    p.name,
    make("h3", { textContent: "Why are they here?" }),
    quiet(why),
    make("h3", { textContent: "Are they there now?" }),
    quiet(p.last_heard
      ? "Nobody can tell for sure. Radios say nothing while they are idle. Send a message: Delivered means their radio is on and in reach."
      : "Your radio has never heard them. They may be out of reach, or have not announced or written yet."),
    list,
    make("button", { type: "button", className: "primary", textContent: "Message", onclick: () => startDirect(p) }),
    make("div", {}, choice("Change name", "Your own name for them, which only you see", () => showRename(chat)), choice("Remove from contacts", "You can add them again later", () => showRemove(chat))),
  );
}

function foundRow(p) {
  const button = make("button", { type: "button", className: "secondary", textContent: "Add", ariaLabel: `Add ${p.name}` });
  // Names can be copied, so show the start of the key, which cannot.
  const about = make("small", { textContent: `Heard ${ago(p.heard_at)} · key ${shortKey(p)}` });
  button.onclick = async () => {
    button.disabled = true;
    try {
      added((await api("POST", "/contacts", { public_key: p.public_key })).person);
    } catch (error) {
      about.textContent = error.message;
      about.className = "error";
      button.disabled = false;
    }
  };
  return make("li", { className: "found" }, make("div", {}, make("b", { textContent: p.name }), about), button);
}

function drawPeople() {
  const { contacts, found, others } = state.people;
  $("show-people").textContent = contacts.length ? `People (${contacts.length})` : "People";
  // Anyone silent for over a month goes under a heading of their own.
  const silent = contacts.filter((p) => now() - p.last_heard > 30 * DAY);
  $("people-list").replaceChildren(...contacts.filter((p) => !silent.includes(p)).map(personRow));
  $("silent-list").replaceChildren(...silent.map(personRow));
  $("silent-title").hidden = !silent.length;
  $("contacts-title").hidden = Boolean(contacts.length) && silent.length === contacts.length;
  const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const machines = others.repeaters || others.rooms;
  $("people-note").textContent =
    (contacts.length ? "" : "Nobody yet. ") + (machines ? `Your radio also knows ${count(others.repeaters, "repeater")} and ${count(others.rooms, "room")}, shown on the map.` : "");
  $("found-list").replaceChildren(...found.map(foundRow));
  $("found-note").textContent = found.length
    ? "Anyone can use any name. If it matters, check the key with them."
    : "People appear here when their radio announces itself. Ask them to announce, or to send you their link.";
}

// Finding: one box for chats, people and links

const looksLikeLink = (text) => text.toLowerCase().includes("meshcore:");

function drawResults() {
  const text = $("find").value.trim();
  const searching = Boolean(text);
  $("results").hidden = !searching;
  $("tabs").hidden = searching;
  $("list").classList.toggle("searching", searching);
  if (!searching || !state) return;
  if (looksLikeLink(text)) {
    return $("results").replaceChildren(make("p", { className: "note", textContent: "That is a MeshCore link." }), make("div", { className: "actions" }, linkForm(text)));
  }
  const wanted = text.toLowerCase();
  // Your own name for someone, and the one their radio uses
  const matches = (...names) => names.some((name) => name?.toLowerCase().includes(wanted));
  const chats = state.conversations.filter((c) => matches(c.title, c.radio_name));
  const inChats = new Set(chats.map((c) => c.id));
  const contacts = state.people.contacts.filter((p) => matches(p.name, p.radio_name) && !inChats.has(`dm-${p.public_key}`));
  const found = state.people.found.filter((p) => matches(p.name, p.radio_name));
  const parts = [];
  const section = (title, rows) => rows.length && parts.push(make("h2", { className: "section", textContent: title }), make("ul", {}, ...rows));
  section("Chats", chats.map((c) => make("li", {}, choiceRow(c))));
  section("Contacts", contacts.map(personRow));
  section("Heard, not added yet", found.map(foundRow));
  if (!contacts.length && !found.length && !chats.some((c) => c.kind === "dm")) {
    const button = (label, onclick) => make("button", { type: "button", className: "secondary", textContent: label, onclick });
    parts.push(
      make("p", { className: "note", textContent: `Your radio has not heard a person called “${text}”. The mesh has no directory to look in, so they need to do one of these: announce their radio while yours is on, or send you their link.` }),
      make("div", { className: "actions" }, button("I have their link", () => showAdd()), button("Show them my card", () => showCard())),
    );
  }
  $("results").replaceChildren(...parts);
}

function choiceRow(c) {
  return make(
    "button",
    { className: "conversation", onclick: () => openChat(c.id) },
    make("span", { className: "name", textContent: c.title }),
    make("span"),
    make("span", { className: "last", textContent: preview(c) }),
  );
}

$("find").oninput = drawResults;
$("find").onkeydown = (event) => {
  if (event.key === "Escape") {
    $("find").value = "";
    drawResults();
  }
  if (event.key === "Enter") $("results").querySelector("button")?.click();
};

// Adding people, and your own card

function clearFind() {
  $("find").value = "";
  drawResults();
}

function added(person) {
  clearFind();
  reload().catch(() => {});
  showCard(person);
}

function linkForm(text) {
  return sheetForm("Add from this link", [], () => api("POST", "/contacts", { link: text }), (result) => {
    if (result.person) return added(result.person);
    clearFind();
    joined(result.channel);
  });
}

function showAdd() {
  const link = field("Their link", { placeholder: "meshcore://…", required: true });
  openSheet(
    "Add a person",
    quiet("In the MeshCore app, they can share their contact as a link. Paste it here."),
    sheetForm("Add", [link.row], () => api("POST", "/contacts", { link: link.input.value }), (result) => (result.person ? added(result.person) : joined(result.channel))),
    quiet("No link? Ask them to announce their radio. They then appear under People, where you can add them."),
    make("button", { type: "button", className: "secondary", textContent: "Show them my card", onclick: () => showCard() }),
  );
  link.input.focus();
}

function qrPicture(text, name) {
  const grid = qrCode(text);
  const size = grid.length + 8; // scanners need the white edge
  const path = grid.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x + 4} ${y + 4}h1v1h-1z` : ""))).join("");
  return draw("svg", { viewBox: `0 0 ${size} ${size}`, class: "qr", role: "img", "aria-label": name, "shape-rendering": "crispEdges" }, draw("path", { d: path }));
}

function linkRows(link) {
  const box = make("textarea", { value: link, readOnly: true, rows: 3, ariaLabel: "Link", className: "key" });
  const button = make("button", { type: "button", className: "secondary", textContent: "Copy link" });
  button.onclick = () => {
    // The newer way to copy needs HTTPS.
    box.focus();
    box.setSelectionRange(0, link.length);
    button.textContent = document.execCommand("copy") ? "Copied" : "Press and hold the link to copy it";
  };
  return [box, button];
}

function nameForm(key, name, radioName, label, done) {
  const input = field("Your name for them", { value: name === radioName ? "" : name, placeholder: radioName, maxLength: 60, autocapitalize: "words" });
  const note = quiet(`Only you see it. Their radio calls itself ${radioName}. Leave this empty to use that.`);
  return sheetForm(label, [input.row, note], () => api("PUT", `/contacts/${key}/nickname`, { name: input.input.value }), done);
}

function showRename(c) {
  openSheet(`Name for ${c.radio_name}`, nameForm(c.public_key, c.title, c.radio_name, "Save name", () => $("sheet").close()));
}

/** Your contact card. After adding someone, it explains why they need it too. */
function showCard(person) {
  const { name, public_key } = state.radio;
  if (!public_key) return openSheet("My card", quiet("Meshy has to connect to your radio once before it can show this."));
  const link = `meshcore://contact/add?name=${encodeURIComponent(name)}&public_key=${public_key}&type=1`;
  const parts = [quiet("They can scan this in the MeshCore app, or you can send them the link. It holds only your radio’s name and public key.")];
  if (person) {
    parts.unshift(nameForm(person.public_key, person.name, person.radio_name, "Save name", showCard), make("p", { textContent: `One more step: ${person.name} also needs you as a contact, or their radio can’t read your messages. Skip this if they already have you.` }));
    parts.push(make("button", { type: "button", className: "secondary", textContent: "Start writing", onclick: () => startDirect(person) }));
  }
  parts.push(qrPicture(link, "QR code of your contact card"), ...linkRows(link));
  openSheet(person ? `${person.name} is added` : "My card", ...parts);
}

function showRemove(c) {
  const form = sheetForm("Remove", [quiet("You won’t be able to write to each other until you add them again.")],
    () => api("DELETE", `/contacts/${c.public_key}`), () => {
      $("sheet").close();
      reload().catch(() => {});
    });
  openSheet(`Remove ${c.title}?`, form);
}

$("add-person").onclick = () => showAdd();
$("my-card").onclick = () => showCard();

function startDirect(person) {
  const id = `dm-${person.public_key}`;
  if (!state.conversations.some((c) => c.id === id)) {
    // The PC creates it with the first message.
    state.conversations.push({
      id, kind: "dm", title: person.name, radio_name: person.radio_name, public_key: person.public_key, active: true,
      can_send: true, limit: 160, unread: 0, last_message: null, unsaved: true,
    });
  }
  if ($("sheet").open) $("sheet").close();
  openChat(id);
  $("text").focus();
}

function joined(channel) {
  onUpdate.conversation(channel);
  $("sheet").close();
  openChat(channel.id);
}

function showJoin() {
  const name = field("Channel name", { placeholder: "#hiking", required: true });
  openSheet(
    "Join a channel",
    sheetForm("Join", [name.row, quiet("Anyone who knows the name can read this channel. Capital letters matter.")],
      () => api("POST", "/channels", { kind: "hashtag", name: name.input.value }), joined),
  );
  name.input.focus();
}

function showPrivate(hasKey) {
  const name = field("Channel name", { required: true, autocapitalize: "sentences" });
  const key = field("Key", { required: hasKey, placeholder: "32 characters" });
  const fields = hasKey ? [name.row, key.row] : [name.row, quiet("Afterwards, open the channel’s menu and choose Invite someone.")];
  openSheet(
    hasKey ? "Join a private channel" : "Create a private channel",
    sheetForm(hasKey ? "Join" : "Create", fields,
      () => api("POST", "/channels", { kind: "private", name: name.input.value, ...(hasKey && { key: key.input.value }) }), joined),
  );
  name.input.focus();
}

$("open-channel").onclick = () => {
  const c = conversation();
  const rows = [];
  if (c.kind === "dm") {
    const remove = choice("Remove from contacts", "Your messages stay here to read", () => showRemove(c));
    const rename = choice("Change name", "Your own name for them, which only you see", () => showRename(c));
    const person = state.people.contacts.find((p) => p.public_key === c.public_key);
    const about = choice("About them", "When they were last heard, and why they are here", () => showPerson(person));
    return openSheet(c.title, make("div", {}, ...(person ? [about] : []), rename, choice("Send them my card", "They need it to read your messages", () => showCard()), remove));
  }
  if (c.channel_kind === "private") rows.push(choice("Invite someone", "Shows its QR code, link and key", () => showKey(c)));
  rows.push(choice("Leave this channel", "Its messages stay here to read", () => showLeave(c)));
  openSheet(c.title, make("div", {}, ...rows));
};

async function showKey(c) {
  const box = make("div", {}, quiet("Loading…"));
  openSheet(`Join ${c.title}`, box);
  try {
    const { key } = await api("GET", `/channels/${c.id}/key`);
    const link = `meshcore://channel/add?name=${encodeURIComponent(c.title)}&secret=${key}`;
    box.replaceWith(
      quiet("Scan this in the MeshCore app, or send the link. Anyone who has it can read and write here, so share it privately."),
      qrPicture(link, `QR code to join ${c.title}`),
      ...linkRows(link),
      quiet("The key by itself:"),
      make("p", { className: "key", textContent: key }),
    );
  } catch (error) {
    box.replaceChildren(make("p", { className: "error", textContent: error.message }));
  }
}

function showLeave(c) {
  const warning = c.channel_kind === "private" ? "You need its key to come back. Save the key first if you might want to." : "You can join again at any time.";
  const form = sheetForm("Leave channel", [quiet(warning)], () => api("DELETE", `/channels/${c.id}`), () => $("sheet").close());
  openSheet(`Leave ${c.title}?`, form);
}

// Radio status: beside the chat on a wide screen, over it on a smaller one

function duration(seconds) {
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ${Math.floor((seconds % 3600) / 60)} min`;
  return `${Math.floor(seconds / 86400)} d ${Math.floor((seconds % 86400) / 3600)} h`;
}

function drawFacts() {
  const { radio, version, simulated } = state;
  const stats = radio.stats;
  const tiles = [
    ["Heard", radio.heard_count.toLocaleString(), "since Meshy started"],
    ["Last heard", radio.heard_at ? ago(radio.heard_at) : "Nothing yet", ""],
  ];
  if (stats) {
    tiles.push(
      ["Battery", `${(stats.battery_mv / 1000).toFixed(2)} V`, stats.battery_mv < 3500 ? "Low" : ""],
      ["Background noise", `${stats.noise_floor} dBm`.replace("-", "−"), "lower is better"],
      ["Radio on for", duration(stats.uptime), ""],
      ["Received / sent", `${stats.received.toLocaleString()} / ${stats.sent.toLocaleString()}`, "since it was switched on"],
    );
  }
  $("tiles").replaceChildren(
    ...tiles.map(([label, value, note]) =>
      make("div", { className: "tile" }, make("span", { textContent: label }), make("b", { textContent: value }), make("small", { textContent: note })),
    ),
  );
  const rows = [
    ["Status", RADIO[radio.status] + (radio.detail ? `. ${radio.detail}` : "") + (simulated ? ". Simulated, so nothing goes on the air" : "")],
    ["Checked for messages", radio.checked_at ? ago(radio.checked_at) : "Not yet"],
    ["Frequency", radio.frequency ? `${radio.frequency} MHz, ${radio.bandwidth} kHz, SF${radio.spreading}` : "Unknown"],
    ["Model", radio.model || "Unknown"],
    ["Firmware", radio.version || "Unknown"],
    ["Meshy version", version.slice(0, 12)],
  ];
  const list = make("dl");
  for (const [name, value] of rows) list.append(make("dt", { textContent: name }), make("dd", { textContent: value }));
  $("facts").replaceChildren(list);
  $("announced").textContent = radio.announced_at ? `Last announced ${ago(radio.announced_at)}.` : "Not announced from Meshy yet.";
}

// A wide screen shows the panel until it is closed, and remembers that. A smaller one
// shows it only when asked. The width matches app.css.
const wide = matchMedia("(min-width: 72rem)");
$("app").classList.toggle("radio-closed", localStorage.getItem("radio-closed") === "yes");

function showRadio(open) {
  if (wide.matches) {
    $("app").classList.toggle("radio-closed", !open);
    localStorage.setItem("radio-closed", open ? "no" : "yes");
  }
  $("app").classList.toggle("radio-open", open && !wide.matches);
  (open ? $("close-radio") : $("open-radio")).focus();
  if (open) reload().catch(() => {}); // the last check for messages is not sent live
}
$("open-radio").onclick = () => showRadio(true);
$("close-radio").onclick = () => showRadio(false);
addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !$("sheet").open && $("app").classList.contains("radio-open")) showRadio(false);
});

$("announce").onsubmit = async (event) => {
  event.preventDefault();
  const button = $("announce").querySelector("button");
  button.disabled = true;
  $("announce-error").textContent = "";
  try {
    await api("POST", "/advert");
    await reload();
  } catch (error) {
    $("announce-error").textContent = error.message;
  } finally {
    button.disabled = false;
  }
};

// Keep the text box above the phone's keyboard, which does not resize the page on iOS.
function fitScreen() {
  const view = window.visualViewport;
  if (!view || view.scale > 1.01) return;
  const follow = atBottom();
  const root = document.documentElement.style;
  root.setProperty("--height", `${view.height}px`);
  const keyboard = window.innerHeight - view.height > 120;
  if (keyboard) root.setProperty("--bottom", "0px");
  else root.removeProperty("--bottom");
  window.scrollTo(0, 0);
  if (follow) $("scroll").scrollTop = $("scroll").scrollHeight;
}
window.visualViewport?.addEventListener("resize", fitScreen);
fitScreen();

// Safari drops the connection in the background. Start afresh when the page is seen again.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && state) connect();
});
addEventListener("pageshow", (event) => {
  if (event.persisted && state) connect();
});
addEventListener("online", () => {
  if (state) connect();
});

startMap();
followAddress();
api("GET", "/state").then(connect, (error) => {
  if (!(error instanceof Unreachable)) return;
  $("app").hidden = false;
  retryTimer = setTimeout(() => location.reload(), 5000);
});
