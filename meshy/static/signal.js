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
  if (placed.length > 1 && !isSelected({ route: { id } })) {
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
    const length = lengthWords(stops);
    const words = [hopWords(m.hops), length].filter(Boolean).join(" · ");
    const button = make("button", { type: "button", className: "detail trail", ariaLabel: `Route: ${words}` }, trail(stops), make("span", {}, hopWords(m.hops), ...(length ? [make("span", { className: "way-length", textContent: ` · ${length}` })] : [])));
    const item = () => (stops.filter((stop) => stop.lat !== null).length > 1 ? { route: { title: `Route from ${stops[0].name}`, stops, id: m.id } } : null);
    tieToMap(button, item);
    button.onclick = () => {
      const title = `Route from ${stops[0].name}`;
      const way = stopsOf(m);
      if (!mapOpen() || !item()) return showRoute(title, way, m.id);
      selectOnMap(item());
    };
    parts.push(button, ...(item() ? [mapButton(item, item().route.title)] : []));
  }
  return parts;
}

/** Time, signal and route stay on one line. If they don't fit, the drawing of the hops goes first,
 *  then the distance. Everything is measured before anything changes, because there can be many. */
function fitHeardLines(lines) {
  let left = [...lines];
  for (const line of left) line.classList.remove("no-drawing", "no-length");
  for (const less of ["no-drawing", "no-length"]) {
    left = left.filter((line) => line.scrollWidth > line.clientWidth);
    for (const line of left) line.classList.add(less);
  }
}

const allHeardLines = () => $("messages").querySelectorAll(".heard-line");
// Both run before the page is painted, so nothing is seen to jump.
new MutationObserver((changes) => fitHeardLines(changes.flatMap(({ addedNodes }) => [...addedNodes].flatMap((one) => [...(one.querySelectorAll?.(".heard-line") ?? [])])))).observe($("messages"), { childList: true });
let heardWidth = 0;
new ResizeObserver(([{ contentRect }]) => {
  if (contentRect.width === heardWidth) return;
  heardWidth = contentRect.width;
  fitHeardLines(allHeardLines());
}).observe($("messages"));
document.fonts?.ready.then(() => fitHeardLines(allHeardLines()));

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
