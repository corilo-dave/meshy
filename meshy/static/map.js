"use strict";

// The map: a canvas with the shoreline, drawn without the internet. Loaded before
// app.js, which calls startMap() and provides $, make, draw and state.

const KINDS = {
  1: { name: "Person", plural: "People", color: "#e3a83a" },
  2: { name: "Repeater", plural: "Repeaters", color: "#8fae52" },
  3: { name: "Room", plural: "Rooms", color: "#e6e7d8" },
};
const COLOR = { water: "#0b1014", land: "#1b2215", shore: "#56663d", grid: "rgb(163 169 143 / .1)", ring: "rgb(227 168 58 / .3)", quiet: "#a3a98f", ink: "#e6e7d8", halo: "#0d100a" };
const KM_PER_DEGREE = 111.2;

let land = null; // {fill, water, shore} once loaded
let view = null; // {lat, lon, scale}: the middle, and pixels per degree of latitude
let squeeze = 1; // a degree of longitude is this much shorter than one of latitude
let origin = { lat: 0, lon: 0 };
let chosen = null; // public key
let lastTap = null;
let pulse = 0; // when the radio last heard something
let frame = 0;
const hiddenKinds = new Set();

const places = () => state.people.places.filter((p) => KINDS[p.type] && !hiddenKinds.has(p.type));
const mapOpen = () => $("app").classList.contains("mapping");

function me() {
  const position = state.radio.position;
  return position && { lat: position[0], lon: position[1] };
}

function redraw() {
  if (!frame) frame = requestAnimationFrame(paint);
}

// Geography

const radians = (degrees) => (degrees * Math.PI) / 180;

function distance(a, b) {
  const h = Math.sin(radians(b.lat - a.lat) / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(radians(b.lon - a.lon) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function bearing(a, b) {
  const y = Math.sin(radians(b.lon - a.lon)) * Math.cos(radians(b.lat));
  const x = Math.cos(radians(a.lat)) * Math.sin(radians(b.lat)) - Math.sin(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.cos(radians(b.lon - a.lon));
  return Math.round((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

const compass = (degrees) => ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(degrees / 45) % 8];
const kilometres = (km) => (km < 1 ? `${Math.round(km * 1000)} m` : `${km < 10 ? Number(km.toFixed(1)) : Math.round(km)} km`);

function toScreen(p) {
  const { clientWidth, clientHeight } = $("map-canvas");
  return [(p.lon - view.lon) * squeeze * view.scale + clientWidth / 2, (view.lat - p.lat) * view.scale + clientHeight / 2];
}

function toPlace(x, y) {
  const { clientWidth, clientHeight } = $("map-canvas");
  return { lon: view.lon + (x - clientWidth / 2) / squeeze / view.scale, lat: view.lat - (y - clientHeight / 2) / view.scale };
}

async function loadLand() {
  const { scale, box, shapes } = await (await fetch("/static/land.json")).json();
  const [west, south, east, north] = box.map((side) => Math.round(side * scale));
  origin = { lon: (box[0] + box[2]) / 2, lat: (box[1] + box[3]) / 2 };
  squeeze = Math.cos(radians(origin.lat));
  const fill = new Path2D();
  const water = new Path2D();
  const shore = new Path2D();
  const at = (x, y) => [(x / scale - origin.lon) * squeeze, origin.lat - y / scale];
  for (const [level, steps] of shapes) {
    const target = level % 2 ? fill : water;
    let [x, y] = steps;
    const start = [x, y];
    target.moveTo(...at(x, y));
    shore.moveTo(...at(x, y));
    const go = (nx, ny) => {
      // The cut edges of the map are not shoreline.
      const cut = (x === nx && (x === west || x === east)) || (y === ny && (y === south || y === north));
      if (cut) shore.moveTo(...at(nx, ny));
      else shore.lineTo(...at(nx, ny));
      [x, y] = [nx, ny];
    };
    for (let i = 2; i < steps.length; i += 2) {
      go(x + steps[i], y + steps[i + 1]);
      target.lineTo(...at(x, y));
    }
    go(...start);
    target.closePath();
  }
  land = { fill, water, shore };
  redraw();
}

/** Show you and most of the others. A few far away would make everything tiny. */
function fitMap() {
  const points = state.people.places.filter((p) => KINDS[p.type]);
  const middle = me() ?? points[0] ?? origin;
  if (!land) squeeze = Math.cos(radians(middle.lat));
  const near = points.sort((a, b) => distance(middle, a) - distance(middle, b)).slice(0, Math.ceil(points.length * 0.85));
  near.push(middle);
  const lats = near.map((p) => p.lat);
  const lons = near.map((p) => p.lon);
  const [south, north, west, east] = [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)];
  const { clientWidth, clientHeight } = $("map-canvas");
  view = { lat: (south + north) / 2, lon: (west + east) / 2, scale: 1 };
  view.scale = limitScale(Math.min((clientWidth - 90) / Math.max(0.02, (east - west) * squeeze), (clientHeight - 130) / Math.max(0.02, north - south)));
  redraw();
}

const limitScale = (scale) => Math.max(60, Math.min(400000, scale));

function zoom(factor, x = $("map-canvas").clientWidth / 2, y = $("map-canvas").clientHeight / 2) {
  const before = toPlace(x, y);
  view.scale = limitScale(view.scale * factor);
  const after = toPlace(x, y);
  view.lat += before.lat - after.lat;
  view.lon += before.lon - after.lon;
  redraw();
}

// Drawing

function niceStep(least) {
  const power = 10 ** Math.floor(Math.log10(least));
  return [1, 2, 5, 10].map((n) => n * power).find((n) => n >= least);
}

function paint(now) {
  frame = 0;
  const canvas = $("map-canvas");
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!state || !mapOpen() || !width) return;
  if (!view) return fitMap();
  const ratio = devicePixelRatio || 1;
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const c = canvas.getContext("2d");
  const font = getComputedStyle(document.documentElement).getPropertyValue("--label");
  c.setTransform(ratio, 0, 0, ratio, 0, 0);
  c.fillStyle = COLOR.water;
  c.fillRect(0, 0, width, height);

  if (land) {
    const [x, y] = toScreen(origin);
    c.save();
    c.translate(x, y);
    c.scale(view.scale, view.scale);
    c.fillStyle = COLOR.land;
    c.fill(land.fill);
    c.fillStyle = COLOR.water;
    c.fill(land.water);
    c.strokeStyle = COLOR.shore;
    c.lineWidth = 1.2 / view.scale;
    c.lineJoin = "round";
    c.stroke(land.shore);
    c.restore();
  }
  drawGrid(c, width, height, font);

  const home = me();
  const target = state.people.places.find((p) => p.public_key === chosen);
  const taken = []; // boxes that names must not cover
  if (home) {
    drawRings(c, width, height, home, font, taken);
    if (target) {
      c.strokeStyle = COLOR.ink;
      c.setLineDash([6, 5]);
      c.lineWidth = 1.5;
      c.beginPath();
      c.moveTo(...toScreen(home));
      c.lineTo(...toScreen(target));
      c.stroke();
      c.setLineDash([]);
    }
  }

  // Bigger things to tap and read come last, so they are on top.
  const order = [2, 3, 1];
  const shownPlaces = places().sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
  for (const p of shownPlaces) {
    const [x, y] = toScreen(p);
    if (x < -20 || y < -20 || x > width + 20 || y > height + 20) continue;
    drawMarker(c, p.type, x, y);
    taken.push([x - 7, y - 7, x + 7, y + 7]);
  }
  if (home) {
    const [x, y] = toScreen(home);
    drawHome(c, x, y, now);
    label(c, "You", x, y, taken, font, true);
  }
  if (target) {
    const [x, y] = toScreen(target);
    c.strokeStyle = COLOR.ink;
    c.lineWidth = 2;
    c.beginPath();
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      c.moveTo(x + sx * 13, y + sy * 7);
      c.lineTo(x + sx * 13, y + sy * 13);
      c.lineTo(x + sx * 7, y + sy * 13);
    }
    c.stroke();
    label(c, target.name, x, y, taken, font, true);
  }
  for (const p of shownPlaces.reverse()) {
    const [x, y] = toScreen(p);
    if (p !== target && x > 0 && y > 0 && x < width && y < height) label(c, p.name, x, y, taken, font, false);
  }
}

function drawGrid(c, width, height, font) {
  const step = niceStep(110 / view.scale);
  const first = toPlace(0, height);
  const last = toPlace(width, 0);
  const digits = Math.max(0, Math.ceil(-Math.log10(step)));
  c.strokeStyle = COLOR.grid;
  c.fillStyle = COLOR.quiet;
  c.lineWidth = 1;
  c.font = `11px ${font}`;
  c.textBaseline = "bottom";
  c.beginPath();
  for (let i = Math.ceil(first.lat / step); i * step <= last.lat; i++) {
    const y = Math.round(toScreen({ lat: i * step, lon: 0 })[1]) + 0.5;
    c.moveTo(0, y);
    c.lineTo(width, y);
    if (y > 24) c.fillText(`${Math.abs(i * step).toFixed(digits)}°${i < 0 ? "S" : "N"}`, 6, y - 2);
  }
  for (let i = Math.ceil(first.lon / step); i * step <= last.lon; i++) {
    const x = Math.round(toScreen({ lat: 0, lon: i * step })[0]) + 0.5;
    c.moveTo(x, 0);
    c.lineTo(x, height);
    if (x > 60) c.fillText(`${Math.abs(i * step).toFixed(digits)}°${i < 0 ? "W" : "E"}`, x + 4, 16);
  }
  c.stroke();
}

function drawRings(c, width, height, home, font, taken) {
  const [x, y] = toScreen(home);
  const pixels = view.scale / KM_PER_DEGREE;
  const step = niceStep(75 / pixels);
  c.strokeStyle = COLOR.ring;
  c.lineWidth = 1;
  c.font = `12px ${font}`;
  c.textBaseline = "middle";
  c.textAlign = "center";
  for (let i = 1; i <= 8; i++) {
    const radius = i * step * pixels;
    if (radius > Math.hypot(width, height) * 1.5) break;
    c.beginPath();
    c.arc(x, y, radius, 0, Math.PI * 2);
    c.stroke();
    const text = kilometres(i * step);
    const half = c.measureText(text).width / 2 + 4;
    c.fillStyle = COLOR.halo;
    c.fillRect(x - half, y - radius - 8, half * 2, 16);
    c.fillStyle = COLOR.quiet;
    c.fillText(text, x, y - radius);
    taken.push([x - half, y - radius - 8, x + half, y - radius + 8]);
  }
  c.textAlign = "left";
}

function markerPath(c, type, x, y) {
  c.beginPath();
  if (type === 1) c.arc(x, y, 6, 0, Math.PI * 2);
  else if (type === 2) {
    c.moveTo(x, y - 6);
    c.lineTo(x + 6, y);
    c.lineTo(x, y + 6);
    c.lineTo(x - 6, y);
    c.closePath();
  } else c.rect(x - 5, y - 5, 10, 10);
}

function drawMarker(c, type, x, y) {
  markerPath(c, type, x, y);
  c.strokeStyle = COLOR.halo;
  c.lineWidth = 4;
  c.stroke();
  c.fillStyle = KINDS[type].color;
  c.fill();
}

function drawHome(c, x, y, now) {
  const age = (now - pulse) / 1400;
  if (pulse && age < 1 && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    c.strokeStyle = `rgb(227 168 58 / ${1 - age})`;
    c.lineWidth = 2;
    c.beginPath();
    c.arc(x, y, 12 + Math.max(0, age) * 45, 0, Math.PI * 2);
    c.stroke();
    redraw();
  }
  for (const [color, line] of [[COLOR.halo, 5], [COLOR.ink, 2]]) {
    c.strokeStyle = color;
    c.lineWidth = line;
    c.beginPath();
    c.arc(x, y, 9, 0, Math.PI * 2);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      c.moveTo(x + dx * 5, y + dy * 5);
      c.lineTo(x + dx * 14, y + dy * 14);
    }
    c.stroke();
  }
}

/** Write a name beside its marker, unless it would cover something. */
function label(c, name, x, y, taken, font, always) {
  c.font = `${always ? "bold 14px" : "13px"} ${font}`;
  c.textBaseline = "middle";
  const text = name.length > 24 ? `${name.slice(0, 23)}…` : name;
  const width = c.measureText(text).width;
  const gap = always ? 18 : 11;
  const spots = [[x + gap, y], [x - gap - width, y], [x - width / 2, y - gap - 5], [x - width / 2, y + gap + 5]];
  const { clientWidth } = $("map-canvas");
  const free = spots.find(([left, middle]) => left > 4 && left + width < clientWidth - 4 && !taken.some((t) => left < t[2] && left + width > t[0] && middle - 8 < t[3] && middle + 8 > t[1]));
  const spot = free ?? (always ? spots[0] : null);
  if (!spot) return;
  taken.push([spot[0], spot[1] - 8, spot[0] + width, spot[1] + 8]);
  c.strokeStyle = COLOR.halo;
  c.lineWidth = 4;
  c.lineJoin = "round";
  c.strokeText(text, ...spot);
  c.fillStyle = COLOR.ink;
  c.fillText(text, ...spot);
}

// Choosing a place

function choosePlace(key, centre = false) {
  chosen = key;
  const p = state.people.places.find((place) => place.public_key === key);
  $("map-find").value = p ? key : "";
  $("map-card").hidden = !p;
  if (p) {
    const home = me();
    const facts = [KINDS[p.type].name];
    if (home) {
      const degrees = bearing(home, p);
      facts.push(`${kilometres(distance(home, p))} ${compass(degrees)} (${degrees}°)`);
    }
    if (p.last_advert) facts.push(`announced ${dayName(p.last_advert)}`);
    const card = [make("b", { textContent: p.name || "No name" }), make("p", { textContent: facts.join(" · ") }), make("p", {}, ...route(p.hops))];
    if (p.type === 1) card.push(make("button", { type: "button", className: "primary", textContent: "Message", onclick: () => startDirect(p) }));
    $("map-card").replaceChildren(...card);
    if (centre) {
      Object.assign(view, { lat: p.lat, lon: p.lon });
      view.scale = Math.max(view.scale, 3000);
    }
  }
  redraw();
}

function tapMap(x, y) {
  const near = places()
    .map((p) => ({ p, d: Math.hypot(toScreen(p)[0] - x, toScreen(p)[1] - y) }))
    .filter(({ d }) => d < 24)
    .sort((a, b) => a.d - b.d)
    .map(({ p }) => p.public_key);
  // Radios can share a place. Tapping again goes to the next one there.
  const again = lastTap && Math.hypot(lastTap[0] - x, lastTap[1] - y) < 12;
  const next = again && near.includes(chosen) ? near[(near.indexOf(chosen) + 1) % near.length] : near[0];
  lastTap = [x, y];
  choosePlace(next ?? null);
}

/** Refresh what the map knows, after contacts or the radio have changed. */
function updateMap() {
  if (!state) return;
  const all = state.people.places.filter((p) => KINDS[p.type]);
  $("map-find").replaceChildren(
    make("option", { value: "", textContent: "Find a radio…" }),
    ...all.map((p) => make("option", { value: p.public_key, textContent: `${p.name || "No name"} (${KINDS[p.type].name.toLowerCase()})` })),
  );
  const total = state.people.contacts.length + state.people.others.repeaters + state.people.others.rooms;
  const missing = total - all.length;
  const notes = [`${all.length} radios on the map`];
  if (missing > 0) notes.push(`${missing} share no position`);
  if (!me()) notes.push("yours has no position set");
  $("map-about").textContent = notes.join(" · ");
  $("map-kinds").replaceChildren(
    ...Object.entries(KINDS).map(([type, kind]) => {
      const icon = draw("svg", { viewBox: "-8 -8 16 16", "aria-hidden": "true" });
      Object.assign(icon.style, { fill: kind.color, stroke: "none" });
      icon.append({ 1: () => draw("circle", { r: 6 }), 2: () => draw("path", { d: "M0-7 7 0 0 7-7 0z" }), 3: () => draw("rect", { x: -5.5, y: -5.5, width: 11, height: 11 }) }[type]());
      const count = all.filter((p) => p.type === Number(type)).length;
      const button = make("button", { type: "button", ariaPressed: String(!hiddenKinds.has(Number(type))) }, icon, `${kind.plural} ${count}`);
      button.onclick = () => {
        if (!hiddenKinds.delete(Number(type))) hiddenKinds.add(Number(type));
        button.ariaPressed = String(!hiddenKinds.has(Number(type)));
        redraw();
      };
      return button;
    }),
  );
  choosePlace(all.some((p) => p.public_key === chosen) ? chosen : null);
}

function heardOnMap() {
  pulse = performance.now();
  redraw();
}

function openMap() {
  if (!land) loadLand().catch(() => {}); // without the shoreline, the rest still works
  redraw();
}

function startMap() {
  const canvas = $("map-canvas");
  const fingers = new Map();
  let moved = 0;
  canvas.onpointerdown = (event) => {
    canvas.setPointerCapture(event.pointerId);
    if (!fingers.size) moved = 0;
    else moved = 99;
    fingers.set(event.pointerId, [event.offsetX, event.offsetY]);
  };
  canvas.onpointermove = (event) => {
    const before = fingers.get(event.pointerId);
    if (!before || !view) return;
    const now = [event.offsetX, event.offsetY];
    const other = [...fingers].find(([id]) => id !== event.pointerId)?.[1];
    fingers.set(event.pointerId, now);
    moved += Math.hypot(now[0] - before[0], now[1] - before[1]);
    if (moved < 6) return;
    const share = other ? 0.5 : 1; // each of two fingers moves the middle by half
    view.lon -= ((now[0] - before[0]) * share) / squeeze / view.scale;
    view.lat += ((now[1] - before[1]) * share) / view.scale;
    if (other) {
      const spread = (p) => Math.max(10, Math.hypot(p[0] - other[0], p[1] - other[1]));
      zoom(spread(now) / spread(before), (now[0] + other[0]) / 2, (now[1] + other[1]) / 2);
    }
    redraw();
  };
  canvas.onpointerup = (event) => {
    fingers.delete(event.pointerId);
    if (moved < 6 && view) tapMap(event.offsetX, event.offsetY);
  };
  canvas.onpointercancel = (event) => fingers.delete(event.pointerId);
  canvas.addEventListener("wheel", (event) => {
    event.preventDefault();
    if (view) zoom(Math.exp(-Math.max(-150, Math.min(150, event.deltaY)) / 300), event.offsetX, event.offsetY);
  }, { passive: false });
  $("map-in").onclick = () => zoom(1.6);
  $("map-out").onclick = () => zoom(1 / 1.6);
  $("map-fit").onclick = fitMap;
  $("map-find").onchange = (event) => {
    const p = state.people.places.find((place) => place.public_key === event.target.value);
    if (p) hiddenKinds.delete(p.type);
    chosen = p?.public_key ?? null;
    updateMap();
    choosePlace(chosen, true);
  };
  new ResizeObserver(redraw).observe(canvas);
}
