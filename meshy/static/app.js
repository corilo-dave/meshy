"use strict";

const STATUS = { queued: "Waiting", sending: "Sending", sent: "Sent", delivered: "Delivered", failed: "Not confirmed" };
const RADIO = { connected: "Connected", connecting: "Connecting", disconnected: "Radio offline" };

let state = null;
let current = null; // the open conversation's id
let socket = null;
let retryTimer = 0;
let retryDelay = 1000;

function setReachable(yes) {
  $("banner").hidden = yes;
  $("banner").textContent = yes ? "" : "Can’t reach the PC. Check your Wi-Fi.";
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
  // On a busy mesh these come in bursts.
  contacts() {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => reload().catch(() => {}), 400);
  },
};

let reloads = 0;
let reloadTimer = 0;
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
  refreshCircles(0);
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

/** Nobody has said which radio is theirs. Never true while one is connected. */
const noRadio = () => state.radio.chosen === false && state.radio.status !== "connected";

function setRadio(radio) {
  state.radio = radio;
  drawSettings();
  refreshGuide();
  clockGap = radio.now - Date.now() / 1000;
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
  if (last.direction === "out") return `${writer && writer !== signer() ? writer : "You"}: ${words}`;
  const beside = writer ? ` (${writer})` : "";
  return last.sender_name ? `${who(last.sender_name)}${beside}: ${plainMentions(words)}` : writer ? `${writer}: ${plainMentions(words)}` : plainMentions(words);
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
      make("span", { className: "name" }, ...withRadio(c.title, c.kind === "dm" ? c.radio_name : null)),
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
  drawInvites();
  countFold("left", left.length);
  drawResults();
  drawPlain();
  if (focused) document.querySelector(`[data-id="${CSS.escape(focused)}"]`)?.focus();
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
    mapPicker = null;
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
  if (!ADVANCED && id === "home") id = null; // the simple level has one screen
  uncover();
  if (ADVANCED && id === "circle") id = "home"; // it is there
  const homing = id === "home";
  const circling = id === "circle";
  const guiding = id === "guide";
  const setting = id === "settings";
  const peopling = ADVANCED && id === "people";
  reading = ADVANCED && id?.startsWith("bulletin-") ? { id: Number(id.slice(9)) } : null;
  if (homing || circling || peopling || setting || guiding || id?.startsWith("bulletin-")) id = null;
  for (const [name, open] of [["setting", setting], ["homing", homing], ["circling", circling], ["peopling", peopling], ["reading", Boolean(reading)], ["chatting", Boolean(id)]]) $("app").classList.toggle(name, open);
  showGuidePane(guiding);
  if (peopling) showList("people");
  drawPanels();
  drawSettings();
  if (homing || circling || peopling) {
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
  const primer = $("primer").content.cloneNode(true);
  primer.querySelector(".watch").onclick = (event) => {
    event.preventDefault();
    watchSlides(guide?.walk ? "radio" : "primer");
  };
  return [primer, make("h3", { textContent: "Bulletins, which are Meshy’s own" }), $("about-bulletins").content.cloneNode(true)];
}
/** In the guide it is one more step, so the arrow leads back to where one was. */
const showPrimer = () => (guide ? guideTo("primer") : openSheet("How MeshCore works", ...primerParts()));

function backToList() {
  history.replaceState(null, "", "/");
  followAddress();
}

function goHome() {
  $("sheet").close();
  if (ADVANCED && roomForHome.matches) return openPage("home");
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

function showList(name) {
  clearFind();
  for (const list of ["chats", "people", "bulletins"]) {
    $(list).hidden = list !== name;
    $(`show-${list}`).ariaPressed = String(list === name);
  }
}
$("leave-home").onclick = leaveHome;
$("open-settings").onclick = () => openPage("settings");
$("open-plan").onclick = () => showGuide("plan");
$("announce").onclick = announceRadio;
$("check-everything").onclick = () => showGuide("checkup");
$("change-topic").append(`Topic: ${TOPICS[topic()]}`, make("small", { textContent: "Decides which pins are offered" }));
$("change-topic").onclick = showTopic;
startTell();
$("open-guide").onclick = () => showGuide();
$("close-guide").onclick = closeGuide;
$("guide-back").onclick = guideBack;
$("close-settings").onclick = () => (ADVANCED ? openPage("home") : goHome()); // where its button is
placeButtons();
$("more-primer").onclick = showPrimer;
$("add-device").onclick = chooseKind;
$("send-picked").onclick = sendPicked;
$("radio-bar").onclick = showRadios;
$("leave-simulation").onclick = () => lookAround(false).catch((error) => toast(error.message));
$("clear-spotlight").onclick = () => highlight(null);
$("clear-picked").onclick = () => {
  clearPicked();
  drawPicked();
};
$("report-something").onclick = () => addBulletin();
$("alarm-stop").onclick = stopAlarm;
$("alarm").oncancel = (event) => {
  event.preventDefault(); // Escape stops it like the button
  stopAlarm();
};
$("report-something").setAttribute("aria-haspopup", "true");
$("bulletins-help").onclick = showAboutBulletins;
// People has a page of its own. The other lists go with whatever is open, or with the radio.
$("show-people").onclick = showPeople;
$("show-radio").onclick = () => openPage("home"); // only on a phone: elsewhere that page is where one starts
for (const name of ["chats", "bulletins"]) {
  $(`show-${name}`).onclick = () => {
    if ($("app").classList.contains("peopling")) goHome();
    showList(name);
  };
}
$("leave-bulletin").onclick = () => $("back").onclick();
for (const name of PANELS) {
  $(`open-${name}`).onclick = () => (isOpen(name) ? closePanel(name) : showPanel(name));
  $(`close-${name}`).onclick = () => closePanel(name);
}
$("chat-map").onclick = () => showPanel("map");
$("map-grow").onclick = () => growMap(!$("app").classList.contains("map-wide"));

// The parts of the People list open and close. Each device remembers which are open.
for (const fold of document.querySelectorAll(".fold")) {
  const equipment = Boolean(fold.closest("#home")); // all of it is worth seeing at once
  const key = equipment ? `equipment ${fold.id}` : fold.id;
  fold.open = (localStorage.getItem(key) ?? (equipment || fold.id === "people-fold" ? "open" : "closed")) === "open";
  fold.ontoggle = () => localStorage.setItem(key, fold.open ? "open" : "closed");
}

// My equipment: the page that the advanced level opens with

/** Its figures and charts change with every transmission, so they are only drawn while in sight. */
const equipmentOpen = () => $("app").classList.contains("homing");

function duration(seconds) {
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ${Math.floor((seconds % 3600) / 60)} min`;
  return `${Math.floor(seconds / 86400)} d ${Math.floor((seconds % 86400) / 3600)} h`;
}

function drawFacts() {
  if (!equipmentOpen()) return;
  const { radio, simulated } = state;
  drawRadios();
  $("active-radio").hidden = noRadio();
  $("announce").hidden = radio.status !== "connected";
  $("active-radio").dataset.colour = state.radios.length > 1 ? state.radios.find((r) => r.now).colour : "";
  $("active-title").textContent = `${state.radios.length > 1 ? "The active radio" : "How it is doing"}: ${radio.name || RADIO[radio.status]}`;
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
    ["Frequency", radio.frequency ? `${radio.frequency} MHz` : "–", radio.frequency ? `${radio.bandwidth} kHz, SF${radio.spreading}` : ""],
    ["Transmit power", radio.power ? `${radio.power} dBm` : "–", radio.max_power ? `of at most ${radio.max_power}` : ""],
  ];
  const drawn = tiles.map(([label, value, note]) => make("div", { className: "tile" }, make("span", { textContent: label }), make("b", { textContent: value }), make("small", { textContent: note })));
  $("tiles").replaceChildren(...drawn.slice(0, 5));
  $("more-tiles").replaceChildren(...drawn.slice(5));
  $("facts").textContent = [
    RADIO[radio.status] + (radio.detail ? `. ${radio.detail}` : ""),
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
  if (mapOpen() && !mapPicker && (chosen || selected)) clearMap();
  else if (!wide.matches && cover) closePanel(cover);
});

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

roomForHome.addEventListener("change", coverPage);
wide.addEventListener("change", coverPage);
startMap();
// A scanned code brings the access code along. The part after # never leaves the phone
// by itself, and it is taken out of the address at once.
const given = location.hash.startsWith("#code=") ? decodeURIComponent(location.hash.slice(6)) : "";
// On a phone, the lists come first.
if (given || !location.hash) history.replaceState(null, "", ADVANCED && roomForHome.matches ? "#home" : "/");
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
