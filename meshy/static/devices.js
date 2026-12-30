"use strict";

// Room servers and sensors, at the advanced level only. Loaded before app.js, which provides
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
  if (d.doing) return d.doing === "login" ? "Logging in…" : "Asking for readings…";
  if (d.problem) return d.problem;
  if (!d.logged_in_at) return "Not logged in";
  return `${d.kind === "room" ? ROLES[d.role] : "Logged in"} · ${ago(d.logged_in_at)}`;
}

function deviceRow(d) {
  const open = () => (d.kind === "room" && d.logged_in_at ? openChat(`dm-${d.public_key}`) : showDevice(d.public_key));
  const main = d.latest.length ? d.latest.slice(0, 3).map(readingWords).join(" · ") : deviceWords(d);
  const row = make("button", { className: "conversation with-face", onclick: open }, deviceFace(d.kind), make("span", { className: "name", textContent: d.name }), make("span", { className: "when" }, ...(d.hops === null ? [] : route(d.hops))), make("span", { className: "last", textContent: main }));
  const about = make("button", { type: "button", className: "icon", ariaLabel: `About ${d.name}`, onclick: () => showDevice(d.public_key) });
  about.append(draw("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, draw("path", { d: "M12 11v6M12 7.5h.01M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z" })));
  return make("li", { className: "person" }, row, about);
}

/** A house for a room, and a pulse for a sensor. */
function deviceFace(kind) {
  const path = kind === "room" ? "M4 11l8-7 8 7v9H4zM10 20v-6h4v6" : "M3 13h4l3-8 4 14 3-6h4";
  return make("span", { className: "face device", title: kind === "room" ? "Room" : "Sensor" }, draw("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, draw("path", { d: path })));
}

function drawDevices() {
  if (!ADVANCED || !state) return;
  const { devices } = state.people;
  for (const kind of ["room", "sensor"]) {
    const rows = devices.filter((d) => d.kind === kind);
    $(`${kind}-title`).hidden = !rows.length;
    $(`${kind}-list`).replaceChildren(...rows.map(deviceRow));
  }
  const box = $("sheet").open && $("sheet-body").querySelector(".device-now");
  if (box) {
    const d = deviceBy(box.dataset.key);
    // Logging in changes the whole sheet.
    if (d && d.logged_in_at && !box.loggedIn) showDevice(d.public_key);
    else if (d) drawDeviceNow(box, d);
    else $("sheet").close();
  }
}

const readingName = ({ type, channel }) => (type === "voltage" && channel === 1 ? "Battery" : READINGS[type]?.[0] ?? type[0].toUpperCase() + type.slice(1));
function readingValue({ type, value }) {
  if (value === null) return "–";
  if (typeof value !== "object") return `${value} ${READINGS[type]?.[1] ?? ""}`.trim();
  return Object.values(value).join(", ");
}
const readingWords = (r) => `${readingName(r)} ${readingValue(r)}`;

function showDevice(key) {
  const d = deviceBy(key);
  if (!d) return;
  const room = d.kind === "room";
  const password = field("Password", { type: "password", maxLength: 15, placeholder: d.logged_in_at ? "Only if it changed" : "" });
  const login = sheetForm(d.logged_in_at ? "Log in again" : "Log in", [password.row], async () => {
    await api("POST", `/devices/${key}/login`, password.input.value || !d.logged_in_at ? { password: password.input.value } : {});
    password.input.value = "";
  }, () => {});
  if (d.logged_in_at) login.querySelector("button").className = "secondary";
  const now = make("div", { className: "device-now", data: { key }, loggedIn: Boolean(d.logged_in_at) });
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
    quiet(room
      ? "A room is a radio that keeps the latest messages for everyone who logs in, and sends you what you missed."
      : "A sensor is a radio that measures something. It answers when you ask, once you are logged in."),
    now,
    login,
    quiet(d.logged_in_at
      ? room ? "Logging in again brings the posts you missed." : "The last password is kept on this computer."
      : "Ask its owner for the password. Some let you read with an empty one. It is kept on this computer."),
    facts,
    make("div", {},
      ...(d.lat !== null ? [choice("Show on the map", "", () => showOnMap(key))] : []),
      choice("Remove from contacts", "Your radio forgets it. Its messages stay here.", () => showRemove({ title: d.name, public_key: key }))),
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
  if (d.logged_in_at) parts.push(d.kind === "room" ? open : ask);
  if (d.logged_in_at && d.kind === "sensor") parts.push(other("Share its weather by itself", () => showAutomatic(d)));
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
