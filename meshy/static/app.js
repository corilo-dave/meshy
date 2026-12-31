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
  drawHomeStatus();
}

function connect() {
  clearTimeout(retryTimer);
  if (socket) {
    socket.onclose = socket.onmessage = socket.onopen = null;
    socket.close();
  }
  const ws = (socket = new WebSocket(`ws://${location.host}/ws`));
  ws.onopen = async () => {
    // Load after the live updates have started, so nothing falls in between.
    try {
      await reload();
      retryDelay = 1000;
      const step = sessionStorage.getItem("open guide");
      sessionStorage.removeItem("open guide");
      if (step) showGuide(step);
      const words = sessionStorage.getItem("say");
      sessionStorage.removeItem("say");
      if (words) toast(words);
    } catch (error) {
      if (!(error instanceof Unreachable)) console.error(error); // a fault in the page itself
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
  alert(alert) {
    if (!state) return;
    state.alert = alert;
    drawAlarm();
    refreshHome(0);
  },
  radios({ radios }) {
    if (!state) return;
    state.radios = radios;
    drawRadioBar();
    drawFacts();
    drawSettings();
  },
  // Another radio has other people, groups and messages, so begin anew with all of it.
  switched() {
    if (guide) sessionStorage.setItem("open guide", "connecting"); // someone is adding a radio
    location.replace("/");
  },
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
    drawTelemetry();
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
  gone({ id }) {
    if (!state) return;
    state.conversations = state.conversations.filter((c) => c.id !== id);
    if (current === id) goHome();
    else drawList();
  },
  message(message) {
    refreshHome();
    if (message.conversation_id !== current) return;
    if (message.receipt) return loadChat().catch(() => {}); // it changes other messages
    if (message.direction === "out") newAfter = null; // answered
    // It came while nobody was looking.
    else if (newAfter === null && (document.hidden || !atBottom())) newAfter = message.id - 1;
    addMessages([message]);
  },
  message_status(message) {
    refreshHome();
    if (message.conversation_id !== current || !shown.has(message.id)) return;
    if (message.status === "cancelled") shown.delete(message.id);
    // The PC sends the message alone here, without who got it.
    else shown.set(message.id, { ...shown.get(message.id), ...message });
    if (message.receipt) return loadChat().catch(() => {});
    drawMessages();
  },
  // An open channel was heard in use.
  nearby() {
    refreshNearby();
  },
  // Someone shared a report, such as the weather.
  services() {
    refreshServices();
  },
  // A room or sensor answered, or did not.
  devices({ devices }) {
    if (!state) return;
    state.people.devices = devices;
    drawDevices();
    if (conversation()?.device) drawChatFrame();
  },
  // Someone was invited to a group, or a name was heard there.
  group({ id }) {
    refreshGroup(id);
    if (guide?.data.id === id) api("GET", `/channels/${id}/people`).then((people) => {
      guide.data.people = people;
      refreshGuide();
    }, () => {});
  },
  // A name may have changed, or an unknown sender may now be a known person.
  contacts() {
    reload().catch(() => {});
  },
};

let reloads = 0;
let pageVersion = null;
async function reload() {
  const turn = ++reloads;
  const fresh = await api("GET", "/state");
  if (turn !== reloads) return;
  // Meshy was updated while this page was open. Drafts are saved, so start afresh.
  pageVersion ??= fresh.page;
  if (fresh.page !== pageVersion) return location.reload();
  // Keep a chat that was opened but has no messages yet: the PC has not heard of it.
  const fresher = new Set(fresh.conversations.map((c) => c.id));
  const unsent = state?.conversations.filter((c) => c.unsaved && c.id === current && !fresher.has(c.id)) ?? [];
  fresh.conversations.push(...unsent);
  state = fresh;
  $("login").hidden = true;
  $("app").hidden = false;
  setRadio(state.radio);
  drawAlarm();
  drawList();
  drawPeople();
  drawDevices();
  drawResults();
  drawSignals();
  updateMap();
  refreshGroup();
  refreshHome(0);
  refreshServices(0);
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

/** Nobody has said which radio is theirs. Never true while one is connected. */
const noRadio = () => state.radio.chosen === false && state.radio.status !== "connected";

function setRadio(radio) {
  state.radio = radio;
  drawSettings();
  refreshGuide();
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
  if (status === "connected" && ADVANCED) line += heard_at ? ` · heard ${ago(heard_at)}` : " · listening";
  $("radio-name").textContent = name || "Meshy";
  $("radio-status").replaceChildren(line);
  $("radio-status").dataset.status = status;
  drawRadioBar();
  drawListening();
  drawFacts();
  drawHomeStatus();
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

/** A private channel is a "group" on screen. */
const groupWord = (c) => (c.channel_kind === "private" || c.kind === "private" ? "group" : "channel");

function preview(conversation) {
  const last = conversation.last_message;
  if (!last) return conversation.active ? "No messages yet" : `You left this ${groupWord(conversation)}`;
  if (last.invite) return `Invited you to ${last.invite.name}`;
  if (last.receipt) return `${last.direction === "out" ? "You" : last.sender_name || conversation.title}: ${receiptWords(last)}`;
  if (last.service) return `${last.direction === "out" ? "You" : last.sender_name || ""}${last.direction === "out" || last.sender_name ? ": " : ""}${reportWords(last.service)}`;
  if (last.direction === "out") return `You: ${last.text}`;
  return last.sender_name ? `${last.sender_name}: ${last.text}` : last.text;
}

/** A circle for a person, a square for a group, and # for a channel. */
function faceOf(c) {
  if (c.device) return deviceFace(c.device);
  const kind = c.kind === "dm" ? "people" : c.channel_kind === "private" ? "groups" : "channels";
  const face = badgeFor(kind, c.title);
  face.title = { people: "Person", groups: "Private group", channels: "Open channel" }[kind];
  return face;
}

function drawList() {
  const order = (c) => c.last_message?.id ?? 0;
  state.conversations.sort((a, b) => order(b) - order(a) || a.title.localeCompare(b.title));
  const focused = document.activeElement?.dataset?.id;
  const draw = (c) => {
    const last = c.last_message;
    const today = last && dayName(last.created_at) === "Today";
    const when = last ? (today ? clock(last.created_at) : dayName(last.created_at)) : "";
    const row = make(
      "button",
      { className: "conversation with-face", data: { id: c.id }, onclick: () => openChat(c.id) },
      faceOf(c),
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
  };
  // A channel that was left only stays for its messages, in a list of its own.
  const left = state.conversations.filter((c) => !c.active && c.last_message);
  $("conversations").replaceChildren(...state.conversations.filter((c) => c.active).map(draw));
  $("left-list").replaceChildren(...left.map(draw));
  countFold("left", left.length);
  drawResults();
  drawPlain();
  if (focused) document.querySelector(`[data-id="${CSS.escape(focused)}"]`)?.focus();
  drawListening();
  // Rooms and sensors are not shown at the simple level, so do not count them there.
  const unread = state.conversations.reduce((sum, c) => sum + (c.device && !ADVANCED ? 0 : c.unread), 0);
  document.title = state.alert.calls.length ? "Alert! Meshy" : unread ? `(${unread}) Meshy` : "Meshy";
}

// Chat. The open one is in the address, so the phone's back gesture works.

const conversation = () => state?.conversations.find((c) => c.id === current);
const draftKey = (id) => `draft ${id}`;

function openChat(id) {
  uncover();
  if (id === current) return;
  if (location.hash) history.replaceState(history.state, "", `#${id}`);
  else history.pushState({ fromList: true }, "", `#${id}`);
  followAddress();
}

// The side panels of the advanced level: the map and the radio's status. Both fit beside the
// chat on a very wide screen, one on a wide screen, and on a small one they cover it.

const wide = matchMedia("(min-width: 72rem)");
const roomy = matchMedia("(min-width: 100rem)");
const PANELS = ["map", "radio"];
const isOpen = (name) => $("app").classList.contains(`${name}-open`);
let panels = []; // what this device wants open, the latest last
let cover = null; // the one that covers a small screen

function drawPanels() {
  const open = roomy.matches ? panels : wide.matches ? panels.slice(-1) : cover ? [cover] : [];
  for (const name of PANELS) {
    $("app").classList.toggle(`${name}-open`, open.includes(name));
    $(`open-${name}`).ariaPressed = String(open.includes(name));
  }
  if (!open.includes("map")) {
    growMap(false);
    mapPicker = null;
  }
}

function showPanel(name) {
  if (!ADVANCED) return;
  if (wide.matches) panels = [...(roomy.matches ? panels.filter((other) => other !== name) : []), name];
  else cover = name;
  drawPanels();
  keepPanels();
  if (!wide.matches) $(`close-${name}`).focus(); // it covers the button that opened it
  if (name === "map") openMap();
  if (name === "radio" && state) reload().catch(() => {}); // the last check for messages is not sent live
}

function closePanel(name) {
  if (wide.matches) panels = roomy.matches ? panels.filter((other) => other !== name) : [];
  else cover = null;
  drawPanels();
  keepPanels();
  $(`open-${name}`).focus();
}

function keepPanels() {
  if (wide.matches) localStorage.setItem("panel", panels.join(" ") || "none");
}

function growMap(on) {
  $("app").classList.toggle("map-wide", on);
  const words = on ? "Make the map smaller" : "Make the map larger";
  $("map-grow").ariaPressed = String(on);
  $("map-grow").ariaLabel = $("map-grow").title = words;
}

/** What was just opened must be seen: a panel or a large map would cover it. */
function uncover() {
  growMap(false);
  cover = null;
  drawPanels();
}

function followAddress() {
  let id = decodeURIComponent(location.hash.slice(1)) || null;
  if (id === "map") { // where the map was before it was a panel
    id = ADVANCED ? "home" : null;
    history.replaceState(history.state, "", id ? "#home" : "/");
  }
  if (!ADVANCED && id === "home") id = null; // the simple level has one screen
  uncover();
  const homing = id === "home";
  const guiding = id === "guide";
  const setting = id === "settings";
  reading = ADVANCED && id?.startsWith("bulletin-") ? readBulletin(Number(id.slice(9))) : null;
  if (homing || setting || guiding || id?.startsWith("bulletin-")) id = null;
  for (const [name, open] of [["setting", setting], ["homing", homing], ["reading", Boolean(reading)], ["chatting", Boolean(id)]]) $("app").classList.toggle(name, open);
  showGuidePane(guiding);
  lightIcons(); // before anything is drawn, so that they are right even if that fails
  drawSettings();
  if (homing) {
    drawHome();
    refreshHome(0);
  }
  drawBulletins();
  if (reading) centreOnReport(readingNow());
  if (id === current) return;
  if (current) leaveChat();
  current = id;
  shown = new Map();
  hasOlder = false;
  $("name-edit").hidden = true;
  $("messages").replaceChildren();
  $("no-messages").hidden = true;
  $("send-error").textContent = "";
  $("new-below").hidden = true;
  $("show-group").hidden = true; // until it is known whether this is a group
  $("group-count").textContent = "";
  $("text").value = id ? localStorage.getItem(draftKey(id)) || "" : "";
  relateMap(true);
  if (!state) return;
  drawList();
  drawChatFrame();
  if (id) loadChat().catch(() => {});
}

$("back").onclick = () => {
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
  const person = c.kind === "dm" && state.people.contacts.find((p) => p.public_key === c.public_key);
  $("chat-title").textContent = c.title;
  const group = c.active && c.channel_kind === "private";
  $("chat-title").classList.toggle("only-heard", Boolean(person || group)); // a button shows it
  $("open-group").hidden = !group;
  if ($("show-group").hidden && group) countGroup();
  $("show-group").hidden = !group;
  $("open-group").firstElementChild.textContent = c.title;
  $("open-group").ariaLabel = `${c.title}. People in this group`;
  $("edit-name").hidden = !person || !$("name-edit").hidden;
  $("edit-name").replaceChildren(...nameWithPencil(c.title));
  $("edit-name").ariaLabel = `${c.title}. Change name`;
  const about = {
    public: "Public channel · anyone can read it",
    hashtag: "Open channel · anyone who knows the name can read it",
    private: "Private group",
  };
  const device = deviceOf(c);
  $("chat-about").textContent = c.device ? `${c.device === "room" ? "Room" : "Sensor"} · ${device ? deviceWords(device) : "no longer in your contacts"}` : c.kind === "dm" ? (c.radio_name && c.radio_name !== c.title ? `Radio name: ${c.radio_name}` : "Direct message") : c.active ? about[c.channel_kind] : `You left this ${groupWord(c)}`;
  $("open-channel").hidden = c.device ? !device : c.kind === "channel" ? false : !c.can_send;
  $("device-login").hidden = !device || device.kind !== "room" || c.can_send;
  $("composer").hidden = !c.can_send;
  $("read-only").hidden = c.can_send;
  $("read-only").textContent = c.device ? (!device ? "Your radio no longer knows it." : c.device === "sensor" ? "Its alerts appear here. You can’t write to a sensor." : device.logged_in_at ? "This room lets you read, but not write." : "Log in to read and write here.") : c.kind === "dm" ? "This person is not in your contacts, so you can’t write to them. Add them under People." : `You left this ${groupWord(c)}. Its history is kept here.`;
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
  drawMessages();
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
  for (const message of messages) shown.set(message.id, message);
  countGroup(); // it may be from a new name
  drawMessages();
  if (follow) toBottom();
  else $("new-below").hidden = false;
  markRead();
}

function drawMessages() {
  if (filter) return drawFiltered();
  const follow = atBottom();
  const channel = conversation()?.kind === "channel";
  const room = conversation()?.device === "room";
  const rows = [];
  let day = "";
  let lined = false;
  for (const m of [...shown.values()].sort((a, b) => a.id - b.id)) {
    if (isQuietReceipt(m)) continue;
    if (dayName(m.created_at) !== day) {
      day = dayName(m.created_at);
      rows.push(make("li", { className: "day", textContent: day }));
    }
    const fresh = typeof newAfter === "number" && m.direction === "in" && m.id > newAfter;
    if (fresh && !lined) rows.push(make("li", { className: "new-line", textContent: "New" }));
    lined ||= fresh;
    const row = drawMessage(m, channel, room);
    row.classList.toggle("fresh", fresh);
    rows.push(row);
  }
  $("messages").replaceChildren(...rows);
  $("older").hidden = !hasOlder;
  $("no-messages").hidden = shown.size > 0;
  $("no-messages").textContent = channel
    ? "No messages here since Meshy started keeping them. New ones appear by themselves."
    : "No messages yet. Write the first one below.";
  drawPickedBar();
  relateMap();
  markShown();
  if (follow) $("scroll").scrollTop = $("scroll").scrollHeight;
}

// Filtering a chat, at the advanced level. The words are looked for in its whole history.

let filter = null; // {found}, or null. `found` is null until the PC has answered
let filterTimer = 0;
const FILTER_LIMIT = 500;

/** How far away a message is about, or came from, in km. null if that is not known. A name in
 *  a channel proves nothing, so there it is the place of a bulletin, or of the first repeater
 *  that is known to have passed the message on. */
function messageDistance(m) {
  const home = me();
  if (!home || m.direction === "out") return null;
  const at = m.service?.position;
  if (at) return { km: distance(home, { lat: at[0], lon: at[1] }), words: "about a place" };
  if (m.hops === null) return null;
  const [sender, ...others] = stopsOf(m);
  if (sender.lat !== null) return { km: distance(home, sender), words: "from their radio" };
  if (m.hops === 0) return { km: 0, words: "heard directly" };
  const first = others.slice(0, -1).find((stop) => stop.lat !== null);
  return first ? { km: distance(home, first), words: `from ${first.name}` } : null;
}

function openFilter() {
  filter = { found: [...shown.values()] };
  $("filter").hidden = false;
  $("open-filter").ariaPressed = "true";
  const none = !me(); // without a place of our own, nothing has a distance
  $("filter-far").disabled = none;
  for (const option of $("filter-sort").options) option.disabled = none && option.value !== "new";
  $("filter-text").focus();
  findMessages();
}

/** Shows everything again, and leaves the filter open. */
function clearFilter() {
  $("filter").reset();
  $("filter-text").focus();
  findMessages();
}

function closeFilter() {
  if (!filter) return;
  filter = null;
  clearTimeout(filterTimer);
  $("filter").hidden = true;
  $("filter").reset();
  $("open-filter").ariaPressed = "false";
  drawMessages();
  toBottom();
  markRead();
  $("open-filter").focus();
}

function findMessages(wait = 0) {
  clearTimeout(filterTimer);
  filterTimer = setTimeout(async () => {
    const [id, words] = [current, $("filter-text").value.trim()];
    if (!filter || !id) return;
    if (conversation()?.unsaved) { // nothing was written there yet
      filter.found = [];
      return drawFiltered();
    }
    try {
      const { messages } = await api("GET", `/conversations/${encodeURIComponent(id)}/messages?limit=${FILTER_LIMIT}&find=${encodeURIComponent(words)}`);
      if (!filter || id !== current || words !== $("filter-text").value.trim()) return;
      filter.found = messages;
      drawFiltered();
    } catch (error) {
      $("filter-note").textContent = error.message;
    }
  }, wait);
}

function drawFiltered() {
  $("clear-filter").disabled = !$("filter-text").value && !$("filter-far").value && $("filter-sort").value === "new";
  if (!filter.found) return;
  const [most, order] = [Number($("filter-far").value), $("filter-sort").value];
  const all = filter.found.filter((m) => !isQuietReceipt(m)).map((m) => ({ m, far: messageDistance(m) }));
  const unknown = all.filter(({ far }) => !far).length;
  let rows = most ? all.filter(({ far }) => far && far.km <= most) : all;
  const byDistance = order !== "new";
  // Those without a distance come last, whichever way it is sorted.
  if (byDistance) rows.sort((a, b) => !a.far - !b.far || (a.far && (order === "near" ? a.far.km - b.far.km : b.far.km - a.far.km)) || b.m.id - a.m.id);
  const c = conversation();
  let day = "";
  $("messages").replaceChildren(...rows.flatMap(({ m, far }) => {
    const row = drawMessage(m, c?.kind === "channel", c?.device === "room");
    if (far) row.querySelector(".meta").append(make("span", { className: "far", textContent: far.km ? `${kilometres(far.km)}, ${far.words}` : capital(far.words) }));
    const name = dayName(m.created_at);
    if (byDistance) row.querySelector(".meta time").textContent = when(m.created_at);
    if (byDistance || name === day) return [row];
    day = name;
    return [make("li", { className: "day", textContent: name }), row];
  }));
  $("older").hidden = true;
  $("new-below").hidden = true;
  $("no-messages").hidden = rows.length > 0;
  $("no-messages").textContent = "Nothing matches.";
  const parts = [`${rows.length} ${rows.length === 1 ? "message" : "messages"}`];
  if (filter.found.length === FILTER_LIMIT) parts.push(`from the latest ${FILTER_LIMIT} that match`);
  if (!me()) parts.push("your radio has no position, so distances are not known");
  else if ((most || byDistance) && unknown) parts.push(`${unknown} without a known distance ${most ? "left out" : "come last"}`);
  $("filter-note").textContent = parts.join(" · ");
  $("scroll").scrollTop = byDistance ? 0 : $("scroll").scrollHeight;
  markShown();
}

function drawMessage(m, channel, room) {
  const row = make("li", { className: `message ${m.direction}`, data: { id: String(m.id) } });
  if (m.direction === "in" && (channel || room)) {
    const name = m.sender_name;
    row.append(make("p", { className: "sender" }, name && channel ? linkButton(name, "Who is this?", () => showMention(name)) : name || "Unknown"));
  }
  row.classList.toggle("picked", confirming.has(m.id));
  row.classList.toggle("spotlit", Boolean(spotlight) && isFrom(m, spotlight));
  row.append(...(m.invite ? inviteCard(m) : m.service && !asText.has(m.id) ? [chatReport(m)] : m.receipt ? [receiptNote(m)] : [make("div", { className: "bubble" }, ...quoteOf(m), ...richText(m.text))]));
  const meta = make("p", { className: "meta" }, make("time", { textContent: clock(m.created_at) }));
  if (m.direction === "in") meta.append(...signalDetail(m));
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
  const receipts = [...(m.service ? [viewButton(m)] : []), ...receiptParts(m)];
  row.append(meta, ...(receipts.length ? [make("div", { className: "receipts" }, ...receipts)] : []));
  return row;
}

/** A received invite, in place of its raw link. Nothing is joined until the button is pressed. */
function inviteCard({ id, text, invite }) {
  const words = text.replace(/meshcore:\/\/\S+/i, "").trim();
  const joinedAlready = state.conversations.find((c) => c.id === invite.group && c.active);
  const card = make(
    "div",
    { className: "bubble invite" },
    make("small", { textContent: `Invitation to a ${groupWord(invite)}` }),
    make("b", { textContent: invite.name }),
  );
  if (invite.region) card.append(make("small", { textContent: REGION }));
  const button = joinedAlready
    ? make("button", { type: "button", textContent: "Open", onclick: () => openChat(invite.group) })
    : act("Join", async () => joined(await api("POST", `/messages/${id}/join`)));
  button.className = joinedAlready ? "secondary" : "primary";
  card.append(button);
  return words ? [make("div", { className: "bubble", textContent: words }), card] : [card];
}

const REGION = "This group uses a region setting, which Meshy doesn’t support. Some repeaters may not pass its messages on.";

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

/** "Please confirm" is only words, so that anyone can ask it and everyone understands. */
function withRequest(text) {
  const wanted = answersIn(conversation()) && $("ask-confirm").querySelector("input").checked && text.trim() && !PLEASE.test(text.trim());
  return wanted ? `${text.trim().replace(/[.!?]?$/, (end) => end || ".")} Please confirm` : text;
}

function fitText() {
  const box = $("text");
  const follow = atBottom();
  box.style.height = "auto";
  box.style.height = `${box.scrollHeight + 2}px`;
  const limit = conversation()?.limit ?? 0;
  const left = limit - new TextEncoder().encode(withRequest(box.value)).length;
  $("ask-confirm").hidden = !answersIn(conversation()) || !box.value.trim() || PLEASE.test(box.value.trim());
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
      choice("Join a channel", "By name, or one that is active near you", showJoin),
      choice("Create a private group", "Only people you invite can read it", () => showPrivate(false)),
      choice("Join a private group", "With a key someone gave you", () => showPrivate(true)),
    ),
  );

// The primer: what MeshCore's words mean. Its text is in index.html.

const showAboutBulletins = () => openSheet("How bulletins work", $("about-bulletins").content.cloneNode(true));

function showPrimer() {
  openSheet("How MeshCore works", $("primer").content.cloneNode(true), make("h3", { textContent: "Bulletins, which are Meshy’s own" }), $("about-bulletins").content.cloneNode(true));
  $("sheet").scrollTop = 0;
}

// Letting another phone at home in: its camera opens the page and signs in.

/** The theme and level are read before anything is drawn, so the page starts again, where it
 *  was. Drafts are saved. */
function changeView(key, value) {
  localStorage.setItem(key, value);
  // These pages are only there at one level.
  if (key === "level" && ["#home", "#map"].includes(location.hash)) history.replaceState(null, "", "/");
  location.reload();
}

const HOME_PATH = "M3.5 11.5 12 4l8.5 7.5M6 9.5V20h4.5v-5.5h3V20H18V9.5";
const COG_PATH = "M12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8zM10.3 3h3.4l.5 2.6 1.7.9 2.5-.9 1.7 2.9-2 1.8v1.9l2 1.8-1.7 2.9-2.5-.9-1.7.9-.5 2.6h-3.4l-.5-2.6-1.7-.9-2.5.9-1.7-2.9 2-1.8v-1.9l-2-1.8 1.7-2.9 2.5.9 1.7-.9z";

/** The way to the advanced screen and back: a slide, the same one on both. */
function levelSwitch() {
  const words = ADVANCED ? "Advanced screen: on. Press for the basic one" : "Show the advanced screen";
  return make("button", { type: "button", className: "level-switch", role: "switch", ariaChecked: String(ADVANCED), title: words, ariaLabel: words, onclick: () => changeView("level", ADVANCED ? "simple" : "advanced") }, make("i"), ...(ADVANCED ? [] : ["Advanced"]));
}

/** Quiet icons in the header of the advanced level. Each is lit while its page is open. */
function headerIcons() {
  const icon = (page, words, path, onclick) =>
    make("button", { type: "button", className: page, title: words, ariaLabel: words, onclick }, draw("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, draw("path", { d: path })));
  const cog = icon("cog", "Settings", COG_PATH, () => toggleMenu(cog));
  cog.setAttribute("aria-haspopup", "true");
  cog.ariaExpanded = "false";
  const box = make("span", { className: "header-icons" }, levelSwitch(), icon("home", "Home", HOME_PATH, goHome), cog);
  lightIcons(box);
  return box;
}

function homeDot() {
  const helping = Boolean(emergency?.people.some((p) => p.help));
  return { helping, due: Boolean(emergency?.practice.due) && !helping };
}

function lightIcons(place = document) {
  const page = $("app").classList;
  const home = ADVANCED ? page.contains("homing") : !["chatting", "guiding", "setting"].some((name) => page.contains(name));
  for (const [name, open] of [["home", home], ["cog", page.contains("setting")]]) {
    for (const button of place.querySelectorAll(`:is(.header-icons, #plain-list) .${name}`)) {
      if (open) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    }
  }
  // A dot on the way home: red when someone needs help, amber when it is time to practise.
  // The same dot marks the section that it is about.
  const { helping, due } = homeDot();
  for (const button of place.querySelectorAll(":is(.header-icons, #plain-list) .home")) {
    button.classList.toggle("alarm", helping);
    button.classList.toggle("due", due);
    button.ariaLabel = button.title = helping ? "Home, someone needs help" : due ? "Home, time to practise" : "Home";
  }
}

function goHome() {
  if (ADVANCED) return openPage("home");
  if (!location.hash) return;
  history.replaceState(null, "", "/");
  followAddress();
}

function openPage(name) {
  if (location.hash === `#${name}`) return;
  if (location.hash) history.replaceState(history.state, "", `#${name}`);
  else history.pushState({ fromList: true }, "", `#${name}`);
  followAddress();
}

// The menu under the cog. The colours and the level change without leaving the page.

let menu = null;

function toggleMenu(cog) {
  if (menu) return closeMenu();
  const pair = (words, key, now, options, change = (value) => changeView(key, value)) =>
    make("div", { className: "menu-pair", role: "group", ariaLabel: words }, make("span", { textContent: words }), ...options.map(([value, name]) =>
      make("button", { type: "button", textContent: name, ariaPressed: String(value === now), onclick: () => (value === now ? closeMenu() : change(value)) })));
  menu = make("div", { className: "menu" },
    pair("Colours", "theme", THEME, [["light", "Light"], ["dark", "Dark"]]),
    pair("Screen", "level", LEVEL, [["simple", "Basic"], ["advanced", "Advanced"]]),
    ...(BULLETINS ? [pair("Bulletins", "bulletins", reportSet(), [["emergency", "Emergency"], ["protest", "Protest"]], chooseSet)] : []),
    make("button", { type: "button", className: "menu-page", textContent: "All settings", onclick: () => {
      closeMenu();
      openPage("settings");
    } }));
  showMenu(cog, menu);
}

/** Puts a menu below the button that opens it. */
function showMenu(button, box) {
  menu = box;
  menu.cog = button;
  button.ariaExpanded = "true";
  document.body.append(menu);
  const at = button.getBoundingClientRect();
  const above = at.bottom > innerHeight * 0.6; // there is no room below the message box
  if (above) menu.style.bottom = `${innerHeight - at.top + 4}px`;
  else menu.style.top = `${at.bottom + 4}px`;
  menu.style.left = `${Math.max(8, Math.min(innerWidth - menu.offsetWidth - 8, at.right - menu.offsetWidth))}px`;
  menu.style.maxHeight = `${(above ? at.top : innerHeight - at.bottom) - 12}px`;
  menu.querySelector("button").focus();
}

function closeMenu(back = false) {
  if (!menu) return;
  menu.cog.ariaExpanded = "false";
  if (back) menu.cog.focus();
  menu.remove();
  menu = null;
}
addEventListener("pointerdown", (event) => {
  if (menu && !menu.contains(event.target) && !menu.cog.contains(event.target)) closeMenu();
});
addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeMenu(true);
});
addEventListener("resize", () => closeMenu());

let pointed = null; // the setting that a link elsewhere led to, until the page is left

/** Opens the settings page at one setting, outlined and ready to press. */
function showSetting(name) {
  pointed = name;
  openPage("settings");
  drawSettings();
  const row = $("settings-body").querySelector(".pointed");
  row?.scrollIntoView({ block: "center" });
  row?.focus({ preventScroll: true });
}

/** Everything that is set once, for everyone at home. */
function drawSettings() {
  if (!$("app").classList.contains("setting")) pointed = null;
  if (!$("app").classList.contains("setting") || !state || !emergency) return;
  if ($("settings-body").contains(document.activeElement) && document.activeElement.tagName === "SELECT") return;
  const { target } = emergency;
  const { radio } = state;
  const none = noRadio();
  const working = radio.status === "connected";
  const card = (title, ...rows) => make("section", {}, make("h3", { textContent: title }), make("div", { className: "settings-card" }, ...rows));
  const gets = choice("Who gets them", target ? target.title : "Nobody chosen yet", showTargets);
  gets.classList.toggle("undone", !target);
  gets.classList.toggle("pointed", pointed === "checkins");
  $("settings-body").replaceChildren(make("div", {},
    make("section", { className: `settings-radio ${working ? "working" : ""}` },
      make("h3", { textContent: state.radios.length > 1 ? "Active radio" : "Your radio" }),
      make("p", { className: "settings-name", textContent: none ? "None yet" : radio.name || "Not reached yet" }),
      ...(none ? [] : [make("p", { className: "settings-state", textContent: RADIO[radio.status] })]),
      ...(none || working ? [] : [make("button", { type: "button", className: "primary", textContent: "Help me fix it", onclick: () => showGuide("fix") })]),
      ...(working ? [make("button", { type: "button", className: "secondary", textContent: "Name, region and place", onclick: () => showRadioSettings() })] : []),
      ...(none ? [] : [make("button", { type: "button", className: "secondary", textContent: "Colour", onclick: () => chooseColour(activeRadio()) })]),
      make("button", { type: "button", className: none ? "primary" : "plain", textContent: none ? "Connect your radio" : "Add a radio", onclick: () => showGuide(none ? "radio" : "find") }),
    ),
    ...(state.radios.length > 1 ? [make("section", { className: "radio-cards" }, make("h3", { textContent: "Other radios" }), ...radioCards(false))] : []),
    card("Check-ins", gets, practicePeriod()),
    card("Your phones and paper",
      ...(canInstall ? [choice("Add Meshy to this phone", "Puts an icon on its home screen", showInstall)] : []),
      choice("Connect a phone", "Shows a code for its camera", showConnectPhone),
      choice("Print emergency instructions", "One sheet, for anyone in the house", () => (location.href = "/card")),
    ),
    card("Tell others about Meshy",
      choice("Share Meshy", "A link to download it, for a neighbour’s computer", showShareMeshy),
    ),
    card("Alerts", ...alarmSettings()),
    ...(ADVANCED ? [] : [card("Bulletins", ...(BULLETINS ? [settingSwitch("For a protest", "Offers gatherings, police and medics, instead of power and water", reportSet() === "protest", (on) => chooseSet(on ? "protest" : "emergency"))] : []), settingSwitch("Use bulletins on this screen", "Report power, water, roads and more. Advanced always has them, with a map", BULLETINS, (on) => changeView("basic bulletins", on ? "on" : "off")))]),
    card("Got it",
      settingSwitch("Also in open channels", "Private messages and groups always have it. In a channel, every answer takes airtime from everyone nearby", localStorage.getItem("got in channels") === "on", (on) => {
        localStorage.setItem("got in channels", on ? "on" : "off");
        refreshServices(0);
      })),
    card("When something is wrong",
      choice("Check everything", "Tests the radio, this computer and your setup", () => showGuide("checkup")),
      choice("Get help", "Works without internet", () => showGuide("trouble")),
      choice("How MeshCore works", "Two-way radios and messages, in plain words", showPrimer),
    ),
    quiet(ADVANCED ? "The colours, the basic or advanced screen, and which bulletins are offered are in the menu under the cog. They only change on this device, and so does “Got it”." : "The sun or moon beside the pigeon changes the colours, and the switch under it shows the advanced screen. They only change on this device, and so do bulletins and “Got it”."),
    make("p", { className: "version", textContent: /^\d/.test(state.version) ? `Meshy ${state.version}` : `Meshy · ${state.version}` }),
  ));
}

const DOWNLOAD = "https://github.com/corilo-dave/meshy/releases/latest";

function showShareMeshy() {
  openSheet("Share Meshy",
    make("p", { textContent: "Meshy is free. Each household needs its own computer with Windows and its own two-way radio. This page has the download, and the steps:" }),
    qrPicture(DOWNLOAD, "QR code of the download page"),
    ...linkRows(DOWNLOAD),
    make("p", {}, make("b", { textContent: "Before extracting the ZIP: " }), "right-click it, choose Properties, tick Unblock and press OK. Otherwise Windows can refuse to start Meshy."),
    quiet("Do it while there is internet. For later, keep the downloaded ZIP file on a USB stick: it works without internet."),
    make("p", { className: "warning", textContent: "Don’t give anyone your own Meshy folder. It holds your messages and your access code." }));
}

async function showConnectPhone() {
  const box = make("div", {}, quiet("Loading…"));
  openSheet("Connect a phone", box);
  try {
    const { phones, access_code } = await api("GET", "/card");
    if (!phones.length) return box.replaceChildren(quiet("Meshy is set to work only on this computer. In config.toml, change host to \"0.0.0.0\", then start Meshy again."));
    box.replaceWith(
      make("p", { textContent: "Connect the phone to the same Wi-Fi as the computer, then point its camera at this code." }),
      qrPicture(`${phones[0]}/#code=${encodeURIComponent(access_code)}`, "QR code that opens Meshy on a phone"),
      quiet("Or type this address in the phone’s browser:"),
      ...phones.map((address) => make("p", { className: "key", textContent: address })),
      quiet(`The access code is ${access_code}. Anyone with it can read your messages and write as your radio.`),
      quiet("Doesn’t open? On the computer, double-click allow-phones in the Meshy folder. If the phone says the Wi-Fi has no internet, choose to stay connected."),
    );
  } catch (error) {
    box.replaceChildren(make("p", { className: "error", textContent: error.message }));
  }
}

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

const hopWords = (hops) => (hops <= 0 ? "Direct" : `${hops} ${hops === 1 ? "hop" : "hops"}`);

/** What is known about the repeaters a message passed. A path names each one only by
 *  the first bytes of its key, so two repeaters can fit one name. */
function readPath(path) {
  return (path ? path.split(" ") : []).map((key) => {
    const fits = state.people.repeaters.filter((r) => r.key.startsWith(key));
    const one = fits.length === 1 ? fits[0] : null;
    return { key, name: fits.map((r) => r.name).join(" or ") || "Unknown repeater", lat: one?.lat ?? null, lon: one?.lon ?? null };
  });
}

const legsOf = (stops) => stops.slice(1).map((stop, i) => (stop.lat === null || stops[i].lat === null ? null : distance(stops[i], stop)));

/** The stops of a received message, from the sender to you. */
function stopsOf(m) {
  const repeaters = m.path ? readPath(m.path) : Array.from({ length: m.hops }, () => ({ name: "Repeater not known", lat: null, lon: null }));
  const contact = state.people.contacts.find((p) => m.conversation_id === `dm-${p.public_key}`);
  const sender = { name: contact?.name || m.sender_name || "Sender", lat: contact?.lat ?? null, lon: contact?.lon ?? null };
  return [sender, ...repeaters, { name: "You", ...(me() ?? { lat: null, lon: null }) }];
}

/** One mark for every repeater. Gaps grow with distance, and are dashed if not known. */
function trail(stops) {
  const legs = legsOf(stops);
  const gaps = legs.map((km) => (km === null ? 9 : 7 + Math.min(km, 60) * 1.5));
  const total = gaps.reduce((sum, gap) => sum + gap, 0);
  const shrink = Math.min(1, 165 / total); // leaves room for the words on a phone
  const width = total * shrink + 10;
  const icon = draw("svg", { viewBox: `0 0 ${width} 14`, width, height: 14, class: "hops", "aria-hidden": "true" });
  const marks = [];
  let x = 5;
  gaps.forEach((gap, i) => {
    const next = x + gap * shrink;
    icon.append(draw("path", { d: `M${x} 7H${next}`, class: legs[i] === null ? "path unknown" : "path" }));
    if (i < gaps.length - 1) marks.push(draw("path", { d: `M${next} 3v8`, class: "repeater" }));
    x = next;
  });
  icon.append(...marks, ...[5, x].map((cx) => draw("circle", { cx, cy: 7, r: 3.5, class: "end" })));
  return icon;
}

/** The known part of the way, such as "62 km" or, if some of it is not known, "62+ km". */
function lengthWords(stops) {
  const legs = legsOf(stops);
  const known = legs.filter((km) => km !== null);
  if (!known.length) return "";
  const sum = known.reduce((a, b) => a + b, 0);
  return known.length === legs.length ? `about ${kilometres(sum)}` : kilometres(sum).replace(" ", "+ ");
}

function route(hops) {
  if (hops === null || hops === undefined) return [make("span", { className: "detail", textContent: "Route not known" })];
  return [make("span", { className: "detail", textContent: hopWords(hops) })];
}

/** Every stop, with the gaps between them drawn to scale. `id` is what the chat and the map
 *  both know the route by, so that it is never shown twice. */
function showRoute(title, stops, id) {
  const legs = legsOf(stops);
  const longest = Math.max(1, ...legs.map((km) => km ?? 0));
  const list = make("ol", { className: "route" });
  const unknown = (i) => i > 0 && i < stops.length - 1 && stops[i].name === "Unknown repeater";
  stops.forEach((stop, i) => {
    const end = i === 0 || i === stops.length - 1;
    if (unknown(i) && unknown(i - 1)) return; // counted with the first of them
    let last = i;
    while (unknown(i) && unknown(last + 1)) last++;
    if (last > i) {
      const row = make("li", { className: "stop", textContent: `${last - i + 1} unknown repeaters` });
      const leg = make("li", { className: "leg unknown", textContent: "distance not known" });
      leg.style.height = "26px";
      return list.append(row, leg);
    }
    list.append(make("li", { className: end ? "stop end" : "stop" }, stop.name));
    if (i === legs.length) return;
    const leg = make("li", { className: legs[i] === null ? "leg unknown" : "leg", textContent: legs[i] === null ? "distance not known" : kilometres(legs[i]) });
    leg.style.height = `${legs[i] === null ? 26 : 26 + (legs[i] / longest) * 70}px`;
    list.append(leg);
  });
  const placed = stops.filter((stop) => stop.lat !== null);
  const parts = [make("p", { textContent: [hopWords(stops.length - 2), lengthWords(stops)].filter(Boolean).join(" · ") })];
  if (placed.length > 1 && !isKept({ route: { id } })) {
    parts.push(make("button", { type: "button", className: "primary", textContent: "Show on the map", onclick: () => {
      $("sheet").close();
      routeOnMap(title, stops, id);
    } }));
  }
  parts.push(list, quiet("Repeaters are named by the start of their key, so a name here is a close match, not a certainty. Distances are straight lines between the positions they share."));
  openSheet(title, ...parts);
}

function signalDetail(m) {
  const parts = [];
  if (!ADVANCED) return parts;
  if (m.snr !== null) {
    const [count, word] = strength(m.snr);
    const detail = make("span", { className: `detail ${word.toLowerCase()}` }, bars(count), `${word} ${decibels(m.snr)}`);
    detail.title = m.hops ? "Signal from the last repeater to your radio" : "Signal at your radio";
    parts.push(detail);
  }
  if (m.hops === 0) parts.push(...route(0));
  if (m.hops > 0) {
    const stops = stopsOf(m);
    const words = [hopWords(m.hops), lengthWords(stops)].filter(Boolean).join(" · ");
    const button = make("button", { type: "button", className: "detail trail", ariaLabel: `Route: ${words}` }, trail(stops), words);
    const item = () => (stops.filter((stop) => stop.lat !== null).length > 1 ? { route: { title: `Route from ${stops[0].name}`, stops, id: m.id } } : null);
    tieToMap(button, item);
    button.onclick = () => {
      const title = `Route from ${stops[0].name}`;
      const way = stopsOf(m);
      if (!mapOpen() || !item()) return showRoute(title, way, m.id);
      keepOnMap(item());
    };
    parts.push(button, ...(item() ? [mapButton(item, item().route.title)] : []));
  }
  return parts;
}

/** Shades each bar by how far it came: strong for the fewest hops in view, faint for the most.
 *  The scale follows what is heard, because one mesh has 0 to 4 hops and another 4 to 35. */
function shadeByHops(signals) {
  const known = signals.map((s) => s.hops).filter((hops) => hops !== null);
  const size = (hops) => Math.log(hops + 2); // 4 and 8 hops differ more than 30 and 34
  const least = size(Math.min(...known));
  const range = size(Math.max(...known)) - least;
  return (column, { hops }) => {
    if (hops === null) return column.classList.add("unknown");
    column.style.setProperty("--faint", `${range ? Math.round(((size(hops) - least) / range) * 100) : 0}%`);
  };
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
    ? `Last ${recent.length} transmissions heard. Latest: ${strength(latest.snr)[1].toLowerCase()}, ${decibels(latest.snr)}. Fainter bars passed more repeaters.`
    : "Nothing heard yet.";
  $("signal-bars").ariaLabel = $("signal-about").textContent;
  const shade = shadeByHops(recent);
  const columns = recent.map((s) => {
    const column = make("i");
    column.style.height = `${height(s.snr)}%`;
    shade(column, s);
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
  const furthest = Math.max(0, ...counted.map((s) => s.hops));
  hopCounts = Array.from({ length: Math.max(8, furthest + 1) }, (_, hops) => counted.filter((s) => s.hops === hops).length);
  const middle = counted.map((s) => s.hops).sort((a, b) => a - b)[Math.floor(counted.length / 2)];
  $("hops-about").textContent = counted.length
    ? `Repeaters passed by the last ${counted.length} transmissions. Half took ${hopWords(middle).toLowerCase()} or fewer. The furthest took ${furthest}.`
    : "Nothing heard yet that says how far it came.";
  $("hops-bars").ariaLabel = $("hops-about").textContent;
  const most = Math.max(1, ...hopCounts);
  $("hops-bars").replaceChildren(
    ...hopCounts.map((count) => {
      const column = make("i");
      column.style.height = `${(count / most) * 100}%`;
      return column;
    }),
  );
  const step = hopCounts.length > 12 ? 5 : 1;
  $("hops-axis").replaceChildren(...hopCounts.map((_, hops) => make("span", { textContent: hops % step ? "" : hops })));
  $("hops-most").textContent = most;
  $("hops-tip").hidden = true;
}

let hopCounts = [];
$("hops-bars").onpointermove = $("hops-bars").onpointerdown = (event) => {
  const box = $("hops-bars").getBoundingClientRect();
  const hops = Math.max(0, Math.min(hopCounts.length - 1, Math.floor(((event.clientX - box.left) / box.width) * hopCounts.length)));
  [...$("hops-bars").children].forEach((column, i) => column.classList.toggle("picked", i === hops));
  $("hops-tip").textContent = `${hopWords(hops)}: ${hopCounts[hops]} transmission${hopCounts[hops] === 1 ? "" : "s"}`;
  $("hops-tip").hidden = false;
};
$("hops-bars").onpointerleave = () => {
  $("hops-tip").hidden = true;
  for (const column of $("hops-bars").children) column.classList.remove("picked");
};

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
  for (const list of ["chats", "people", "bulletins"]) {
    $(list).hidden = list !== name;
    $(`show-${list}`).ariaPressed = String(list === name);
  }
}
$("leave-home").onclick = leaveHome;
$("plain-ok").onclick = () => plainCheckIn("ok");
$("plain-help").onclick = () => plainCheckIn("help");
$("go-home").onclick = goHome;
for (const place of document.querySelectorAll("[data-view-switch]")) place.replaceWith(headerIcons());
$("open-guide").onclick = () => showGuide();
$("plain-change").onclick = () => showSetting("checkins");
$("close-guide").onclick = closeGuide;
$("close-settings").onclick = goHome;
placeButtons();
$("more-primer").onclick = showPrimer;
$("filter-far").append(...[["", "Any distance"], ...[1, 5, 10, 25, 50, 100].map((km) => [km, `Within ${km} km`])].map(([value, textContent]) => make("option", { value, textContent })));
$("filter-sort").append(...[["new", "By time"], ["near", "Nearest first"], ["far", "Furthest first"]].map(([value, textContent]) => make("option", { value, textContent })));
$("open-filter").onclick = () => (filter ? closeFilter() : openFilter());
$("close-filter").onclick = closeFilter;
$("clear-filter").onclick = clearFilter;
$("filter-text").oninput = () => findMessages(250);
$("filter-far").onchange = $("filter-sort").onchange = drawFiltered;
$("filter").onsubmit = (event) => event.preventDefault();
$("filter").onkeydown = (event) => {
  if (event.key !== "Escape") return;
  event.stopPropagation();
  closeFilter();
};
$("add-repeater").onclick = chooseRepeater;
$("send-picked").onclick = sendPicked;
$("radio-bar").onclick = showRadios;
$("clear-spotlight").onclick = () => highlight(null);
$("clear-picked").onclick = () => {
  clearPicked();
  drawPicked();
};
$("ask-confirm").onchange = fitText;
$("add-bulletin").onclick = () => reportMenu($("add-bulletin"), { conversation_id: current, fixed: true });
$("report-something").onclick = () => reportMenu($("report-something"));
$("alarm-stop").onclick = stopAlarm;
$("alarm").oncancel = (event) => {
  event.preventDefault(); // Escape stops it like the button
  stopAlarm();
};
$("report-something").setAttribute("aria-haspopup", "true");
$("bulletins-help").onclick = showAboutBulletins;
$("show-chats").onclick = () => showList("chats");
$("show-people").onclick = () => showList("people");
$("show-bulletins").onclick = () => showList("bulletins");
$("leave-bulletin").onclick = () => $("back").onclick();
for (const name of PANELS) {
  $(`open-${name}`).onclick = () => (isOpen(name) ? closePanel(name) : showPanel(name));
  $(`close-${name}`).onclick = () => closePanel(name);
}
$("chat-map").onclick = () => showPanel("map");
$("map-grow").onclick = () => growMap(!$("app").classList.contains("map-wide"));

const shortKey = (p) => p.public_key.slice(0, 8);

// Changing the name of a person, in place

function pencil() {
  return draw("svg", { viewBox: "0 0 24 24", class: "pencil", "aria-hidden": "true" }, draw("path", { d: "M4 20l1-4L16 5l3 3L8 19l-4 1zM13.5 7.5l3 3" }));
}
const nameWithPencil = (name) => [make("span", { textContent: name }), pencil()];

/** A text box in place of the name. Enter saves, Escape leaves it as it was. */
function nameEditor(person, close) {
  const input = make("input", { value: person.name, maxLength: 60, ariaLabel: `Your name for ${person.radio_name}`, autocomplete: "off", spellcheck: false, enterKeyHint: "done" });
  const error = make("p", { className: "error" });
  error.setAttribute("role", "alert");
  const form = make(
    "form",
    { className: "name-editor" },
    input,
    make("button", { className: "primary", textContent: "Save" }),
    make("button", { type: "button", className: "plain", textContent: "Cancel", onclick: close }),
    error,
  );
  form.onsubmit = async (event) => {
    event.preventDefault();
    const typed = input.value.trim();
    try {
      // Their radio's own name, or nothing, means no name of yours.
      await rename(person, typed === person.radio_name ? "" : typed);
      close();
    } catch (problem) {
      error.textContent = problem.message;
    }
  };
  form.onkeydown = (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault(); // or an open sheet would close as well
    event.stopPropagation();
    close();
  };
  requestAnimationFrame(() => {
    input.focus();
    input.select();
  });
  return form;
}

const setNickname = (key, name) => api("PUT", `/contacts/${key}/nickname`, { name });

async function rename(person, nickname) {
  const before = person.nickname;
  if (nickname === before) return person;
  const after = await setNickname(person.public_key, nickname);
  await reload();
  toast(nickname ? `Now called ${after.name}` : `Back to their radio’s name, ${after.name}`, "Undo", async () => {
    await setNickname(person.public_key, before);
    await reload();
    toast(`Undone. Called ${before || person.radio_name} again`);
  });
  return after;
}

let toastTimer = 0;
function toast(text, label, action) {
  clearTimeout(toastTimer);
  const box = $("toast");
  box.replaceChildren(make("span", { textContent: text }));
  if (label) {
    const button = make("button", { type: "button", className: "plain", textContent: label });
    button.onclick = () => action().catch((error) => toast(error.message));
    box.append(button);
  }
  // An open sheet covers everything else on the page.
  ($("sheet").open ? $("sheet") : document.body).append(box);
  box.hidden = false;
  toastTimer = setTimeout(() => (box.hidden = true), label ? 10000 : 4000);
}
$("sheet").addEventListener("close", () => document.body.append($("toast")));

function editChatName() {
  const person = state.people.contacts.find((p) => p.public_key === conversation()?.public_key);
  if (!person) return;
  const close = () => {
    $("name-edit").hidden = true;
    drawChatFrame();
    $("edit-name").focus();
  };
  $("name-edit").replaceChildren(nameEditor(person, close));
  $("name-edit").hidden = false;
  $("edit-name").hidden = true;
}
$("edit-name").onclick = editChatName;
$("open-group").onclick = $("show-group").onclick = () => showGroup(conversation());

async function showNames(person, box) {
  const { changes } = await api("GET", `/contacts/${person.public_key}/names`).catch(() => ({ changes: [] }));
  const names = (name) => name || `their radio’s name`;
  box.replaceChildren(
    ...changes.map((change) => {
      const when = `${dayName(change.at)} at ${clock(change.at)}`;
      const text = change.changed_by === "you" ? `You changed ${names(change.old)} to ${names(change.new)}` : `Their radio changed its name from ${change.old} to ${change.new}`;
      const row = make("li", {}, make("div", {}, text, make("small", { textContent: when })));
      if (change.changed_by === "you" && change.old !== person.nickname) {
        const back = make("button", { type: "button", className: "secondary", textContent: "Restore", ariaLabel: `Go back to ${names(change.old)}` });
        back.onclick = () => rename(person, change.old).then(() => reopenPerson(person.public_key)).catch((error) => toast(error.message));
        row.append(back);
      }
      return row;
    }),
  );
  if (!changes.length) box.replaceChildren(make("li", {}, quiet("No changes yet.")));
}

function reopenPerson(key) {
  const person = state.people.contacts.find((p) => p.public_key === key);
  if (person && $("sheet").open) showPerson(person);
}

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
    make("span", { className: "when" }, ...(p.hops === null || !ADVANCED ? [] : route(p.hops))),
    make("span", { className: `last${recent ? " recent" : ""}`, textContent: heardWords(p) + (p.name === p.radio_name ? "" : ` · ${p.radio_name}`) }),
  );
  const about = make("button", { type: "button", className: "icon", ariaLabel: `About ${p.name}`, onclick: () => showPerson(p) });
  about.append(draw("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, draw("path", { d: "M12 11v6M12 7.5h.01M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z" })));
  const edit = make("button", { type: "button", className: "icon edit", ariaLabel: `Change the name of ${p.name}`, title: "Change name" }, pencil());
  const item = make("li", { className: "person" }, row, edit, about);
  edit.onclick = () => {
    const close = () => {
      item.replaceChildren(row, edit, about);
      drawPeople();
    };
    item.replaceChildren(nameEditor(p, close));
  };
  return item;
}

function showPerson(p) {
  const home = me();
  const facts = [
    ["Last heard", p.last_heard ? (now() - p.last_heard < DAY ? ago(p.last_heard) : `${dayName(p.last_heard)} at ${clock(p.last_heard)}`) : "Never"],
    ["Last delivered", p.last_delivered_at ? `Your message, ${ago(p.last_delivered_at)}` : "None of your messages yet"],
    ...(ADVANCED ? [["Route", p.hops === null ? "Not known yet" : hopWords(p.hops)]] : []),
  ];
  if (ADVANCED && home && p.lat !== null) facts.push(["Distance", `${kilometres(distance(home, p))} ${compass(bearing(home, p))}, from the position they share`]);
  facts.push(["Radio name", p.radio_name], ["Key", `${shortKey(p)}…${p.public_key.slice(-4)}`]);
  const list = make("dl");
  for (const [name, value] of facts) list.append(make("dt", { textContent: name }), make("dd", { textContent: value }));
  const why = p.added_at
    ? `You added them in Meshy on ${dayName(p.added_at)}.`
    : "They were already saved on your radio. Either you added them in the MeshCore app, or your radio saved them by itself when it heard them announce. It does not record which.";
  // The path runs from you to them.
  const way = p.hops ? [{ name: "You", ...(home ?? { lat: null, lon: null }) }, ...readPath(p.path), p] : null;
  const chat = { id: `dm-${p.public_key}`, public_key: p.public_key, title: p.name, radio_name: p.radio_name };
  const name = make("button", { type: "button", className: "edit-name", ariaLabel: `${p.name}. Change name` }, ...nameWithPencil(p.name));
  name.onclick = () => name.replaceWith(nameEditor(p, () => reopenPerson(p.public_key)));
  const history = make("ul", { className: "names" });
  showNames(p, history);
  openSheet(
    "About this person",
    name,
    make("h3", { textContent: "Why are they here?" }),
    quiet(why),
    make("h3", { textContent: "Are they there now?" }),
    quiet(p.last_heard
      ? "Nobody can tell for sure. Radios say nothing while they are idle. Send a message: Delivered means their radio is on and in reach."
      : "Your radio has never heard them. They may be out of reach, or have not announced or written yet."),
    list,
    make("button", { type: "button", className: "primary", textContent: "Message", onclick: () => startDirect(p) }),
    make("div", {}, ...(ADVANCED && way && p.path ? [choice("Show the route", hopWords(p.hops), () => showRoute(`Route to ${p.name}`, way, `to ${p.public_key}`))] : []), choice("Remove from contacts", "You can add them again later", () => showRemove(chat))),
    make("details", { className: "history" }, make("summary", { textContent: "Name history" }), history),
  );
}

const FOUND = { 3: "Room · ", 4: "Sensor · " };

function foundRow(p) {
  const button = make("button", { type: "button", className: "secondary", textContent: "Add", ariaLabel: `Add ${p.name}` });
  // Names can be copied, so show the start of the key, which cannot.
  const about = make("small", { textContent: `${FOUND[p.type] ?? ""}Heard ${ago(p.heard_at)} · key ${shortKey(p)}` });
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

// The parts of the People list open and close. Each device remembers which are open.
for (const fold of document.querySelectorAll(".fold")) {
  const equipment = Boolean(fold.closest("#radio")); // all of it is worth seeing at once
  const key = equipment ? `equipment ${fold.id}` : fold.id;
  fold.open = (localStorage.getItem(key) ?? (equipment || fold.id === "people-fold" ? "open" : "closed")) === "open";
  fold.ontoggle = () => localStorage.setItem(key, fold.open ? "open" : "closed");
}

function countFold(name, count, always = false) {
  const fold = $(`${name}-fold`);
  fold.hidden = !count && !always;
  fold.querySelector(".count").textContent = count;
}

function drawPeople() {
  // News from the mesh must not throw away a name that is being typed.
  if ($("people").querySelector(".name-editor")) return;
  const { contacts, found, others } = state.people;
  $("show-people").textContent = contacts.length ? `People (${contacts.length})` : "People";
  // Anyone silent for over a month goes under a heading of their own.
  const silent = contacts.filter((p) => now() - p.last_heard > 30 * DAY);
  $("people-list").replaceChildren(...contacts.filter((p) => !silent.includes(p)).map(personRow));
  $("silent-list").replaceChildren(...silent.map(personRow));
  countFold("people", contacts.length - silent.length, true);
  countFold("silent", silent.length);
  countFold("found", found.length, true);
  const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  $("people-note").textContent =
    (!contacts.length ? "Nobody yet. " : silent.length === contacts.length ? "Nobody heard in the past month. " : "") + (others.repeaters ? `Your radio also knows ${count(others.repeaters, "repeater")}, shown on the map.` : "");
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
    { className: "conversation with-face", onclick: () => openChat(c.id) },
    faceOf(c),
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
  if (person.type !== 1) return reload().then(() => showDevice(person.public_key), () => {});
  reload().catch(() => {});
  showCard(person);
}

function linkForm(text) {
  return sheetForm("Add from this link", [], () => api("POST", "/contacts", { link: text }), (result) => {
    if (result.person) return added(result.person);
    clearFind();
    joined(result.channel, result.region);
  });
}

function showAdd() {
  const link = field("Their link", { placeholder: "meshcore://…", required: true });
  openSheet(
    "Add a person",
    quiet("In the MeshCore app, they can share their contact as a link. Paste it here."),
    sheetForm("Add", [link.row], () => api("POST", "/contacts", { link: link.input.value }), (result) => (result.person ? added(result.person) : joined(result.channel, result.region))),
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
  const box = make("textarea", { value: link, readOnly: true, rows: link.length > 70 ? 3 : 1, ariaLabel: "Link", className: "key" });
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

function joined(channel, region) {
  onUpdate.conversation(channel);
  $("sheet").close();
  openChat(channel.id);
  if (region) toast(REGION);
}

function showJoin() {
  const name = field("Channel name", { placeholder: "#hiking", required: true });
  openSheet(
    "Join a channel",
    sheetForm("Join", [name.row, quiet("Anyone who knows the name can read this channel. Capital letters matter.")],
      () => api("POST", "/channels", { kind: "hashtag", name: name.input.value }), joined),
    make("div", { className: "nearby" }, quiet("Listening…")),
  );
  refreshNearby();
}

/** Open channels that the radio heard someone use. Drawn only while the sheet shows them. */
async function refreshNearby(known) {
  const box = $("guide-body").querySelector(".nearby") ?? ($("sheet").open ? $("sheet-body").querySelector(".nearby") : null);
  if (!box) return;
  const found = known ?? (await api("GET", "/nearby").catch(() => null));
  if (!found || !box.isConnected) return;
  const typing = box.querySelector("input")?.value ?? "";
  const focused = box.contains(document.activeElement) && document.activeElement.tagName === "INPUT";
  const rows = found.active.map((c) => {
    const join = make("button", { type: "button", className: "secondary", textContent: "Join", ariaLabel: `Join ${c.name}` });
    join.onclick = async () => {
      join.disabled = true;
      try {
        joined(await api("POST", "/channels", { kind: "hashtag", name: c.name }));
      } catch (error) {
        toast(error.message);
        join.disabled = false;
      }
    };
    const about = `Heard ${ago(c.last_at)} · ${c.messages} ${c.messages === 1 ? "message" : "messages"}`;
    return make("li", { className: "found" }, make("div", {}, make("b", { textContent: c.name }), make("small", { textContent: about })), join);
  });
  const others = found.unknown === 1 ? "1 more channel is" : `About ${found.unknown} more channels are`;
  const more = field("Listen for another name", { placeholder: "#name", required: true, value: typing });
  box.replaceChildren(
    make("h3", { textContent: "Active near you" }),
    ...(rows.length ? [make("ul", {}, ...rows)] : [quiet(`None found yet. Meshy knows ${found.names} likely names, and tries them on every message your radio overhears while it is running.`)]),
    ...(found.unknown ? [quiet(`${others} in use with a name Meshy can’t tell. Private groups are always like that.`)] : []),
    sheetForm("Listen for it", [more.row], () => api("POST", "/nearby", { name: more.input.value }), (result) => {
      const name = `#${more.input.value.trim().replace(/^#+/, "")}`;
      more.input.value = "";
      refreshNearby(result);
      toast(result.active.some((c) => c.name === name) ? `${name} is in use near you.` : `Now listening for ${name}.`);
    }),
  );
  box.querySelector("form .primary").className = "secondary";
  if (focused) box.querySelector("input").focus();
}

function showPrivate(hasKey) {
  const name = field("Group name", { required: true, autocapitalize: "sentences" });
  const key = field("Key", { required: hasKey, placeholder: "32 characters" });
  const fields = hasKey ? [name.row, key.row] : [name.row, quiet("Afterwards, open the group’s menu and choose Invite someone.")];
  openSheet(
    hasKey ? "Join a private group" : "Create a private group",
    sheetForm(hasKey ? "Join" : "Create", fields,
      () => api("POST", "/channels", { kind: "private", name: name.input.value, ...(hasKey && { key: key.input.value }) }), joined),
  );
  name.input.focus();
}

$("device-login").onclick = () => showDevice(conversation().public_key);
$("open-channel").onclick = () => {
  const c = conversation();
  if (c.device) return showDevice(c.public_key);
  const rows = [];
  if (c.kind === "channel" && !c.active) {
    return openSheet(`Delete ${c.title}?`, sheetForm("Delete its history", [quiet("You left it, so nothing new arrives. This deletes its messages from Meshy for everyone at home, and can’t be undone.")], () => api("DELETE", `/conversations/${encodeURIComponent(c.id)}`), () => $("sheet").close()));
  }
  if (c.kind === "dm") {
    const remove = choice("Remove from contacts", "Your messages stay here to read", () => showRemove(c));
    const rename = choice("Change name", "Your own name for them, which only you see", () => {
      $("sheet").close();
      editChatName();
    });
    const person = state.people.contacts.find((p) => p.public_key === c.public_key);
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

// My equipment: beside the chat on a wide screen, over it on a smaller one

function duration(seconds) {
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ${Math.floor((seconds % 3600) / 60)} min`;
  return `${Math.floor(seconds / 86400)} d ${Math.floor((seconds % 86400) / 3600)} h`;
}

function drawFacts() {
  const { radio, simulated } = state;
  drawRadioSettings();
  drawRadios();
  $("own-fold").querySelector(".count").textContent = noRadio() ? "None yet" : radio.name || RADIO[radio.status];
  $("own-fold").querySelector("h2").textContent = state.radios.length > 1 ? "Active radio" : "Your radio";
  const stats = radio.stats;
  const tiles = [
    ["Heard", radio.heard_count.toLocaleString(), "since Meshy started"],
    ["Last heard", radio.heard_at ? ago(radio.heard_at) : "Nothing yet", ""],
    ["Last delivered", radio.last_delivery ? ago(radio.last_delivery.at) : "Nothing yet", radio.last_delivery ? `to ${radio.last_delivery.name}` : "your private messages"],
    ["Last announced", radio.announced_at ? ago(radio.announced_at) : "Not yet", "from Meshy"],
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
  ];
  const list = make("dl");
  for (const [name, value] of rows) list.append(make("dt", { textContent: name }), make("dd", { textContent: value }));
  $("facts").replaceChildren(list);
  $("announced").textContent = radio.announced_at ? `Last announced ${ago(radio.announced_at)}.` : "Not announced from Meshy yet.";
}

// A wide screen shows the panel until it is closed, and remembers that. A smaller one
// shows it only when asked. The width matches app.css.
// Each device remembers its panels. On a small screen they start closed.
if (ADVANCED) {
  const saved = localStorage.getItem("panel") ?? (localStorage.getItem("radio-closed") === "yes" ? "none" : "radio");
  panels = saved.split(" ").filter((name) => PANELS.includes(name));
  drawPanels();
  for (const size of [wide, roomy]) size.onchange = () => {
    drawPanels();
    if (isOpen("map")) openMap();
  };
}
addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || $("sheet").open) return;
  if (mapOpen() && !mapPicker && (chosen || kept.length)) clearMap();
  else if (!wide.matches && cover) closePanel(cover);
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
// A scanned code brings the access code along. The part after # never leaves the phone
// by itself, and it is taken out of the address at once.
const given = location.hash.startsWith("#code=") ? decodeURIComponent(location.hash.slice(6)) : "";
// The emergency page comes first, for someone who opens this once a year.
if (given || !location.hash) history.replaceState(null, "", ADVANCED ? "#home" : "/");
followAddress();
api("GET", "/state").then(connect, (error) => {
  if (!(error instanceof Unreachable)) {
    if (!given) return;
    $("code").value = given;
    return $("login-form").requestSubmit();
  }
  $("app").hidden = false;
  retryTimer = setTimeout(() => location.reload(), 5000);
});
