"use strict";

// The owner's radio: its name, place, power and region. At both levels, because a new
// household needs the region before it hears anyone. Loaded before app.js.

let regionList = []; // from the PC, which has them in regions.py

const sameRegion = (r) => ["frequency", "bandwidth", "spreading", "coding"].every((key) => Math.abs(r[key] - state.radio[key]) < 0.01);

function regionWords() {
  const names = regionList.filter(sameRegion).map((r) => r.title);
  if (!state.radio.frequency) return "Not known yet";
  return names.length ? names.join(", or ") : `Its own: ${state.radio.frequency} MHz`;
}

/** The settings as rows. The same ones are in My equipment and in a sheet. */
function radioChoices() {
  const { radio } = state;
  const place = radio.position ? `${radio.position.map((n) => n.toFixed(4)).join(", ")} · ${radio.shares_position ? "shared when it announces" : "only you see it"}` : "Not set";
  return [
    choice("Name", radio.name || "Not known yet", () => changeRadio("name")),
    choice("Region", regionWords(), () => changeRadio("region")),
    choice("Place", place, () => changeRadio("position")),
    ...(ADVANCED ? [choice("Transmit power", radio.power ? `${radio.power} of at most ${radio.max_power} dBm` : "Not known yet", () => changeRadio("power"))] : []),
  ];
}

async function loadRegions() {
  if (!regionList.length) regionList = (await api("GET", "/radio/regions").catch(() => ({ regions: [] }))).regions;
}

function drawRadioSettings() {
  if (!state || state.radio.status !== "connected") return $("radio-settings").replaceChildren();
  $("radio-settings").replaceChildren(make("h3", { textContent: "Settings" }), ...radioChoices());
  if (!regionList.length) loadRegions().then(() => regionList.length && drawRadioSettings());
}

async function showRadioSettings() {
  await loadRegions();
  if (state.radio.status !== "connected") return openSheet("Radio settings", quiet("Your radio has to be connected first."));
  openSheet("Radio settings", make("div", {}, ...radioChoices()), quiet("They are kept on the radio itself, so they also hold in the MeshCore app."));
}

async function changeRadio(what, before = {}) {
  await loadRegions();
  const { radio } = state;
  const done = (words) => () => {
    $("sheet").close();
    toast(words);
  };
  const save = (path, body) => () => api("PUT", `/radio/${path}`, body());
  if (what === "name") {
    const name = field("Its name", { value: radio.name, required: true, maxLength: 31, autocomplete: "off" });
    return openSheet("Name of your radio", quiet("Others see it when your radio announces itself, and in front of all you write in a group or channel."), sheetForm("Change the name", [name.row], save("name", () => ({ name: name.input.value })), done("Your radio has a new name. Announce it, so others see it.")));
  }
  if (what === "power") {
    const power = field(`Power, 1 to ${radio.max_power || 22} dBm`, { type: "number", min: 1, max: radio.max_power || 22, step: 1, required: true, value: radio.power });
    return openSheet("Transmit power", quiet("More reaches further, and uses more battery. Never send without the antenna. Some places have a legal limit."), sheetForm("Change the power", [power.row], save("power", () => ({ power: Number(power.input.value) })), done("Changed.")));
  }
  if (what === "region") {
    const now = regionList.find(sameRegion);
    const list = select("Region", [...(now ? [] : [["", regionWords()]]), ...regionList.map((r) => [r.title, r.title])], now?.title ?? "");
    const words = quiet("");
    const button = () => form.querySelector("button");
    const draw = () => {
      const r = regionList.find((one) => one.title === list.input.value);
      words.textContent = r ? `${r.frequency} MHz, ${r.bandwidth} kHz, SF${r.spreading}, CR${r.coding}` : "";
      button().disabled = !r || sameRegion(r);
    };
    const form = sheetForm("Use this region", [list.row, words], save("region", () => ({ name: list.input.value })), done("Changed. It can take a while until you hear someone."));
    form.addEventListener("change", draw);
    openSheet("Region of your radio",
      make("p", { textContent: "Radios only hear each other with the same region setting. Ask your neighbours or your local MeshCore group which one they use." }),
      make("p", { className: "warning", textContent: "After a change you no longer hear anyone who uses the old one. Only choose a region where you are: the law sets which frequencies are allowed." }),
      form);
    return draw();
  }
  const at = before.at ?? radio.position ?? ["", ""];
  const lat = field("Latitude", { type: "number", step: "any", min: -90, max: 90, required: true, value: at[0] });
  const lon = field("Longitude", { type: "number", step: "any", min: -180, max: 180, required: true, value: at[1] });
  const share = make("input", { type: "checkbox", checked: before.share ?? radio.shares_position });
  const again = (p) => changeRadio("position", { at: p ? [p.lat.toFixed(5), p.lon.toFixed(5)] : at, share: share.checked });
  openSheet("Place of your radio",
    quiet("Meshy uses it for distances and the map."),
    ...(ADVANCED ? [other("Choose on the map", () => pickOnMap(again, () => again()))] : []),
    sheetForm("Change the place", [make("div", { className: "two" }, lat.row, lon.row), make("label", { className: "tick" }, share, "Tell others when it announces itself"), quiet("Anyone who hears that can see where you live. Leave it off to keep it to yourself.")], save("position", () => ({ lat: Number(lat.input.value), lon: Number(lon.input.value), share: share.checked })), done("Changed.")));
}

// Several radios. One is in use at a time, and each keeps its own messages, people and groups.

const radioName = (r) => r.name || "A radio that was not reached yet";

function radioRows() {
  return state.radios.map((r) => choice(radioName(r), r.now ? "In use now" : r.key ? `Key ${r.key.slice(0, 8)}…` : "Meshy could not connect to it so far", () => (r.now ? showRadioSettings() : showOtherRadio(r))));
}

function drawRadios() {
  $("radio-list").replaceChildren(make("h3", { textContent: state.radios.length > 1 ? "Your radios" : "More radios" }),
    ...(state.radios.length > 1 ? radioRows() : [quiet("Do you have a second one? Each radio keeps its own messages, people and groups, and one is in use at a time.")]),
    make("button", { type: "button", className: "secondary", textContent: "Add a radio", onclick: () => showGuide("find") }));
}

function showOtherRadio(r) {
  openSheet(radioName(r),
    quiet(`Meshy uses one radio at a time. While this one is in use, ${state.radio.name || "the other"} rests: its messages wait on that radio, as many as it can hold, until you use it again.`),
    doing(make("button", { type: "button", className: "primary", textContent: "Use this radio" }), () => api("POST", `/radios/${r.id}/use`)),
    ...(r.id === 1 ? [] : [choice("Remove it from Meshy", "Deletes its messages on this computer. The radio keeps its people and groups.", () => openSheet(`Remove ${radioName(r)}?`, make("p", { className: "warning", textContent: "Its messages on this computer are deleted for everyone at home. That can’t be undone." }), sheetForm("Remove it", [], () => api("DELETE", `/radios/${r.id}`), () => $("sheet").close())))]));
}
