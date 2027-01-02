"use strict";

// Signal and hops: below each message, in a sheet, and as the charts of My equipment.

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
  const contact = contactIn(m.conversation_id);
  const sender = { name: contact?.name || who(m.sender_name) || "Sender", lat: contact?.lat ?? null, lon: contact?.lon ?? null };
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

/** Every stop, with the gaps between them drawn to scale. */
function routeList(stops) {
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
  return list;
}

/** Shown and hidden by the same button. `id` is what the chat and the map both know the route by. */
function routeButton(title, stops, id) {
  if (stops.filter((stop) => stop.lat !== null).length < 2) return [];
  const item = { route: { title, stops, id } };
  const on = isSelected(item);
  return [make("button", { type: "button", className: on ? "secondary" : "primary", textContent: on ? "Take it off the map" : "Show on the map", onclick: () => {
    $("sheet").close();
    on ? selectOnMap(item) : routeOnMap(title, stops, id);
  } })];
}

const routeNote = () => quiet("Repeaters are named by the start of their key, so a name here is a close match, not a certainty. Distances are straight lines between the positions they share.");

function showRoute(title, stops, id) {
  openSheet(title, make("p", { textContent: [hopWords(stops.length - 2), lengthWords(stops)].filter(Boolean).join(" · ") }), ...routeButton(title, stops, id), routeList(stops), routeNote());
}

/** Everything about the way of one message, behind the few words below it (the owner's feedback: a calm
 *  line, and more behind each thing). */
function showArrived(m) {
  const stops = m.hops === null ? null : stopsOf(m);
  const row = (name, ...content) => make("div", {}, make("span", { textContent: name }), make("b", {}, ...content));
  const facts = [row("Time", clock(m.created_at))];
  if (m.snr !== null) {
    const [count, word] = strength(m.snr);
    facts.push(row(m.hops ? "Signal from the last repeater" : "Signal at your radio", bars(count), `${word} ${decibels(m.snr)}`));
  }
  if (stops) facts.push(row("Route", hopWords(m.hops)), ...(lengthWords(stops) ? [row("Distance", capital(lengthWords(stops)))] : []));
  const from = stops?.[0].name ?? (who(m.sender_name) || conversation()?.title);
  openSheet("How it arrived", quiet(`The message from ${from}.`), make("div", { className: "at-a-glance" }, ...facts),
    ...(stops ? [...routeButton(`Route from ${from}`, stops, m.id), ...(canTell(m) ? [other("Tell them how it arrived", () => showTelemetry(m))] : []), routeList(stops), ...(m.hops ? [routeNote()] : [])]
      : [quiet("The way that it took is not known."), ...(canTell(m) ? [other("Tell them how it arrived", () => showTelemetry(m))] : [])]));
}

const MAST = "M12 9v12M8.5 21h7M8.5 10.5a4.5 4.5 0 0 1 0-6M15.5 4.5a4.5 4.5 0 0 1 0 6M5.5 13a8.5 8.5 0 0 1 0-11M18.5 2a8.5 8.5 0 0 1 0 11";

/** Below a message of ours: lit once we heard a repeater pass it on, and dim until then (the owner's
 *  wish). Pressing it shows which ones. */
function passedMark(m) {
  if (["queued", "sending"].includes(m.status) || conversation()?.device || (m.status === "failed" && conversation()?.kind === "channel")) return [];
  const count = m.passed?.length ?? 0;
  const words = count ? `Passed on by ${countWords(count, "repeater", "repeaters")}` : "No repeater heard passing it on yet";
  return [make("button", { type: "button", className: `passed${count ? " lit" : ""}`, title: words, ariaLabel: `${words}. Show more`, data: { focus: `passed ${m.id}` }, onclick: () => showPassed(m) }, lineIcon(MAST), ...(count > 1 ? [String(count)] : []))];
}

/** What is known of the way of our own message: who passed it on, how well we heard them, and how far
 *  away they are. Nobody tells us more than that. */
function showPassed(m) {
  const count = m.passed?.length ?? 0;
  const home = me();
  const repeater = (key) => {
    const [stop] = key ? readPath(key) : [{ name: "A repeater that did not say which", lat: null, lon: null }];
    const snr = m.passed_snr?.[key];
    const [level, word] = snr === undefined ? [] : strength(snr);
    const about = [stop.name === "Unknown repeater" ? `Its key begins with ${key}` : "", home && stop.lat !== null ? `${kilometres(distance(home, stop))} ${inFull[compass(bearing(home, stop))]} of you` : "", level ? `${word} signal, ${decibels(snr)}` : ""].filter(Boolean);
    return make("li", {}, lineIcon(MAST), make("div", {}, bold(stop.name), make("small", { textContent: about.join(" · ") })), ...(level ? [bars(level)] : []));
  };
  openSheet("How it went out", make("div", { className: "at-a-glance" }, ...[["Time", clock(m.created_at)], ["State", STATUS[m.status]], ["Passed on by", count ? countWords(count, "repeater", "repeaters") : "None heard"]].map(([name, value]) => make("div", {}, make("span", { textContent: name }), make("b", { textContent: value })))),
    ...(count ? [make("ul", { className: "passed-by" }, ...m.passed.map(repeater))] : []),
    quiet(count ? "Your radio heard this, so your message got out. It does not mean that anybody read it." : `Your radio has not heard a repeater send it on. ${m.status === "delivered" ? "But their radio confirmed it, so it arrived." : "That proves nothing: it can arrive directly, or by a repeater that is too far away for you to hear."}`),
    ...(count ? [quiet("Repeaters are named by the start of their key, so a name here is a close match, not a certainty.")] : []));
}

/** Below a message: how well it was heard and over how many hops, as one button. */
function signalDetail(m) {
  if (!ADVANCED || (m.snr === null && m.hops === null)) return [];
  const [count, word] = m.snr === null ? [0, ""] : strength(m.snr);
  const words = [word, m.hops === null ? "" : hopWords(m.hops)].filter(Boolean).join(" · ");
  const button = make("button", { type: "button", className: "detail arrived", title: "How it arrived", ariaLabel: `${words}. How it arrived`, data: { focus: `arrived ${m.id}` } }, ...(count ? [bars(count)] : []), words);
  button.onclick = () => showArrived(m);
  return [tieToMap(button, () => ({ route: { id: m.id } }))]; // it is marked while its route is lit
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

/** What the shades mean. No words like "fainter": on a dark page the fewest hops are the lightest. */
function hopKey(signals) {
  const known = signals.map((s) => s.hops).filter((hops) => hops !== null);
  const [least, most] = [Math.min(...known), Math.max(...known)];
  return make("p", { className: "hop-key" },
    ...(!known.length ? [] : least === most ? [make("i"), `All ${hopWords(least).toLowerCase()}`] : [hopWords(least), make("i", { className: "range" }), hopWords(most)]),
    ...(known.length < signals.length ? [make("span", {}, make("i", { className: "unknown" }), "Hops not known")] : []));
}

const SHOWN = 48;
const recentSignals = () => state.signals.filter((s) => s.snr !== null).slice(-SHOWN);

function drawSignals() {
  if (!equipmentOpen()) return;
  const recent = recentSignals();
  const low = signalFloor();
  const high = 15;
  const height = (snr) => Math.max(3, Math.min(100, ((snr - low) / (high - low)) * 100));
  const latest = recent.at(-1);
  $("signal-about").textContent = latest
    ? `Last ${recent.length} transmissions heard. Latest: ${strength(latest.snr)[1].toLowerCase()}, ${decibels(latest.snr)}.`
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
  $("signal-key").replaceChildren(...(recent.length ? [hopKey(recent)] : []));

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
