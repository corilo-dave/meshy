"use strict";

// A small map in a page, to see where the radio is and to move it (me.js). It is the same map as the
// large one (map.js): the streets if they are on the PC, or else the outline. To look, it stands
// still, so that a thumb can scroll past it. To change the place, one drags the map below the pin.
// With `free` it can be dragged from the start, and begins with the whole world (area.js).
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
function placeMap(position, moved, { size = 0, free = false } = {}) {
  const canvas = make("canvas", {});
  const behind = make("div", { className: "small-streets" });
  const pin = draw("svg", { viewBox: "0 0 36 46", class: "small-pin", "aria-hidden": "true" }, draw("path", { d: "M18 45C7 30 2 24 2 17a16 16 0 1 1 32 0c0 7-5 13-16 28z", fill: COLOR.person, stroke: COLOR.halo, "stroke-width": 2.5 }), draw("circle", { cx: 18, cy: 17, r: 5.5, fill: COLOR.halo }));
  const zoomBy = (factor) => () => {
    at.size = Math.max(300, Math.min(512 * 2 ** 18, at.size * factor));
    paintSmall();
  };
  const button = (words, d, factor) => make("button", { type: "button", className: "icon", title: words, ariaLabel: words, onclick: zoomBy(factor) }, lineIcon(d));
  const box = make("div", { className: "place-map" }, behind, canvas, pin, make("div", { className: "small-zoom" }, button("Closer", "M12 5v14M5 12h14", 2), button("Further away", "M5 12h14", 0.5)));
  // Without a place yet: where one's people are, or the area that was chosen, or the whole world.
  const near = state.people.places.find((p) => p.type === 1) ?? state.people.places[0];
  const begin = near && !free ? near : state.area;
  const start = position ?? (begin ? [begin.lat, begin.lon] : null);
  const at = { x: 0.5, y: 0.4, size: size || (position ? 700000 : start ? 60000 : 500) };
  const go = ([lat, lon]) => Object.assign(at, { x: worldX(lon), y: worldY(lat) });
  let streets_ = null;
  const paintSmall = () => {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width) return;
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
  let last = null;
  canvas.onpointerdown = (event) => {
    if (!box.classList.contains("moving")) return;
    canvas.setPointerCapture(event.pointerId);
    last = [event.clientX, event.clientY];
  };
  canvas.onpointermove = (event) => {
    if (!last) return;
    at.x -= (event.clientX - last[0]) / at.size;
    at.y -= (event.clientY - last[1]) / at.size;
    last = [event.clientX, event.clientY];
    paintSmall();
    const { lat, lon } = placeAt(at.x, at.y);
    moved([lat, lon]);
  };
  canvas.onpointerup = canvas.onpointercancel = () => (last = null);
  box.classList.toggle("unset", !position && !free);
  box.classList.toggle("moving", free);
  return {
    box,
    set(place, closer = 0) {
      go(place);
      if (closer) at.size = closer;
      box.classList.remove("unset");
      paintSmall();
    },
    edit() {
      box.classList.add("moving");
      if (!box.classList.contains("unset")) return; // nothing has changed until one drags
      box.classList.remove("unset");
      const { lat, lon } = placeAt(at.x, at.y);
      moved([lat, lon]);
    },
  };
}
