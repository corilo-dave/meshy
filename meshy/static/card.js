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
    await showPhoto();
    names = state.people.contacts.map((p) => p.name);
    $("group").value = emergency.target?.title ?? "";
    const tested = emergency.practice.last_success;
    if (tested) $("tested").value = new Date(tested.at * 1000).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
  } catch (error) {
    $("problem").textContent = error.message;
    $("problem").hidden = false;
    $("print").disabled = true;
  }
  $("people").replaceChildren(...Array.from({ length: PEOPLE }, (_, i) => personRow(i, names[i] ?? "")));
  document.querySelectorAll("[data-save]").forEach(remember);
  $("printed").textContent = `Printed ${new Date().toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" })}. Print it again if the computer, the radio or the access code changes.`;
}

async function showPhoto() {
  const { photo } = await get("/api/card");
  $("photo").hidden = $("remove-photo").hidden = !photo;
  document.querySelector("label.button").textContent = photo ? "Change the photo" : "Add a photo of the radio";
  if (!photo) return;
  $("photo-image").src = `/api/card/photo?${Date.now()}`;
  await $("photo-image").decode().catch(() => {});
}

/** Smaller, and always a JPEG. Drawing it again leaves out the place a phone adds to photos. */
async function smaller(file) {
  const picture = await createImageBitmap(file);
  const scale = Math.min(1, 1200 / Math.max(picture.width, picture.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(picture.width * scale);
  canvas.height = Math.round(picture.height * scale);
  const c = canvas.getContext("2d");
  c.fillStyle = "#fff";
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.85));
}

async function changePhoto(method, body) {
  const response = await fetch("/api/card/photo", { method, body }).catch(() => null);
  if (response?.ok) return showPhoto();
  const problem = await response?.json().catch(() => null);
  throw new Error(problem?.error?.message ?? "The photo was not saved. Try again.");
}

function say(problem) {
  $("problem").textContent = problem;
  $("problem").hidden = !problem;
}

$("photo-file").onchange = async () => {
  const [file] = $("photo-file").files;
  $("photo-file").value = "";
  if (!file) return;
  say("");
  const small = await smaller(file).catch(() => null);
  if (!small) return say("That picture can’t be opened here. Try a JPEG or PNG.");
  changePhoto("PUT", small).catch((error) => say(error.message));
};
$("remove-photo").onclick = () => changePhoto("DELETE").catch((error) => say(error.message));

$("print").onclick = () => print();
fill();
