"use strict";

// Services: reports that Meshy draws, such as the weather or a power cut. The shape of the
// message is in bulletins.py. Only the map is kept for the advanced level.
// Loaded before app.js, which provides the helpers used here.

let services = [];
let removed = []; // taken back by their sender, or hidden here
let summaries = []; // what several people say about one place
let automatic = []; // sensors whose weather is shared by itself
let servicesLoaded = false;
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

/** What a pin can show. The names must match SYMBOLS in bulletins.py. */
const SYMBOLS = {
  pin: ["Pin", "M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z"],
  warning: ["Warning", "M12 4 2.5 20h19zM12 10v4.5M12 17.2v.01"], info: ["Information", "M12 11v6M12 7.5v.01M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z"],
  shop: ["Store", "M4 10v10h16V10M3 10l2-6h14l2 6a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0zM10 20v-5h4v5"], road: ["Road", "M8 3 4 21M16 3l4 18M12 4v3M12 10.5v3M12 17v3"],
  bridge: ["Bridge", "M2 16h20M6 5v15M18 5v15M2 12c3-1 4-4 4-7 1 5 11 5 12 0 0 3 1 6 4 7"], tree: ["Tree", "M12 21v-5M12 3l5 6h-3l4 6H6l4-6H7z"],
  fire: ["Fire", "M12 3c1 4 6 6 6 11a6 6 0 0 1-12 0c0-2 1-4 3-5 0 2 1 3 2 3 1-3-1-5 1-9z"], medical: ["Medical", "M9.5 4h5v5.5H20v5h-5.5V20h-5v-5.5H4v-5h5.5z"],
  food: ["Food and water", "M7 3v7a2 2 0 0 0 4 0V3M9 12v9M17 21v-8M17 13c-3-1-3-9 0-10z"], people: ["Meeting point", "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14a6.5 6.5 0 0 1 3.5 6"],
  power: ["Power", "M13 2.5 5 13.5h6l-1 8 8-11h-6z"], water: ["Water", "M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z"],
  shelter: ["Shelter", "M3 11.5 12 4l9 7.5M6 9.5V20h12V9.5M12 20v-6"], phone: ["Phone", "M7 2.5h10v19H7zM11 18.5h2"],
  police: ["Police", "M12 3l8 3v6c0 5-3.5 8-8 9.5C7.5 20 4 17 4 12V6z"], eye: ["Watching", "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"],
  exit: ["Way out", "M10 4H5v16h5M9.5 12H20M16 8l4 4-4 4"], air: ["Air", "M4 8h10a3 3 0 1 0-3-3M4 12h14a3 3 0 1 1-3 3M4 16h6a2.5 2.5 0 1 1-2.5 2.5"],
  weather: ["Weather", "M7 15.5a3.8 3.8 0 0 1 .3-7.5 5 5 0 0 1 9.5 1.2 3.2 3.2 0 0 1 .4 6.3zM9 18l-1 3M13 18l-1 3M17 18l-1 3"],
};
/** Which of them the form offers. The topic only changes this and the pigeon. */
const PINS = {
  emergency: ["pin", "warning", "info", "fire", "medical", "power", "water", "food", "shelter", "phone", "road", "bridge", "tree", "shop", "people", "weather"],
  protest: ["pin", "warning", "info", "people", "police", "eye", "exit", "medical", "air", "fire", "road", "shelter", "water", "food", "phone", "weather"],
};
/** One shade each for light and dark. The words must match COLOURS in bulletins.py. */
const PIN_COLOURS = { red: "#e0433a", orange: "#f08a24", yellow: "#e1ad01", green: "#3a9b60", blue: "#2f80c8", purple: "#8a5cd6" };
const pinColour = (s) => PIN_COLOURS[s.values?.colour] ?? (s.kind === "alert" ? PIN_COLOURS.orange : null);
/** What stands for a place when none was written, as NO_PLACE in bulletins.py. */
const placeWords = (place) => (["Map pin", "Somewhere"].includes(place) ? "" : place);

/** How each kind is called and drawn. All but alert, notice, telemetry and weather are from before
 *  the form was made simple: they can still come in. */
const REPORTS = {
  alert: { title: "Alert" },
  power: { title: "Power", icon: "M13 2.5 5 13.5h6l-1 8 8-11h-6z" },
  water: { title: "Water", icon: "M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z" },
  road: { title: "Road", icon: "M8 3 4 21M16 3l4 18M12 4v3M12 10.5v3M12 17v3" },
  phones: { title: "Phones", icon: "M7 2.5h10v19H7zM11 18.5h2" },
  shelter: { title: "Shelter", icon: "M3 11.5 12 4l9 7.5M6 9.5V20h12V9.5M12 20v-6" },
  food: { title: "Food", icon: SYMBOLS.food[1] },
  gathering: { title: "Gathering", icon: SYMBOLS.people[1] },
  police: { title: "Police", icon: "M12 3l8 3v6c0 5-3.5 8-8 9.5C7.5 20 4 17 4 12V6z" },
  surveillance: { title: "Surveillance", icon: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z" },
  exit: { title: "Way out", icon: "M10 4H5v16h5M9.5 12H20M16 8l4 4-4 4" },
  medic: { title: "Medic", icon: SYMBOLS.medical[1] },
  air: { title: "Air", icon: "M4 8h10a3 3 0 1 0-3-3M4 12h14a3 3 0 1 1-3 3M4 16h6a2.5 2.5 0 1 1-2.5 2.5" },
  telemetry: { title: "Telemetry", icon: "M12 13v8M12 10h.01M8.5 13.5a5 5 0 1 1 7 0M5.6 16.4a9 9 0 1 1 12.8 0" },
  weather: { title: "Weather" },
  notice: { title: "Bulletin" },
};
/** Telemetry is news about one message, not something to keep up: it is drawn in the chat, below
 *  that message and on the map, and goes by itself. It is in no list, and nobody removes it. */
const isBlip = (s) => s.kind === "telemetry";
const LEVEL_COLOR = { bad: "--bad", poor: "--due", good: "--good" };
const stateWords = { power: { out: "Power is out", flickering: "Power comes and goes", on: "Power is on" }, water: { out: "No water", "boil first": "Boil water first", on: "Water is fine" }, road: { closed: "Road closed", difficult: "Road is difficult", open: "Road is open" }, phones: { out: "Phones are out", weak: "Phones are weak", working: "Phones work" }, shelter: { open: "Shelter is open", full: "Shelter is full", closed: "Shelter is closed" },
  food: { available: "Food is available", "running low": "Food is running low", none: "No food" },
  gathering: { here: "People gather", moving: "People are moving", ended: "Gathering has ended" },
  police: { present: "Police present", blocking: "Police block the way", "moving in": "Police moving in", gone: "Police have left" },
  surveillance: { cameras: "Cameras", drone: "Drone", "ID checks": "ID checks", gone: "Surveillance is gone" },
  exit: { clear: "Way out is clear", crowded: "Way out is crowded", blocked: "Way out is blocked" },
  medic: { here: "Medics are here", needed: "Medic needed", gone: "Medics have left" },
  air: { "tear gas": "Tear gas", smoke: "Smoke", clear: "Air is clear" },
};
/** Some things change within the hour. As FAST in bulletins.py. */
const FAST = ["gathering", "police", "surveillance", "exit", "medic", "air"];
const openEnd = (kind) => (FAST.includes(kind) ? 2 : OPEN_END); // hours

/** Told in the sender's own words, with a symbol. */
const inWords = (kind) => kind === "notice" || kind === "alert";
const stateText = (kind, values) => (inWords(kind) ? values.title : stateWords[kind][values.state]);
const reportPath = (kind, values = {}) => REPORTS[kind].icon ?? (inWords(kind) ? (SYMBOLS[values.symbol] ?? SYMBOLS.pin)[1] : null) ?? SKY_PATHS[values.sky] ?? (values.temperature === undefined ? SKY_PATHS["partly cloudy"] : THERMOMETER);
function reportIcon(kind, values) {
  const icon = draw("svg", { viewBox: "0 0 24 24", class: `sky ${values?.level ?? ""}`, "aria-hidden": "true" }, draw("path", { d: reportPath(kind, values) }));
  const colour = inWords(kind) && pinColour({ kind, values });
  if (colour) icon.style.color = colour;
  return icon;
}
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
function reportWords({ kind, place, values, withdrawn, receipt, to }) {
  if (kind === "telemetry" && !receipt) return withdrawn ? `Telemetry from ${place}: no longer applies` : `${telemetryTitle({ values })} in ${place}${values.hops === undefined ? "" : `: ${hopWords(values.hops).toLowerCase()}`}`;
  const bare = place.replace(/^(Map pin|Somewhere), /, ""); // "Map pin, Road closed"
  if (receipt && inWords(kind)) return `Got the ${kind === "alert" ? "alert" : "bulletin"}: ${bare}${to ? `. Thanks, ${to}` : ""}`;
  if (receipt) return `Got the ${kind} report for ${place}${to ? `. Thanks, ${to}` : ""}`;
  if (withdrawn && inWords(kind)) return `${bare}: no longer applies`;
  if (withdrawn) return `${REPORTS[kind].title} in ${place}: no longer applies`;
  if (kind !== "weather") return [stateText(kind, values), placeWords(place)].filter(Boolean).join(": ");
  const main = [values.temperature === undefined ? "" : degrees(values.temperature), values.sky].filter(Boolean).join(", ");
  return `Weather in ${place}: ${main || weatherFacts(values)}`;
}

function windArrow(from) {
  // It points where the wind is going.
  return draw("svg", { viewBox: "0 0 24 24", class: "wind", "aria-hidden": "true" }, draw("path", { d: "M12 20V4M6 10l6-6 6 6", transform: `rotate(${WINDS.indexOf(from) * 45 + 180} 12 12)` }));
}

/** `at` is when it was written, in Unix seconds. */
function reportCard(report, at, ...more) {
  if (report.withdrawn || report.receipt) return make("div", { className: "bubble", textContent: reportWords(report) });
  const { kind, place, values, valid, every } = report;
  const weather = kind === "weather";
  const until = at + (valid ?? openEnd(kind)) * 3600;
  const ended = now() > until;
  const facts = weather ? weatherFacts(values) : "";
  const card = make(
    "div",
    { className: `bubble report${ended ? " ended" : ""}${kind === "alert" ? " alert" : ""}` },
    make("div", { className: "report-main" },
      reportIcon(kind, values),
      make("div", {}, make("small", { textContent: [REPORTS[kind].title, placeWords(place)].filter(Boolean).join(" · ") }), make("b", { className: weather ? "" : "words", textContent: kind === "telemetry" ? telemetryTitle(report) : !weather ? stateText(kind, values) : values.temperature === undefined ? capital(values.sky ?? "Report") : degrees(values.temperature) }), ...(values.temperature !== undefined && values.sky ? [make("span", { textContent: capital(values.sky) })] : []))),
  );
  if (kind === "telemetry") card.append(...telemetryBody(report));
  if (facts) card.append(make("p", { className: "report-wind" }, ...(values.wind_from && values.wind ? [windArrow(values.wind_from)] : []), capital(facts)));
  if (values.within) card.append(make("p", { textContent: `Reaches about ${kilometres(values.within)}` }));
  if (values.note) card.append(make("p", { className: "report-note", textContent: capital(values.note) }));
  if (kind === "telemetry") card.append(...more);
  else card.append(make("small", { textContent: ended ? (valid ? `This was until ${when(until)}` : `Not confirmed for ${openEnd(kind) === 2 ? "two hours" : "a day"}, so it may have changed`) : `${valid ? `Until ${when(until)}` : "End not known"}${every ? ` · next about ${when(at + every * 3600)}` : ""}` }), ...more);
  return card;
}

const NOTE_PATHS = { got: "M5 12.5l4.5 4.5L19 7", ended: "M6 6l12 12M18 6L6 18" };

const asText = new Set(); // the bulletins that are shown as the sentence that was sent

/** Below a bulletin in a chat: the other way to see that one. */
function viewButton(m) {
  const text = asText.has(m.id);
  const words = text ? "View as card" : "View as text";
  const button = make("button", { type: "button", className: "got-it aside", title: text ? "As Meshy draws it" : "What was sent, as other apps show it", data: { focus: `view ${m.id}` } }, draw("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, draw("path", { d: text ? "M4 5h16v14H4zM4 10h16" : "M5 7h14M5 12h14M5 17h9" })), words);
  button.onclick = () => {
    if (!asText.delete(m.id)) asText.add(m.id);
    drawPicked(); // in place, with the focus kept
  };
  return button;
}

/** A bulletin in a chat, at both levels: what it says, what became of it, and what one can do.
 *  With an open map, the mouse lights it up there, and a click keeps it. */
function chatReport(m) {
  const { service } = m;
  const about = make("button", { type: "button", className: "map-it", title: "What is a bulletin?", ariaLabel: "What is a bulletin?", onclick: showAboutBulletins }, draw("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, draw("path", { d: SYMBOLS.info[1] })));
  if (service.withdrawn || service.receipt) {
    return make("div", { className: "bubble bulletin-note" }, draw("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, draw("path", { d: NOTE_PATHS[service.receipt ? "got" : "ended"] })), make("span", { textContent: reportWords(service) }), about);
  }
  const mine = m.direction === "out";
  const key = reportKey({ ...service, conversation_id: m.conversation_id, mine, from: mine ? "" : m.sender_name });
  const find = () => [...services, ...removed].find((one) => one.id === m.id || reportKey(one) === key);
  const now = find();
  const latest = now?.id === m.id; // an earlier version only says what was said then
  const more = [];
  if (now && !latest) more.push(make("small", { textContent: "There is a newer version of this." }));
  if (latest) {
    const [news, tone] = reportNews(now);
    if (news) more.push(make("small", { className: `reached ${tone}`, textContent: news }));
    const button = (words, onclick) => make("button", { type: "button", className: "secondary", textContent: words, onclick });
    const buttons = now.removed || (!BULLETINS && now.kind !== "alert") ? [] : [...gotButton(now, "secondary"), ...(mine && service.kind !== "telemetry" ? [button("Update", () => showBulletinForm({ ...fromService(now), fixed: true }))] : [])];
    if (BULLETINS && !isBlip(service)) buttons.push(button("More", () => showBulletin(now)));
    if (buttons.length) more.push(make("div", { className: "report-actions" }, ...buttons));
  }
  const card = reportCard(service, m.created_at, ...more);
  const onIt = () => {
    const report = find();
    return ADVANCED && report?.position && !report.ended && !report.removed ? { report } : null;
  };
  tieToMap(card, onIt).dataset.message = m.id;
  card.classList.toggle("live", BULLETINS);
  if (BULLETINS) card.onclick = (event) => {
    if (event.target.closest("button") || !getSelection().isCollapsed) return; // its own button, or copying
    const s = find();
    if (!s) return toast("This bulletin is no longer current.");
    if (mapOpen() && onIt()) keepOnMap(onIt());
    else showBulletin(s);
  };
  const onMap = ADVANCED && service.position && !card.classList.contains("ended");
  card.append(make("div", { className: "report-icons" }, ...(onMap ? [mapButton(onIt, reportWords(service))] : []), about));
  return card;
}

const when = (seconds) => (dayName(seconds) === "Today" ? clock(seconds) : `${dayName(seconds)} at ${clock(seconds)}`);

function refreshServices(wait = 300) {
  clearTimeout(servicesTimer);
  servicesTimer = setTimeout(async () => {
    const fresh = await api("GET", "/services").catch(() => null);
    if (!fresh) return;
    const waiting = !servicesLoaded;
    // Alerts first, everywhere
    // and telemetry last: it is about messages, not about what is happening
    const rank = (s) => (s.kind === "alert" && !s.ended ? 2 : s.kind === "telemetry" ? 0 : 1);
    services = [...fresh.services].sort((a, b) => rank(b) - rank(a));
    servicesLoaded = true;
    removed = fresh.removed ?? [];
    summaries = fresh.summary ?? [];
    automatic = fresh.automatic ?? [];
    drawBulletins();
    drawOne();
    redrawChatReports();
    drawLayers();
    relateMap();
    drawMapCard();
    markShown();
    if (waiting && reading) centreOnReport(readingNow());
    drawHome();
    redraw();
  }, wait);
}

// What became of a report

const chatOf = (s) => state.conversations.find((c) => c.id === s.conversation_id);
const listed = new Intl.ListFormat("en", { type: "conjunction" });
const unsent = (s) => s.mine && ["queued", "failed"].includes(s.status);
/** An open-ended report of yours that nobody has looked after for a while. */
const askAgain = (s) => s.mine && s.kind !== "telemetry" && !unsent(s) && (s.ended || (!s.valid && now() - s.at > (openEnd(s.kind) / 4) * 3600));

/** Whether it got through, as [words, class]. Only a private message or a room can tell. */
function reportNews(s) {
  const chat = chatOf(s);
  if (s.removed) return [s.removed === "here" ? "Hidden on your screens" : s.mine ? { queued: "Removed here. Others hear of it once the radio is back", sending: "Removed here. Telling the others", failed: "Removed here, but not confirmed, so others may still see it" }[s.removal] ?? "You removed it" : "Its sender removed it", s.removal ? "late" : ""];
  const got = s.got.map((name) => who(name) || chat?.title || "someone");
  const confirmed = got.length ? `${listed.format(got.length > 4 ? [...got.slice(0, 3), `${got.length - 3} more`] : got)} got this` : "";
  if (!s.mine) return s.confirmed === "failed" ? ["Your “got this” was not confirmed", "late"] : s.confirmed ? ["You said you got this", ""] : [confirmed, ""];
  if (s.status === "queued") return ["Waiting for the radio. Nobody has it yet", "late"];
  if (s.status === "sending") return ["Sending", ""];
  if (s.status === "failed") return chat?.kind === "dm" && /confirm/.test(s.error ?? "") ? ["Not confirmed, so it may not have arrived", "late"] : ["Not sent", "late"];
  if (confirmed) return [confirmed, "good"];
  if (s.status === "delivered") return [chat?.device ? "Posted" : "Delivered", "good"];
  return [chat?.kind === "dm" ? "Sent, waiting for confirmation" : !answersIn(chat) && s.kind !== "alert" ? "Sent" : "Sent. Nobody has said they got it yet", ""];
}

/** Where it went, or where it came from. */
function reportRoute(s) {
  const title = chatOf(s)?.title;
  if (s.mine) return `You to ${title ?? "a chat you left"}`;
  return s.from && s.from !== title ? `${who(s.from)}${title ? ` in ${title}` : ""}` : title ?? "An unknown sender";
}

/** A button that asks the PC for something, and then draws the reports again. */
function reportButton(s, words, className, action, done) {
  const button = make("button", { type: "button", className, textContent: words, data: { focus: `${words} ${s.id}` } });
  button.onclick = async () => {
    button.disabled = true;
    try {
      await action();
      if (done) toast(done);
    } catch (error) {
      toast(error.message);
      button.disabled = false;
    }
    refreshServices(0);
  };
  return button;
}

/** Everyone nearby shares the airtime, so an open channel needs only a few answers, and a
 *  report that comes again by itself needs none. */
function gotButton(s, className) {
  const chat = chatOf(s);
  if (!answersIn(chat) && s.kind !== "alert") return []; // someone may be waiting for an answer to that
  if (s.mine || s.ended || s.every || s.kind === "telemetry" || !chat?.can_send || (s.confirmed && s.confirmed !== "failed") || (isOpenChannel(chat) && s.got.length >= ENOUGH)) return [];
  return [make("button", { type: "button", className, textContent: "I got this", data: { focus: `I got this ${s.id}` }, onclick: () => showGot(s, chat) })];
}

/** The answer, before it goes. */
async function showGot(s, chat) {
  const clientId = uuid();
  try {
    const { text } = (await api("POST", `/services/${s.id}/got`, {})).message;
    openSheet("Tell them you got this?", gotPreview(text, chat, "their bulletin", `${state.radio.name} got this`), reportButton(s, "Send", "primary", async () => {
      await api("POST", `/services/${s.id}/got`, { client_id: clientId });
      $("sheet").close();
    }, "Your answer is on its way."));
  } catch (error) {
    toast(error.message);
  }
}

// The sidebar of the advanced level

function bulletinRow(s) {
  const [news, tone] = reportNews(s);
  const about = make("button", { type: "button", className: "about", data: { focus: `bulletin ${s.id}` }, onclick: () => showBulletin(s) },
    make("b", { textContent: reportWords(s) }),
    make("small", { textContent: `${reportRoute(s)} · ${ago(s.at)}` }),
    ...(news || askAgain(s) ? [make("small", { className: askAgain(s) ? "late" : tone, textContent: askAgain(s) ? "Is this still true?" : news })] : []));
  const action = s.removed || s.kind === "telemetry" ? [] : s.mine ? [make("button", { type: "button", className: "plain", textContent: "Update", ariaLabel: `Update ${reportWords(s)}`, data: { focus: `update ${s.id}` }, onclick: () => showBulletinForm(fromService(s)) })] : gotButton(s, "plain");
  return tieToMap(make("li", { className: `bulletin${reading?.id === s.id ? " current" : ""}` }, reportIcon(s.kind, s.values), about, ...action), () => (s.position && !s.ended && !s.removed ? { report: s } : null));
}

/** The tab: what holds now, then what has ended. */
function drawBulletins() {
  if (!ADVANCED || !state) return;
  drawReading();
  const listed_ = services.filter((s) => !isBlip(s));
  const current = listed_.filter((s) => !s.ended || unsent(s));
  $("show-bulletins").textContent = current.length ? `Bulletins (${current.length})` : "Bulletins";
  const focused = $("bulletins-list").contains(document.activeElement) && document.activeElement.dataset.focus;
  const ended = listed_.filter((s) => !current.includes(s));
  $("bulletins-list").replaceChildren(...current.map(bulletinRow), ...ended.map((s) => {
    const row = bulletinRow(s);
    row.classList.add("ended");
    return row;
  }), ...removedPart(bulletinRow));
  $("automatic-list").replaceChildren(...automatic.map(automaticRow));
  $("bulletins-note").textContent = listed_.length ? "" : "Nothing is reported now. Power out? Road closed? Tell others.";
  if (focused) $("bulletins-list").querySelector(`[data-focus="${CSS.escape(focused)}"]`)?.focus();
}

/** A switch, and what it shows. It is only there when something was removed. */
function removedPart(row) {
  const removed_ = removed.filter((s) => !isBlip(s));
  if (!removed_.length) return [];
  const on = localStorage.getItem("show removed") === "yes";
  const open = removed_.filter((s) => s.removal === "failed").length;
  const box = make("input", { type: "checkbox", checked: on, data: { focus: "show removed" } });
  box.onchange = () => {
    localStorage.setItem("show removed", box.checked ? "yes" : "no");
    drawBulletins();
    drawHome();
  };
  const rows = on ? removed_.map(row) : [];
  for (const one of rows) one.classList.add("ended");
  return [make("li", { className: "show-removed" }, make("label", {}, box, `Show removed (${removed_.length})`, ...(open ? [make("small", { className: "late", textContent: `${open} not confirmed` })] : []))), ...rows];
}

// One bulletin, in the place of a chat. It stays open when its sender updates it.

let reading = null; // {id, key}

const reportKey = (s) => [s.conversation_id, s.mine, s.from, s.kind, s.place.toLowerCase(), s.values?.title?.toLowerCase(), s.values?.code].join("|");
const readBulletin = (id) => ({ id, key: null });
function showBulletin(s) {
  if (ADVANCED) return openPage(`bulletin-${s.id}`);
  openSheet("Bulletin", make("ul", { className: "services one-bulletin", data: { id: String(s.id) } }));
  drawOne();
}

function readingNow() {
  const s = reading && [...services, ...removed].find((one) => one.id === reading.id || (reading.key && reportKey(one) === reading.key));
  if (s) Object.assign(reading, { id: s.id, key: reportKey(s) });
  return s;
}

function drawReading() {
  if (!reading) return;
  const s = readingNow();
  const focused = document.activeElement?.dataset?.focus;
  const inside = $("bulletin-body").contains(document.activeElement);
  if (!s) return $("bulletin-body").replaceChildren(make("div", {}, quiet(services.length || servicesLoaded ? "This is no longer reported. Its sender removed it, or it ended." : "Loading…")));
  const box = make("div", {}, make("ul", { className: "services" }, reportRow(s, showBulletinForm)));
  const actions = make("div", { className: "report-actions" });
  if (s.position && !s.ended && !s.removed) actions.append(other("Show on the map", () => showReportOnMap(s)));
  if (chatOf(s)) actions.append(other("Open the chat", () => openChat(s.conversation_id)));
  box.append(actions);
  $("bulletin-body").replaceChildren(box);
  if (inside && focused) box.querySelector(`[data-focus="${CSS.escape(focused)}"]`)?.focus();
}

/** The cards in the open chat say what became of a report, so they follow it. */
let chatReports = "";
function redrawChatReports() {
  if (!current || !state) return;
  const mine = [...services, ...removed].filter((s) => s.conversation_id === current);
  const now = JSON.stringify([current, mine.map((s) => [s.id, s.status, s.got, s.confirmed, s.removal, s.removed, s.ended])]);
  if (now !== chatReports && shown.size) drawMessages();
  chatReports = now;
}

/** The simple level shows one bulletin in a sheet. */
function drawOne() {
  const box = $("sheet").open && $("sheet-body").querySelector(".one-bulletin");
  if (!box) return;
  const s = [...services, ...removed].find((one) => String(one.id) === box.dataset.id || reportKey(one) === box.key);
  if (!s) return $("sheet").close();
  box.dataset.id = s.id;
  box.key = reportKey(s);
  box.replaceChildren(reportRow(s, (before) => showBulletinForm(before)));
}

// The full list, in the guide of the simple level

/** One report, with who sent it. `open` shows the form, filled in. */
function reportRow(s, open) {
  const chat = chatOf(s);
  const [reached, tone] = reportNews(s);
  const news = s.removed ? "" : s.late ? "The next one is late" : s.ended ? "Ended" : "";
  const row = make("li", { className: s.ended ? "ended" : "" }, reportCard(s, s.at,
    ...(s.history.filter((point) => typeof point.value === "number").length > 1 ? [historyLine(s)] : []),
    make("small", {}, `${reportRoute(s)} · ${ago(s.at)}`, ...(news ? [" · ", make("b", { className: s.late ? "late" : "", textContent: news })] : [])),
    ...(reached ? [make("small", { className: `reached ${tone}`, textContent: reached })] : [])));
  if (isBlip(s)) return row; // nothing to change, answer or remove
  const button = (words, before, className = "secondary") => make("button", { type: "button", className, textContent: words, data: { focus: `${words} ${s.id}` }, onclick: () => open(before) });
  const actions = make("div", { className: "report-actions" });
  if (s.removed) {
    if (s.removed === "here") actions.append(reportButton(s, "Show it again", "secondary", () => api("DELETE", `/services/${s.id}/hide`)));
    else if (s.mine && s.removal === "failed" && chat?.can_send) {
      const clientId = uuid();
      actions.append(reportButton(s, "Try again", "secondary", () => api("POST", `/services/${s.id}/end`, { client_id: clientId }), "Telling them again."));
    }
    if (s.mine && s.removed === "sender") actions.append(other("Report it again", () => open(fromService(s))));
    if (actions.childElementCount) row.append(actions);
    return row;
  }
  if (s.status === "failed" && chat?.can_send) actions.append(reportButton(s, "Send again", "primary", () => api("POST", `/messages/${s.id}/retry`)));
  if (askAgain(s) && chat?.can_send) {
    row.append(make("p", { className: "still", textContent: "Is this still true?" }));
    const clientId = uuid();
    const { kind, place, values, valid, every, position, conversation_id } = s;
    actions.append(reportButton(s, "Yes, it is", "primary", () => api("POST", "/services", { kind, place, values, valid, every, position, conversation_id, client_id: clientId }), "Sent again, as of now."));
  }
  actions.append(...gotButton(s, "secondary"));
  if (s.mine) actions.append(button("Update it", fromService(s), s.late && !askAgain(s) ? "primary" : "secondary"));
  actions.append(make("button", { type: "button", className: "plain", textContent: s.mine && !s.ended ? "Remove it" : "Hide", data: { focus: `remove ${s.id}` }, onclick: () => showRemoveReport(s, chat) }));
  row.append(actions);
  return row;
}

/** Your own report goes for everyone, with a message. Someone else's only goes from here. */
function showRemoveReport(s, chat) {
  const done = () => {
    $("sheet").close();
    refreshServices(0);
  };
  const clientId = uuid();
  if (s.mine && !s.ended && s.status === "queued") {
    return openSheet(
      "Remove your report?",
      make("p", { textContent: reportWords(s) }),
      quiet("It is still waiting for the radio, so nobody has it yet."),
      sheetForm("Don’t send it", [], () => api("DELETE", `/messages/${s.id}`), done),
    );
  }
  if (s.mine && !s.ended) {
    return openSheet(
      "Remove your report?",
      make("p", { textContent: reportWords(s) }),
      quiet(`A sent message can’t be taken back. So Meshy tells ${chat?.title ?? "them"} that this no longer applies, and it disappears from every Meshy that hears it.`),
      ...(chat?.can_send
        ? [sheetForm("Remove it for everyone", [], () => api("POST", `/services/${s.id}/end`, { client_id: clientId }), done)]
        : [quiet("You can’t write there any more, so you can only hide it here.")]),
      doing(other("Only hide it here"), async () => {
        await api("POST", `/services/${s.id}/hide`);
        done();
      }),
    );
  }
  openSheet(
    s.mine ? "Hide this report?" : `Hide ${who(s.from) || "this"}${s.from ? "’s report" : " report"}?`,
    make("p", { textContent: reportWords(s) }),
    quiet(s.mine ? "It has ended. This takes it off your screens." : "Only its sender can remove it for everyone. This takes it off the screens in your home, and nobody is told. If they send a newer one, you see that."),
    sheetForm("Hide it here", [], () => api("POST", `/services/${s.id}/hide`), done),
  );
}

/** What several people say about one place, as shares of one bar. Their reports open below. */
function summaryRow(group, open) {
  const reports = group.ids.map((id) => services.find((s) => s.id === id)).filter(Boolean);
  const total = group.counts.reduce((sum, c) => sum + c.count, 0);
  const words = group.counts.map((c) => `${c.count} say ${c.state}`).join(", ");
  const most = group.counts.reduce((a, b) => (b.count > a.count ? b : a));
  const bar = make("div", { className: "shares", role: "img", ariaLabel: words }, ...group.counts.map((c) => {
    const part = make("i", { className: c.level, textContent: c.count });
    part.style.flexGrow = c.count;
    return part;
  }));
  const card = make("div", { className: "bubble report" },
    make("div", { className: "report-main" }, reportIcon(group.kind, most), make("div", {}, make("small", { textContent: `${REPORTS[group.kind].title} · ${group.place}` }), make("b", { className: "words", textContent: `${total} reports` }))),
    bar, make("p", { textContent: capital(words) }), make("small", { textContent: `Latest ${ago(group.at)}` }));
  const details = make("details", { data: { group: `${group.kind} ${group.place}` } }, make("summary", { textContent: "Who said what" }), make("ul", { className: "services" }, ...reports.map((s) => reportRow(s, open))));
  details.open = openGroups.has(details.dataset.group);
  details.ontoggle = () => (details.open ? openGroups.add(details.dataset.group) : openGroups.delete(details.dataset.group));
  return make("li", {}, card, details);
}
const openGroups = new Set(); // so that news does not close what is being read

/** Places with several reports first, then every other report. */
function reportRows(open) {
  const grouped = new Set(summaries.flatMap((group) => group.ids));
  return [...summaries.map((group) => summaryRow(group, open)), ...services.filter((s) => !grouped.has(s.id) && !isBlip(s)).map((s) => reportRow(s, open))];
}

/** On the home page: what matters most, in a line. The rest is in the Bulletins tab. */
function servicesBlock() {
  const current = services.filter((s) => s.kind !== "telemetry" && (!s.ended || unsent(s)));
  // Yours that did not get through come first, then what is bad.
  const weight = (s) => (s.kind === "alert" ? 9 : 0) + (unsent(s) ? 3 : 0) + (s.values.level === "bad" ? 2 : s.values.level === "poor" ? 1 : 0);
  const [first] = [...current].sort((a, b) => weight(b) - weight(a));
  const lost = current.filter(unsent).length;
  const alert = first?.kind === "alert";
  const box = block(alert ? "Alert" : "Bulletins",
    make("p", {}, ...(first ? [make("b", { textContent: reportWords(first) }), current.length > 1 ? ` and ${current.length - 1} more` : ""] : ["Nothing is reported now."])),
    ...(lost ? [make("p", { className: "warning", textContent: lost === 1 ? "One of yours was not confirmed." : `${lost} of yours were not confirmed.` })] : []),
    make("button", { type: "button", className: "secondary", textContent: "Open bulletins", data: { focus: "bulletins" }, onclick: openBulletins }));
  box.classList.toggle("has-alert", alert);
  return box;
}

/** The list is beside the home page on a wide screen, and takes its place on a small one. */
function openBulletins() {
  showList("bulletins");
  if (!matchMedia("(min-width: 48rem)").matches) leaveHome();
  $("report-something").focus();
}

// Weather that a sensor shares by itself

function automaticRow(job) {
  const stop = make("button", { type: "button", className: "secondary", textContent: "Stop", ariaLabel: `Stop sharing from ${job.sensor}`, data: { focus: `stop ${job.id}` } });
  stop.onclick = async () => {
    stop.disabled = true;
    await api("DELETE", `/automatic/${job.id}`).catch((error) => toast(error.message));
    refreshServices(0);
  };
  const news = job.problem ? `Last time: ${job.problem}` : `Next about ${when(job.next_at)}`;
  return make("div", { className: "automatic" }, make("div", {}, make("b", { textContent: `${job.sensor} shares the weather by itself` }), make("small", { textContent: `${job.place}, in ${job.chat}, every ${job.every === 1 ? "hour" : `${job.every} hours`}. ${news}` })), stop);
}

function showAutomatic(device, before = {}) {
  const to = whereToSend(before);
  if (!to) return openSheet("Share its weather", quiet("Make a group or join a channel first."));
  const place = field("Where is it?", { value: before.place ?? device.name, required: true, maxLength: 30, autocapitalize: "words" });
  const every = select("How often?", [[1, "Every hour"], [3, "Every 3 hours"], [6, "Every 6 hours"], [12, "Twice a day"], [24, "Once a day"]], before.every ?? 3);
  const position = device.lat === null ? null : [device.lat, device.lon];
  openSheet(
    "Share its weather by itself",
    say(`Meshy asks ${device.name} for its temperature and humidity, and sends them as a weather report.`),
    quiet("Every report uses airtime that everyone nearby shares, so choose the longest time that is still useful. It works while Meshy is running, and you can stop it under Bulletins."),
    sheetForm("Start", [place.row, every.row, to.row], () => api("POST", "/automatic", { public_key: device.public_key, conversation_id: to.input.value, place: place.input.value, every: Number(every.input.value), position }), () => {
      $("sheet").close();
      refreshServices(0);
      toast("Started. The first report goes out within a minute or two.");
    }),
  );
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

const OPEN_END = 24; // hours, as in bulletins.py
/** What this device is for. It decides which pins are offered, and how the pigeon looks, at both
 *  levels. It is changed only from the advanced settings, and asks first: nobody should end up
 *  in the other one by accident. */
const TOPICS = { emergency: "Emergency", protest: "Protest" };

function showTopic() {
  const now_ = topic();
  const next = now_ === "protest" ? "emergency" : "protest";
  const change = make("button", { type: "button", className: "primary", textContent: `Change to ${TOPICS[next]}`, onclick: () => changeView("bulletins", next) });
  const shares = state.radio.status === "connected" && state.radio.shares_position;
  openSheet(`Change the topic to ${TOPICS[next]}?`,
    make("p", {}, "It is ", make("b", { textContent: TOPICS[now_] }), " now. The topic holds on this device, also on the basic screen, which cannot change it."),
    ...(next === "emergency" ? [quiet("It offers pins for power, water, food, shelter, roads and more.")] : [
      quiet("It offers pins for people, police, who is watching, ways out, medics and the air. You still see every bulletin that others send."),
      make("h3", { textContent: "Before you rely on it" }),
      make("ul", { className: "steps" },
        make("li", { textContent: "In an open channel, everyone can read what you write, police too. Use a private group, and only invite people you trust. Anyone in it can pass its key on." }),
        make("li", { textContent: "While a radio sends, it can be located, whatever it says. Send little, and not from where you must not be found." }),
        make("li", { textContent: "Your radio’s name goes with all you send. Give it one that does not point to you, and never write who somebody is." }),
        make("li", { textContent: "Report what you see yourself, and give it a short time under More options: things change within the hour." })),
      ...(shares ? [make("p", { className: "warning", textContent: "Your radio tells its position when it announces itself." }), other("Turn that off", () => changeRadio(activeRadio(), "position"))] : [])]),
    change,
    make("button", { type: "button", className: "secondary", textContent: `Stay with ${TOPICS[now_]}`, onclick: () => $("sheet").close() }));
}

function select(label, options, value) {
  const input = make("select", {}, ...options.map(([v, words]) => make("option", { value: v, textContent: words })));
  input.value = value ?? options[0][0];
  if (input.selectedIndex < 0) input.selectedIndex = 0;
  return { input, row: make("label", {}, label, input) };
}

/** Groups first, then people, then what strangers can read. */
function whereToSend(before) {
  const chats = state.conversations.filter((c) => c.can_send && (ADVANCED || !c.device));
  const groups = chats.filter((c) => c.channel_kind === "private" || c.device);
  const open = chats.filter((c) => c.kind === "channel" && c.channel_kind !== "private");
  const options = [
    ...groups.map((c) => [c.id, c.title]),
    ...state.people.contacts.map((p) => [`dm-${p.public_key}`, nameAndRadio(p)]),
    ...open.map((c) => [c.id, `${c.title}, which anyone can read`]),
  ];
  return options.length ? select("Who should know?", options, before.conversation_id ?? (emergency?.target?.can_send ? emergency.target.id : null) ?? localStorage.getItem("report to")) : null;
}

// On the map

const mappable = () => services.filter((s) => s.position && !s.ended).map((s) => ({ ...s, lat: s.position[0], lon: s.position[1] }));
let signs = []; // where each report's sign was drawn
const layerOf = (s) => (s.kind === "telemetry" ? "telemetry" : s.conversation_id);
const onMap = () => mappable().filter((s) => !hiddenChats.has(layerOf(s)));

function pickOnMap(done, cancel, without = null) {
  $("sheet").close();
  if (!mapOpen()) showPanel("map");
  forgetShown();
  mapPicker = (p) => {
    mapPicker = null;
    choosePlace(null);
    done(p);
  };
  $("map-card").hidden = false;
  const skip = without ? [other("Without a place", () => {
    mapPicker = null;
    choosePlace(null);
    without();
  })] : [];
  $("map-card").replaceChildren(make("b", { textContent: "Tap the place" }), make("p", { textContent: "Drag and zoom first if you need to." }), ...skip, other("Cancel", () => {
    mapPicker = null;
    choosePlace(null);
    cancel();
  }));
}

function showReportOnMap({ kind, place, position: [lat, lon] }) {
  if ($("sheet").open) $("sheet").close();
  if (!mapOpen()) showPanel("map");
  centreOnReport(mappable().find((s) => s.kind === kind && s.place === place && s.position[0] === lat && s.position[1] === lon), true);
}

/** Moves the map to a report, if the map is open and the report has a place. */
function centreOnReport(s, card = false) {
  if (!s?.position || s.ended || s.removed || !mapOpen()) return;
  const { clientWidth, clientHeight } = $("map-canvas");
  if (!clientWidth) return requestAnimationFrame(() => $("map-canvas").clientWidth && centreOnReport(s, card)); // it is just opening
  if (s.kind === "telemetry" && telemetryStops(s).filter((stop) => stop.lat !== null).length > 1) {
    fitTo(cornersOf({ report: s }));
    view.size *= 0.72; // room for its sign, which is wide
    redraw();
    return;
  }
  const [lat, lon] = s.position;
  // All of its circle, or else close enough to see the streets around it
  const reach = s.values.within;
  const size = reach ? (Math.min(clientWidth, clientHeight) * 0.35 * EARTH_KM * Math.cos(radians(lat))) / reach : 400000;
  fitUntil = 0;
  view = { x: worldX(lon), y: worldY(lat), size };
  limitView();
  hiddenChats.delete(layerOf(s));
  if (card && !reading) showMapReport(s);
  drawLayers();
  redraw();
}

function showMapReport(report) {
  [chosen, kept] = [null, [{ report }]];
  litChanged();
  document.querySelector(`#messages [data-message="${report.id}"]`)?.scrollIntoView({ block: "nearest" });
}

/** What the map's card says about a report. */
const mapReportCard = (s) => [reportCard(s, s.at), make("p", { textContent: `${reportRoute(s)} · ${ago(s.at)}` }), isBlip(s) ? other("Open the chat", () => openChat(s.conversation_id)) : other(s.mine ? "Update or remove it" : "Answer it", () => showBulletin(s))];

const unrelated = (s) => lit().length ? !lit().some((item) => item.report?.id === s.id) : Boolean(related) && (related.bulletin ? s.id !== related.bulletin : s.conversation_id !== related.id);

/** How far each report reaches, as its sender estimates: a see-through circle. */
function drawReaches(c) {
  if (!showReaches) return;
  const style = getComputedStyle(document.documentElement);
  for (const s of onMap()) {
    if (!s.values.within) continue;
    const strong = unrelated(s) ? 0.35 : 1;
    const color = pinColour(s) ?? (s.values.level ? style.getPropertyValue(LEVEL_COLOR[s.values.level]).trim() : inWords(s.kind) ? COLOR.ink : COLOR.repeater);
    c.beginPath();
    c.arc(...toScreen(s), (s.values.within * view.size) / (EARTH_KM * Math.cos(radians(s.lat))), 0, Math.PI * 2);
    c.fillStyle = c.strokeStyle = color;
    c.globalAlpha = 0.16 * strong;
    c.fill();
    c.globalAlpha = 0.7 * strong;
    c.lineWidth = 1.5;
    c.setLineDash([5, 4]); // an estimate, not a border
    c.stroke();
    c.setLineDash([]);
    c.globalAlpha = 1;
  }
}

/** A small sign with the sky and the temperature. */
function drawReports(c, font, taken) {
  signs = [];
  for (const s of onMap()) {
    const [x, y] = toScreen(s);
    if (x < -60 || y < -40 || x > c.canvas.clientWidth + 60 || y > c.canvas.clientHeight + 40) continue;
    const words = s.kind === "telemetry" ? telemetryLabel(s) : inWords(s.kind) ? s.values.title : s.kind !== "weather" ? capital(s.values.state) : s.values.temperature === undefined ? "" : degrees(s.values.temperature).replace("C", "");
    const color = s.values.level ? getComputedStyle(document.documentElement).getPropertyValue(LEVEL_COLOR[s.values.level]) : COLOR.ink;
    c.font = `bold 15px ${font}`;
    // A name on a pin stands beside it. Everything else is a sign above its place.
    const width = inWords(s.kind) ? PIN_HEAD * 2 + 20 + c.measureText(words).width : 30 + (words ? c.measureText(words).width + 8 : 0);
    const left = inWords(s.kind) ? x - PIN_HEAD : x - width / 2;
    let top = y - 42;
    // Several about one spot are stacked, so that none is hidden.
    const covered = () => signs.find((sign) => left < sign.right && left + width > sign.left && top < sign.top + 32 && top + 32 > sign.top);
    for (let hit = covered(); hit; hit = covered()) top = hit.top - 33;
    const sign = { s, left, right: left + width, top, width, x, y, words, color };
    signs.push(sign);
    drawSign(c, font, sign);
    taken.push([left, top, left + width, y]);
  }
}

/** Again, once everything else is drawn, so that nothing covers an alert. */
function drawAlertsOnTop(c, font) {
  for (const sign of signs) if (sign.s.kind === "alert") drawSign(c, font, sign);
}

const PIN_HEAD = 14; // pixels, half its width

/** A bulletin: a pin with its symbol, and its name on a tag. An alert has a tag of its colour. */
function drawNamePin(c, font, { s, top, width, x, y, words }) {
  const middle = top + 15;
  const alert = s.kind === "alert";
  const colour = pinColour(s) ?? COLOR.ink;
  const onColour = pinColour(s) ? (["orange", "yellow"].includes(s.values.colour ?? (alert ? "orange" : "")) ? "#17130a" : "#fff") : COLOR.halo;
  c.globalAlpha = unrelated(s) ? FAINT : s.late ? 0.7 : 1;
  c.lineJoin = c.lineCap = "round";
  c.strokeStyle = COLOR.halo;
  c.lineWidth = 4;
  c.beginPath();
  c.roundRect(x + PIN_HEAD + 3, middle - 13, width - PIN_HEAD * 2 - 3, 26, ADVANCED ? 3 : 13);
  c.stroke();
  c.fillStyle = alert ? colour : COLOR.halo;
  c.fill();
  c.fillStyle = alert ? onColour : COLOR.ink;
  c.font = `bold 15px ${font}`;
  c.textBaseline = "middle";
  c.fillText(words, x + PIN_HEAD + 11, middle + 1);
  c.beginPath();
  c.arc(x, middle, PIN_HEAD, Math.PI * 0.82, Math.PI * 0.18);
  if (top === y - 42) c.lineTo(x, y); // the lowest of several about one spot
  c.closePath();
  c.stroke();
  c.fillStyle = colour;
  c.fill();
  c.save();
  c.translate(x - 9, middle - 9);
  c.scale(18 / 24, 18 / 24);
  c.strokeStyle = onColour;
  c.lineWidth = 2.3;
  c.stroke(new Path2D(reportPath(s.kind, s.values)));
  c.restore();
  c.globalAlpha = 1;
}

function drawSign(c, font, sign) {
  if (inWords(sign.s.kind)) return drawNamePin(c, font, sign);
  const { s, left, top, width, x, y, words, color } = sign;
  c.font = `bold 15px ${font}`;
  c.globalAlpha = unrelated(s) ? FAINT : 1;
  c.beginPath();
  c.roundRect(left, top, width, 30, ADVANCED ? 3 : 10);
  if (top === y - 42) {
    c.moveTo(x - 6, top + 30);
    c.lineTo(x, y - 4);
    c.lineTo(x + 6, top + 30);
  }
  c.fillStyle = COLOR.halo;
  c.fill();
  c.strokeStyle = s.late ? COLOR.quiet : color;
  c.lineWidth = 1.5;
  c.setLineDash(s.late ? [4, 3] : []);
  c.stroke();
  c.setLineDash([]);
  c.save();
  c.translate(left + 5, top + 5);
  c.scale(20 / 24, 20 / 24);
  c.lineWidth = 2;
  c.lineCap = c.lineJoin = "round";
  c.stroke(new Path2D(reportPath(s.kind, s.values)));
  c.restore();
  c.fillStyle = COLOR.ink;
  c.textBaseline = "middle";
  if (words) c.fillText(words, left + 29, top + 16);
  c.globalAlpha = 1;
}

/** Returns true if a tap was meant for a report, or for choosing a place. */
function tapReport(x, y) {
  if (mapPicker) {
    mapPicker(toPlace(x, y));
    return true;
  }
  const hit = signs.find((sign) => x > sign.left - 4 && x < sign.right + 4 && y > sign.top - 2 && y < sign.top + 32);
  if (hit) showMapReport(hit.s);
  return Boolean(hit);
}
