"use strict";

// Fills in the printed instructions with this household's own details. Everything is
// shown with textContent or as the value of a box, never as HTML.

const $ = (id) => document.getElementById(id);
const PEOPLE = 6;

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

$("print").onclick = () => print();
fill();
