"use strict";

// A small map in a page, to see where the radio is and to move it (me.js). It is the same map as the
// large one (map.js): the streets if they are on the PC, or else the shoreline. To look, it stands
// still, so that a thumb can scroll past it. To change the place, one drags the map below the pin.
// Loaded before app.js, which provides the helpers used here.

let smallStreets = null; // one at a time: each holds a part of the graphics card

/** {box, set(position), edit()}. `moved` is told the new place while one drags. */
function placeMap(position, moved) {
  const canvas = make("canvas", {});
  const behind = make("div", { className: "small-streets" });
  const pin = draw("svg", { viewBox: "0 0 36 46", class: "small-pin", "aria-hidden": "true" }, draw("path", { d: "M18 45C7 30 2 24 2 17a16 16 0 1 1 32 0c0 7-5 13-16 28z", fill: COLOR.person, stroke: COLOR.halo, "stroke-width": 2.5 }), draw("circle", { cx: 18, cy: 17, r: 5.5, fill: COLOR.halo }));
  const zoomBy = (factor) => () => {
    at.size = Math.max(600, Math.min(512 * 2 ** 18, at.size * factor));
    paintSmall();
  };
  const button = (words, d, factor) => make("button", { type: "button", className: "icon", title: words, ariaLabel: words, onclick: zoomBy(factor) }, lineIcon(d));
  const box = make("div", { className: "place-map" }, behind, canvas, pin, make("div", { className: "small-zoom" }, button("Closer", "M12 5v14M5 12h14", 2), button("Further away", "M5 12h14", 0.5)));
  // Without a place yet: where one's people are, or the middle of the map that comes with Meshy.
  const near = state.people.places.find((p) => p.type === 1) ?? state.people.places[0];
  const start = position ?? (near ? [near.lat, near.lon] : null);
  const at = { x: 0.5, y: 0.5, size: position ? 700000 : 60000 };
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
    c.fillStyle = COLOR.water;
    c.fillRect(0, 0, width, height);
    if (land) paintLand(c, (worldX(origin.lon) - at.x) * at.size + width / 2, (worldY(origin.lat) - at.y) * at.size + height / 2, at.size);
  };
  const ready = land ? Promise.resolve() : loadLand().catch(() => {});
  ready.then(() => {
    go(start ?? [origin.lat, origin.lon]);
    paintSmall();
  });
  if (state.maps.world && state.maps.fonts) {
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
  box.classList.toggle("unset", !position);
  return {
    box,
    set(place) {
      go(place);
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
