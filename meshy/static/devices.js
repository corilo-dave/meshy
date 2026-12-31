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

function deviceRow(d) {
  const looksAfter = d.kind === "repeater" || (d.kind === "room" && d.role === ADMIN);
  const open = () => (d.kind === "room" && d.logged_in_at ? openChat(`dm-${d.public_key}`) : showDevice(d.public_key));
  const status = d.facts?.status;
  const quietNow = looksAfter && !d.doing && !d.problem && !d.news;
  const main = quietNow ? (status ? `Checked ${ago(status.at)}` : "Not checked yet") : d.latest.length ? d.latest.slice(0, 3).map(readingWords).join(" · ") : deviceWords(d);
  if (looksAfter) return lookedAfter(d, main);
  const row = make("button", { className: "conversation with-face", onclick: open }, deviceFace(d.kind), make("span", { className: "name", textContent: d.name }), make("span", { className: "when" }, ...(d.hops === null ? [] : route(d.hops))), make("span", { className: "last", textContent: main }));
  return make("li", { className: "person" }, row, aboutButton(d.name, () => showDevice(d.public_key)));
}

/** A card like that of a radio: what it looks like, its name, how it is, and one button. */
function lookedAfter(d, words) {
  const check = make("button", { type: "button", className: "plain check-on", textContent: d.doing ? "Asking…" : "Check on it", disabled: Boolean(d.doing), data: { focus: `check ${d.public_key}` } });
  check.onclick = () => manage(d, "status").catch((error) => toast(error.message));
  return make("li", { className: "device-card" },
    d.kind === "repeater" ? avatar(d.public_key, d.name) : make("span", { className: "avatar", title: "Room" }, lineIcon(DEVICE_FACES.room[1])),
    make("div", { className: "radio-words" }, make("b", { textContent: d.name }), make("small", { textContent: [words, d.hops === null ? "" : hopWords(d.hops).toLowerCase()].filter(Boolean).join(" · ") }), check, ...(d.kind === "repeater" ? photoWanted(d.public_key, d.name) : [])),
    make("button", { type: "button", className: "secondary", textContent: "Manage", ariaLabel: `Manage ${d.name}`, onclick: () => showDevice(d.public_key) }),
    ...glance(d));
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
  const order = ["repeater", "room", "sensor"];
  const rows = [...devices].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  countFold("device", rows.length, true);
  const focused = focusedIn($("device-list"));
  $("device-list").replaceChildren(...rows.map(deviceRow));
  refocus($("device-list"), focused);
  const box = $("sheet").open && $("sheet-body").querySelector(".device-now");
  if (box) {
    const d = deviceBy(box.dataset.key);
    // Logging in changes the whole sheet.
    if (d && Boolean(d.logged_in_at) !== box.loggedIn) showDevice(d.public_key);
    else if (d) drawDeviceNow(box, d);
    else if (!box.repeater) $("sheet").close();
  }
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

const chooseKind = () => openSheet("Which kind?", make("div", {},
  choice("A repeater", "Passes on everyone’s messages. For one that you look after", chooseRepeater),
  choice("A room", "Keeps the latest messages for everyone who logs in", () => chooseDevice("room")),
  choice("A sensor", "Measures something, such as the temperature", () => chooseDevice("sensor"))));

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
  openSheet("Manage a repeater", quiet("For a repeater that you look after. You need its admin password."), find.row, list, choice("Put up a repeater of my own", "On a second radio, which then does only that", () => {
    $("sheet").close();
    showGuide("ownRepeater", { from: chooseRepeater });
  }));
}

/** One job. The answer comes later, and draws the sheet again. */
const manage = (d, job, value = "") => api("POST", `/devices/${d.public_key}/manage`, { job, value });

function repeaterParts(d) {
  const { status, neighbours, settings } = d.facts;
  const admin = d.role === ADMIN;
  const room = d.kind === "room";
  const talking = Boolean(d.doing);
  const button = (words, job, className = "secondary") => make("button", { type: "button", className, textContent: words, disabled: talking, onclick: () => manage(d, job).catch((error) => toast(error.message)) });
  const parts = [button("Check on it", "status", room ? "secondary" : "primary")];
  const tile = (name, value, note = "") => make("div", { className: "tile" }, make("span", { textContent: name }), make("b", { textContent: value }), make("small", { textContent: note }));
  if (status) {
    const share = (seconds) => (status.uptime ? `${((seconds / status.uptime) * 100).toFixed(1)}%` : "–");
    parts.push(quiet(`Checked ${ago(status.at)}`), make("div", { className: "readings" },
      tile("Battery", repeaterBattery(status)), tile("On for", duration(status.uptime)),
      tile("Noise", `${status.noise_floor} dBm`.replace("-", "−"), "lower is better"), tile("Last signal", decibels(status.last_snr)),
      tile("Received / sent", `${status.nb_recv.toLocaleString()} / ${status.nb_sent.toLocaleString()}`), room ? tile("Posts", postCount(status), "since it started") : tile("Time on air", share(status.airtime), "sending, since it started")));
  }
  if (!room) parts.push(button("Whom does it hear?", "neighbours"));
  if (neighbours) {
    const nameOf = (key) => [...state.people.repeaters.map((r) => [r.key, r.name]), ...state.people.contacts.map((p) => [p.public_key.slice(0, 8), p.name])].find(([start]) => start === key)?.[1] ?? `Unknown, key ${key}`;
    const rows = (neighbours.neighbours ?? []).map((n) => make("li", {}, make("b", { textContent: nameOf(n.pubkey) }), make("small", { textContent: `${strength(n.snr)[1]} ${decibels(n.snr)} · ${ago(neighbours.at - n.secs_ago)}` })));
    parts.push(quiet(`Asked ${ago(neighbours.at)}. Only what it hears directly${neighbours.neighbours_count > rows.length ? `, the latest ${rows.length} of ${neighbours.neighbours_count}` : ""}.`), rows.length ? make("ul", { className: "neighbours" }, ...rows) : quiet("It has heard no other repeater directly."));
  }
  if (!admin) return parts;
  parts.push(make("div", { className: "report-actions" }, button("Announce it", "announce"), button("Set its clock", "clock")));
  const list = make("div");
  const on = settings?.repeat !== "off";
  if (settings) {
    parts.push(make("h3", { textContent: "Settings" }), quiet(`Read ${ago(settings.at)}. ${settings.version}. Radio: ${settings.radio.replaceAll(",", ", ")}`));
    list.append(
      choice("Name", settings.name, () => changeRepeater(d, "name", settings)),
      choice("Place", d.lat === null ? "Not set, or not shared" : `${d.lat.toFixed(4)}, ${d.lon.toFixed(4)}`, () => changeRepeater(d, "position", settings)),
      choice("Transmit power", `${settings.tx} dBm`, () => changeRepeater(d, "tx", settings)),
      ...(room && settings["guest.password"] !== undefined ? [
        choice("Password for everyone", settings["guest.password"] || "None", () => changeRepeater(d, "guest", settings)),
        choice(settings["allow.read.only"] === "on" ? "Stop letting anyone read" : "Let anyone read", settings["allow.read.only"] === "on" ? "Whoever has no password can read now" : "Only those with the password read now", () => changeRepeater(d, "readonly", settings))] : []),
      choice(on ? "Stop repeating" : "Start repeating", on ? "It passes messages on now" : "It passes nothing on now", () => changeRepeater(d, "repeat", settings)),
    );
  }
  list.append(choice(settings ? "Read its settings again" : "Its settings", room ? "Name, passwords, place and power" : "Name, place, power and repeating", () => manage(d, "settings").catch((error) => toast(error.message))), choice("Restart it", "It is away for about a minute", () => changeRepeater(d, "restart", settings)));
  parts.push(list);
  return parts;
}

/** Every change is asked once more, with what it means for the people around. */
function changeRepeater(d, job, settings) {
  const back = () => showDevice(d.public_key);
  const send = (value) => () => manage(d, job, value());
  const form = (label, rows, value) => sheetForm(label, rows, send(value), back);
  if (job === "name") {
    const name = field("Its name", { value: settings.name, required: true, maxLength: 23, autocomplete: "off" });
    return openSheet(`Name of ${d.name}`, quiet("Everyone nearby sees it once it announces itself."), form("Change the name", [name.row], () => name.input.value));
  }
  if (job === "position") {
    const lat = field("Latitude", { type: "number", step: "any", min: -90, max: 90, required: true, value: d.lat ?? "" });
    const lon = field("Longitude", { type: "number", step: "any", min: -180, max: 180, required: true, value: d.lon ?? "" });
    const pick = (p) => {
      changeRepeater(deviceBy(d.public_key) ?? d, "position", settings);
      const [a, b] = $("sheet-body").querySelectorAll("input");
      [a.value, b.value] = [p.lat.toFixed(5), p.lon.toFixed(5)];
    };
    return openSheet(`Place of ${d.name}`, quiet("Everyone who hears it can see this place."), other("Choose on the map", () => pickOnMap(pick, () => changeRepeater(d, "position", settings))), form("Change the place", [lat.row, lon.row], () => `${lat.input.value},${lon.input.value}`));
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

function showDevice(key) {
  const fresh = state.people.manageable.find((r) => r.public_key === key);
  // A repeater is only among the devices once somebody logged in to it.
  const d = deviceBy(key) ?? (fresh && { ...fresh, kind: "repeater", latest: [], facts: {}, role: null, logged_in_at: null });
  if (!d) return;
  const room = d.kind === "room";
  const repeater = d.kind === "repeater";
  const password = field("Password", { type: "password", maxLength: 15, placeholder: d.logged_in_at ? "Only if it changed" : "" });
  const login = sheetForm(d.logged_in_at ? "Log in again" : "Log in", [password.row], async () => {
    await api("POST", `/devices/${key}/login`, password.input.value || !d.logged_in_at ? { password: password.input.value } : {});
    password.input.value = "";
  }, () => {});
  if (d.logged_in_at) login.querySelector("button").className = "secondary";
  const now = make("div", { className: "device-now", data: { key }, loggedIn: Boolean(d.logged_in_at), repeater });
  const facts = make("dl");
  const home = me();
  for (const [name, value] of [
    ["Last announced", d.last_advert ? ago(d.last_advert) : "Never"],
    ["Route", d.hops === null ? "Not known yet" : hopWords(d.hops)],
    ...(home && d.lat !== null ? [["Distance", `${kilometres(distance(home, d))} ${compass(bearing(home, d))}`]] : []),
    ["Key", `${shortKey(d)}…${key.slice(-4)}`],
  ]) facts.append(make("dt", { textContent: name }), make("dd", { textContent: value }));
  openSheet(
    d.name,
    quiet(repeater
      ? "A repeater passes on the messages of everyone around it. With its admin password, you can look after this one from here."
      : room
      ? "A room is a radio that keeps the latest messages for everyone who logs in, and sends you what you missed."
      : "A sensor is a radio that measures something. It answers when you ask, once you are logged in."),
    // First, because right after logging in one may be standing beside it.
    ...(repeater && d.logged_in_at ? photoPart(key, d.name) : []),
    now,
    login,
    quiet(d.logged_in_at
      ? repeater ? "Its password is kept on this computer." : room ? "Logging in again brings the posts you missed." : "The last password is kept on this computer."
      : repeater ? "Use the admin password. MeshCore’s default is “password”, so change it with a cable if it still is. It is kept on this computer."
      : room ? "Ask its owner for the password. If it is yours, use its admin password: then you can manage it here, too. Some let you read with an empty one. It is kept on this computer."
      : "Ask its owner for the password. Some let you read with an empty one. It is kept on this computer."),
    facts,
    make("div", {},
      ...(d.lat !== null ? [choice("Show on the map", "", () => showOnMap(key))] : []),
      ...(repeater && d.logged_in_at ? [choice("Stop managing it", "Meshy forgets the password. The repeater stays as it is, and its photo stays on this computer.", () => api("DELETE", `/devices/${key}/login`).then(() => $("sheet").close(), (error) => toast(error.message)))] : []),
      ...(room && d.logged_in_at ? [choice("Log out", "Meshy forgets the password. The room stays in your list.", () => api("DELETE", `/devices/${key}/login`).then(() => $("sheet").close(), (error) => toast(error.message)))] : []),
      ...(repeater ? [] : [choice(room ? "Remove this room" : "Remove from contacts", "Your radio forgets it. Its messages stay here.", () => showRemove({ title: d.name, public_key: key }))])),
  );
  drawDeviceNow(now, d);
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
