"use strict";

// Telemetry: telling someone how their message arrived. It is a bulletin (bulletins.py) that is
// about one message, so it is started from that message and not from the menu.
// Loaded before app.js, which provides the helpers used here.

const TELEMETRY_ICON = "M12 13v8M12 10h.01M8.5 13.5a5 5 0 1 1 7 0M5.6 16.4a9 9 0 1 1 12.8 0";

/** The way of the message, from its sender over the repeaters to whoever heard it. */
function telemetryStops({ values, position, from, mine }) {
  const { about, via, hops } = values;
  const own = about === state.radio.name;
  const contact = state.people.contacts.filter((p) => p.radio_name === about);
  const at = own ? me() : contact.length === 1 && contact[0].lat !== null ? contact[0] : null;
  const between = via ? readPath(via.join(" ")) : Array.from({ length: hops ?? 0 }, () => ({ name: "Repeater not known", lat: null, lon: null }));
  const end = position ? { lat: position[0], lon: position[1] } : mine ? me() : null;
  return [{ name: own ? "You" : who(about), lat: at?.lat ?? null, lon: at?.lon ?? null }, ...between, { name: mine ? "You" : who(from) || "Whoever heard it", lat: end?.lat ?? null, lon: end?.lon ?? null }];
}

const telemetryTitle = ({ values }) => (values.about === state?.radio.name ? "Heard you" : `Heard ${who(values.about)}`);

/** Straight from sender to receiver if both places are known, or else what the receiver wrote. */
function telemetryKm(report) {
  const stops = telemetryStops(report);
  const [a, b] = [stops[0], stops.at(-1)];
  if (a.lat !== null && b.lat !== null) return `${kilometres(distance(a, b))} apart`;
  return report.values.km ? `about ${kilometres(report.values.km)}` : "";
}

function telemetryBody(report) {
  const { values } = report;
  const parts = [];
  const row = (name, ...content) => make("div", {}, make("span", { textContent: name }), make("b", {}, ...content));
  if (values.hops !== undefined) {
    if (values.hops) parts.push(make("div", { className: "telemetry-way" }, trail(telemetryStops(report))));
    parts.push(row("Route", hopWords(values.hops)));
  }
  if (values.snr !== undefined) {
    const [count, word] = strength(values.snr);
    parts.push(row("Signal there", bars(count), `${word} ${decibels(values.snr)}`));
  }
  const km = telemetryKm(report);
  if (km) parts.push(row("Distance", capital(km)));
  if (values.heard_at) parts.push(row("Heard at", values.heard_at));
  const known = (values.via ? readPath(values.via.join(" ")) : []).map((stop, i) => (stop.name === "Unknown repeater" ? values.via[i] : stop.name));
  return [make("div", { className: "at-a-glance" }, ...parts), ...(known.length ? [make("small", { textContent: `Via ${known.join(" → ")}` })] : [])];
}

/** On the map: who heard it, and how well. */
const telemetryLabel = (s, you = "You") => [s.mine ? you : who(s.from) || chatOf(s)?.title || "Someone", s.values.hops === undefined ? "" : s.values.hops ? `${s.values.hops} ${s.values.hops === 1 ? "hop" : "hops"}` : "direct", s.values.snr === undefined ? "" : decibels(s.values.snr)].filter(Boolean).join(" · ");

const telemetryAbout = (m) => (m.code ? services.filter((s) => s.kind === "telemetry" && s.values.code === m.code && s.conversation_id === m.conversation_id) : []);

/** Below a message: what others said about how it arrived, and the way to say so yourself. */
function telemetryParts(m) {
  const about = telemetryAbout(m);
  const parts = about.map((s) => make("button", { type: "button", className: "got-it heard-by", title: "How it arrived", onclick: () => showBulletin(s) }, draw("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, draw("path", { d: TELEMETRY_ICON })), `Heard by ${telemetryLabel(s, "you")}`));
  const open = conversation();
  if (ADVANCED && m.direction === "in" && !m.service && !m.invite && !m.receipt && open?.can_send && (m.hops !== null || m.snr !== null) && !about.some((s) => s.mine)) {
    parts.push(make("button", { type: "button", className: "got-it aside", title: "Tell them how it arrived here", data: { focus: `telemetry ${m.id}` }, onclick: () => showTelemetry(m) }, draw("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, draw("path", { d: TELEMETRY_ICON })), "Telemetry"));
  }
  return parts;
}

function showTelemetry(m) {
  const { radio } = state;
  // Only from their own radio: the distance to a repeater on the way would mislead them.
  const contact = state.people.contacts.find((p) => m.conversation_id === `dm-${p.public_key}`);
  const [start, end] = telemetryStops({ values: { about: contact?.radio_name ?? m.sender_name }, mine: true });
  const far = start.lat === null || end.lat === null ? null : distance(start, end);
  const tick = (words, about, checked, possible = true) => {
    const input = make("input", { type: "checkbox", checked: checked && possible, disabled: !possible });
    return { input, row: make("label", { className: "switch" }, input, make("span", {}, make("b", { textContent: words }), make("small", { textContent: about }))) };
  };
  const way = Boolean(m.path) && m.path.split(" ").length === m.hops;
  const hops = tick("Hops", m.hops === null ? "Not known" : hopWords(m.hops), true, m.hops !== null);
  const signal = tick("Signal", m.snr === null ? "Not known" : `${strength(m.snr)[1]} ${decibels(m.snr)}, at your radio`, true, m.snr !== null);
  const route_ = tick("Which repeaters", way ? readPath(m.path).map((r) => r.name).join(" → ") : m.hops ? "Not known" : "None, it came directly", true, way);
  const reach = tick("Distance", far ? `${kilometres(far)} from their radio` : "Not known: one of you has not shared a position", true, Boolean(far));
  const spot = tick("Where my radio is", radio.position ? "To about 100 m. It puts you on their map" : "Your radio has no position", radio.shares_position, Boolean(radio.position));
  const place = field("Your area", { value: localStorage.getItem("my area") ?? "", placeholder: "Such as Kitsilano", required: true, maxLength: 30, autocapitalize: "words" });
  const note = field("Anything else?", { maxLength: 60, placeholder: "Antenna on the roof", autocapitalize: "sentences" });
  const text = make("p", { className: "key" });
  const room = make("p", { className: "quiet" });
  const clientId = uuid();
  const wanted = () => ({ hops: hops.input.checked, signal: signal.input.checked, route: route_.input.checked, km: reach.input.checked ? Number(far.toFixed(far < 10 ? 1 : 0)) : null, position: spot.input.checked ? radio.position : null, place: place.input.value.trim(), note: note.input.value });
  let turn = 0;
  const preview = async () => {
    const mine = ++turn;
    const shown_ = await api("POST", `/messages/${m.id}/telemetry`, wanted()).catch(() => null);
    if (mine !== turn || !shown_) return;
    text.textContent = shown_.text;
    const left = shown_.limit - shown_.bytes;
    room.textContent = left < 0 ? `${-left} characters too long. Leave something out.` : route_.input.checked && !shown_.text.includes("via ") ? "There is no room for the repeaters." : "";
    room.classList.toggle("error", left < 0);
  };
  const open = conversation()?.kind === "channel" && conversation().channel_kind !== "private";
  const form = sheetForm("Send telemetry", [make("div", { className: "telemetry-choices" }, hops.row, signal.row, route_.row, reach.row, spot.row), make("div", { className: "two" }, place.row, note.row), ...(open ? [make("p", { className: "warning", textContent: "Strangers can read this. Give your area, not your address." })] : []), make("div", {}, quiet("They will see:"), text, room)],
    () => api("POST", `/messages/${m.id}/telemetry`, { ...wanted(), client_id: clientId }),
    () => {
      localStorage.setItem("my area", place.input.value.trim());
      $("sheet").close();
      refreshServices(0);
      toast("Your telemetry is on its way.");
    });
  form.oninput = preview;
  openSheet(`How ${who(m.sender_name) || conversation()?.title || "their"}${m.sender_name || conversation() ? "’s" : ""} message arrived`, form);
  preview();
}
