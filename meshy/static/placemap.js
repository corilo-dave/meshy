"use strict";

// A small map in a page, to see where the radio is and to move it (me.js). It is the same map as the
// large one (map.js): the streets if they are on the PC, or else the outline. To look, it stands
// still, so that a thumb can scroll past it. To change the place, one drags the map below the pin.
// With `free` it can be dragged from the start, and begins with the whole world (area.js). With `tap`
// there is no pin until one taps the place: before that, dragging only looks around (bulletin.js).
// With `look`, a function that gives a bulletin, its own pin stands there, and how far it reaches.
// Loaded before app.js, which provides the helpers used here.

/** At the basic level, a place in a message opens as a map inside its card, with a pin (the owner's
 *  wish). One at a time, and the same one while the messages are drawn again. `id` is the message. */
let openSpot = null; // {key, map, close}
function spotMap(text, id) {
  const found = ADVANCED ? null : LINK_KINDS.place.exec(text);
  const [lat, lon] = found?.[0].split(",").map(Number) ?? [];
  if (!found || Math.abs(lat) > 85 || Math.abs(lon) > 180) return [];
  const key = `${id} ${lat},${lon}`;
  const box = make("div", { className: "spot" });
  const draw_ = () => {
    const open = openSpot?.key === key;
    const button = make("button", { type: "button", ariaExpanded: String(open), data: { focus: `spot ${id}` }, onclick: () => {
      const other_ = openSpot;
      openSpot = open ? null : { key, map: placeMap([lat, lon], () => {}).box, close: draw_ };
      if (other_ && other_.key !== key) other_.close();
      draw_();
    } }, lineIcon("M9 4 3.5 6.5v13L9 17l6 2.5 5.5-2.5V4L15 6.5zM9 4v13M15 6.5v13"), open ? "Hide the map" : "Show on a map");
    if (open) openSpot.close = draw_;
    box.replaceChildren(button, ...(open ? [openSpot.map, ...(me() ? [make("small", { textContent: capital(spotWords({ lat, lon })) })] : [])] : []));
  };
  draw_();
  return [box];
}

let smallStreets = null; // one at a time: each holds a part of the graphics card

/** {box, set(position), edit()}. `moved` is told the new place while one drags. */
function placeMap(position, moved, { size = 0, free = false, tap = false, near = null, look = null } = {}) {
  const canvas = make("canvas", {});
  const behind = make("div", { className: "small-streets" });
  const pin = look ? make("canvas", { className: "small-pin named" }) : draw("svg", { viewBox: "0 0 36 46", class: "small-pin", "aria-hidden": "true" }, draw("path", { d: "M18 45C7 30 2 24 2 17a16 16 0 1 1 32 0c0 7-5 13-16 28z", fill: COLOR.person, stroke: COLOR.halo, "stroke-width": 2.5 }), draw("circle", { cx: 18, cy: 17, r: 5.5, fill: COLOR.halo }));
  const reach = make("i", { className: "small-reach", hidden: true });
  const paintLook = () => {
    if (!look) return;
    const s = look();
    paintNamePin(pin, s);
    const across = s.values.within ? (2 * s.values.within * at.size) / (EARTH_KM * Math.cos(radians(placeAt(at.x, at.y).lat))) : 0;
    reach.hidden = !across;
    Object.assign(reach.style, { width: `${across}px`, height: `${across}px`, color: pinColour(s) ?? COLOR.ink });
  };
  const zoomTo = (size_) => {
    at.size = Math.max(300, Math.min(512 * 2 ** 18, size_));
    paintSmall();
  };
  const zoomBy = (factor) => () => zoomTo(at.size * factor);
  const button = (words, d, factor) => make("button", { type: "button", className: "icon", title: words, ariaLabel: words, onclick: zoomBy(factor) }, lineIcon(d));
  const box = make("div", { className: "place-map" }, behind, canvas, reach, pin, make("div", { className: "small-zoom" }, button("Closer", "M12 5v14M5 12h14", 2), button("Further away", "M5 12h14", 0.5)));
  // Without a place yet: where one's people are, or the area that was chosen, or the whole world.
  const someone = state.people.places.find((p) => p.type === 1) ?? state.people.places[0];
  const begin = near ?? (someone && !free ? someone : state.area);
  const start = position ?? (begin ? [begin.lat, begin.lon] : null);
  const at = { x: 0.5, y: 0.4, size: size || (position ? 700000 : start ? 60000 : 500) };
  const go = ([lat, lon]) => Object.assign(at, { x: worldX(lon), y: worldY(lat) });
  let streets_ = null;
  const paintSmall = () => {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width) return;
    paintLook();
    if (streets_) {
      const middle = placeAt(at.x, at.y);
      streets_.jumpTo({ center: [middle.lon, middle.lat], zoom: Math.log2(at.size / 512) });
      return;
    }
    const ratio = devicePixelRatio || 1;
    [canvas.width, canvas.height] = [width * ratio, height * ratio];
    const c = canvas.getContext("2d");
    c.scale(ratio, ratio);
    paintWorld(c, at, width, height);
    paintTowns(c, at, width, height);
  };
  const ready = world ? Promise.resolve() : loadWorld().catch(() => {});
  ready.then(() => {
    if (start) go(start);
    paintSmall();
  });
  if (hasStreets()) {
    ready.then(() => newStreets(behind)).then((map) => {
      if (!box.isConnected) return map.remove();
      smallStreets?.remove();
      smallStreets = streets_ = map;
      canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
      box.append(make("small", { textContent: "From this computer · © OpenStreetMap" }));
      paintSmall();
    }, () => {});
  }
  new ResizeObserver(() => {
    streets_?.resize();
    paintSmall();
  }).observe(canvas);
  const tell = () => {
    const { lat, lon } = placeAt(at.x, at.y);
    moved([lat, lon]);
  };
  const fingers = new Map(); // two of them zoom, and the pin stays where it is
  const apart = () => {
    const [a, b] = [...fingers.values()];
    return Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1]));
  };
  let travelled = 0;
  canvas.onpointerdown = (event) => {
    if (!box.classList.contains("moving")) return;
    canvas.setPointerCapture(event.pointerId);
    if (!fingers.size) travelled = 0;
    fingers.set(event.pointerId, [event.clientX, event.clientY]);
  };
  canvas.onpointermove = (event) => {
    const last = fingers.get(event.pointerId);
    if (!last) return;
    const before = fingers.size === 2 ? apart() : 0;
    const [dx, dy] = [event.clientX - last[0], event.clientY - last[1]];
    fingers.set(event.pointerId, [event.clientX, event.clientY]);
    travelled += Math.abs(dx) + Math.abs(dy);
    if (before) {
      travelled = 99; // it is no tap
      return zoomTo((at.size * apart()) / before);
    }
    if (fingers.size > 1 || travelled < 6) return;
    at.x -= dx / at.size;
    at.y -= dy / at.size;
    paintSmall();
    if (!box.classList.contains("unset")) tell();
  };
  canvas.onpointercancel = (event) => fingers.delete(event.pointerId);
  canvas.onpointerup = (event) => {
    if (!fingers.delete(event.pointerId) || fingers.size || travelled >= 6) return;
    at.x += (event.offsetX - canvas.clientWidth / 2) / at.size;
    at.y += (event.offsetY - canvas.clientHeight / 2) / at.size;
    box.classList.remove("unset");
    paintSmall();
    tell();
  };
  box.classList.toggle("unset", !position && !free);
  box.classList.toggle("moving", free || tap);
  return {
    box,
    set(place, closer = 0) {
      go(place);
      if (closer) at.size = closer;
      box.classList.remove("unset");
      paintSmall();
    },
    clear: () => box.classList.add("unset"),
    repaint: paintLook,
    edit() {
      box.classList.add("moving");
      if (!box.classList.contains("unset")) return; // nothing has changed until one drags
      box.classList.remove("unset");
      tell();
    },
  };
}

/** A small map to choose a place on, and the numbers as a quiet label below it that one can press to type
 *  them (the owner's wish). `changed` is called when the map moves, because that is no event of a form. */
function placeChooser(position, changed = () => {}, options = {}) {
  const [lat, lon] = [["Latitude", 90, 0], ["Longitude", 180, 1]].map(([label, most, i]) => field(label, { type: "number", step: "any", min: -most, max: most, value: position ? position[i] : "" }));
  const typing = make("div", { className: "two", hidden: true }, lat.row, lon.row);
  const numbers = make("button", { type: "button", className: "plain numbers", title: "Type the coordinates" });
  const drawNumbers = () => numbers.replaceChildren(lat.input.value && lon.input.value ? `${Number(lat.input.value).toFixed(5)}, ${Number(lon.input.value).toFixed(5)}` : "Type coordinates", pencil());
  numbers.onclick = () => {
    [numbers.hidden, typing.hidden] = [true, false];
    lat.input.focus();
  };
  const write = (place) => {
    [lat.input.value, lon.input.value] = place ? place.map((n) => n.toFixed(5)) : ["", ""];
    drawNumbers();
  };
  const map = placeMap(position, (place) => {
    write(place);
    changed();
  }, options);
  const typed = () => {
    if (lat.input.value && lon.input.value && lat.input.validity.valid && lon.input.validity.valid) map.set([Number(lat.input.value), Number(lon.input.value)]);
  };
  for (const { input } of [lat, lon]) {
    input.addEventListener("input", typed);
    input.addEventListener("invalid", () => ([numbers.hidden, typing.hidden] = [true, false])); // or nobody would see why
  }
  drawNumbers();
  return {
    map, lat, lon, parts: [map.box, numbers, typing],
    /** [lat, lon], or null as long as there is no whole one. */
    place: () => (lat.input.value && lon.input.value && lat.input.validity.valid && lon.input.validity.valid ? [Number(lat.input.value), Number(lon.input.value)] : null),
    set(place, closer) {
      write(place);
      if (place) map.set(place, closer);
      else map.clear();
    },
  };
}

/** Where a radio is, for its page and for "Me", and whether it tells others. */
function placePart(radio, changed = () => {}) {
  const { map, lat, lon, parts } = placeChooser(radio.position, changed);
  const share = make("input", { type: "checkbox", checked: radio.shares_position });
  const how = quiet("Drag the map until the pin is on the right place.");
  how.hidden = true;
  const move = other(radio.position ? "Change the place" : "Set the place", () => {
    map.edit();
    [move.hidden, how.hidden] = [true, false];
  });
  const warning = make("p", { className: "sound-note", role: "status", hidden: true, textContent: "Anyone who hears it can see where you live." });
  share.onchange = () => (warning.hidden = !share.checked); // only for whoever just turned it on
  return {
    parts: [...parts, how, move, make("label", { className: "switch" }, share, make("span", {}, bold("Share location when announcing"))), warning],
    inputs: [lat.input, lon.input, share],
    /** What to send, or null if nothing about it changed. */
    body() {
      const place = [lat.input.value, lon.input.value];
      if (!place[0] !== !place[1]) throw new Error("Fill in both the latitude and the longitude.");
      if (!place[0]) {
        if (share.checked) throw new Error("Set the place first. Without one there is nothing to share.");
        return null;
      }
      const same = share.checked === Boolean(radio.shares_position) && place.every((n, i) => Number(n) === radio.position?.[i]);
      return same ? null : { lat: Number(place[0]), lon: Number(place[1]), share: share.checked };
    },
  };
}
