"use strict";

// Services: reports that Meshy draws, such as the weather. The shape of the message is in
// bulletins.py. Cards are shown at both levels; the map and sharing are for the advanced one.
// Loaded before app.js, which provides the helpers used here.

let services = [];
let servicesTimer = 0;
let mapPicker = null; // called with the place that is tapped on the map

const SKIES = ["clear", "partly cloudy", "cloudy", "fog", "drizzle", "rain", "heavy rain", "snow", "storm", "smoke"];
const WINDS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const CLOUD = "M7 15.5a3.8 3.8 0 0 1 .3-7.5 5 5 0 0 1 9.5 1.2 3.2 3.2 0 0 1 .4 6.3z";
const SKY_PATHS = {
  clear: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4",
  "partly cloudy": "M9 4.5a4 4 0 0 0-3.8 5.3M9 1.5v1M3.2 4l.7.7M14.5 4l-.7.7M1.5 9.5h1M8.5 19.5a3.5 3.5 0 0 1 .3-7 4.7 4.7 0 0 1 9 1.2 3 3 0 0 1 .3 5.8z",
  cloudy: CLOUD,
  fog: "M5 7h14M3 11h13M7 15h14M4 19h12",
  drizzle: `${CLOUD}M9 18.5v.01M12 20.5v.01M15 18.5v.01`,
  rain: `${CLOUD}M9 18l-1 3M13 18l-1 3M17 18l-1 3`,
  "heavy rain": `${CLOUD}M8 17.5l-2 5M12 17.5l-2 5M16 17.5l-2 5M20 17.5l-2 5`,
  snow: `${CLOUD}M8.5 19v3M7 20.5h3M15.5 19v3M14 20.5h3`,
  storm: `${CLOUD}M13 16.5l-3 3.5h3.5l-2 3`,
  smoke: "M4 19c3-3-1-5 2-8s-1-4 1-7M11 19c3-3-1-5 2-8s-1-4 1-7M18 19c3-3-1-5 2-8s-1-4 1-7",
};
const THERMOMETER = "M12 3a2 2 0 0 0-2 2v8.5a4 4 0 1 0 4 0V5a2 2 0 0 0-2-2zM12 9v7";

const skyIcon = (sky) => draw("svg", { viewBox: "0 0 24 24", class: "sky", "aria-hidden": "true" }, draw("path", { d: SKY_PATHS[sky] ?? THERMOMETER }));
const degrees = (value) => `${String(value).replace("-", "−")}°C`;
const capital = (words) => words[0].toUpperCase() + words.slice(1);

function weatherFacts(v) {
  return [
    v.wind === undefined ? "" : v.wind === 0 ? "No wind" : `Wind ${v.wind_from ? `from ${v.wind_from}, ` : ""}${v.wind} km/h`,
    v.gusts === undefined ? "" : `gusts ${v.gusts}`,
    v.humidity === undefined ? "" : `humidity ${v.humidity}%`,
  ].filter(Boolean).join(" · ");
}

/** One line, such as "Weather in Hope: 8°C, rain". */
function reportWords({ place, values }) {
  const main = [values.temperature === undefined ? "" : degrees(values.temperature), values.sky].filter(Boolean).join(", ");
  return `Weather in ${place}: ${main || weatherFacts(values)}`;
}

function windArrow(from) {
  // It points where the wind is going.
  return draw("svg", { viewBox: "0 0 24 24", class: "wind", "aria-hidden": "true" }, draw("path", { d: "M12 20V4M6 10l6-6 6 6", transform: `rotate(${WINDS.indexOf(from) * 45 + 180} 12 12)` }));
}

/** `at` is when it was written, in Unix seconds. */
function reportCard(report, at, ...more) {
  const { place, values, valid, every } = report;
  const until = at + valid * 3600;
  const ended = now() > until;
  const facts = weatherFacts(values);
  const card = make(
    "div",
    { className: `bubble report${ended ? " ended" : ""}` },
    make("div", { className: "report-main" },
      skyIcon(values.sky),
      make("div", {}, make("small", { textContent: `Weather · ${place}` }), make("b", { textContent: values.temperature === undefined ? capital(values.sky ?? "Report") : degrees(values.temperature) }), ...(values.temperature !== undefined && values.sky ? [make("span", { textContent: capital(values.sky) })] : []))),
  );
  if (facts) card.append(make("p", { className: "report-wind" }, ...(values.wind_from && values.wind ? [windArrow(values.wind_from)] : []), facts));
  if (values.note) card.append(make("p", { className: "report-note", textContent: capital(values.note) }));
  card.append(make("small", { textContent: ended ? `This was until ${when(until)}` : `Until ${when(until)}${every ? ` · next about ${when(at + every * 3600)}` : ""}` }), ...more);
  if (ADVANCED && report.position && !ended) card.append(make("button", { type: "button", className: "plain", textContent: "Show on the map", onclick: () => showReportOnMap(report) }));
  return card;
}

const when = (seconds) => (dayName(seconds) === "Today" ? clock(seconds) : `${dayName(seconds)} at ${clock(seconds)}`);

function refreshServices(wait = 300) {
  clearTimeout(servicesTimer);
  servicesTimer = setTimeout(async () => {
    const fresh = await api("GET", "/services").catch(() => null);
    if (!fresh) return;
    services = fresh.services;
    drawHome();
    redraw();
  }, wait);
}

// The advanced level: a list on the home page

function servicesBlock() {
  const rows = services.map((s) => {
    const words = s.mine ? "Yours" : `From ${s.from || "an unknown sender"}`;
    const chat = state.conversations.find((c) => c.id === s.conversation_id);
    const state_ = s.late ? "The next one is late" : s.ended ? "Ended" : "";
    const row = make("li", { className: s.ended ? "ended" : "" }, reportCard(s, s.at,
      ...(s.history.filter((point) => point.value !== null && point.value !== undefined).length > 1 ? [historyLine(s)] : []),
      make("small", {}, `${words}, ${ago(s.at)}${chat ? ` · ${chat.title}` : ""}`, ...(state_ ? [" · ", make("b", { className: s.late ? "late" : "", textContent: state_ })] : []))));
    if (s.mine) row.append(make("button", { type: "button", className: s.late || s.ended ? "primary" : "secondary", textContent: "Share an update", data: { focus: `update ${s.id}` }, onclick: () => showShare(fromService(s)) }));
    return row;
  });
  const box = block(
    "Services",
    ...(rows.length ? [make("ul", { className: "services" }, ...rows)] : [quiet("Reports that others share, such as the weather, are shown here and on the map.")]),
    make("button", { type: "button", className: "secondary", textContent: "Share the weather", data: { focus: "share" }, onclick: () => showShare() }),
  );
  box.classList.add("all-services");
  return box;
}

function historyLine({ history }) {
  const values = history.map((point) => point.value).filter((value) => typeof value === "number");
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const y = (value) => (high === low ? 14 : 26 - ((value - low) / (high - low)) * 24);
  const points = values.map((value, i) => `${(i / (values.length - 1)) * 100},${y(value).toFixed(1)}`).join(" ");
  return make("div", { className: "history-line" },
    draw("svg", { viewBox: "0 0 100 28", preserveAspectRatio: "none", class: "spark", role: "img", "aria-label": `Temperature from ${low} to ${high} degrees` }, draw("polyline", { points, "vector-effect": "non-scaling-stroke" })),
    make("small", { textContent: `${degrees(values[0])} to ${degrees(values.at(-1))}, ${values.length} reports` }));
}

// Sharing one

const fromService = (s) => ({ update: true, place: s.place, ...s.values, valid: s.valid, every: s.every ?? "", position: s.position, conversation_id: s.conversation_id });

function showShare(before = {}) {
  const select = (label, options, value) => {
    const input = make("select", {}, ...options.map(([v, words]) => make("option", { value: v, textContent: words })));
    input.value = value ?? options[0][0];
    return { input, row: make("label", {}, label, input) };
  };
  const number = (label, value, props) => field(label, { type: "number", inputMode: "decimal", value: value ?? "", ...props });
  const hours = [[1, "1 hour"], [3, "3 hours"], [6, "6 hours"], [12, "12 hours"], [24, "1 day"], [48, "2 days"]];
  const chats = state.conversations.filter((c) => c.can_send && (c.kind === "channel" || c.device === "room"));
  if (!chats.length) return openSheet("Share the weather", quiet("Join a channel or make a group first, so that there is somewhere to share it."));
  const place = field("Place", { value: before.place ?? "", required: true, maxLength: 30, autocapitalize: "words" });
  const temperature = number("Temperature, °C", before.temperature, { min: -60, max: 60, step: 0.5 });
  const sky = select("Sky", [["", "Not said"], ...SKIES.map((s) => [s, capital(s)])], before.sky);
  const wind = number("Wind, km/h", before.wind, { min: 0, max: 400 });
  const from = select("From", [["", "Not said"], ...WINDS.map((w) => [w, w])], before.wind_from);
  const note = field("Anything else", { value: before.note ?? "", placeholder: "River rising", maxLength: 80, autocapitalize: "sentences" });
  const valid = select("It holds for", hours, before.valid ?? 6);
  const every = select("You will share again", [["", "Not planned"], ...hours.map(([n, words]) => [n, `Every ${words.replace(/^1 /, "")}`])], before.every);
  const chat = select("Share it in", chats.map((c) => [c.id, `${c.title}${c.channel_kind === "private" || c.device ? "" : ", which anyone can read"}`]), before.conversation_id && chats.some((c) => c.id === before.conversation_id) ? before.conversation_id : undefined);
  let position = before.position ?? null;
  const clientId = uuid();
  const values = () => ({
    kind: "weather",
    place: place.input.value,
    values: {
      temperature: temperature.input.value === "" ? null : Number(temperature.input.value),
      sky: sky.input.value || null,
      wind: wind.input.value === "" ? null : Number(wind.input.value),
      wind_from: from.input.value || null,
      gusts: before.gusts ?? null,
      humidity: before.humidity ?? null,
      note: note.input.value,
    },
    valid: Number(valid.input.value),
    every: Number(every.input.value) || null,
    position,
  });
  const draft = () => {
    const v = values();
    return { ...v.values, update: before.update, temperature: v.values.temperature ?? undefined, wind: v.values.wind ?? undefined, place: v.place, valid: v.valid, every: v.every ?? "", position, conversation_id: chat.input.value };
  };
  const spot = make("div", { className: "spot" });
  const drawSpot = () => {
    const home = me();
    const set = (value) => () => {
      position = value;
      drawSpot();
      preview();
    };
    spot.replaceChildren(
      make("span", { textContent: position ? `On the map at ${position.map((n) => n.toFixed(3)).join(", ")}` : "Not on the map" }),
      ...(home && !position ? [other("Where my radio is", set([home.lat, home.lon]))] : []),
      other(position ? "Move it" : "Choose on the map", () => pickOnMap((p) => showShare({ ...draft(), position: [p.lat, p.lon] }), () => showShare(draft()))),
      ...(position ? [other("Take it off", set(null))] : []),
    );
  };
  const text = make("p", { className: "key" });
  const room = make("p", { className: "quiet" });
  let turn = 0;
  const preview = async () => {
    const mine = ++turn;
    const shown = await api("POST", "/services", values()).catch(() => null);
    if (mine !== turn || !shown) return;
    const left = (state.conversations.find((c) => c.id === chat.input.value)?.limit ?? 150) - shown.bytes;
    text.textContent = shown.ok ? shown.text : "Give a place, and at least the temperature, the sky or the wind.";
    room.textContent = left < 0 ? `${-left} characters too long. Shorten the last box.` : "Everyone can read this. Meshy draws it.";
  };
  const form = sheetForm(
    "Share it",
    [
      place.row,
      make("div", { className: "two" }, temperature.row, sky.row),
      make("div", { className: "two" }, wind.row, from.row),
      note.row,
      spot,
      make("div", { className: "two" }, valid.row, every.row),
      chat.row,
      make("div", {}, quiet("What is sent:"), text, room),
    ],
    () => api("POST", "/services", { ...values(), conversation_id: chat.input.value, client_id: clientId }),
    () => {
      $("sheet").close();
      refreshServices(0);
      toast("Shared.");
    },
  );
  form.oninput = preview;
  drawSpot();
  preview();
  openSheet(before.update ? "Share an update" : "Share the weather", form);
}

// On the map

const onMap = () => services.filter((s) => s.position && !s.ended).map((s) => ({ ...s, lat: s.position[0], lon: s.position[1] }));

function pickOnMap(done, cancel) {
  $("sheet").close();
  if (!mapOpen()) $("show-map").onclick();
  mapPicker = (p) => {
    mapPicker = null;
    choosePlace(null);
    done(p);
  };
  $("map-card").hidden = false;
  $("map-card").replaceChildren(make("b", { textContent: "Tap the place" }), make("p", { textContent: "Drag and zoom first if you need to." }), other("Cancel", () => {
    mapPicker = null;
    choosePlace(null);
    cancel();
  }));
}

function showReportOnMap({ position: [lat, lon] }) {
  if ($("sheet").open) $("sheet").close();
  if (!mapOpen()) $("show-map").onclick();
  if (!view) fitMap();
  view = { x: worldX(lon), y: worldY(lat), size: Math.max(view.size, 400000) };
  limitView();
  redraw();
  const service = onMap().find((s) => s.lat === lat && s.lon === lon);
  if (service) showMapReport(service);
}

function showMapReport(s) {
  choosePlace(null);
  $("map-card").hidden = false;
  const card = reportCard({ ...s, position: null }, s.at);
  $("map-card").replaceChildren(card, make("p", { textContent: `${s.mine ? "Yours" : `From ${s.from}`}, ${ago(s.at)}` }));
}

/** A small sign with the sky and the temperature. */
function drawReports(c, font, taken) {
  for (const s of onMap()) {
    const [x, y] = toScreen(s);
    if (x < -60 || y < -40 || x > c.canvas.clientWidth + 60 || y > c.canvas.clientHeight + 40) continue;
    const words = s.values.temperature === undefined ? "" : degrees(s.values.temperature).replace("C", "");
    c.font = `bold 15px ${font}`;
    const width = 30 + (words ? c.measureText(words).width + 8 : 0);
    const [left, top] = [x - width / 2, y - 42];
    c.beginPath();
    c.roundRect(left, top, width, 30, ADVANCED ? 3 : 10);
    c.moveTo(x - 6, top + 30);
    c.lineTo(x, y - 4);
    c.lineTo(x + 6, top + 30);
    c.fillStyle = COLOR.halo;
    c.fill();
    c.strokeStyle = s.late ? COLOR.quiet : COLOR.ink;
    c.lineWidth = 1.5;
    c.setLineDash(s.late ? [4, 3] : []);
    c.stroke();
    c.setLineDash([]);
    c.save();
    c.translate(left + 5, top + 5);
    c.scale(20 / 24, 20 / 24);
    c.lineWidth = 2;
    c.lineCap = c.lineJoin = "round";
    c.stroke(new Path2D(SKY_PATHS[s.values.sky] ?? THERMOMETER));
    c.restore();
    c.fillStyle = COLOR.ink;
    c.textBaseline = "middle";
    if (words) c.fillText(words, left + 29, top + 16);
    taken.push([left, top, left + width, y]);
  }
}

/** Returns true if a tap was meant for a report, or for choosing a place. */
function tapReport(x, y) {
  if (mapPicker) {
    mapPicker(toPlace(x, y));
    return true;
  }
  const hit = onMap().find((s) => {
    const [sx, sy] = toScreen(s);
    return Math.abs(sx - x) < 36 && y > sy - 46 && y < sy + 4;
  });
  if (hit) showMapReport(hit);
  return Boolean(hit);
}
