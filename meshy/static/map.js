"use strict";

// The map: a canvas with the shoreline, drawn without the internet. Loaded before
// app.js, which calls startMap() and provides $, make, draw and state.

const NIGHT = THEME === "dark";
const COLOR = NIGHT
  ? { person: "#f0a3b8", repeater: "#5f9fe0", room: "#e6e5dc", sensor: "#86c98f", water: "#0c1824", land: "#191c1e", shore: "#4a555d", grid: "rgb(160 165 163 / .1)", ring: "rgb(240 163 184 / .3)", pulse: "240 163 184", quiet: "#a0a5a3", ink: "#e6e5dc", halo: "#0c0e10", route: "#dba23f", alert: "#ff9a45", onAlert: "#17130a", onPerson: "#17130a" }
  : { person: "#a8345f", repeater: "#2f6f9f", room: "#25332c", sensor: "#2f7d4f", water: "#c7dde2", land: "#f6f5f0", shore: "#8fa9a6", grid: "rgb(37 51 44 / .07)", ring: "rgb(168 52 95 / .35)", pulse: "168 52 95", quiet: "#4f6057", ink: "#25332c", halo: "#ffffff", route: "#5b3f8c", alert: "#c2500a", onAlert: "#ffffff", onPerson: "#ffffff" };
const KINDS = {
  1: { name: "Person", plural: "People", color: COLOR.person },
  2: { name: "Repeater", plural: "Repeaters", color: COLOR.repeater },
  3: { name: "Room", plural: "Rooms", color: COLOR.room },
  4: { name: "Sensor", plural: "Sensors", color: COLOR.sensor },
};
const EARTH_KM = 40075; // around the equator

let land = null; // {fill, water, shore} once loaded
// The middle, as fractions of a square world (Web Mercator), and that world's width in
// pixels. The street map uses the same system, so both line up.
let view = null; // {x, y, size}
let origin = { lat: 0, lon: 0 };
let streets = null; // the MapLibre map, once it is ready
let streetsAsked = false;
let chosen = null; // public key
let lastTap = null;
// What was picked in a chat: {report} or {route: {title, stops, id of the message}}
let kept = []; // stays lit until it is cleared, the latest last
let hovered = null; // only while the mouse is on it
let viewBefore = null; // where the map was before it moved for that
let pulse = 0; // when the radio last heard something
let frame = 0;
// What was turned off. Not remembered: when the page opens, nothing is missing.
const hiddenKinds = new Set();
const hiddenChats = new Set();
let showReaches = true;

const places = () => state.people.places.filter((p) => KINDS[p.type] && !hiddenKinds.has(p.type));
const mapOpen = () => $("app").classList.contains("map-open");

function me() {
  const position = state.radio.position;
  return position && { lat: position[0], lon: position[1] };
}

function redraw() {
  if (!frame) frame = requestAnimationFrame(paint);
}

// The open chat, on the map

const FAINT = 0.3; // what has nothing to do with the open chat
let related = null; // {id, keys, stops, words}, or null if no chat is open
let groupKeys = { id: null, keys: [] };
let fitUntil = 0; // a chat that was just opened may move the map, until it is touched

/** Who the owner knows to be in the open group: those they matched to a name, or marked. */
async function relateGroup() {
  const c = conversation();
  if (!ADVANCED || c?.channel_kind !== "private" || !c.active) return;
  const people = await api("GET", `/channels/${c.id}/people`).catch(() => null);
  if (!people || c.id !== current) return;
  const keys = people.invited.filter((p) => p.marked_at || p.matched.length).map((p) => p.public_key);
  const matched = people.heard.map((name) => name.match?.public_key).filter(Boolean);
  groupKeys = { id: c.id, keys: [...new Set([...keys, ...matched])] };
  relateMap();
}

/** Finds what belongs to the open chat. A name in a channel proves nothing, so it is never
 *  taken for a contact: a channel only has its bulletins and the way its latest message came. */
function relateMap(opened = false) {
  if (!ADVANCED || !state) return;
  const c = conversation();
  if (!c) {
    if (opened) forgetShown();
    related = readingNow()?.position && !readingNow().removed ? { id: null, bulletin: reading.id, keys: new Set(), placed: [], stops: readingNow().kind === "telemetry" ? telemetryStops(readingNow()) : [], words: reportWords(readingNow()) } : null;
    mapWords();
    return redraw();
  }
  if (opened) {
    fitUntil = performance.now() + 2000;
    forgetShown();
    if (c.channel_kind === "private") relateGroup();
  }
  const keys = c.public_key ? [c.public_key] : groupKeys.id === c.id ? groupKeys.keys : [];
  const placed = state.people.places.filter((p) => keys.includes(p.public_key));
  const latest = [...shown.values()].filter((m) => m.direction === "in" && m.hops !== null).sort((a, b) => b.id - a.id)[0];
  const stops = latest ? stopsOf(latest) : [];
  const bulletins = mappable().filter((s) => s.conversation_id === c.id);
  const words = [];
  const home = me();
  if (c.public_key) words.push(!placed.length ? "shares no position" : home ? `${kilometres(distance(home, placed[0]))} ${compass(bearing(home, placed[0]))}` : "on the map");
  else if (keys.length) words.push(`${placed.length} of ${keys.length} people you know here share a position`);
  if (latest) words.push(latest.hops ? `latest message took ${hopWords(latest.hops)}` : "latest message came directly");
  if (bulletins.length) words.push(`${bulletins.length} ${bulletins.length === 1 ? "bulletin" : "bulletins"}`);
  related = { id: c.id, keys: new Set(keys), placed, stops, words: [c.title, ...words].join(" · ") };
  mapWords();
  const points = [...placed, ...bulletins, ...stops.filter((stop) => stop.lat !== null && stop.name !== "You")];
  if (points.length && mapOpen() && $("map-canvas").clientWidth && performance.now() < fitUntil) fitTo([...(home ? [home] : []), ...points]);
  redraw();
}

const isRelated = (p) => p.public_key === chosen || (!lit().length && related.keys.has(p.public_key)) || (lit().length ? litRoutes().flatMap((way) => way.stops) : related.stops).some((stop) => stop.lat !== null && stop.lat === p.lat && stop.lon === p.lon);

/** The line under the heading: the open chat, or else what the map shows. */
function mapWords() {
  if (hovered) return ($("map-about").textContent = hovered.spot ? spotWords(hovered.spot) : hovered.report ? reportWords(hovered.report) : hovered.route.title);
  if (related) return ($("map-about").textContent = related.words);
  const all = state.people.places.filter((p) => KINDS[p.type]);
  const missing = state.people.contacts.length + state.people.others.repeaters + state.people.others.rooms - all.length;
  const notes = [`${all.length} radios on the map`];
  if (missing > 0) notes.push(`${missing} share no position`);
  if (!me()) notes.push("yours has no position set");
  $("map-about").textContent = notes.join(" · ");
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

const worldX = (lon) => (lon + 180) / 360;
const worldY = (lat) => (1 - Math.asinh(Math.tan(radians(Math.max(-85, Math.min(85, lat))))) / Math.PI) / 2;

function toScreen(p) {
  const { clientWidth, clientHeight } = $("map-canvas");
  return [(worldX(p.lon) - view.x) * view.size + clientWidth / 2, (worldY(p.lat) - view.y) * view.size + clientHeight / 2];
}

function toPlace(x, y) {
  const { clientWidth, clientHeight } = $("map-canvas");
  return placeAt(view.x + (x - clientWidth / 2) / view.size, view.y + (y - clientHeight / 2) / view.size);
}

const placeAt = (x, y) => ({ lon: x * 360 - 180, lat: (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI });

/** Keep the zoom sensible and the poles outside the screen. */
function limitView() {
  const { clientHeight } = $("map-canvas");
  view.size = Math.max(512, clientHeight, Math.min(512 * 2 ** 18, view.size));
  const edge = clientHeight / 2 / view.size;
  view.y = Math.max(edge, Math.min(1 - edge, view.y));
  view.x = Math.max(0, Math.min(1, view.x));
}

async function loadLand() {
  const { scale, box, shapes } = await (await fetch("/static/land.json")).json();
  const [west, south, east, north] = box.map((side) => Math.round(side * scale));
  origin = { lon: (box[0] + box[2]) / 2, lat: (box[1] + box[3]) / 2 };
  const fill = new Path2D();
  const water = new Path2D();
  const shore = new Path2D();
  const [middleX, middleY] = [worldX(origin.lon), worldY(origin.lat)];
  const at = (x, y) => [(worldX(x / scale) - middleX) * LAND_SIZE, (worldY(y / scale) - middleY) * LAND_SIZE];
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

const LAND_SIZE = 100000; // keeps the numbers in the paths large enough to be exact

/** Show you and most of the others. A few far away would make everything tiny. */
function fitMap() {
  const points = [...places(), ...onMap()];
  const middle = me() ?? points[0] ?? origin;
  const near = points.sort((a, b) => distance(middle, a) - distance(middle, b)).slice(0, Math.ceil(points.length * 0.85));
  near.push(middle);
  fitTo(near);
}

function fitTo(near) {
  const xs = near.map((p) => worldX(p.lon));
  const ys = near.map((p) => worldY(p.lat));
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const { clientWidth, clientHeight } = $("map-canvas");
  const small = 0.00005; // about 2 km, for when there is only one place
  view = {
    x: (left + right) / 2,
    y: (top + bottom) / 2,
    size: Math.min((clientWidth - 90) / Math.max(small, right - left), (clientHeight - 130) / Math.max(small, bottom - top)),
  };
  limitView();
  redraw();
}

function zoom(factor, x = $("map-canvas").clientWidth / 2, y = $("map-canvas").clientHeight / 2) {
  const { clientWidth, clientHeight } = $("map-canvas");
  const [dx, dy] = [x - clientWidth / 2, y - clientHeight / 2];
  const [atX, atY] = [view.x + dx / view.size, view.y + dy / view.size];
  view.size *= factor;
  limitView();
  view.x = atX - dx / view.size;
  view.y = atY - dy / view.size;
  limitView();
  redraw();
}

// The street map, for when its files are on the PC. Without them, the shoreline is used.

const LAND_COLORS = NIGHT
  ? {
      background: COLOR.water, earth: "#16191b", water: COLOR.water, glacier: "#22272a",
      park_a: "#1a201d", park_b: "#1a201d", wood_a: "#191f1c", wood_b: "#191f1c", scrub_a: "#191e1c", scrub_b: "#191e1c",
      hospital: "#231c1c", industrial: "#1b1e20", school: "#1d1f22", pedestrian: "#1e2224", sand: "#222220", beach: "#222220",
      aerodrome: "#1c2024", zoo: "#1a201d", military: "#231d1c", runway: "#30363b", buildings: "#1f2426", pier: "#272c2f",
      railway: "#3a4046", boundaries: "#7a6a62",
    }
  : {
      background: COLOR.water, earth: COLOR.land, water: COLOR.water, glacier: "#ffffff",
      park_a: "#dbe8d6", park_b: "#dbe8d6", wood_a: "#e1ebdc", wood_b: "#e1ebdc", scrub_a: "#e8eee2", scrub_b: "#e8eee2",
      hospital: "#f8e4e8", industrial: "#eceae6", school: "#f3ecdf", pedestrian: "#f1eeea", sand: "#f5eeda", beach: "#f5eeda",
      aerodrome: "#e9ebee", zoo: "#dbe8d6", military: "#efe6e2", runway: "#d9dcdf", buildings: "#e6e2db", pier: "#e6e2db",
      railway: "#c2c7c0", boundaries: "#a98f98",
    };
const ROAD_COLORS = NIGHT
  ? { town: "#a0a5a3", label: "#80888a", casing: "#101315", highway: "#5a5a50", major: "#464d52", minor: "#2f363a" }
  : { town: "#3d4d44", label: "#5f6e65", casing: "#dcd9d0", highway: "#f0c3cf", major: "#f8e6c4", minor: "#ffffff" };

function streetFlavor() {
  const flavor = { ...basemaps.namedFlavor(NIGHT ? "black" : "light"), ...LAND_COLORS };
  for (const key of Object.keys(flavor)) {
    if (/_halo$/.test(key)) flavor[key] = COLOR.halo;
    else if (/_label/.test(key)) flavor[key] = /city|country/.test(key) ? ROAD_COLORS.town : ROAD_COLORS.label;
    else if (/casing/.test(key)) flavor[key] = ROAD_COLORS.casing;
    else if (/highway/.test(key)) flavor[key] = ROAD_COLORS.highway;
    else if (/major/.test(key)) flavor[key] = ROAD_COLORS.major;
    else if (/^(tunnel|bridges|minor|link|other)/.test(key)) flavor[key] = ROAD_COLORS.minor;
  }
  return flavor;
}

/** The world in little detail, and the region with every street on top of it. */
function streetStyle() {
  const here = location.origin;
  const source = (name) => ({ type: "vector", url: `pmtiles://${here}/maps/${name}.pmtiles` });
  const layersOf = (name) =>
    basemaps
      .layers(name, streetFlavor(), { lang: "en" })
      // Symbols such as motorway shields and shops would crowd out the radios.
      .filter((layer) => layer.type !== "symbol" || (layer.layout["text-field"] && !/pois|shield|oneway|address/.test(layer.id)))
      .map((layer) => {
        const copy = { ...layer, id: `${name} ${layer.id}`, layout: { ...layer.layout } };
        for (const key of Object.keys(copy.layout)) if (key.startsWith("icon-")) delete copy.layout[key];
        if (name === "region") copy.minzoom = Math.max(6, layer.minzoom ?? 0);
        return copy;
      });
  const names = ["world", "region"].filter((name) => state.maps[name]);
  const all = names.flatMap((name, i) => layersOf(name).filter((layer) => i === 0 || layer.type !== "background"));
  return {
    version: 8,
    glyphs: `${here}/maps/fonts/{fontstack}/{range}.pbf`,
    sources: Object.fromEntries(names.map((name) => [name, source(name)])),
    layers: [...all.filter((layer) => layer.type !== "symbol"), ...all.filter((layer) => layer.type === "symbol")],
  };
}

const loadScript = (src) =>
  new Promise((resolve, reject) => document.head.append(make("script", { src, onload: resolve, onerror: reject })));

async function loadStreets() {
  const [library] = await Promise.all([
    import("/static/vendor/maplibre-gl.mjs"),
    loadScript("/static/vendor/pmtiles.js"),
    loadScript("/static/vendor/basemaps.js"),
  ]);
  library.setWorkerUrl("/static/vendor/maplibre-gl-worker.mjs");
  library.addProtocol("pmtiles", new pmtiles.Protocol().tile);
  const map = new library.Map({
    container: "map-streets",
    style: streetStyle(),
    interactive: false, // the canvas above it handles every touch
    attributionControl: false,
    fadeDuration: 0,
    maxZoom: 20,
  });
  map.once("load", () => {
    streets = map;
    $("map-credit").hidden = false;
    redraw();
  });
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
  if (streets) {
    const middle = placeAt(view.x, view.y);
    streets.jumpTo({ center: [middle.lon, middle.lat], zoom: Math.log2(view.size / 512) });
    streets.redraw(); // now, so that the markers do not lag behind the streets
  }
  const font = getComputedStyle(document.documentElement).getPropertyValue("--label");
  c.setTransform(ratio, 0, 0, ratio, 0, 0);
  c.clearRect(0, 0, width, height);
  if (!streets) {
    c.fillStyle = COLOR.water;
    c.fillRect(0, 0, width, height);
  }
  if (land && !streets) {
    const [x, y] = toScreen(origin);
    c.save();
    c.translate(x, y);
    c.scale(view.size / LAND_SIZE, view.size / LAND_SIZE);
    c.fillStyle = COLOR.land;
    c.fill(land.fill);
    c.fillStyle = COLOR.water;
    c.fill(land.water);
    c.strokeStyle = COLOR.shore;
    c.lineWidth = (1.2 * LAND_SIZE) / view.size;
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

  drawReaches(c);
  for (const { stops } of litRoutes()) drawRoute(c, stops);
  for (const { spot } of lit()) if (spot) drawSpot(c, spot);
  if (related && !lit().length && !target) drawRelated(c, home);
  drawReports(c, font, taken);

  // Bigger things to tap and read come last, so they are on top.
  const order = [2, 4, 3, 1];
  const shownPlaces = places().sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
  // People are what one looks for: whoever the open chat is with, or was chosen, gets a pin.
  const pins = shownPlaces.filter((p) => isPinned(p));
  for (const p of shownPlaces) {
    if (pins.includes(p)) continue;
    const [x, y] = toScreen(p);
    if (x < -20 || y < -20 || x > width + 20 || y > height + 20) continue;
    c.globalAlpha = related && !isRelated(p) ? FAINT : 1;
    if (p.type === 1) drawFace(c, p.name, x, y, FACE, font);
    else drawMarker(c, p.type, x, y);
    c.globalAlpha = 1;
    const half = p.type === 1 ? FACE : 7;
    taken.push([x - half, y - half, x + half, y + half]);
  }
  for (const p of pins) {
    const [x, y] = toScreen(p);
    taken.push([x - PIN, y - PIN_UP - PIN, x + PIN, y + 6]);
  }
  if (home) {
    const [x, y] = toScreen(home);
    drawMyMarker(c, x, y, now);
    label(c, "You", x, y, taken, font, true);
  }
  if (target && !pins.includes(target)) {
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
  // The names that belong to the open chat get their place first.
  const near = (p) => Boolean(related) && isRelated(p);
  for (const p of shownPlaces.reverse().sort((a, b) => near(b) - near(a))) {
    const [x, y] = toScreen(p);
    if (p === target || pins.includes(p) || x < 0 || y < 0 || x > width || y > height) continue;
    c.globalAlpha = related && !near(p) ? FAINT : 1;
    label(c, p.name, x, y, taken, font, related?.keys.has(p.public_key) ?? false, p.type === 1 ? FACE + 5 : 11);
    c.globalAlpha = 1;
  }
  for (const p of pins) drawPin(c, p.name, ...toScreen(p), font);
  drawAlertsOnTop(c, font);
}

/** From you to whoever the open chat is with, and the way its latest message came. */
function drawRelated(c, home) {
  if (home) {
    c.strokeStyle = COLOR.person;
    c.lineWidth = 1.5;
    c.setLineDash([2, 5]);
    c.beginPath();
    for (const p of related.placed) {
      c.moveTo(...toScreen(home));
      c.lineTo(...toScreen(p));
    }
    c.stroke();
    c.setLineDash([]);
  }
  drawRoute(c, related.stops);
}

/** A pin, for a place that someone wrote. */
function drawSpot(c, spot) {
  const [x, y] = toScreen(spot);
  c.beginPath();
  c.arc(x, y - 18, 9, Math.PI * 0.85, Math.PI * 0.15);
  c.lineTo(x, y);
  c.closePath();
  c.fillStyle = COLOR.person;
  c.strokeStyle = COLOR.halo;
  c.lineWidth = 3;
  c.stroke();
  c.fill();
  c.beginPath();
  c.arc(x, y - 18, 3, 0, Math.PI * 2);
  c.fillStyle = COLOR.halo;
  c.fill();
}

/** The way a message took. Dashed where it passed repeaters whose place is not known. */
function drawRoute(c, stops) {
  let last = null;
  let gap = false;
  c.lineCap = "round";
  for (const stop of stops) {
    if (stop.lat === null) {
      gap = true;
      continue;
    }
    if (last) {
      for (const [color, line] of [[COLOR.halo, 6], [COLOR.route, 2.5]]) {
        c.strokeStyle = color;
        c.lineWidth = line;
        c.setLineDash(gap ? [3, 7] : []);
        c.beginPath();
        c.moveTo(...toScreen(last));
        c.lineTo(...toScreen(stop));
        c.stroke();
      }
    }
    last = stop;
    gap = false;
  }
  c.setLineDash([]);
  c.lineCap = "butt";
}

function routeOnMap(title, stops, id) {
  if (!mapOpen()) showPanel("map");
  if (!isKept({ route: { id } })) keepOnMap({ route: { title, stops, id } });
}

function drawGrid(c, width, height, font) {
  const step = niceStep((110 * 360) / view.size);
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
  const pixels = view.size / (EARTH_KM * Math.cos(radians(home.lat)));
  const step = niceStep(75 / pixels);
  if (step > 200) return; // from far away, a circle on this map would be wrong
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
  } else if (type === 4) {
    c.moveTo(x, y - 7);
    c.lineTo(x + 7, y + 5);
    c.lineTo(x - 7, y + 5);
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

const FACE = 12; // pixels, half the size of a person's badge
const PIN = 18; // the same for the head of a pin
const PIN_UP = 32; // how far the head is above its place

const isPinned = (p) => p.type === 1 && (p.public_key === chosen || Boolean(related?.keys.has(p.public_key)));

/** A person, as in the list of chats: a round badge with their initials. */
function drawFace(c, name, x, y, half, font) {
  c.beginPath();
  c.arc(x, y, half, 0, Math.PI * 2);
  c.strokeStyle = COLOR.halo;
  c.lineWidth = 4;
  c.stroke();
  c.fillStyle = COLOR.person;
  c.fill();
  c.fillStyle = COLOR.onPerson;
  c.font = `bold ${Math.round(half * 0.95)}px ${font}`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText(initialsOf(name), x, y + 1);
  c.textAlign = "left";
}

/** A large pin that stands on the place, with the name on a tag. Nothing may cover it. */
function drawPin(c, name, x, y, font) {
  const top = y - PIN_UP;
  // Where it stands
  c.beginPath();
  c.ellipse(x, y, 9, 4, 0, 0, Math.PI * 2);
  c.fillStyle = COLOR.person;
  c.strokeStyle = COLOR.halo;
  c.lineWidth = 3;
  c.stroke();
  c.fill();
  c.beginPath();
  c.arc(x, top, PIN, Math.PI * 0.8, Math.PI * 0.2);
  c.lineTo(x, y);
  c.closePath();
  c.lineJoin = "round";
  c.lineWidth = 6;
  c.stroke();
  c.fill();
  // The name goes to whichever side has room.
  c.font = `bold 15px ${font}`;
  const text = name.length > 24 ? `${name.slice(0, 23)}…` : name;
  const width = c.measureText(text).width + 18;
  const right = x + PIN + 5 + width < $("map-canvas").clientWidth - 4;
  const left = right ? x + PIN + 5 : x - PIN - 5 - width;
  c.beginPath();
  c.roundRect(left, top - 14, width, 28, ADVANCED ? 3 : 14);
  c.lineWidth = 4;
  c.stroke();
  c.fill();
  c.fillStyle = COLOR.onPerson;
  c.textBaseline = "middle";
  c.fillText(text, left + 9, top + 1);
  // The head last, with a light edge inside, as on the badges
  c.beginPath();
  c.arc(x, top, PIN - 3, 0, Math.PI * 2);
  c.strokeStyle = COLOR.onPerson;
  c.lineWidth = 2;
  c.stroke();
  c.font = `bold 15px ${font}`;
  c.textAlign = "center";
  c.fillText(initialsOf(name), x, top + 1);
  c.textAlign = "left";
}

function drawMyMarker(c, x, y, now) {
  const age = (now - pulse) / 1400;
  if (pulse && age < 1 && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    c.strokeStyle = `rgb(${COLOR.pulse} / ${1 - age})`;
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
function label(c, name, x, y, taken, font, always, room = 11) {
  c.font = `${always ? "bold 14px" : "13px"} ${font}`;
  c.textBaseline = "middle";
  const text = name.length > 24 ? `${name.slice(0, 23)}…` : name;
  const width = c.measureText(text).width;
  const gap = always ? 18 : room;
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

const itemKey = (item) => (item.spot ? `spot ${item.spot.id}` : item.report ? `report ${item.report.id}` : `route ${item.route.id}`);
const sameItem = (a, b) => itemKey(a) === itemKey(b);
const isKept = (item) => kept.some((other) => sameItem(other, item));
const lit = () => (hovered && !isKept(hovered) ? [...kept, hovered] : kept);
/** Of telemetry too: the way that the message took to whoever heard it. */
const litRoutes = () => lit().flatMap((item) => (item.route ? [item.route] : item.report?.kind === "telemetry" ? [{ stops: telemetryStops(item.report) }] : []));

/** The corners that must be in view to see all of it. */
function cornersOf({ report, route: way, spot }) {
  if (way) return way.stops.filter((stop) => stop.lat !== null);
  if (report?.kind === "telemetry") return telemetryStops(report).filter((stop) => stop.lat !== null);
  const [lat, lon] = spot ? [spot.lat, spot.lon] : report.position;
  const north = (report?.values.within ?? 1) / 111;
  const east = north / Math.cos(radians(lat));
  return [{ lat: lat - north, lon: lon - east }, { lat: lat + north, lon: lon + east }];
}

/** Moves the map only if it has to. */
function bringIntoView(...items) {
  const { clientWidth, clientHeight } = $("map-canvas");
  if (!clientWidth) return requestAnimationFrame(() => $("map-canvas").clientWidth && bringIntoView(...items)); // just opening
  if (!view) fitMap();
  fitUntil = 0;
  const corners = items.flatMap(cornersOf);
  const seen = corners.every((p) => {
    const [x, y] = toScreen(p);
    return x > 20 && y > 20 && x < clientWidth - 20 && y < clientHeight - 20;
  });
  if (!seen) fitTo(corners);
}

function litChanged() {
  drawMapCard();
  markShown();
  redraw();
}

/** The mouse is on something, or on nothing. The map goes back to where it was. */
function hoverOnMap(item) {
  if (item && hovered && sameItem(item, hovered)) return;
  if (!item && !hovered) return;
  if (viewBefore) view = viewBefore;
  viewBefore = null;
  hovered = item;
  if (item) {
    const before = view && { ...view };
    bringIntoView(item);
    if (before && (before.x !== view.x || before.size !== view.size || before.y !== view.y)) viewBefore = before;
  }
  mapWords();
  litChanged();
}

/** Keeps something lit, or stops keeping it. */
function keepOnMap(item) {
  const had = isKept(item);
  kept = kept.filter((other) => !sameItem(other, item));
  if (!had) {
    if (!mapOpen()) showPanel("map");
    chosen = null;
    kept.push(item);
    if (item.report) hiddenChats.delete(layerOf(item.report));
    viewBefore = null; // it stays, and so does the view
    bringIntoView(...kept); // all of them
    drawLayers();
  }
  if (had && hovered && sameItem(hovered, item)) hovered = null;
  litChanged();
}

function forgetShown() {
  [chosen, kept, hovered, viewBefore] = [null, [], null, null];
  litChanged();
}

/** Back to the open chat or bulletin, or to the map as it is. */
function clearMap() {
  forgetShown();
  if (reading) return centreOnReport(readingNow());
  fitUntil = performance.now() + 500;
  relateMap();
}

/** Outlines in the chat what the map keeps. */
function markShown() {
  for (const one of document.querySelectorAll("[data-on-map]")) {
    const item = one.mapItem?.();
    // A report that was updated has an earlier card, which is not what the map shows.
    const old = Boolean(item?.report && one.dataset.message && Number(one.dataset.message) !== item.report.id);
    const on = Boolean(item) && !old && isKept(item);
    one.classList.toggle("old", old);
    one.classList.toggle("on-map", on);
    if (one.tagName === "BUTTON") one.ariaPressed = String(on);
  }
}

/** Ties a part of the page to something on the map. `item` gives it, or null. */
function tieToMap(element, item) {
  element.dataset.onMap = "";
  element.mapItem = item;
  return element;
}

function mapButton(item, words) {
  const button = tieToMap(make("button", { type: "button", className: "map-it", title: "Show on the map", ariaLabel: `Show on the map: ${words}` }, draw("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, draw("path", { d: "M9 4 3.5 6.5v13L9 17l6 2.5 5.5-2.5V4L15 6.5zM9 4v13M15 6.5v13" }))), item);
  button.onclick = (event) => {
    event.stopPropagation(); // what it sits on has its own click
    if (item()) keepOnMap(item());
    else toast("This is no longer current.");
  };
  return button;
}

// One listener, because lists are drawn again while the mouse is on them. It starts once all
// scripts are there, because the mouse may move before that.
addEventListener("DOMContentLoaded", () => addEventListener("pointerover", (event) => {
  if (event.pointerType !== "mouse" || !ADVANCED || mapPicker || !mapOpen()) return;
  hoverOnMap(event.target.closest?.("[data-on-map]")?.mapItem?.() ?? null);
}));

function choosePlace(key, centre = false) {
  if (mapPicker && !key) return; // its question stays until it is answered
  chosen = key; // what is kept stays until it is cleared
  const p = state.people.places.find((place) => place.public_key === key);
  if (p && centre) {
    view = { x: worldX(p.lon), y: worldY(p.lat), size: Math.max(view.size, 1000000) };
    limitView();
  }
  drawMapCard();
  redraw();
}

function drawMapCard() {
  if (mapPicker) return;
  const p = state?.people.places.find((place) => place.public_key === chosen);
  $("map-find").value = p ? chosen : "";
  const card = [];
  // A report can be removed, or updated by its sender.
  kept = kept.flatMap((item) => {
    if (!item.report) return [item];
    const report = services.find((one) => reportKey(one) === reportKey(item.report));
    return report ? [{ report }] : [];
  });
  const last = kept.at(-1);
  if (!p && last?.spot) card.push(make("b", { textContent: "A place from a message" }), make("p", { textContent: spotWords(last.spot) }), make("p", { textContent: `${last.spot.lat}, ${last.spot.lon}` }));
  else if (!p && last?.report) card.push(...mapReportCard(last.report));
  else if (!p && last) {
    const { title, stops, id } = last.route;
    const words = [hopWords(stops.length - 2), lengthWords(stops)].filter(Boolean).join(" · ");
    card.push(make("b", { textContent: title }), make("p", { textContent: words }), make("p", { textContent: "Dashed: passed repeaters whose place is not known." }), make("button", { type: "button", className: "secondary", textContent: "Stop by stop", onclick: () => showRoute(title, stops, id) }));
  } else if (p) {
    const home = me();
    const facts = [KINDS[p.type].name];
    if (home) {
      const degrees = bearing(home, p);
      facts.push(`${kilometres(distance(home, p))} ${compass(degrees)} (${degrees}°)`);
    }
    if (p.last_advert) facts.push(`last announced ${dayName(p.last_advert)}`);
    card.push(make("b", {}, ...withRadio(p.name || "No name", p.type === 1 ? p.radio_name : null)), make("p", { textContent: facts.join(" · ") }), make("p", {}, ...route(p.hops)));
    if (p.type === 1) card.push(make("button", { type: "button", className: "primary", textContent: "Message", onclick: () => startDirect(p) }));
    if (p.type === 2 && !deviceBy(p.public_key) && state.people.manageable.some((r) => r.public_key === p.public_key)) card.push(make("button", { type: "button", className: "secondary", textContent: "Manage it", onclick: () => showDevice(p.public_key) }));
    if (deviceBy(p.public_key)) card.push(make("button", { type: "button", className: "primary", textContent: "Open", onclick: () => showDevice(p.public_key) }));
  }
  $("map-card").hidden = !card.length;
  $("map-card").replaceChildren(...card, make("button", { type: "button", className: "plain", textContent: kept.length > 1 ? `Clear all ${kept.length}` : "Clear", onclick: clearMap }));
}

function tapMap(x, y) {
  if (tapReport(x, y)) return;
  const near = places()
    .map((p) => {
      const [px, py] = toScreen(p);
      // The head of a pin counts as much as the place that it stands on.
      return { p, d: Math.min(Math.hypot(px - x, py - y), isPinned(p) ? Math.hypot(px - x, py - PIN_UP - y) : Infinity) };
    })
    .filter(({ d }) => d < 24)
    .sort((a, b) => a.d - b.d)
    .map(({ p }) => p.public_key);
  // Radios can share a place. Tapping again goes to the next one there.
  const again = lastTap && Math.hypot(lastTap[0] - x, lastTap[1] - y) < 12;
  const next = again && near.includes(chosen) ? near[(near.indexOf(chosen) + 1) % near.length] : near[0];
  lastTap = [x, y];
  choosePlace(next ?? null);
}

const MARKS = { 1: ["circle", { r: 6 }], 2: ["path", { d: "M0-7 7 0 0 7-7 0z" }], 3: ["rect", { x: -5.5, y: -5.5, width: 11, height: 11 }], 4: ["path", { d: "M0-7 7 5-7 5z" }] };

/** What can be turned on and off: each kind of radio, and each chat with bulletins that have
 *  a place. Only what the map has something of is listed. */
function drawLayers() {
  if (!ADVANCED || !state) return;
  const row = (id, name, count, shown, set, icon) => {
    const box = make("input", { type: "checkbox", checked: shown, data: { focus: id } });
    box.onchange = () => {
      set(box.checked);
      drawLayers();
      redraw();
    };
    return make("label", {}, box, ...(icon ? [icon] : []), make("span", { textContent: name }), make("small", { textContent: count ?? "" }));
  };
  const flip = (hidden, key) => (on) => (on ? hidden.delete(key) : hidden.add(key));
  const radios = Object.entries(KINDS).map(([type, kind]) => {
    const count = state.people.places.filter((p) => p.type === Number(type)).length;
    if (!count) return null;
    const icon = draw("svg", { viewBox: "-8 -8 16 16", "aria-hidden": "true" }, draw(...MARKS[type]));
    Object.assign(icon.style, { fill: kind.color, stroke: "none" });
    return row(`radios ${type}`, kind.plural, count, !hiddenKinds.has(Number(type)), flip(hiddenKinds, Number(type)), icon);
  }).filter(Boolean);
  const reports = mappable();
  const telemetry = reports.filter((s) => s.kind === "telemetry").length;
  const chats = [...new Set(reports.filter((s) => layerOf(s) === s.conversation_id).map((s) => s.conversation_id))].map((id) => {
    const title = state.conversations.find((c) => c.id === id)?.title ?? "A chat you left";
    return row(`chat ${id}`, title, reports.filter((s) => layerOf(s) === id).length, !hiddenChats.has(id), flip(hiddenChats, id));
  });
  if (telemetry) chats.push(row("chat telemetry", "Telemetry", telemetry, !hiddenChats.has("telemetry"), flip(hiddenChats, "telemetry")));
  const reaches = reports.some((s) => s.values.within) ? [row("reaches", "How far they reach", null, showReaches, (on) => (showReaches = on))] : [];
  const part = (title, rows) => (rows.length ? [make("h3", { textContent: title }), ...rows] : []);
  const off = [...radios, ...chats, ...reaches].filter((label) => !label.querySelector("input").checked).length;
  const box = $("map-layers");
  box.hidden = !radios.length && !chats.length;
  box.querySelector("summary").textContent = off ? `Layers · ${off} off` : "Layers";
  const focused = box.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
  box.querySelector("div").replaceChildren(...part("Radios", radios), ...part("Bulletins", [...chats, ...reaches]));
  if (focused) box.querySelector(`[data-focus="${CSS.escape(focused)}"]`)?.focus();
}

/** Refresh what the map knows, after contacts or the radio have changed. */
function updateMap() {
  if (!state) return;
  const all = state.people.places.filter((p) => KINDS[p.type]);
  $("map-find").replaceChildren(
    make("option", { value: "", textContent: "Find a radio…" }),
    ...all.map((p) => make("option", { value: p.public_key, textContent: p.type === 1 ? nameAndRadio(p) : `${p.name || "No name"} (${KINDS[p.type].name.toLowerCase()})` })),
  );
  relateMap();
  drawLayers();
  if (mapOpen()) openMap();
  if (!all.some((p) => p.public_key === chosen)) chosen = null;
  drawMapCard();
}

function heardOnMap() {
  pulse = performance.now();
  redraw();
}

function openMap() {
  // Without any map behind them, the radios and distances still work.
  if (!land) loadLand().catch(() => {});
  if (!streetsAsked && state?.maps.world && state.maps.fonts) {
    streetsAsked = true;
    loadStreets().catch((error) => console.warn("The street map did not load.", error));
  }
  if (reading) centreOnReport(readingNow());
  else if (current && !kept.length && !chosen) {
    fitUntil = performance.now() + 2000;
    requestAnimationFrame(() => relateMap()); // once the panel has its size
  }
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
    fitUntil = 0;
    const share = other ? 0.5 : 1; // each of two fingers moves the middle by half
    view.x -= ((now[0] - before[0]) * share) / view.size;
    view.y -= ((now[1] - before[1]) * share) / view.size;
    limitView();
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
    fitUntil = 0;
    if (view) zoom(Math.exp(-Math.max(-150, Math.min(150, event.deltaY)) / 300), event.offsetX, event.offsetY);
  }, { passive: false });
  $("map-in").onclick = () => zoom(1.6);
  $("map-out").onclick = () => zoom(1 / 1.6);
  $("map-fit").onclick = fitMap;
  // First what it is, and then where.
  $("map-bulletin").onclick = () => reportMenu($("map-bulletin"), {}, ({ kind }) => pickOnMap((p) => showReportSheet({ kind, position: [p.lat, p.lon] }), () => {}));
  $("map-find").onchange = (event) => {
    const p = state.people.places.find((place) => place.public_key === event.target.value);
    if (p) hiddenKinds.delete(p.type);
    drawLayers();
    chosen = p?.public_key ?? null;
    updateMap();
    choosePlace(chosen, true);
  };
  new ResizeObserver(() => {
    streets?.resize();
    if (view && canvas.clientHeight) limitView();
    redraw();
  }).observe(canvas);
}
