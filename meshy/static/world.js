"use strict";

// The outline of the whole world, which comes with Meshy: coasts, lakes, borders and towns
// (tools/make_world.py), with a finer shoreline where there is one (tools/make_map.py). It needs no
// download, and is what every map shows until there is one with streets. Loaded before map.js.

let world = null; // {far, cells, fine, overlap} once loaded
let towns = null; // [{name, state, country, lat, lon, x, y, plain}], the largest first
let worldAsked = null;

const LAND_SIZE = 100000; // keeps the numbers in the paths large enough to be exact
const CELL = 10; // degrees
const FROM_NEAR = 5000; // pixels for the whole world, from which the cells are drawn

const loadWorld = () => (worldAsked ??= readWorld().catch((error) => {
  worldAsked = null;
  throw error;
}));

async function readWorld() {
  const file = async (name) => (await fetch(`/static/${name}.json?v=${PAGE_VERSION}`)).json();
  const [outline, fine, listed] = await Promise.all([file("world"), file("land"), file("cities")]);
  const { far, scale } = outline;
  towns = listed.map(([name, state_, country, lat, lon]) => ({ name, state: state_, country, lat, lon, x: worldX(lon), y: worldY(lat), plain: plainName(name) }));
  const middle = { lat: 0, lon: 0 };
  world = {
    ...outline,
    overlap: outline.overlap * scale,
    far: { at: middle, land: pathOf(far.land, scale, middle), lakes: pathOf(far.lakes, scale, middle), borders: pathOf(far.borders, scale, middle, null, false) },
    fine: fineShore(fine),
    drawn: new Map(),
  };
}

/** One path of many lines, each a start and then steps. `edge` tells where a shape was cut, which is
 *  no shoreline: without it there is only one path, and else one to fill and one for the line. */
function pathOf(shapes, scale, { lat, lon }, edge = null, closed = true) {
  const fill = new Path2D();
  const line = edge ? new Path2D() : fill;
  const [left, top] = [worldX(lon), worldY(lat)];
  const at = (x, y) => [(worldX(x / scale) - left) * LAND_SIZE, (worldY(y / scale) - top) * LAND_SIZE];
  for (const steps of shapes) {
    let [x, y] = steps;
    const start = at(x, y);
    const first = [x, y];
    fill.moveTo(...start);
    if (edge) line.moveTo(...start);
    const go = (nx, ny) => {
      const to = at(nx, ny);
      fill.lineTo(...to);
      if (edge) edge(x, y, nx, ny) ? line.moveTo(...to) : line.lineTo(...to);
      [x, y] = [nx, ny];
    };
    for (let i = 2; i < steps.length; i += 2) go(x + steps[i], y + steps[i + 1]);
    if (!closed) continue;
    if (edge) go(...first);
    fill.closePath();
  }
  return edge ? { fill, line } : fill;
}

const cutBy = (west, south, east, north) => (x, y, nx, ny) => (x === nx && (x === west || x === east)) || (y === ny && (y === south || y === north));

function fineShore({ scale, box, shapes }) {
  const at = { lon: box[0], lat: box[3] };
  const edge = cutBy(...box.map((side) => Math.round(side * scale)));
  const of = (odd) => pathOf(shapes.filter(([level]) => level % 2 === odd).map(([, steps]) => steps), scale, at, edge);
  return { at, box, land: of(1), lakes: of(0) };
}

/** Made when it is first in sight. */
function cellAt(west, south) {
  const key = `${west},${south}`;
  if (!world.drawn.has(key)) {
    const cell = world.cells[key];
    const at = { lon: west, lat: Math.max(-85, south) };
    const sides = [west, south, west + CELL, south + CELL].map((side, i) => Math.round(side * world.scale + (i < 2 ? -1 : 1) * world.overlap));
    const edge = cutBy(...sides);
    const of = (kind, ...more) => cell[kind] && pathOf(cell[kind], world.scale, at, ...more);
    world.drawn.set(key, cell ? { at, land: of("land", edge), lakes: of("lakes", edge), islands: of("islands", edge), borders: of("borders", null, false), states: of("states", null, false) } : null);
  }
  return world.drawn.get(key);
}

/** The outline, for a world of this many pixels with this point of it in the middle. */
function paintWorld(c, { x, y, size }, width, height) {
  c.fillStyle = COLOR.water;
  c.fillRect(0, 0, width, height);
  if (!world) return;
  const inside = (piece, draw_) => {
    c.save();
    c.translate((worldX(piece.at.lon) - x) * size + width / 2, (worldY(piece.at.lat) - y) * size + height / 2);
    c.scale(size / LAND_SIZE, size / LAND_SIZE);
    draw_(piece);
    c.restore();
  };
  const fill = (color, kind) => (piece) => {
    if (!piece[kind]) return;
    c.fillStyle = color;
    c.fill(piece[kind].fill ?? piece[kind]);
  };
  const stroke = (color, pixels, kind, dash = []) => (piece) => {
    if (!piece[kind]) return;
    const one = LAND_SIZE / size;
    c.strokeStyle = color;
    c.lineWidth = pixels * one;
    c.lineJoin = "round";
    c.setLineDash(dash.map((n) => n * one));
    c.stroke(piece[kind].line ?? piece[kind]);
  };
  if (size < FROM_NEAR) {
    for (const step of [fill(COLOR.land, "land"), fill(COLOR.water, "lakes"), stroke(COLOR.shore, 0.8, "land"), stroke(COLOR.border, 0.8, "borders")]) inside(world.far, step);
    return;
  }
  const corner = (px, py) => placeAt(x + (px - width / 2) / size, y + (py - height / 2) / size);
  const [first, last] = [corner(0, height), corner(width, 0)];
  const pieces = [];
  for (let west = Math.floor(Math.max(-180, first.lon) / CELL) * CELL; west < Math.min(180, last.lon); west += CELL)
    for (let south = Math.floor(first.lat / CELL) * CELL; south < last.lat; south += CELL) pieces.push(cellAt(west, south));
  const seen = pieces.filter(Boolean);
  const all = (...of) => of.forEach((step) => seen.forEach((piece) => inside(piece, step)));
  all(fill(COLOR.land, "land"), fill(COLOR.water, "lakes"), fill(COLOR.land, "islands"), stroke(COLOR.shore, 1, "land"), stroke(COLOR.shore, 1, "lakes"), stroke(COLOR.shore, 1, "islands"));
  const { box } = world.fine;
  if (box[0] < last.lon && box[2] > first.lon && box[1] < last.lat && box[3] > first.lat) {
    const [left, right] = [box[0], box[2]].map((lon) => (worldX(lon) - x) * size + width / 2);
    const [top, bottom] = [box[3], box[1]].map((lat) => (worldY(lat) - y) * size + height / 2);
    c.save();
    c.beginPath();
    c.rect(left, top, right - left, bottom - top);
    c.clip();
    c.fillStyle = COLOR.water;
    c.fillRect(left, top, right - left, bottom - top);
    for (const step of [fill(COLOR.land, "land"), fill(COLOR.water, "lakes"), stroke(COLOR.shore, 1, "land"), stroke(COLOR.shore, 1, "lakes")]) inside(world.fine, step);
    c.restore();
  }
  all(stroke(COLOR.border, 0.9, "states", [3, 4]), stroke(COLOR.border, 1.4, "borders"));
  c.setLineDash([]);
}

/** As many names of towns as there is room for, the largest first. */
function paintTowns(c, { x, y, size }, width, height, taken = []) {
  if (!towns) return;
  const font = getComputedStyle(document.documentElement).getPropertyValue("--label");
  c.save();
  c.font = `12px ${font}`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.lineJoin = "round";
  let left = Math.ceil((width * height) / 16000);
  for (const town of towns) {
    const [px, py] = [(town.x - x) * size + width / 2, (town.y - y) * size + height / 2];
    if (px < 0 || py < 0 || px > width || py > height) continue;
    const half = c.measureText(town.name).width / 2 + 6;
    const spot = [px - half, py - 20, px + half, py + 6];
    if (spot[0] < 0 || spot[2] > width || spot[1] < 0 || taken.some((t) => spot[0] < t[2] && spot[2] > t[0] && spot[1] < t[3] && spot[3] > t[1])) continue;
    taken.push(spot);
    c.fillStyle = COLOR.quiet;
    c.beginPath();
    c.arc(px, py, 2, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = COLOR.halo;
    c.lineWidth = 3;
    c.strokeText(town.name, px, py - 11);
    c.fillText(town.name, px, py - 11);
    if (!--left) break;
  }
  c.restore();
}

// Finding a town

const plainName = (name) => name.normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();
const countryNames = new Intl.DisplayNames(["en"], { type: "region" });
const townWhere = (town) => [town.state !== town.name ? town.state : "", countryNames.of(town.country)].filter(Boolean).join(", ");

/** The largest that begin with these words. What follows a name only says which one is meant:
 *  "Nelson, BC" and "Portland Oregon" put that one first. */
function findTowns(text, most = 6) {
  const words = plainName(text);
  if (words.length < 2 || !towns) return [];
  const meant = [];
  const found = [];
  for (const town of towns) {
    const more = words.startsWith(`${town.plain} `) ? words.slice(town.plain.length + 1) : "";
    if (!more && !town.plain.startsWith(words)) continue;
    const where = plainName(townWhere(town));
    const initials = plainName(town.state).split(" ").map((word) => word[0]).join("");
    (more && (where.includes(more) || initials === more) ? meant : found).push(town);
    if (meant.length === most) break;
  }
  return [...meant, ...found].slice(0, most);
}

/** How people there would say it: the largest town close by, or else the nearest one. */
function townNear(place) {
  let nearest = null;
  let least = Infinity;
  for (const town of towns) {
    if (Math.abs(town.lat - place.lat) > 5) continue;
    const km = distance(town, place);
    if (km < 8) return { ...town, km };
    if (km < least) [nearest, least] = [town, km];
  }
  return nearest && { ...nearest, km: least };
}
