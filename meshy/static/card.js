"use strict";

// Fills in the printed instructions with this household's own details. Everything is
// shown with textContent or as the value of a box, never as HTML.

const $ = (id) => document.getElementById(id);
const PEOPLE = 5;

function remember(box) {
  const key = `card ${box.dataset.save}`;
  const saved = localStorage.getItem(key);
  if (saved !== null) box.value = saved;
  box.oninput = () => localStorage.setItem(key, box.value);
}

async function get(path) {
  const response = await fetch(path);
  if (response.status === 401) throw new Error("Open Meshy and enter the access code first. Then come back to this page.");
  if (!response.ok) throw new Error("Meshy could not fill in your details. Try again.");
  return response.json();
}

function drawQr(text) {
  const grid = qrCode(text);
  const size = grid.length + 8; // scanners need the white edge
  $("phone-code").setAttribute("viewBox", `0 0 ${size} ${size}`);
  const dark = grid.flatMap((row, y) => row.map((on, x) => (on ? `M${x + 4} ${y + 4}h1v1h-1z` : ""))).join("");
  $("phone-code").firstElementChild.setAttribute("d", dark);
}

function personRow(i, name) {
  const row = document.createElement("tr");
  for (const [part, value] of [["name", name], ["note", ""]]) {
    const box = document.createElement("input");
    box.value = value;
    box.dataset.save = `${part} ${i}`;
    box.ariaLabel = `${part === "name" ? "Name" : "Who and where"}, person ${i + 1}`;
    const cell = document.createElement("td");
    cell.append(box);
    row.append(cell);
  }
  return row;
}

async function fill() {
  let names = [];
  try {
    const [card, state, emergency] = await Promise.all([get("/api/card"), get("/api/state"), get("/api/emergency")]);
    $("address").textContent = card.address;
    if (card.phones.length) {
      $("phone").hidden = false;
      drawQr(`${card.phones[0]}/#code=${encodeURIComponent(card.access_code)}`);
      $("phone-address").textContent = [...new Set([card.phones[0], card.phones.at(-1)])].join(" or ");
    }
    $("code").textContent = card.access_code;
    $("radio").textContent = state.radio.name || "Meshy";
    $("bluetooth").textContent = state.radio.name ? `MeshCore-${state.radio.name}` : "the radio";
    for (const part of document.querySelectorAll("[data-for]")) part.hidden = part.dataset.for !== (card.usb ? "serial" : "ble");
    await showPhoto(state.radio.public_key, state.photos[state.radio.public_key]);
    await showRepeaters(card.repeaters, state);
    names = state.people.contacts.map((p) => p.name);
    $("group").value = emergency.circle.map((one) => one.title).join(", ");
    const tested = emergency.practice.last_success;
    if (tested) $("tested").value = new Date(tested.at * 1000).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
  } catch (error) {
    $("problem").textContent = error.message;
    $("problem").hidden = false;
    $("print").disabled = true;
  }
  $("people").replaceChildren(...Array.from({ length: $("repeaters").hidden ? PEOPLE : PEOPLE - 2 }, (_, i) => personRow(i, names[i] ?? "")));
  document.querySelectorAll("[data-save]").forEach(remember);
  $("printed").textContent = `Printed ${new Date().toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" })}. Print it again if the computer, the radio or the access code changes.`;
}

/** Photos are added and framed in Meshy, on the card of each radio. */
async function showPhoto(key, stamp) {
  $("photo").hidden = !stamp;
  if (!stamp) return;
  $("photo-image").src = photoAddress(key, stamp);
  await $("photo-image").decode().catch(() => {});
}

/** Roughly, for someone who has to find it. The owner can write something better. */
function whereabouts({ lat, lon }, home) {
  if (lat === null || !home) return "";
  const [north, east] = [(lat - home[0]) * 111.2, (lon - home[1]) * 111.2 * Math.cos((lat * Math.PI) / 180)];
  const km = Math.hypot(north, east);
  const way = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"][Math.round((Math.atan2(east, north) * 4) / Math.PI + 8) % 8];
  return km < 0.05 ? "here" : `${km < 1 ? `${Math.round(km * 100) * 10} m` : `${km.toFixed(km < 10 ? 1 : 0)} km`} ${way} of here`;
}

/** Only those that the owner looks after: somebody at home may have to go there. */
async function showRepeaters(repeaters, { photos, radio }) {
  $("repeaters").hidden = !repeaters.length;
  $("repeaters").closest(".sheet").classList.toggle("with-repeaters", repeaters.length > 0);
  const parts = repeaters.map((repeater) => {
    const item = document.createElement("li");
    const stamp = photos[repeater.public_key];
    if (stamp) item.append(Object.assign(document.createElement("img"), { src: photoAddress(repeater.public_key, stamp), alt: `Photo of ${repeater.name}` }));
    const words = document.createElement("div");
    const where = Object.assign(document.createElement("input"), { value: whereabouts(repeater, radio.position), placeholder: "where?", ariaLabel: `Where ${repeater.name} is` });
    where.dataset.save = `where ${repeater.public_key}`;
    words.append(Object.assign(document.createElement("b"), { textContent: repeater.name || "No name" }), where);
    item.append(words);
    return item;
  });
  $("repeater-list").replaceChildren(...parts);
  await Promise.all([...$("repeater-list").querySelectorAll("img")].map((one) => one.decode().catch(() => {})));
}

$("print").onclick = () => print();
fill();
