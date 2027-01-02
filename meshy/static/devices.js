"use strict";

// Room servers, sensors and repeaters, at the advanced level only. Loaded before app.js, which provides
// the helpers used here.

const ROLES = ["Guest: you can only read", "You can only read", "You can read and write", "You are an admin"];
/** What a reading is called, and its unit. */
const READINGS = {
  voltage: ["Voltage", "V"], current: ["Current", "A"], power: ["Power", "W"], energy: ["Energy", "kWh"], temperature: ["Temperature", "°C"],
  humidity: ["Humidity", "%"], barometer: ["Air pressure", "hPa"], illuminance: ["Light", "lx"], altitude: ["Altitude", "m"], distance: ["Distance", "m"],
  concentration: ["Concentration", "ppm"], percentage: ["Level", "%"], direction: ["Direction", "°"], frequency: ["Frequency", "Hz"], gps: ["Position", ""],
};

const deviceBy = (key) => state?.people.devices.find((d) => d.public_key === key);
const deviceOf = (c) => (c?.device ? deviceBy(c.public_key) : null);

function deviceWords(d) {
  if (d.doing) return d.doing === "login" ? "Logging in…" : d.kind === "sensor" ? "Asking for readings…" : JOBS[d.doing] ?? "Telling it…";
  if (d.problem) return d.problem;
  if (d.news) return d.news;
  if (!d.logged_in_at) return "Not logged in";
  return `${d.kind === "room" ? ROLES[d.role] : d.kind === "repeater" ? (d.role === ADMIN ? "You are its admin" : "You can look, but not change it") : "Logged in"} · ${ago(d.logged_in_at)}`;
}

/** "on", "off", or undefined as long as nobody asked it. */
const repeating = (d) => (d.kind === "repeater" ? (d.facts?.repeat ?? d.facts?.settings)?.repeat : undefined);

/** On its card, as small as the one on a folded part. One that does not repeat looks like any other (the owner's wish). */
const repeatPill = (d) => (repeating(d) ? [make("span", { className: `needs-you${repeating(d) === "on" ? " fine" : ""}`, textContent: repeating(d) === "on" ? "Repeating" : "Not repeating" })] : []);
const OFF_MAST = "M12 9v12M8 21h8M4 3l16 16";

/** Like the card of a radio: what it looks like, its name with all the room there is, how it is, and a
 *  gear with its settings. Below it how it does, for those that one looks after. Pressing it shows its page. */
function deviceCard(d) {
  const looksAfter = d.kind === "repeater" || (d.kind === "room" && d.role === ADMIN);
  const status = d.facts?.status;
  const quietNow = looksAfter && !d.doing && !d.problem && !d.news;
  const words = quietNow ? (status ? `Checked ${daysAgo(status.at).split(",")[0]}` : "Not checked yet") : d.latest.length ? d.latest.slice(0, 3).map(readingWords).join(" · ") : deviceWords(d);
  const check = make("button", { type: "button", className: "icon check-on", title: "Check on it", ariaLabel: `Check on ${d.name}`, disabled: Boolean(d.doing), data: { focus: `check ${d.public_key}` }, onclick: () => manage(d, "status").catch((error) => toast(error.message)) }, lineIcon(AGAIN));
  const show = () => showDevice(d.public_key);
  return make("li", { className: `device-card${isChosen(d.public_key) ? " chosen" : ""}`, onclick: (event) => event.target.closest("button") || show() },
    d.kind === "repeater" ? avatar(d.public_key, d.name) : make("span", { className: "avatar", title: DEVICE_FACES[d.kind][0] }, lineIcon(DEVICE_FACES[d.kind][1])),
    make("div", { className: "radio-words" },
      make("button", { type: "button", className: "link", textContent: d.name, ariaCurrent: String(isChosen(d.public_key)), data: { focus: `open ${d.public_key}` }, onclick: show }),
      make("small", {}, [words, d.hops === null ? "" : hopWords(d.hops).toLowerCase()].filter(Boolean).join(" · "), ...(looksAfter ? [check] : [])), ...repeatPill(d)),
    gearButton(d.name, () => {
      show(); // so that its page is below
      showDeviceSettings(d.public_key);
    }), ...(looksAfter ? glance(d) : []));
}

/** A house for a room, a pulse for a sensor, and a mast for a repeater. */
const DEVICE_FACES = { room: ["Room", "M4 11l8-7 8 7v9H4zM10 20v-6h4v6"], sensor: ["Sensor", "M3 13h4l3-8 4 14 3-6h4"], repeater: ["Repeater", "M12 9v12M8 21h8M8.5 10.5a4.5 4.5 0 0 1 0-6M15.5 4.5a4.5 4.5 0 0 1 0 6M5.5 13a8.5 8.5 0 0 1 0-11M18.5 2a8.5 8.5 0 0 1 0 11"] };
function deviceFace(kind) {
  const [title, path] = DEVICE_FACES[kind];
  return make("span", { className: "face device", title }, lineIcon(path));
}

function drawDevices() {
  if (!ADVANCED || !state) return;
  const { devices } = state.people;
  const panel = (kind, title, add, choose) => {
    const rows = devices.filter((d) => d.kind === kind);
    const off = rows.filter((d) => repeating(d) === "off").length;
    return equipmentFold(kind, title, rows.length, add, choose, off ? (rows.length > 1 ? `${off} not repeating` : "Not repeating") : "", rows.length ? make("ul", {}, ...rows.map(deviceCard)) : quiet("None yet."));
  };
  const focused = focusedIn($("device-panels"));
  $("device-panels").replaceChildren(
    panel("repeater", "Repeaters", "Add a repeater", chooseRepeater),
    panel("room", "Rooms", "Add a room", () => chooseDevice("room")),
    panel("sensor", "Sensors", "Add a sensor", () => chooseDevice("sensor")));
  refocus($("device-panels"), focused);
  for (const box of deviceBoxes()) {
    const d = deviceBy(box.dataset.key);
    // Logging in changes the whole page. Beside the cards, drawChosen sees to that.
    if (d && Boolean(d.logged_in_at) !== box.loggedIn) box.again();
    else if (d) box.draw(d);
    else if (!box.repeater && !box.leaving && $("sheet-body").contains(box)) $("sheet").close();
  }
  drawChosen();
}

/** What shows a device now: its page, and its settings on top of that. */
const deviceBoxes = () => [...($("sheet").open ? $("sheet-body").querySelectorAll("[data-key].device-now") : []), ...$("chosen-device").querySelectorAll("[data-key].device-now")];

// The equipment: a card chooses what the page beside it shows, and it is the same one next time (the owner's
// wish). On a phone there is no room beside it, so a device opens as a page of its own.

let chosenThing = localStorage.getItem("equipment chosen"); // "radio 2", or the key of a device

/** A radio or a device, or else the active radio. */
function theChosen() {
  const radio = state.radios.find((r) => `radio ${r.id}` === chosenThing);
  return radio ? { radio } : knownDevice(chosenThing) ? { device: chosenThing } : { radio: state.radios.find((r) => r.now) };
}
const isChosen = (what) => ADVANCED && roomForHome.matches && (theChosen().device ?? `radio ${theChosen().radio?.id}`) === what;

function chooseEquipment(what) {
  chosenThing = what;
  localStorage.setItem("equipment chosen", what);
  $("sheet").close();
  if (!equipmentOpen()) openPage("home");
  drawRadios();
  drawDevices();
  $("home").scrollTop = 0;
}

/** The page beside the cards: the figures of the active radio (app.js), or one device. */
function drawChosen() {
  const box = $("chosen-device");
  const { radio, device } = theChosen();
  const own = !roomForHome.matches || (!device && (!radio || radio.now));
  $("active-radio").hidden = !own || noRadio();
  box.hidden = own;
  if (own) return box.replaceChildren();
  const d = device && knownDevice(device);
  const is = device ? `${device} ${Boolean(d.logged_in_at)} ${photoOf(device) ?? ""}` : JSON.stringify(radio);
  if (box.dataset.is === is && box.children.length) return; // what is typed there stays, and drawDevices does the rest
  box.dataset.is = is;
  if (device) return box.replaceChildren(make("h3", { className: "chosen-name", textContent: d.name }), ...devicePage(d));
  box.replaceChildren(make("h3", { className: "chosen-name", textContent: radioName(radio) }), ...photoPart(radio.key, radioName(radio)),
    say("This radio is not active. Meshy keeps its messages, people and groups, and new messages wait on the radio itself."),
    quiet("Its figures and live traffic only show while it is active."), activateButton(radio),
    settingsToRead([], () => visitRadio(radio), "They are stored on the radio, so Meshy connects to it for a moment."));
}

// Repeaters

const ADMIN = 3;
const JOBS = { status: "Asking how it is…", neighbours: "Asking whom it hears…", settings: "Reading its settings…", announce: "Asking it to announce itself…", clock: "Setting its clock…", restart: "Telling it to restart…" };
/** Its battery, from the voltage of one lithium cell. A mains supply shows as full. */
const repeaterBattery = (status) => (status.bat ? `${(status.bat / 1000).toFixed(2)} V` : "No battery");

/** How it is, at a glance: in the panel, below its name. */
function glance(d) {
  const { status } = d.facts;
  if (!status) return [];
  // From 3.3 to 4.2 V, which is empty to full for one lithium cell. No percentage: it would
  // promise more than a voltage can tell.
  const full = Math.max(0.04, Math.min(1, (status.bat - 3300) / 900));
  const level = status.bat < 3500 ? "bad" : status.bat < 3700 ? "poor" : "good";
  const battery = make("i", { className: `battery ${level}` }, make("i"));
  battery.firstChild.style.width = `${full * 100}%`;
  const [count, word] = strength(status.last_snr);
  const sending = status.uptime ? (status.airtime / status.uptime) * 100 : 0;
  const part = (name, picture, words) => make("div", {}, make("span", { textContent: name }), make("b", {}, ...(picture ? [picture] : []), words));
  const last = d.kind === "room" ? part("Posts", null, postCount(status)) : part("Sending", null, `${sending.toFixed(1)}% of the time`);
  return [make("div", { className: "at-a-glance" },
    part("Battery", status.bat ? battery : null, repeaterBattery(status) + (status.bat && level === "bad" ? ", low" : "")),
    part("Last signal", bars(count), word),
    part("On for", null, duration(status.uptime)),
    last)];
}

/** Since it started: it keeps the latest 32, and older firmware does not say. */
const postCount = (status) => (status.posts === undefined ? "–" : status.posts.toLocaleString());

/** Every room or sensor that is known, and every way to another one. */
function chooseDevice(kind) {
  const room = kind === "room";
  const known = state.people.devices.filter((d) => d.kind === kind);
  const heard = state.people.found.filter((p) => p.type === (room ? 3 : 4));
  openSheet(room ? "Rooms" : "Sensors",
    quiet(room ? "A room is a radio that keeps the latest messages for everyone who logs in. So nobody misses what was said while their own radio was off." : "A sensor is a radio that measures something, and answers those who log in."),
    ...(known.length ? [make("h3", { textContent: "On your radio" }), make("div", {}, ...known.map((d) => choice(d.name, deviceWords(d), () => showDevice(d.public_key))))] : []),
    make("h3", { textContent: "Heard, not added yet" }),
    ...(heard.length ? [make("ul", {}, ...heard.map(foundRow))] : [quiet(`None now. A ${kind} appears here when your radio hears it announce itself, which can take some hours.`)]),
    make("div", {},
      choice("I have its link", "Its owner can send you one", () => {
        const link = field("The link", { required: true, placeholder: "meshcore://contact/add?…" });
        openSheet(`Add a ${kind} from its link`, sheetForm("Add it", [link.row], () => api("POST", "/contacts", { link: link.input.value }), (result) => (result.person ? added(result.person) : $("sheet").close())));
      }),
      ...(room ? [choice("Make a room of my own", "On a second radio, which then does only that", () => {
        $("sheet").close();
        showGuide("ownRoom", { from: () => chooseDevice("room") });
      })] : [])));
}

function chooseRepeater() {
  const mine = new Set(state.people.devices.map((d) => d.public_key));
  const all = state.people.manageable.filter((r) => !mine.has(r.public_key));
  const list = make("div");
  const find = field("Find it by name", { type: "search", autocomplete: "off" });
  const draw = () => {
    const words = find.input.value.trim().toLowerCase();
    const found = all.filter((r) => r.name.toLowerCase().includes(words));
    list.replaceChildren(...found.slice(0, 30).map((r) => choice(r.name || "No name", [r.last_advert ? `announced ${ago(r.last_advert)}` : "", r.hops === null ? "" : hopWords(r.hops).toLowerCase(), shortKey(r)].filter(Boolean).join(" · "), () => showDevice(r.public_key))), ...(found.length ? [] : [quiet("Not known yet. A repeater appears here once your radio has heard it announce itself.")]));
  };
  find.input.oninput = draw;
  draw();
  openSheet("Add a repeater", quiet("For a repeater that you look after. You need its admin password."), find.row, list, choice("Put up a repeater of my own", "On a second radio, which then does only that", () => {
    $("sheet").close();
    showGuide("ownRepeater", { from: chooseRepeater });
  }));
}

/** One job. The answer comes later, and draws the sheet again. */
const manage = (d, job, value = "") => api("POST", `/devices/${d.public_key}/manage`, { job, value });

/** At the top of its page: does it repeat, and the switch for it. Both ways with one press, because either can
 *  be taken back at once, and the panel says loudly what it does not do. */
function repeatPanel(d) {
  const now_ = repeating(d);
  const admin = d.role === ADMIN;
  const busy = d.doing === "repeat";
  const words = busy ? "Telling it. This can take a minute…" : now_ === "on" ? "It passes messages on for everyone around it." : now_ === "off" ? "It is on, but passes nothing on. People who rely on it can’t reach each other." : admin ? "Check on it, and it says whether it passes messages on." : "Only its admin can see whether it passes messages on.";
  const input = make("input", { type: "checkbox", role: "switch", checked: now_ === "on", disabled: Boolean(d.doing), ariaLabel: "Pass messages on", data: { focus: "repeating" } });
  input.onchange = () => {
    manage(d, "repeat", input.checked ? "on" : "off").catch((error) => {
      toast(error.message);
      input.checked = !input.checked;
    });
  };
  return make("label", { className: `repeat-panel ${busy ? "" : now_ ?? ""}` }, lineIcon(now_ === "off" ? OFF_MAST : MAST), make("span", {}, bold(now_ === "on" ? "Repeating" : now_ === "off" ? "Not repeating" : "Repeating?"), make("small", { role: "status", textContent: words })), ...(admin && now_ ? [input] : []));
}

/** Whom it hears, one card for each: what it said itself, and what the messages show that came to us through it. It only
 *  names those that announced themselves since it started, so the messages often know more. */
function hearsPart(d) {
  const { neighbours } = d.facts;
  const nameOf = (key) => [...state.people.repeaters.map((r) => [r.key, r]), ...state.people.contacts.map((p) => [p.public_key.slice(0, 8), p])].find(([start]) => start.startsWith(key) || key.startsWith(start))?.[1];
  const cards = (neighbours?.neighbours ?? []).map((n) => ({ key: n.pubkey, snr: n.snr, at: neighbours.at - n.secs_ago }));
  for (const { start, messages, at } of d.brought ?? []) {
    const same = cards.find((one) => one.key.startsWith(start) || start.startsWith(one.key));
    if (same) Object.assign(same, { messages, at: Math.max(at, same.at) });
    else cards.push({ key: start, messages, at });
  }
  cards.sort((a, b) => (b.messages ?? 0) - (a.messages ?? 0) || (b.snr ?? -99) - (a.snr ?? -99));
  const card = ({ key, snr, at, messages }) => {
    const who_ = nameOf(key);
    const far = who_ && who_.lat !== null && who_.lat !== undefined && typeof d.lat === "number" ? `${kilometres(distance(d, who_))} ${inFull[compass(bearing(d, who_))]} of it` : "";
    const [level, word] = snr === undefined ? [] : strength(snr);
    return make("li", { className: "heard-card" }, make("div", { className: "heard-way" }, lineIcon(MAST), make("i", { className: level ? `level-${level}` : "unknown" }), ...(level ? [bars(level)] : [])),
      bold(who_?.name || `Unknown, key ${key}`), make("small", { textContent: level ? `${word} signal, ${decibels(snr)}` : "Signal not known" }),
      ...(messages ? [make("small", {}, bold(countWords(messages, "message", "messages")), " came to you this way in a week")] : []),
      make("small", { textContent: [`Heard ${ago(at)}`, far].filter(Boolean).join(" · ") }));
  };
  const ask = other(d.doing === "neighbours" ? "Asking it…" : neighbours ? "Ask again" : "Ask it", () => manage(d, "neighbours").catch((error) => toast(error.message)));
  ask.disabled = Boolean(d.doing);
  return [make("h3", { textContent: "Whom does it hear?" }),
    cards.length ? make("ul", { className: "heard-cards" }, ...cards.slice(0, 12).map(card)) : quiet(neighbours ? "Nothing known yet. It only names repeaters that announced themselves since it started, which they do rarely. So this can take many hours, also if it hears them well." : "Other repeaters in its reach. The more it hears, the further your messages get."),
    ...(neighbours && cards.length ? [quiet(`It was asked ${ago(neighbours.at)}.`)] : []), ask];
}

/** What an admin can change, and what it says about itself. In the order in which one would ask: does it repeat, how is
 *  it, whom does it hear, and only then the rest. A room has no first and third part. */
function repeaterParts(d) {
  const { status, settings } = d.facts;
  const admin = d.role === ADMIN;
  const room = d.kind === "room";
  const talking = Boolean(d.doing);
  const act_ = (job) => () => manage(d, job).catch((error) => toast(error.message));
  const tile = (name, value, note = "") => make("div", { className: "tile" }, make("span", { textContent: name }), make("b", { textContent: value }), make("small", { textContent: note }));
  const parts = room ? [] : [make("div", { className: "repeat-row" }, avatar(d.public_key, d.name, "large"), repeatPanel(d))]; // side by side (the owner's wish)
  const check = make("button", { type: "button", className: status || room ? "secondary" : "primary", textContent: d.doing === "status" ? "Asking it…" : status ? "Check again" : "Check on it", disabled: talking, onclick: act_("status") });
  parts.push(make("h3", { textContent: "How is it?" }));
  if (status) {
    const share = (seconds) => (status.uptime ? `${((seconds / status.uptime) * 100).toFixed(1)}%` : "–");
    const [, word] = strength(status.last_snr);
    parts.push(make("div", { className: "readings" },
      tile("Battery", repeaterBattery(status), !status.bat ? "" : status.bat < 3500 ? "nearly empty" : status.bat < 3700 ? "getting low" : "fine"), tile("On for", duration(status.uptime), "since it last started"),
      tile("Last signal", word, decibels(status.last_snr)), room ? tile("Posts", postCount(status), "since it started") : tile("Sending", share(status.airtime), "of the time")),
    make("details", { className: "more-figures", open: moreFigures, ontoggle: (event) => (moreFigures = event.target.open) }, make("summary", { textContent: "More figures" }), make("div", { className: "readings" },
      tile("Received", status.nb_recv.toLocaleString(), "since it started"), tile("Sent", status.nb_sent.toLocaleString(), "since it started"), tile("Noise", `${status.noise_floor} dBm`.replace("-", "−"), "lower is better"))),
    quiet(`Checked ${ago(status.at)}`));
  }
  parts.push(check);
  if (!room) parts.push(...hearsPart(d));
  if (!admin) return parts;
  const job = (title, about, go) => {
    const button = choice(title, about, go);
    button.disabled = talking;
    return button;
  };
  parts.push(settingsSection(d), make("h3", { textContent: "Look after it" }), make("div", {},
    job("Announce it", "Tells radios and repeaters in reach that it is here", act_("announce")),
    job("Set its clock", "It can be wrong after a restart", act_("clock")),
    job("Restart it", "It is away for about a minute", () => changeRepeater(d, "restart", settings))));
  return parts;
}
let moreFigures = false; // while the page is drawn again

/** Every change is asked once more, with what it means for the people around. */
function changeRepeater(d, job, settings) {
  const back = () => (job === "restart" ? showDevice(d.public_key) : showDeviceSettings(d.public_key));
  const send = (value) => () => manage(d, job, value());
  const form = (label, rows, value) => sheetForm(label, rows, send(value), back);
  if (job === "name") {
    const name = field("Its name", { value: settings.name, required: true, maxLength: 23, autocomplete: "off" });
    return openSheet(`Name of ${d.name}`, quiet("Everyone nearby sees it once it announces itself."), form("Change the name", [name.row], () => name.input.value));
  }
  if (job === "position") {
    const where = placeChooser(typeof d.lat === "number" ? [d.lat, d.lon] : null, () => {}, { tap: true });
    where.lat.input.required = where.lon.input.required = true;
    return openSheet(`Place of ${d.name}`, form("Change the place", [quiet("Tap the place, or drag the map. Everyone who hears it can see this."), ...where.parts], () => `${where.lat.input.value},${where.lon.input.value}`));
  }
  if (job === "tx") {
    const power = field("Power, 1 to 22 dBm", { type: "number", min: 1, max: 22, step: 1, required: true, value: settings.tx });
    return openSheet(`Power of ${d.name}`, make("p", { className: "warning", textContent: "Too little, and it may no longer reach you to change it back. Too much may be against the law where you are." }), form("Change the power", [power.row], () => power.input.value));
  }
  if (job === "guest") {
    const word = field("The new password", { value: settings["guest.password"], required: true, maxLength: 15, pattern: "[!-~]+", title: "Letters, numbers and signs, without spaces or accents" });
    return openSheet(`Password of ${d.name}`, quiet("Whoever has it can read and write. Those who are in already stay in, so this does not send anyone away."), form("Change the password", [word.row], () => word.input.value));
  }
  if (job === "readonly") {
    const on = settings["allow.read.only"] === "on";
    return openSheet(on ? `Only with a password?` : `Let anyone read ${d.name}?`, make("p", { textContent: on ? "New people need the password, also to read. Those who read now stay in." : "Anyone nearby can then read it without a password, strangers too. Writing still needs one." }), form(on ? "Ask for the password" : "Let anyone read", [], () => (on ? "off" : "on")));
  }
  if (job === "repeat") {
    const on = settings.repeat !== "off";
    return openSheet(on ? `Stop ${d.name} repeating?` : `Let ${d.name} repeat again?`, make("p", { className: on ? "warning" : "", textContent: on ? "People who rely on it can no longer reach each other. It still answers you, if you are in its range." : "It passes messages on for everyone around it." }), form(on ? "Stop repeating" : "Start repeating", [], () => (on ? "off" : "on")));
  }
  openSheet(`Restart ${d.name}?`, make("p", { textContent: d.kind === "room" ? "It is away for about a minute, and may forget the posts it holds. Its clock may be wrong afterwards, so set it again." : "It passes nothing on for about a minute. Its clock may be wrong afterwards, so set it again." }), form("Restart it", [], () => ""));
}

const readingName = ({ type, channel }) => (type === "voltage" && channel === 1 ? "Battery" : READINGS[type]?.[0] ?? type[0].toUpperCase() + type.slice(1));
function readingValue({ type, value }) {
  if (value === null) return "–";
  if (typeof value !== "object") return `${value} ${READINGS[type]?.[1] ?? ""}`.trim();
  return Object.values(value).join(", ");
}
const readingWords = (r) => `${readingName(r)} ${readingValue(r)}`;

/** A repeater is only among the devices once somebody logged in to it. */
function knownDevice(key) {
  const fresh = state.people.manageable.find((r) => r.public_key === key);
  return deviceBy(key) ?? (fresh && { ...fresh, kind: "repeater", latest: [], facts: {}, role: null, logged_in_at: null });
}

/** Beside its card, or on a small screen as a page of its own. */
function showDevice(key) {
  const d = knownDevice(key);
  if (!d) return;
  if (ADVANCED && roomForHome.matches) return chooseEquipment(key);
  openSheet(d.name, ...devicePage(d));
}

function loginPart(d) {
  const { public_key: key, kind } = d;
  const [room, repeater] = [kind === "room", kind === "repeater"];
  const password = field("Password", { type: "password", maxLength: 15, placeholder: d.logged_in_at ? "Only if it changed" : "" });
  const login = sheetForm(d.logged_in_at ? "Log in again" : "Log in", [password.row], async () => {
    await api("POST", `/devices/${key}/login`, password.input.value || !d.logged_in_at ? { password: password.input.value } : {});
    password.input.value = "";
  }, () => {});
  if (d.logged_in_at) login.querySelector("button").className = "secondary";
  return [login, quiet(d.logged_in_at
    ? repeater ? "Its password is kept on this computer." : room ? "Logging in again brings the posts you missed." : "The last password is kept on this computer."
    : repeater ? "Use the admin password. MeshCore’s default is “password”, so change it with a cable if it still is. It is kept on this computer."
    : room ? "Ask its owner for the password. If it is yours, use its admin password: then you can manage it here, too. Some let you read with an empty one. It is kept on this computer."
    : "Ask its owner for the password. Some let you read with an empty one. It is kept on this computer.")];
}

/** How it is, and what it can do. What is stored on it is behind its gear (showDeviceSettings). */
function devicePage(d) {
  const { public_key: key, kind } = d;
  const now = make("div", { className: "device-now", data: { key }, loggedIn: Boolean(d.logged_in_at), repeater: kind === "repeater", draw: (one) => drawDeviceNow(now, one), again: () => $("sheet-body").contains(now) && showDevice(key) });
  const facts = make("dl");
  const home = me();
  for (const [name, value] of [
    ["Last announced", d.last_advert ? ago(d.last_advert) : "Never"],
    ["Route", d.hops === null ? "Not known yet" : hopWords(d.hops)],
    ...(home && d.lat !== null ? [["Distance", `${kilometres(distance(home, d))} ${compass(bearing(home, d))}`]] : []),
    ["Key", `${shortKey(d)}…${key.slice(-4)}`],
  ]) facts.append(make("dt", { textContent: name }), make("dd", { textContent: value }));
  drawDeviceNow(now, d);
  return [
    quiet(kind === "repeater"
      ? d.logged_in_at ? "A repeater passes on the messages of everyone around it." : "A repeater passes on the messages of everyone around it. With its admin password, you can look after this one from here."
      : kind === "room"
      ? "A room is a radio that keeps the latest messages for everyone who logs in, and sends you what you missed."
      : "A sensor is a radio that measures something. It answers when you ask, once you are logged in."),
    now,
    ...(d.logged_in_at ? [] : loginPart(d)),
    facts,
    make("div", {},
      ...(d.lat !== null ? [choice("Show on the map", "", () => showOnMap(key))] : [])),
    ...(d.role === ADMIN && kind !== "sensor" ? [] : [settingsSection(d)]), // for an admin they are above, and change with it
  ];
}

/** Behind the gear, as for a radio: what is stored on it, and what Meshy keeps about it. */
function showDeviceSettings(key) {
  const d = knownDevice(key);
  if (!d) return;
  const { kind } = d;
  const draw_ = (one) => box.replaceChildren(...storedOn(one));
  const box = make("div", { className: "device-now settings-of", data: { key }, loggedIn: Boolean(d.logged_in_at), repeater: kind === "repeater", draw: draw_, again: () => showDeviceSettings(key) });
  const leave = () => api("DELETE", `/devices/${key}/login`).then(() => $("sheet").close(), (error) => toast(error.message));
  draw_(d);
  openSheet(`Settings of ${d.name}`, box, make("h3", { textContent: d.logged_in_at ? "Its password here" : "Log in" }), ...loginPart(d),
    make("div", {},
      ...(kind === "repeater" && d.logged_in_at ? [choice("Stop managing it", "Meshy forgets the password. The repeater stays as it is, and its photo stays on this computer.", leave)] : []),
      ...(kind === "room" && d.logged_in_at ? [choice("Log out", "Meshy forgets the password. The room stays in your list.", leave)] : []),
      ...(kind === "repeater" ? [] : [removeDevice(d)])));
  // They are kept on it, so it has to be asked. Not again each time: that takes a minute, and goes over the air.
  if (kind !== "sensor" && d.role === ADMIN && !d.facts.settings && !d.doing && state.radio.status === "connected") manage(d, "settings").catch((error) => toast(error.message));
}

/** What is stored on it, as far as it was read: [which, what it is called, what it is now]. */
function deviceStored(d) {
  const settings = d.facts?.settings;
  if (d.role !== ADMIN || !settings) return [];
  return [
    ["name", "Name", settings.name],
    ["position", "Place", d.lat === null ? "Not set, or not shared" : `${d.lat.toFixed(4)}, ${d.lon.toFixed(4)}`],
    ["tx", "Transmit power", `${settings.tx} dBm${Number(settings.tx) >= 22 ? ", the most there is" : ""}`],
    ...(d.kind === "room" && settings["guest.password"] !== undefined ? [["guest", "Password for everyone", settings["guest.password"] || "None"], ["readonly", "Without a password", settings["allow.read.only"] === "on" ? "Anyone can read" : "Nobody can read"]] : []),
    ...(d.kind === "room" ? [["repeat", "Passes messages on", settings.repeat !== "off" ? "Yes" : "No"]] : []),
  ];
}
const settingsSection = (d) => {
  const rows = deviceStored(d);
  const note = rows.length ? "" : d.role === ADMIN && d.kind !== "sensor" ? "Its name, place and power are stored on it. They were not read yet." : d.logged_in_at ? "Its password is kept on this computer." : "You are not logged in.";
  return settingsToRead(rows, () => showDeviceSettings(d.public_key), note);
};

/** One row for each setting, as for a radio (radioChoices). */
function storedOn(d) {
  const settings = d.facts?.settings;
  if (d.kind === "sensor" || !d.logged_in_at) return [];
  if (d.role !== ADMIN) return [quiet(`Only its admin can change what is stored on this ${d.kind}.`)];
  const row = (title, about, job) => {
    const button = choice(title, about, () => changeRepeater(d, job, settings));
    button.disabled = Boolean(d.doing);
    return button;
  };
  const read = other(d.doing === "settings" ? "Reading them…" : settings ? "Read them again" : "Read its settings", () => manage(d, "settings").catch((error) => toast(error.message)));
  read.disabled = Boolean(d.doing);
  return [
    ...(d.problem && !d.doing ? [make("p", { className: "warning", role: "status", textContent: d.problem })] : d.doing ? [make("p", { className: "looking", role: "status", textContent: d.doing === "settings" ? "Reading them from it. This can take a minute…" : "Telling it. This can take a minute…" })] : d.news ? [make("p", { role: "status", textContent: d.news })] : []),
    ...(settings ? [make("div", {},
      ...deviceStored(d).map(([job, title, value]) => row(title, value, job))),
    quiet(`These are stored on the ${d.kind} itself. Read ${ago(settings.at)} · ${settings.version.split(" ")[0]} · ${settings.radio.replaceAll(",", ", ")}`)] : []),
    read];
}

async function drawDeviceNow(box, d) {
  const talking = Boolean(d.doing);
  const news = make("p", { className: d.problem && !talking ? "warning" : "", textContent: deviceWords(d) + (talking ? " This can take a minute." : "") });
  news.setAttribute("role", "status");
  const ask = make("button", { type: "button", className: "primary", textContent: "Get readings", disabled: talking });
  ask.onclick = () => api("POST", `/devices/${d.public_key}/readings`).catch((error) => toast(error.message));
  const open = make("button", { type: "button", className: "primary", textContent: "Open the room", onclick: () => {
    $("sheet").close();
    openChat(`dm-${d.public_key}`);
  } });
  const parts = [news];
  if (d.kind === "repeater") return box.replaceChildren(...parts, ...(d.logged_in_at ? repeaterParts(d) : []));
  if (d.logged_in_at) parts.push(d.kind === "room" ? open : ask);
  if (d.logged_in_at && d.kind === "sensor") parts.push(other("Share its weather by itself", () => showAutomatic(d)));
  if (d.kind === "room") return box.replaceChildren(...parts, ...(d.role === ADMIN ? [make("h3", { textContent: "Look after it" }), ...repeaterParts(d)] : []));
  box.replaceChildren(...parts, ...(box.readings ?? []));
  if (d.kind !== "sensor" || !d.latest.length || box.at === d.latest[0].at) return;
  const { readings } = await api("GET", `/devices/${d.public_key}`).catch(() => ({ readings: [] }));
  box.at = d.latest[0].at;
  box.readings = [quiet(`Measured ${ago(box.at)}`), make("div", { className: "readings" }, ...d.latest.map((r) => readingTile(r, readings)))];
  if (box.isConnected) box.replaceChildren(...parts, ...box.readings);
}

/** The latest value, and how it changed since Meshy first asked. */
function readingTile(latest, all) {
  const values = all.filter((r) => r.type === latest.type && r.channel === latest.channel && typeof r.value === "number").map((r) => r.value).slice(-60);
  const tile = make("div", { className: "tile" }, make("span", { textContent: readingName(latest) }), make("b", { textContent: readingValue(latest) }));
  if (values.length > 1) {
    const [low, high] = [Math.min(...values), Math.max(...values)];
    const y = (value) => (high === low ? 14 : 26 - ((value - low) / (high - low)) * 24);
    const points = values.map((value, i) => `${(i / (values.length - 1)) * 100},${y(value).toFixed(1)}`).join(" ");
    tile.append(draw("svg", { viewBox: "0 0 100 28", preserveAspectRatio: "none", class: "spark", role: "img", "aria-label": `From ${low} to ${high}` }, draw("polyline", { points, "vector-effect": "non-scaling-stroke" })));
    tile.append(make("small", { textContent: low === high ? `Steady over ${values.length} readings` : `${low} to ${high}, ${values.length} readings` }));
  }
  return tile;
}
