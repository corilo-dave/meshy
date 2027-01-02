"use strict";

const STATUS = { queued: "Waiting", sending: "Sending", sent: "Sent", delivered: "Delivered", failed: "Not confirmed" };
const RADIO = { connected: "Connected", connecting: "Connecting", disconnected: "Radio offline" };

let state = null;
let current = null; // the open conversation's id
let socket = null;
let retryTimer = 0;
let retryDelay = 1000;

function setReachable(yes) {
  if (offline) return; // it says so already
  const box = $("banner");
  if (box.hidden !== yes || (!yes && !box.children.length)) {
    box.hidden = yes;
    box.replaceChildren(...(yes ? [] : [make("span", { textContent: "Can’t reach the PC. Check your Wi-Fi." }),
      ...(savedCopy() ? [make("button", { type: "button", textContent: "Go offline", title: "Help, your circle and its messages, without the computer", onclick: goOffline })] : [])]));
  }
  drawStatusPanels();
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
    goOnline();
    try {
      await reload();
      retryDelay = 1000;
      const step = sessionStorage.getItem("open guide");
      sessionStorage.removeItem("open guide");
      if (step) showGuide(step, {}, step === "radio");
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
    await api("GET", "/state", undefined, true).catch(() => {});
  };
}

const onUpdate = {
  alert(alert) {
    if (!state) return;
    state.alert = alert;
    drawAlarm();
    refreshHome(0);
  },
  invites({ invites }) {
    if (!state) return;
    state.invites = invites;
    drawInvites();
  },
  update(update) {
    if (!state) return;
    state.update = update;
    drawSettings();
    drawHome();
    drawUpdate();
  },
  photos({ photos }) {
    if (!state) return;
    state.photos = photos;
    drawFacts();
    drawDevices();
    redrawCards();
  },
  place({ place }) {
    if (!state) return;
    state.place = place;
    fitTell();
  },
  area({ area }) {
    if (!state) return;
    state.area = area;
    drawMaps();
    drawSettings();
  },
  maps({ maps }) {
    if (state) mapsChanged(maps);
  },
  signs({ signs }) {
    if (!state) return;
    state.signs = signs;
    drawSigns();
    fitTell();
  },
  plan({ plan }) {
    if (!state) return;
    state.plan = plan;
    drawHome();
    refreshGuide();
  },
  awake(awake) {
    if (!state) return;
    state.awake = awake;
    drawSettings();
  },
  radios({ radios }) {
    if (!state) return;
    state.radios = radios;
    drawRadioBar();
    redrawCards();
    drawFacts();
    drawSettings();
  },
  // Another radio has other people, groups and messages, so begin anew with all of it.
  switched({ simulation, real }) {
    if (simulation || state?.looking_around) { // in: to the first page. Out: back to setting up
      if (!simulation && !real) sessionStorage.setItem("open guide", "radio");
    } else if (guide) sessionStorage.setItem("open guide", guide.step === "restoring" ? "restoring" : "connecting"); // someone is adding a radio
    location.replace("/");
  },
  restore(news) {
    restoring = news;
    if (guide?.step === "restoring") refreshGuide();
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
    heardOnMap();
  },
  conversation(conversation) {
    if (!state) return;
    const others = state.conversations.filter((c) => c.id !== conversation.id);
    state.conversations = [conversation, ...others];
    if (conversation.channel_kind === "private") refreshCircles();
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
    refreshCircles();
    refreshHome();
    if (message.conversation_id !== current) return;
    if (message.receipt) return loadChat().catch(() => {}); // it changes other messages
    if (message.direction === "out") newAfter = null; // answered
    // It came while nobody was looking.
    else if (newAfter === null && (document.hidden || !atBottom())) newAfter = message.id - 1;
    addMessages([message]);
  },
  message_status(message) {
    refreshCircles();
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
    refreshCircles();
    refreshGroup(id);
    if (guide?.data.id === id) api("GET", `/channels/${id}/people`).then((people) => {
      guide.data.people = people;
      refreshGuide();
    }, () => {});
  },
  // A name may have changed, or an unknown sender may now be a known person.
  /** Everything about people, and the chats, whose titles are their names. Nothing else is asked for, unless
   *  somebody came, went, or has another name: then groups and circles say so, too. */
  people({ people, conversations }) {
    if (!state) return;
    const who_ = () => JSON.stringify(state.people.contacts.map((p) => [p.public_key, p.name]).sort());
    const before = who_();
    state.people = people;
    takeConversations(conversations);
    drawPeopleNews();
    if (who_() === before) return;
    refreshGroup();
    refreshHome(0);
    refreshCircles(0);
  },
};

/** What the lists, the map and an open page show about people. */
function drawPeopleNews() {
  drawList();
  drawPeople();
  drawDevices();
  drawResults();
  updateMap();
  refreshCheck();
  refreshGuide();
}

/** Keeps a chat that was opened but has no messages yet: the PC has not heard of it. */
function takeConversations(fresh) {
  const known = new Set(fresh.map((c) => c.id));
  state.conversations = [...fresh, ...state.conversations.filter((c) => c.unsaved && c.id === current && !known.has(c.id))];
}

let reloads = 0;
async function reload() {
  const turn = ++reloads;
  const fresh = await api("GET", "/state");
  if (turn !== reloads) return;
  // Meshy was updated while this page was open. Drafts are saved, so start afresh.
  if (newerPage(fresh.page)) return;
  keepPages().catch(() => {});
  const before = state?.conversations ?? [];
  state = { ...fresh, conversations: before };
  takeConversations(fresh.conversations);
  $("login").hidden = true;
  $("app").hidden = false;
  setRadio(state.radio);
  drawAlarm();
  drawPeopleNews();
  drawSignals();
  refreshGroup();
  refreshHome(0);
  refreshServices(0);
  refreshCircles(0);
  if (current) await loadChat();
}

// Login

function showLogin() {
  goOnline();
  forgetCopy(); // whoever has no access here may not see what was saved, either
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

/** Nobody has said which radio is theirs. Never true while one is connected. */
const noRadio = () => state.radio.chosen === false && state.radio.status !== "connected";

function setRadio(radio) {
  state.radio = radio;
  drawSettings();
  refreshGuide();
  clockGap = radio.now - Date.now() / 1000;
  setZone(state.utc_offset);
  drawRadio();
}

function drawRadio() {
  drawRadioBar();
  drawListening();
  drawFacts();
  drawStatusPanels();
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
  if (last.receipt) return `${last.direction === "out" ? "You" : who(last.sender_name) || conversation.title}: ${receiptWords(last)}`;
  if (last.service) return `${last.direction === "out" ? "You" : who(last.sender_name) || ""}${last.direction === "out" || last.sender_name ? ": " : ""}${last.service.withdrawn || last.service.receipt || isBlip(last.service) ? reportWords(last.service) : changeLine(last)}`;
  const shared = sharedContact(last.text);
  if (shared) return last.direction === "out" ? "You shared who you are" : `${last.sender_name ? `${who(last.sender_name)}: ` : ""}Shared a contact: ${shared.name}`;
  const { writer, words } = writerOf(last.text);
  const said = labelInWords(words);
  if (last.direction === "out") return `${writer && writer !== signer() ? writer : "You"}: ${said}`;
  const beside = writer ? ` (${writer})` : "";
  return last.sender_name ? `${who(last.sender_name)}${beside}: ${plainMentions(said)}` : writer ? `${writer}: ${plainMentions(said)}` : plainMentions(said);
}

/** A circle for a person, several for a group, and # for a channel. */
function faceOf(c) {
  if (c.device) return deviceFace(c.device);
  const kind = c.kind === "dm" ? "people" : c.channel_kind === "private" ? "groups" : "channels";
  const face = badgeFor(kind, c.title, kind === "groups" ? c.id : undefined);
  face.title = { people: "Person", groups: "Private group", channels: "Open channel" }[kind];
  return face;
}

function drawList() {
  const order = (c) => c.last_message?.id ?? 0;
  state.conversations.sort((a, b) => order(b) - order(a) || a.title.localeCompare(b.title));
  if (ADVANCED) drawSide();
  drawInvites();
  drawResults();
  drawPlain();
  drawListening();
  // Rooms and sensors are not shown at the simple level, so do not count them there.
  const unread = state.conversations.reduce((sum, c) => sum + (c.device && !ADVANCED ? 0 : c.unread), 0);
  document.title = state.alert.calls.length ? "Alert! Meshy" : unread ? `(${unread}) Meshy` : "Meshy";
}

// The tools of the advanced level. The map is a panel beside the chat, or over it on a small
// screen. The equipment and the settings are pages.

const wide = matchMedia("(min-width: 72rem)");
const PANELS = ["map"];
const isOpen = (name) => $("app").classList.contains(`${name}-open`);
let panel = null; // the one that this device wants open
let cover = null; // the one that covers a small screen

function drawPanels() {
  // The settings take its place for as long as they are open.
  const open = $("app").classList.contains("setting") ? null : wide.matches ? panel : cover;
  for (const name of PANELS) {
    $("app").classList.toggle(`${name}-open`, name === open);
    $(`open-${name}`).ariaPressed = String(name === open);
  }
  if (open !== "map") {
    growMap(false);
  }
}

/** Without a name, it closes whichever is open. */
function setPanel(name = null) {
  if (wide.matches) {
    panel = name;
    localStorage.setItem("panel", panel ?? "none");
  } else cover = name;
  drawPanels();
}

function showPanel(name) {
  if (!ADVANCED) return;
  if ($("app").classList.contains("setting")) goHome();
  setPanel(name);
  if (!wide.matches) $(`close-${name}`).focus(); // it covers the button that opened it
  if (name === "map") openMap();
}

function closePanel(name) {
  setPanel();
  $(`open-${name}`).focus();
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
  $("sheet").close();
  let id = decodeURIComponent(location.hash.slice(1)) || null;
  if (id === "map") { // where the map was before it was a panel
    id = ADVANCED ? "home" : null;
    history.replaceState(history.state, "", id ? "#home" : "/");
  }
  if (!ADVANCED && id === "home") id = null; // the equipment is for the advanced level
  if (id === "people") id = null; // it was a page once
  uncover();
  const homing = id === "home";
  const circling = id === "circle";
  const guiding = id === "guide";
  const setting = id === "settings";
  reading = ADVANCED && id?.startsWith("bulletin-") ? { id: Number(id.slice(9)) } : null;
  if (homing || circling || setting || guiding || id?.startsWith("bulletin-")) id = null;
  for (const [name, open] of [["setting", setting], ["homing", homing], ["circling", circling], ["reading", Boolean(reading)], ["chatting", Boolean(id)]]) $("app").classList.toggle(name, open);
  showGuidePane(guiding);
  drawPanels();
  drawSettings();
  drawSides();
  if (homing || circling || !id) {
    drawHome();
    refreshHome(0);
  }
  if (homing && state) {
    drawFacts();
    drawSignals();
    reload().catch(() => {}); // the last check for messages is not sent live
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
  loaded = "";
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
  if (history.state?.fromList) return history.go(history.state.spare ? -2 : -1); // see openSheet
  backToList();
};
addEventListener("popstate", () => {
  if ($("sheet").open && !history.state?.sheet && sheetBack()) return;
  if (location.hash === "#guide" && !$("sheet").open) {
    if (!guide) return history.back(); // left behind by a guide that something else took the place of
    if (!history.state?.step && goneBack()) return;
  }
  followAddress();
});
addEventListener("hashchange", followAddress);

// The primer: what MeshCore's words mean. Its text is in index.html.

const showAboutBulletins = () => openSheet("How bulletins work", $("about-bulletins").content.cloneNode(true));

function primerParts() {
  const covers = make("div", { className: "covers" }, slidesCover("cover-pigeons", "When the pigeons fly", "How a message gets through when phones and the internet are down", "/slides"));
  covers.firstChild.onclick = () => watchSlides(guide?.walk ? "radio" : "primer"); // and back to here
  return [covers, $("primer").content.cloneNode(true), reveal("Bulletins, which are Meshy’s own", $("about-bulletins").content.cloneNode(true))];
}
/** In the guide it is one more step, so the arrow leads back to where one was. */
const showPrimer = () => (guide ? guideTo("primer") : openSheet("How MeshCore works", ...primerParts()));

function backToList() {
  history.replaceState(null, "", "/");
  followAddress();
}

function goHome() {
  $("sheet").close();
  if (!location.hash) return;
  backToList();
}

/** Opens a page or a chat. It is in the address, so that the phone's back gesture works. */
function openPage(name) {
  $("sheet").close();
  if (location.hash === `#${name}`) return;
  if (location.hash) history.replaceState(history.state, "", `#${name}`);
  else history.pushState({ fromList: true }, "", `#${name}`);
  followAddress();
}

// The lists, and what the buttons do

$("leave-home").onclick = leaveHome;
$("announce").onclick = announceRadio;
$("check-everything").onclick = () => showGuide("checkup");
startTell();
$("open-guide").onclick = () => showGuide();
$("open-settings").onclick = () => openPage("settings");
$("close-guide").onclick = closeGuide;
$("guide-back").onclick = guideBack;
$("close-settings").onclick = goHome;
placeButtons();
$("send-picked").onclick = sendPicked;
$("radio-bar").onclick = showRadios;
$("leave-simulation").onclick = () => lookAround(false).catch((error) => toastFailed(error));
$("clear-spotlight").onclick = () => highlight(null);
$("clear-picked").onclick = () => {
  clearPicked();
  drawPicked();
};
$("alarm-stop").onclick = stopAlarm;
$("alarm").oncancel = (event) => {
  event.preventDefault(); // Escape stops it like the button
  stopAlarm();
};
for (const button of document.querySelectorAll("[data-manage]")) button.onclick = (event) => {
  event.preventDefault(); // it is in the heading that folds
  showManage(button.dataset.manage);
};
$("sheet-help").onclick = showAboutBulletins;
$("leave-bulletin").onclick = () => $("back").onclick();
for (const name of PANELS) {
  $(`open-${name}`).onclick = () => (isOpen(name) ? closePanel(name) : showPanel(name));
  $(`close-${name}`).onclick = () => closePanel(name);
}
$("chat-map").onclick = () => showPanel("map");
$("map-grow").onclick = () => growMap(!$("app").classList.contains("map-wide"));

// The parts of the list open and close. Each device remembers which are open.
for (const fold of document.querySelectorAll(".fold")) {
  const key = `part ${fold.id}`;
  fold.open = (localStorage.getItem(key) ?? (fold.id === "left-fold" ? "closed" : "open")) === "open";
  fold.ontoggle = () => localStorage.setItem(key, fold.open ? "open" : "closed");
}

// My equipment: a page of the advanced level, with its list in the side panel

/** Its figures and charts change with every transmission, so they are only drawn while in sight. */
const equipmentOpen = () => $("app").classList.contains("homing");

function duration(seconds) {
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ${Math.floor((seconds % 3600) / 60)} min`;
  return `${Math.floor(seconds / 86400)} d ${Math.floor((seconds % 86400) / 3600)} h`;
}

/** Only when something in it is new: the figures above change all the time. */
function drawRadioStored() {
  if (noRadio()) return;
  if (!regionList.length) loadRegions().then(() => regionList.length && drawRadioStored());
  const rows = radioStored(activeRadio());
  const box = $("radio-stored");
  if (box.dataset.is === JSON.stringify(rows)) return;
  box.dataset.is = JSON.stringify(rows);
  box.replaceChildren(settingsToRead(rows, () => showRadioSettings()));
}

function drawFacts() {
  if (!equipmentOpen()) return;
  const { radio, simulated } = state;
  drawRadios();
  drawChosen();
  $("announce").hidden = radio.status !== "connected";
  $("active-radio").dataset.colour = state.radios.length > 1 ? state.radios.find((r) => r.now).colour : "";
  $("active-title").hidden = state.radios.length < 2; // the colour alone would not do for everyone
  $("active-title").textContent = radio.name;
  const { stats } = radio;
  // What tells whether it works comes first. A dash keeps the place of what is not known yet.
  const tiles = [
    ["Last heard", radio.heard_at ? ago(radio.heard_at) : "–", ""],
    ["Heard", radio.heard_count.toLocaleString(), "since Meshy started"],
    ["Last delivered", radio.last_delivery ? ago(radio.last_delivery.at) : "–", radio.last_delivery ? `to ${radio.last_delivery.name}` : "your private messages"],
    ["Last announced", radio.announced_at ? ago(radio.announced_at) : "–", "from Meshy"],
    ["Battery", stats ? `${(stats.battery_mv / 1000).toFixed(2)} V` : "–", stats?.battery_mv < 3500 ? "low: plug it in" : ""],
    ["Background noise", stats ? `${stats.noise_floor} dBm`.replace("-", "−") : "–", "lower is better"],
    ["Received / sent", stats ? `${stats.received.toLocaleString()} / ${stats.sent.toLocaleString()}` : "–", "since it was switched on"],
    ["Radio on for", stats ? duration(stats.uptime) : "–", ""],
  ];
  const drawn = tiles.map(([label, value, note]) => make("div", { className: "tile" }, make("span", { textContent: label }), make("b", { textContent: value }), make("small", { textContent: note })));
  $("tiles").replaceChildren(...drawn.slice(0, 5));
  $("more-tiles").replaceChildren(...drawn.slice(5));
  drawRadioStored();
  const { link, port } = state.radios.find((r) => r.now) ?? {};
  $("facts").textContent = [
    `${RADIO[radio.status]}${radio.status === "connected" && link ? ` over ${CONNECTED_BY[link]}${port ? ` (${port})` : ""}` : ""}${radio.detail ? `. ${radio.detail}` : ""}`,
    simulated ? "Simulated, so nothing goes on the air" : "",
    `Checked for messages ${radio.checked_at ? ago(radio.checked_at) : "not yet"}`,
    radio.model && !simulated ? radio.model : "",
    radio.version ? `Firmware ${radio.version}` : "",
  ].filter(Boolean).join(" · ");
}

// A wide screen shows the panel until it is closed, and remembers that. A smaller one
// shows it only when asked. The width matches app.css.
// Each device remembers its panel. On a small screen they start closed.
if (ADVANCED) {
  const saved = localStorage.getItem("panel") ?? "none";
  panel = PANELS.find((name) => saved.split(" ").includes(name)) ?? null;
  drawPanels();
  wide.onchange = () => {
    drawPanels();
    if (isOpen("map")) openMap();
  };
}
addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  if ($("sheet").open) return leaveSheet();
  if (mapOpen() && (chosen || selected)) clearMap();
  else if (!wide.matches && cover) closePanel(cover);
});

// Keep the page above the phone's keyboard. iOS does not resize it: it shows a smaller part, and
// moves that part down to where one types. So the page takes the height and the place of it.
function fitScreen() {
  const view = window.visualViewport;
  if (!view || view.scale > 1.01) return;
  const follow = atBottom();
  const root = document.documentElement.style;
  root.setProperty("--height", `${view.height}px`);
  root.setProperty("--shift", `${view.offsetTop}px`);
  const keyboard = window.innerHeight - view.height > 120;
  if (keyboard) root.setProperty("--bottom", "0px");
  else root.removeProperty("--bottom");
  if (follow) $("scroll").scrollTop = $("scroll").scrollHeight;
  if (keyboard) showField();
}

/** What one types in stays in sight, in the smaller page. Only the part that scrolls is moved:
 *  scrollIntoView would move the whole screen again. */
function showField() {
  const field = document.activeElement;
  if (!field?.matches("input, textarea, select")) return;
  let box = field.parentElement;
  while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  if (!box || box === document.documentElement || box === document.body) return;
  const [inside, around] = [field.getBoundingClientRect(), box.getBoundingClientRect()];
  const room = 16;
  const top = around.top + ([...box.children].find((one) => one.matches("header"))?.offsetHeight ?? 0);
  if (inside.bottom > around.bottom - room) box.scrollTop += inside.bottom - around.bottom + room;
  else if (inside.top < top) box.scrollTop -= top - inside.top + room;
}
window.visualViewport?.addEventListener("resize", () => {
  window.scrollTo(0, 0);
  fitScreen();
});
window.visualViewport?.addEventListener("scroll", fitScreen);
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

roomForHome.addEventListener("change", coverPage);
wide.addEventListener("change", coverPage);
startMap();
// A scanned code brings the access code along. The part after # never leaves the phone
// by itself, and it is taken out of the address at once.
const given = location.hash.startsWith("#code=") ? decodeURIComponent(location.hash.slice(6)) : "";
if (given || !location.hash) history.replaceState(null, "", "/");
followAddress();
/** Never loads the page again to try: without the PC, that would leave nothing. */
function begin() {
  api("GET", "/state", undefined, true).then(connect, (error) => {
    if (!(error instanceof Unreachable)) {
      if (!given) return;
      $("code").value = given;
      return $("login-form").requestSubmit();
    }
    $("app").hidden = false;
    goOffline();
    retryTimer = setTimeout(begin, offline ? 15000 : 5000);
  });
}
if (sessionStorage.getItem("offline")) goOffline(); // the slideshow leads back here
else if (savedCopy()) setTimeout(() => state || !$("login").hidden || goOffline(), 2500); // a PC that is off does not even refuse
begin();
