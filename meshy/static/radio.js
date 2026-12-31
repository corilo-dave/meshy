"use strict";

// The owner's radio: its name, place, power and region. At both levels, because a new
// household needs the region before it hears anyone. Loaded before app.js.

let regionList = []; // from the PC, which has them in regions.py

/** The radio in use, as the functions below take one: its number in the list and its facts. */
const activeRadio = () => ({ ...state.radio, id: state.radios.find((r) => r.now).id });
const isActive = (radio) => state.radios.some((r) => r.now && r.id === radio.id);

const inRegion = (radio) => (r) => ["frequency", "bandwidth", "spreading", "coding"].every((key) => Math.abs(r[key] - radio[key]) < 0.01);

function regionWords(radio) {
  const names = regionList.filter(inRegion(radio)).map((r) => r.title);
  if (!radio.frequency) return "Not known yet";
  return names.length ? names.join(", or ") : `Its own: ${radio.frequency} MHz`;
}

/** The settings as rows, for the sheet that "Set up" opens. */
function radioChoices(radio) {
  const place = radio.position ? `${radio.position.map((n) => n.toFixed(4)).join(", ")} · ${radio.shares_position ? "shared when it announces" : "only you see it"}` : "Not set";
  return [
    choice("Name", radio.name || "Not known yet", () => changeRadio(radio, "name")),
    choice("Region", regionWords(radio), () => changeRadio(radio, "region")),
    choice("Place", place, () => changeRadio(radio, "position")),
    choice("Backup", "Save it to a file, or restore one", () => {
      $("sheet").close();
      showGuide("backup", { radio, from: () => showRadioSettings(radio) });
    }),
    ...(ADVANCED ? [choice("Transmit power", radio.power ? `${radio.power} of at most ${radio.max_power} dBm` : "Not known yet", () => changeRadio(radio, "power"))] : []),
  ];
}

async function loadRegions() {
  if (!regionList.length) regionList = (await api("GET", "/radio/regions").catch(() => ({ regions: [] }))).regions;
}

async function showRadioSettings(radio = activeRadio()) {
  await loadRegions();
  if (isActive(radio) && state.radio.status !== "connected") return openSheet("Radio settings", quiet("Your radio has to be connected first."));
  openSheet(isActive(radio) ? "Radio settings" : `Set up ${radio.name}`,
    ...(isActive(radio) ? [] : [quiet(`${state.radio.name || "The other one"} stays active. Meshy only visits this one, and leaves its messages where they are.`)]),
    make("div", {}, ...radioChoices(radio)),
    quiet("The settings are kept on the radio itself, so they also hold in the MeshCore app."),
    ...(isActive(radio) ? [] : [activateButton(radio)]));
}

async function changeRadio(radio, what, before = {}) {
  await loadRegions();
  const done = (words) => () => {
    toast(words);
    if (isActive(radio)) $("sheet").close();
    else visitRadio(radio); // there may be more to set
  };
  const save = (path, body) => () => api("PUT", `/radios/${radio.id}/${path}`, body());
  if (what === "name") {
    const name = field("Its name", { value: radio.name, required: true, maxLength: 31, autocomplete: "off" });
    return openSheet(`Name of ${radio.name}`, quiet("Others see it when the radio announces itself, and in front of all you write in a group or channel."), sheetForm("Change the name", [name.row], save("name", () => ({ name: name.input.value })), done("It has a new name. Announce it, so others see it.")));
  }
  if (what === "power") {
    const power = field(`Power, 1 to ${radio.max_power || 22} dBm`, { type: "number", min: 1, max: radio.max_power || 22, step: 1, required: true, value: radio.power });
    return openSheet("Transmit power", quiet("More reaches further, and uses more battery. Never send without the antenna. Some places have a legal limit."), sheetForm("Change the power", [power.row], save("power", () => ({ power: Number(power.input.value) })), done("Changed.")));
  }
  if (what === "region") {
    const now = regionList.find(inRegion(radio));
    const list = select("Region", [...(now ? [] : [["", regionWords(radio)]]), ...regionList.map((r) => [r.title, r.title])], now?.title ?? "");
    const words = quiet("");
    const button = () => form.querySelector("button");
    const draw = () => {
      const r = regionList.find((one) => one.title === list.input.value);
      words.textContent = r ? `${r.frequency} MHz, ${r.bandwidth} kHz, SF${r.spreading}, CR${r.coding}` : "";
      button().disabled = !r || inRegion(radio)(r);
    };
    const form = sheetForm("Use this region", [list.row, words], save("region", () => ({ name: list.input.value })), done("Changed. It can take a while until you hear someone."));
    form.addEventListener("change", draw);
    openSheet(`Region of ${radio.name}`,
      make("p", { textContent: "Radios only hear each other with the same region setting. Ask your neighbours or your local MeshCore group which one they use." }),
      make("p", { className: "warning", textContent: "After a change you no longer hear anyone who uses the old one. Only choose a region where you are: the law sets which frequencies are allowed." }),
      form);
    return draw();
  }
  const at = before.at ?? radio.position ?? ["", ""];
  const lat = field("Latitude", { type: "number", step: "any", min: -90, max: 90, required: true, value: at[0] });
  const lon = field("Longitude", { type: "number", step: "any", min: -180, max: 180, required: true, value: at[1] });
  const share = make("input", { type: "checkbox", checked: before.share ?? radio.shares_position });
  const again = (p) => changeRadio(radio, "position", { at: p ? [p.lat.toFixed(5), p.lon.toFixed(5)] : at, share: share.checked });
  openSheet(`Place of ${radio.name}`,
    quiet("Meshy uses it for distances and the map."),
    ...(ADVANCED ? [other("Choose on the map", () => pickOnMap(again, () => again()))] : []),
    sheetForm("Change the place", [make("div", { className: "two" }, lat.row, lon.row), make("label", { className: "tick" }, share, "Tell others when it announces itself"), quiet("Anyone who hears that can see where you live. Leave it off to keep it to yourself.")], save("position", () => ({ lat: Number(lat.input.value), lon: Number(lon.input.value), share: share.checked })), done("Changed.")));
}

// Several radios. One is active at a time, and each keeps its own messages, people and groups.

const radioName = (r) => r.name || "A radio that was not reached yet";

const activateButton = (r, className = "primary") => doing(make("button", { type: "button", className, textContent: "Activate" }), async () => {
  sessionStorage.setItem("say", `${radioName(r)} is active now.`);
  await api("POST", `/radios/${r.id}/use`);
});

/** Connects to a radio that is not active, to see and change its settings. */
async function visitRadio(r) {
  const close = $("sheet");
  openSheet(`Set up ${radioName(r)}`, make("p", { className: "looking", role: "status", textContent: "Connecting to it. This can take a minute…" }));
  const waiting = $("sheet-body").firstChild;
  try {
    const radio = await api("GET", `/radios/${r.id}/settings`);
    if (close.open && waiting.isConnected) showRadioSettings(radio);
  } catch (error) {
    if (waiting.isConnected) waiting.replaceWith(make("p", { className: "warning", textContent: error.message }), other("Try again", () => visitRadio(r)));
  }
}

// A colour for each radio, the same on every device. The bar on top of every page has the one
// of the active radio, with its name: a colour alone would not do for everyone.

const RADIO_COLOURS = { rose: "Dusty pink", cyan: "Sky blue", blue: "Blue", teal: "Teal", green: "Green", yellow: "Yellow", orange: "Orange", rust: "Rust", magenta: "Pink", purple: "Lilac", violet: "Purple", grey: "Grey", "": "No colour" };

function drawRadioBar() {
  const active = state.radios.find((r) => r.now);
  const colour = noRadio() ? "" : active.colour;
  const { status } = state.radio;
  document.documentElement.dataset.radio = colour;
  $("simulation").hidden = !state.looking_around;
  $("radio-bar").hidden = !colour || state.looking_around;
  $("app").classList.toggle("no-radio", noRadio());
  if (state.looking_around) document.documentElement.dataset.radio = "simulation"; // makes room for it
  $("radio-bar").dataset.colour = colour;
  $("radio-bar").querySelector("b").textContent = radioName(active);
  $("radio-bar").querySelector("span").textContent = status === "connected" ? "" : RADIO[status];
  document.querySelector("meta[name=theme-color]").content = colour ? getComputedStyle($("radio-bar")).backgroundColor : THEME === "dark" ? "#14171a" : "#ffffff";
}

/** Everyone at home sees the simulation, so it is only offered while they have no radio. */
const lookAround = (on) => api("PUT", "/look-around", { marked: on });
const lookChoice = () => choice("Just look around", "A simulation with pretend people. Nothing is sent, and you can leave it at any time", () => lookAround(true).catch((error) => toast(error.message)));

function showRadios() {
  openSheet(state.radios.length > 1 ? "Your radios" : "Your radio", make("div", { className: "radio-cards" }, ...radioCards()),
    ...(state.radios.length > 1 ? [quiet("You see the messages, people and groups of the active one.")] : []),
    make("button", { type: "button", className: "secondary", textContent: "Add a radio", onclick: () => {
      $("sheet").close();
      showGuide("radio", { from: showRadios });
    } }));
}

let picking = null; // the radio whose colours are open in its card

/** The coloured edge of a card is what one presses to change it. */
function colourEdge(r) {
  const words = `Colour of ${radioName(r)}: ${RADIO_COLOURS[r.colour].toLowerCase()}. Change it`;
  return make("button", { type: "button", className: "colour-edge", title: "Change the colour", ariaLabel: words, ariaExpanded: String(picking === r.id), data: { focus: `edge ${r.id}` }, onclick: () => {
    picking = picking === r.id ? null : r.id;
    drawRadios();
    redrawCards();
  } }, make("i"));
}

function swatches(r) {
  const pick = (colour) => async () => {
    try {
      await api("PUT", `/radios/${r.id}/colour`, { colour });
      picking = null;
      drawRadios();
      redrawCards();
    } catch (error) {
      toast(error.message);
    }
  };
  return make("div", { className: "swatches", role: "group", ariaLabel: `Colour of ${radioName(r)}` }, ...Object.entries(RADIO_COLOURS).map(([colour, words]) => make("button", { type: "button", title: words, ariaLabel: words, ariaPressed: String(colour === r.colour), data: { colour }, onclick: pick(colour) })));
}

/** One card for each radio: what it looks like, its name, whether it is active, and one button. */
function radioCard(r) {
  const status = r.now ? (state.radio.status === "connected" ? "Active" : `Active · ${RADIO[state.radio.status].toLowerCase()}`) : "Not active";
  return make("section", { className: `radio-card${r.now ? " active" : ""}`, data: { colour: r.colour } },
    colourEdge(r),
    avatar(r.key, radioName(r)),
    make("div", { className: "radio-words" }, make("b", { textContent: radioName(r) }), make("small", { textContent: status }), ...photoWanted(r.key, radioName(r))),
    make("button", { type: "button", className: "secondary", textContent: "Set up", ariaLabel: `Set up ${radioName(r)}`, onclick: () => (r.now ? showRadioSettings() : visitRadio(r)) }),
    ...(r.now ? [] : [make("div", { className: "radio-more" }, activateButton(r), ...(r.id === 1 ? [] : [make("button", { type: "button", className: "plain", textContent: "Remove", onclick: () => removeRadio(r) })]))]),
    ...(picking === r.id ? [swatches(r)] : []));
}

const radioCards = () => [...state.radios].sort((a, b) => b.now - a.now || a.id - b.id).map(radioCard);

let radiosDrawn = ""; // so that the cards, and the focus on them, stay until something changes

/** At the top of My equipment. */
function drawRadios() {
  const key = JSON.stringify([state.radios, state.radio.status, state.photos, picking]);
  if (key === radiosDrawn) return;
  radiosDrawn = key;
  const cards = radioCards();
  const focused = focusedIn($("radio-list"));
  $("radio-list").replaceChildren(
    make("h3", { textContent: state.radios.length > 1 ? `Your radios (${state.radios.length})` : "Your radio" }),
    make("div", { className: "radio-cards" }, ...(noRadio() ? [] : cards), make("button", { type: "button", className: "secondary add-radio", hidden: state.looking_around, textContent: noRadio() ? "Connect your radio" : "Add a radio", onclick: () => showGuide("radio") })),
    ...(state.radios.length > 1 ? [quiet("You see the messages, people and groups of the active one. For the others, new messages wait on the radio itself.")] : []));
  refocus($("radio-list"), focused);
}

/** So that others can add you. Silent radios are unknown to everyone. */
async function announceRadio() {
  $("announce").disabled = true;
  try {
    await api("POST", "/advert");
    toast("Your radio’s name is on its way, so others can add you.");
    await reload();
  } catch (error) {
    toast(error.message);
  }
  $("announce").disabled = false;
}

function removeRadio(r) {
  openSheet(`Remove ${radioName(r)}?`,
    make("p", { className: "warning", textContent: "Its messages and its photo on this computer are deleted for everyone at home. That can’t be undone. The radio itself keeps its people and groups." }),
    sheetForm("Remove it", [], () => api("DELETE", `/radios/${r.id}`), () => $("sheet").close()));
}
