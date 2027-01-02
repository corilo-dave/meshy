"use strict";

// The round photo of a radio or repeater: showing it, adding one, and choosing which part of the
// picture fills the circle. photo.js sends it to the PC. Loaded before radio.js.

const CAMERA = "M4 8.5h3.5L9 6h6l1.5 2.5H20V19H4zM12 10.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6z";
const photoOf = (key) => state.photos[key];
const RECOGNIZE = "Add a photo, so anyone at home can recognize it.";

/** Pressing it adds a photo, or shows the one there is. */
function avatar(key, name, size = "", back = undefined) {
  const stamp = photoOf(key);
  const inside = stamp
    ? [make("img", { src: photoAddress(key, stamp), alt: "", decoding: "sync" })]
    : [lineIcon(CAMERA), ...(state.looking_around || !key ? [] : [make("span", { textContent: "Add photo" })])];
  if (state.looking_around || !key) return make("span", { className: `avatar ${size}`, ariaHidden: "true" }, ...inside);
  const words = stamp ? `Photo of ${name}. Show or change it` : `Add a photo of ${name}`;
  return make("button", { type: "button", className: `avatar ${size}${stamp ? "" : " wanted"}`, title: words, ariaLabel: words, data: { focus: `photo ${key}` }, onclick: () => (stamp ? showPhoto(key, name, back) : addPhoto(key, name, back)) }, ...inside);
}

const RADIO_FACE = "M7 9h10v12H7zM15 9V3M10 13h4M10 16.5h4";
/** On the card of a radio, only to look at. It is changed on the page with its settings (the owner's wish). */
function radioPicture(r) {
  const stamp = photoOf(r.key);
  return make("span", { className: "avatar", ariaHidden: "true" }, stamp ? make("img", { src: photoAddress(r.key, stamp), alt: "", decoding: "sync" }) : lineIcon(RADIO_FACE));
}

/** Why one would, for where there is none yet. */
const photoWanted = (key, name, back) => (!key || photoOf(key) || state.looking_around ? [] : [make("button", { type: "button", className: "plain photo-why", textContent: RECOGNIZE, onclick: () => addPhoto(key, name, back) })]);

/** The round photo with a word beside it, for a page about one radio. */
function photoPart(key, name, back = undefined) {
  if (!key || state.looking_around) return [];
  return [make("div", { className: "photo-row" }, avatar(key, name, "large", back), ...(photoOf(key) ? [quiet("Press the photo to change it.")] : photoWanted(key, name, back)))];
}

/** Leads back to the page that is open now, or closes the one that comes on top. */
function wayBack() {
  const body = $("sheet").open ? $("sheet-body") : null;
  if (body?.querySelector(".radio-cards")) return showRadios;
  const device = deviceBoxes()[0]?.dataset.key;
  return device ? () => showDevice(device) : closeSheet;
}

function showPhoto(key, name, back = wayBack()) {
  const again = async () => fitPhoto(key, name, await (await fetch(photoAddress(key, photoOf(key)))).blob(), back);
  openSheet(`Photo of ${name}`,
    make("img", { className: "photo-full", src: photoAddress(key, photoOf(key)), alt: `Photo of ${name}` }),
    big("Take or choose another", () => addPhoto(key, name, back)),
    doing(other("Move and zoom"), again),
    doing(make("button", { type: "button", className: "plain", textContent: "Remove photo" }), async () => {
      await removePhoto(key);
      toast("The photo is deleted from your computer.");
      back();
    }));
}

async function addPhoto(key, name, back = wayBack()) {
  const file = await choosePhoto();
  if (file) fitPhoto(key, name, file, back);
}

/** Moves and zooms a picture under a round window, with a finger or two, a mouse or the keys. What
 *  is kept is small, and drawn again, which leaves out the place that a phone adds to photos. */
async function fitPhoto(key, name, file, back) {
  const picture = await createImageBitmap(file).catch(() => null);
  if (!picture) return toast("That picture can’t be opened here. Try a JPEG or PNG.");
  const SIDE = 900;
  const [least, usual] = [SIDE / Math.max(picture.width, picture.height), SIDE / Math.min(picture.width, picture.height)];
  const most = usual * 6;
  let [scale, x, y] = [usual, SIDE / 2, SIDE / 2]; // where the middle of the picture is
  const canvas = make("canvas", { width: SIDE, height: SIDE, className: "fit-photo", tabIndex: 0, ariaLabel: `The photo of ${name}. Move it with the arrow keys` });
  canvas.setAttribute("role", "img");
  const slider = make("input", { type: "range", min: 0, max: 100, step: "any", ariaLabel: "Zoom" });
  const c = canvas.getContext("2d");

  const draw_ = (round = true) => {
    // The picture always fills the square if it is large enough. If not, it stays in the middle.
    const inside = (at, size) => {
      const room = Math.max(0, (size * scale - SIDE) / 2);
      return Math.min(SIDE / 2 + room, Math.max(SIDE / 2 - room, at));
    };
    [x, y] = [inside(x, picture.width), inside(y, picture.height)];
    c.fillStyle = "#e4e8e3";
    c.fillRect(0, 0, SIDE, SIDE);
    c.drawImage(picture, x - (picture.width * scale) / 2, y - (picture.height * scale) / 2, picture.width * scale, picture.height * scale);
    if (!round) return;
    c.beginPath();
    c.rect(0, 0, SIDE, SIDE);
    c.arc(SIDE / 2, SIDE / 2, SIDE / 2 - 4, 0, Math.PI * 2, true);
    c.fillStyle = "rgb(20 26 22 / .6)";
    c.fill();
    slider.value = (Math.log(scale / least) / Math.log(most / least)) * 100;
  };
  /** Keeps what is under the fingers where it is. */
  const zoom = (to, atX = SIDE / 2, atY = SIDE / 2) => {
    const next = Math.min(most, Math.max(least, to));
    [x, y] = [atX + ((x - atX) * next) / scale, atY + ((y - atY) * next) / scale];
    scale = next;
    draw_();
  };
  const move = (byX, byY) => {
    x += byX;
    y += byY;
    draw_();
  };
  slider.oninput = () => zoom(least * (most / least) ** (slider.value / 100));

  const fingers = new Map();
  const spot = (event) => {
    const box = canvas.getBoundingClientRect();
    return [((event.clientX - box.left) * SIDE) / box.width, ((event.clientY - box.top) * SIDE) / box.height];
  };
  const middle = () => [...fingers.values()].reduce(([a, b], [p, q]) => [a + p / fingers.size, b + q / fingers.size], [0, 0]);
  const apart = () => {
    const [[a, b], [p, q]] = fingers.values();
    return Math.hypot(a - p, b - q);
  };
  canvas.onpointerdown = (event) => {
    canvas.setPointerCapture(event.pointerId);
    fingers.set(event.pointerId, spot(event));
  };
  canvas.onpointermove = (event) => {
    if (!fingers.has(event.pointerId)) return;
    const [from, gap] = [middle(), fingers.size === 2 ? apart() : 0];
    fingers.set(event.pointerId, spot(event));
    const to = middle();
    move(to[0] - from[0], to[1] - from[1]);
    if (gap) zoom((scale * apart()) / gap, ...to);
  };
  canvas.onpointerup = canvas.onpointercancel = (event) => fingers.delete(event.pointerId);
  canvas.addEventListener("wheel", (event) => {
    event.preventDefault();
    zoom(scale * Math.exp(-event.deltaY / 500), ...spot(event));
  }, { passive: false });
  canvas.onkeydown = (event) => {
    const step = { ArrowLeft: [30, 0], ArrowRight: [-30, 0], ArrowUp: [0, 30], ArrowDown: [0, -30] }[event.key];
    if (!step && !["+", "-"].includes(event.key)) return;
    event.preventDefault();
    if (step) move(...step);
    else zoom(scale * (event.key === "+" ? 1.15 : 1 / 1.15));
  };

  draw_();
  openSheet("Fit the photo", canvas,
    make("label", { className: "zoom" }, "Zoom", slider),
    quiet("Drag to move it. Use two fingers, or the slider, to zoom."),
    doing(big("Save"), async () => {
      draw_(false);
      const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.88));
      draw_();
      await askPhoto(key, "PUT", blob); // drawn again already, so nothing hidden is left in it
      toast("Saved. It stays on your computer.");
      back();
    }),
    other("Cancel", back));
}

/** Whatever shows a photo or a card now, draws it again. The lists do that by themselves. */
function redrawCards() {
  const cards = $("sheet").open && $("sheet-body").querySelector(".radio-cards");
  if (cards) cards.replaceChildren(...radioCards());
  const [device] = deviceBoxes();
  if (device && $("sheet-body").contains(device)) device.again();
  refreshGuide();
}
