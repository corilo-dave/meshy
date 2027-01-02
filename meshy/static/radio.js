"use strict";

// The owner's radio: its name, place, power and region. At both levels, because a new
// household needs the region before it hears anyone. Loaded before app.js.

let regionList = []; // from the PC, which has them in regions.py

/** The radio in use, as the functions below take one: its number in the list and its facts. */
const activeRadio = () => ({ ...state.radio, id: state.radios.find((r) => r.now).id });
/** Without the simulated one, which is never counted, coloured or backed up. */
const ownRadios = () => state.radios.filter((r) => !r.simulated);
const isActive = (radio) => state.radios.some((r) => r.now && r.id === radio.id);

const inRegion = (radio) => (r) => ["frequency", "bandwidth", "spreading", "coding"].every((key) => Math.abs(r[key] - radio[key]) < 0.01);

function regionWords(radio) {
  const names = regionList.filter(inRegion(radio)).map((r) => r.title);
  if (!radio.frequency) return "Not known yet";
  return names.length ? names.join(", or ") : `No known region: ${radio.frequency} MHz`;
}

/** Why the region looks wrong (regions.py): "unknown", "elsewhere" or nothing. Numbers that are in no list
 *  are fine once the radio hears somebody: then the neighbours use them, too. */
function regionDoubt() {
  const { status, region_doubt, heard_at } = state.radio;
  return status !== "connected" || (region_doubt === "unknown" && heard_at) ? "" : region_doubt ?? "";
}
const DOUBT_WORDS = () => (regionDoubt() === "elsewhere" ? `Your radio’s region doesn’t fit ${state.area.name}` : "Your radio has no region yet");
const fixRegion = () => changeRadio(activeRadio(), "region");
const regionNews = () => (regionDoubt() && !emergency?.people.some((p) => p.help) ? [plainLine(DOUBT_WORDS(), "It may hear nobody. Choose its region", "due", fixRegion)] : []);

// Whom a radio adds as contacts by itself. MeshCore has two settings for it, and the page shows what they
// come to, and at the advanced level both as they are stored: one is "everyone" or "I choose". While one
// chooses, the other can still have kinds that are added anyway, from how far, and what happens once the
// list is full. Older firmware only has the first.

const ADDED_KINDS = [[2, "people", "People"], [4, "repeaters", "Repeaters"], [8, "rooms", "Rooms"], [16, "sensors", "Sensors"]]; // the bits, as in radio.py
const ALL_KINDS = 30;
const REPLACES = 1;
/** What it really adds by itself. */
const addsOf = (radio) => (radio.manual_add_contacts ? (radio.auto_adds ?? 0) & ALL_KINDS : ALL_KINDS);
const choosesPeople = (radio) => !(addsOf(radio) & 2);

function addingWords(radio) {
  const kinds = addsOf(radio);
  if (kinds === ALL_KINDS) return "It adds everyone it hears";
  return kinds ? `It adds ${listed.format(ADDED_KINDS.filter(([bit]) => kinds & bit).map(([, name]) => name))} by itself` : "You choose whom to add";
}

function addingParts(radio, save, done) {
  const now_ = addsOf(radio);
  const fine = radio.auto_adds !== null; // whether its firmware knows the kinds
  const keep = async (kinds, replaces, hops) => {
    await save("adding", () => ({ manual: kinds !== ALL_KINDS, ...(fine ? { adds: (kinds === ALL_KINDS ? 0 : kinds) | (replaces ? REPLACES : 0), ...(hops === null ? {} : { hops }) } : {}) }))();
    if (kinds & 2 && isActive(radio)) await api("POST", "/radio/adding/keep"); // so that it is not suggested again
  };
  const replacing = Boolean(radio.auto_adds & REPLACES);
  const choose_ = doing(big("I choose whom to add", () => {}), async () => {
    await keep(0, replacing, null);
    await done("You choose now. Whoever it hears waits under People, until you add them.")();
  });
  const tickBox = (title, checked, about = "") => {
    const input = make("input", { type: "checkbox", checked });
    return { input, row: make("label", { className: "switch" }, input, make("span", {}, bold(title), ...(about ? [make("small", { textContent: about })] : []))) };
  };
  const kinds = fine ? ADDED_KINDS.map(([bit, , title]) => ({ bit, ...tickBox(title, Boolean(now_ & bit)) })) : [{ bit: ALL_KINDS, ...tickBox("Everyone it hears", now_ === ALL_KINDS) }];
  const full = tickBox("Replace the oldest once its list is full", replacing, "Those marked as favourites in the MeshCore app stay. Without this, it adds nobody more");
  const far = select("From how far", [["0", "Any distance"], ["1", "Only directly, without repeaters"], ...[1, 2, 3, 4].map((n) => [String(n + 1), `Over at most ${countWords(n, "repeater", "repeaters")}`]), ...(radio.auto_add_hops > 5 ? [[String(radio.auto_add_hops), `Over at most ${radio.auto_add_hops - 1} repeaters`]] : [])], String(radio.auto_add_hops ?? 0));
  const form = sheetForm("Save to the radio", [make("h3", { textContent: "What it adds by itself" }), make("div", { className: "pick-rows" }, ...kinds.map((one) => one.row)),
    ...(fine ? [full.row, ...(radio.auto_add_hops === null || !ADVANCED ? [] : [far.row])] : [quiet("Its firmware is older, and only knows all or nobody.")])],
  () => keep(kinds.filter((one) => one.input.checked).reduce((sum, one) => sum | one.bit, 0), full.input.checked, radio.auto_add_hops === null ? null : Number(far.input.value)), done("Saved on the radio."));
  const stored = make("dl");
  const fact = (title, value) => stored.append(make("dt", { textContent: title }), make("dd", { textContent: value }));
  fact("manual_add_contacts", radio.manual_add_contacts ? "1: only what one chooses" : "0: everyone it hears");
  fact("autoadd_config", fine ? `${radio.auto_adds}: ${[...ADDED_KINDS.filter(([bit]) => radio.auto_adds & bit).map(([, name]) => name), ...(replacing ? ["replace the oldest"] : [])].join(", ") || "nothing"}${radio.manual_add_contacts ? "" : ". Kinds only count while the one above is 1"}` : "not in this firmware");
  if (radio.auto_add_hops !== null) fact("autoadd_max_hops", radio.auto_add_hops ? `${radio.auto_add_hops}: ${radio.auto_add_hops === 1 ? "only directly" : `at most ${countWords(radio.auto_add_hops - 1, "repeater", "repeaters")}`}` : "0: any distance");
  return [
    make("p", {}, "Now: ", bold(addingWords(radio).replace(/^(It|You)/, (word) => word.toLowerCase())), "."),
    say("A radio can add everyone who announces themselves. Soon the list is full of strangers, and your own people are hard to find. If you choose, Meshy still shows whom it heard, and you add those you know."),
    ...(choosesPeople(radio) ? [] : [choose_, quiet("Those it added already stay, until you remove them.")]),
    form,
    ...(ADVANCED ? [reveal("As it is stored on the radio", stored, quiet("The MeshCore app changes the same settings."))] : []),
  ];
}

/** Once, for a radio that fills the list with strangers (the owner's wish). Whoever wants that says so there. */
const addingNews = () => (state.radio.status === "connected" && !choosesPeople(state.radio) && !state.radio.adding_kept && !state.looking_around && !noRadio() && !emergency?.people.some((p) => p.help) ? [plainLine("Your radio adds everyone it hears", "Choose yourself whom to add", "next-step", () => changeRadio(activeRadio(), "adding"))] : []);

/** What people use around the town of this home, once the list of towns is there. */
async function regionsHere() {
  if (!state.area || state.looking_around) return [];
  await loadWorld().catch(() => {});
  const near = towns && townNear(state.area);
  return near ? regionsOf(near) : [];
}

/** What is stored on it: [which, what it is called, what it is now]. */
const radioStored = (radio) => [
  ["name", "Name", radio.name || "Not known yet"],
  ["region", "Region", `${regionWords(radio)}${radio.frequency && ADVANCED ? ` · ${radio.frequency} MHz, ${radio.bandwidth} kHz, SF${radio.spreading}` : ""}`],
  ["position", "Place", radio.position ? `${radio.position.map((n) => n.toFixed(4)).join(", ")} · ${radio.shares_position ? "shared when it announces" : "only you see it"}` : "Not set"],
  ["adding", "New contacts", addingWords(radio)],
  ...(ADVANCED ? [["power", "Transmit power", radio.power ? `${radio.power} of at most ${radio.max_power} dBm` : "Not known yet"]] : []),
];

/** The same on the page of a radio or a device, to read, and a button that leads one step deeper to change them (the
 *  owner's wish). */
function settingsToRead(rows, edit, note = "") {
  const list = make("dl");
  for (const [, title, value] of rows) list.append(make("dt", { textContent: title }), make("dd", { textContent: value }));
  return make("section", { className: "settings-to-read" }, make("h3", { textContent: "Settings" }), ...(rows.length ? [list] : []), ...(note ? [quiet(note)] : []), other("Edit settings", edit));
}

/** The settings as rows, each of which opens a page to change it. */
function radioChoices(radio) {
  return [
    ...radioStored(radio).map(([key, title, value]) => choice(title, value, () => changeRadio(radio, key))),
    ...(state.looking_around ? [] : [choice("Backup", "Save it to a file, or restore one", () => {
      closeSheet();
      showGuide("backup", { radio, from: () => showRadioSettings(radio) });
    })]),
  ];
}

/** How the radio is, above its settings: its photo, which is changed here and nowhere else, and what tells
 *  whether it works (the owner's wish). Of one that is only visited, less is known. */
function radioFacts(radio) {
  const entry = state.radios.find((r) => r.id === radio.id);
  const active = isActive(radio);
  const { status, stats, heard_at: heard } = state.radio;
  const volts = active && stats ? stats.battery_mv / 1000 : null;
  const facts = make("dl");
  const fact = (title, ...value) => facts.append(make("dt", { textContent: title }), make("dd", {}, ...value));
  if (volts !== null) fact("Battery", batteryIcon(volts), `${volts.toFixed(2)} V, ${batteryWords(volts)}`);
  if (active) fact("Connection", [RADIO[status], CONNECTED_BY[entry.link] && `${CONNECTED_BY[entry.link]}${entry.port ? ` (${entry.port})` : ""}`].filter(Boolean).join(", "));
  else if (entry.link) fact("Connection", `${CONNECTED_BY[entry.link]}, not active`);
  if (active) fact("Last heard", heard ? `Somebody, ${ago(heard)}` : "Nobody yet");
  if (active && ADVANCED && stats) fact("Switched on for", duration(stats.uptime));
  if (radio.model) fact("Model", radio.model);
  if (radio.version) fact("Firmware", radio.version);
  const name = radioName(entry);
  return make("section", { className: "radio-facts" }, ...(entry.simulated ? [] : photoPart(entry.key, name, () => (isActive(entry) ? showRadioSettings() : showRadioSettings(radio)))), facts);
}

/** One is enough for most homes, so in Basic it is down here (the owner's wish). */
const anotherRadio = () => (ADVANCED || state.looking_around ? [] : [make("button", { type: "button", className: "plain another-radio", textContent: "Add another radio", onclick: () => {
  closeSheet();
  showGuide("radio", { from: showRadioSettings });
} })]);

async function loadRegions() {
  if (!regionList.length) regionList = (await api("GET", "/radio/regions").catch(() => ({ regions: [] }))).regions;
}

const SETTINGS_OF = (one) => `Settings of ${one.name || "your radio"}`;

async function showRadioSettings(radio = activeRadio()) {
  await loadRegions();
  if (isActive(radio) && state.radio.status !== "connected") return openSheet(SETTINGS_OF(radio), make("p", { className: "settings-of quiet", textContent: "Your radio has to be connected first." }), radioFacts(radio), ...removeChoice(state.radios.find((r) => r.now)), ...anotherRadio());
  openSheet(SETTINGS_OF(radio),
    ...(isActive(radio) ? [] : [quiet(`${state.radio.name || "The other one"} stays active. Meshy only visits this one, and leaves its messages where they are.`)]),
    radioFacts(radio),
    make("div", { className: "settings-of" }, ...radioChoices(radio)),
    ...(state.looking_around && isActive(radio) ? [] : [quiet("The settings are kept on the radio itself, so they also hold in the MeshCore app.")]),
    ...(isActive(radio) ? [] : [activateButton(radio)]),
    ...removeChoice(state.radios.find((r) => r.id === radio.id)), ...(isActive(radio) ? anotherRadio() : []));
}

async function changeRadio(radio, what) {
  const [usual] = await Promise.all([what === "region" ? regionsHere() : [], loadRegions()]);
  const fromMe = sheetsInclude(ME_TABS.me);
  const done = (words) => async () => {
    toast(words);
    if (isActive(radio) && sheetsInclude(SETTINGS_OF(radio))) { // one step back, to the settings with what is new
      await reload().catch(() => {});
      renameBelow(SETTINGS_OF(radio), SETTINGS_OF(activeRadio())); // it may have another name now
      return showRadioSettings();
    }
    if (fromMe) return reload().then(() => showMe());
    if (isActive(radio)) closeSheet();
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
  if (what === "adding") return openSheet(`New contacts on ${radio.name}`, ...addingParts(radio, save, done));
  if (what === "region") {
    const now = regionList.find(inRegion(radio));
    const list = select("Region", [...(now ? [] : [["", regionWords(radio)]]), ...regionList.map((r) => [r.title, r.title])], now?.title ?? "");
    const doubt = isActive(radio) ? regionDoubt() : "";
    if (doubt && usual.length === 1) list.input.value = usual[0]; // not saved until the button is pressed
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
      ...(doubt ? [make("p", { className: "warning", textContent: `${DOUBT_WORDS()}. It is set to ${now ? now.title : `${radio.frequency} MHz, which is in no list that Meshy knows`}, so it may hear nobody.` })] : []),
      ...(usual.length ? [make("p", {}, `Around ${state.area.name}, people use `, bold(oneOf(usual)), ".")] : []),
      make("p", { textContent: "Radios only hear each other with the same region setting. Ask your neighbours or your local MeshCore group which one they use." }),
      make("p", { className: doubt ? "quiet" : "warning", textContent: "After a change you no longer hear anyone who uses the old one. Only choose a region where you are: the law sets which frequencies are allowed." }),
      form,
      ...(doubt ? [doing(other("It is right as it is"), async () => {
        await api("POST", "/radio/region/keep");
        closeSheet();
      })] : []));
    return draw();
  }
  const place = placePart(radio);
  openSheet(`Place of ${radio.name}`, sheetForm("Save to the radio", place.parts, async () => {
    const where = place.body();
    if (where) await save("position", () => where)();
  }, done("Saved.")));
}

// Several radios. One is active at a time, and each keeps its own messages, people and groups.

const radioName = (r) => r.name || "A radio that was not reached yet";

const activateButton = (r, className = "primary") => doing(make("button", { type: "button", className, textContent: "Activate" }), async () => {
  sessionStorage.setItem("say", `${radioName(r)} is active now.`);
  await api("POST", `/radios/${r.id}/use`);
});

/** Before it takes the place of one's own radio, which is then not connected for anybody at home. */
function showSimulated(r) {
  const own = ownRadios().find((one) => one.key);
  openSheet(radioName(r),
    say("Pretend people to learn and try things with. Nothing is sent. What you do there stays on this radio, and apart from your own."),
    ...(own ? [make("p", { className: "warning", textContent: `Meanwhile your own radio is not connected, for everyone at home. New messages wait on it, and nothing makes a sound, not even a call for help. After an hour it comes back by itself.` })] : []),
    activateButton(r), ...removeChoice(r));
}

function removeSimulated(r) {
  openSheet(`Remove ${radioName(r)}?`, holdChoice("remove this radio", "Its pretend people go, with all that you tried there. Your own radio, people and messages stay.", async () => {
    await api("DELETE", `/radios/${r.id}`);
    if (r.now) return; // every open page starts again
    closeSheet();
    toast(`${radioName(r)} is removed.`);
    await reload();
  }));
}

/** Connects to a radio that is not active, to see and change its settings. */
async function visitRadio(r) {
  if (r.simulated) return showSimulated(r);
  const close = $("sheet");
  openSheet(SETTINGS_OF(r), make("p", { className: "looking settings-of", role: "status", textContent: "Connecting to it. This can take a minute…" }), ...removeChoice(r)); // without waiting: it may be gone
  const waiting = $("sheet-body").firstChild;
  try {
    const radio = await api("GET", `/radios/${r.id}/settings`);
    if (close.open && waiting.isConnected) showRadioSettings(radio);
  } catch (error) {
    if (waiting.isConnected) waiting.replaceWith(make("p", { className: "warning", textContent: error.message }), other("Try again", () => visitRadio(r)));
  }
}

// A colour for each radio, the same on every device. The bar on top of every page has the one
// of the active radio, with its name: a colour alone would not do for everyone. With one radio
// there is nothing to tell apart, so there is no colour and no bar (the owner's wish).

const RADIO_COLOURS = { rose: "Dusty pink", cyan: "Sky blue", blue: "Blue", teal: "Teal", green: "Green", yellow: "Yellow", orange: "Orange", rust: "Rust", magenta: "Pink", purple: "Lilac", violet: "Purple", grey: "Grey", "": "No colour" };

function drawRadioBar() {
  const active = state.radios.find((r) => r.now);
  const colour = noRadio() || ownRadios().length < 2 ? "" : active.colour;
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

/** Everyone at home sees the simulation. With a real radio, a page asks first (setup.js). */
const lookAround = (on) => {
  if (on) startTour(); // tour.js
  else sessionStorage.removeItem("tour");
  return api("PUT", "/look-around", { marked: on });
};
const lookChoice = () => choice("Try it with pretend people", "Three short steps, and then look around. Nothing is sent, and you can leave at any time", () => lookAround(true).catch((error) => toastFailed(error)));

function showRadios() {
  openSheet(state.radios.length > 1 ? "Your radios" : "Your radio", make("div", { className: "radio-cards" }, ...radioCards()),
    ...(state.radios.length > 1 ? [quiet("You see the messages, people and groups of the active one.")] : []),
    make("button", { type: "button", className: "secondary", textContent: "Add a radio", onclick: () => {
      closeSheet();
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
      toastFailed(error);
    }
  };
  return make("div", { className: "swatches", role: "group", ariaLabel: `Colour of ${radioName(r)}` }, ...Object.entries(RADIO_COLOURS).map(([colour, words]) => make("button", { type: "button", title: words, ariaLabel: words, ariaPressed: String(colour === r.colour), data: { colour }, onclick: pick(colour) })));
}

const GEAR = "M12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8zM10.3 3h3.4l.5 2.6 1.7.9 2.5-.9 1.7 2.9-2 1.8v1.9l2 1.8-1.7 2.9-2.5-.9-1.7.9-.5 2.6h-3.4l-.5-2.6-1.7-.9-2.5.9-1.7-2.9 2-1.8v-1.9l-2-1.8 1.7-2.9 2.5.9 1.7-.9z";
const AGAIN = "M19.5 12a7.5 7.5 0 1 1-2.3-5.4M19.5 3.5v4.5h-4.5";
const gearButton = (name, onclick) => make("button", { type: "button", className: "icon gear", title: "Set up", ariaLabel: `Set up ${name}`, data: { focus: `gear ${name}` }, onclick }, lineIcon(GEAR));
const CONNECTED_BY = { usb: "USB", bluetooth: "Bluetooth" }; // how the computer talks to it

/** One card for each radio: what it looks like, its name, whether it is active, how it is connected, and one button. With `show`, pressing
 *  it shows its page beside it. */
function radioCard(r, show = null) {
  const status = [r.now ? "Active" : "Not active", ...(r.simulated ? ["pretend"] : []), ...(r.now && state.radio.status !== "connected" ? [RADIO[state.radio.status].toLowerCase()] : []), CONNECTED_BY[r.link]].filter(Boolean).join(" · ");
  const several = ownRadios().length > 1 && !r.simulated;
  return make("section", { className: `radio-card${r.now ? " active" : ""}${several ? "" : " single"}${show && isChosen(`radio ${r.id}`) ? " chosen" : ""}`, data: { colour: several ? r.colour : "" }, onclick: (event) => show && !event.target.closest("button") && show(r) },
    ...(several ? [colourEdge(r)] : []),
    radioPicture(r),
    make("div", { className: "radio-words" }, show ? make("button", { type: "button", className: "link", textContent: radioName(r), ariaCurrent: String(isChosen(`radio ${r.id}`)), data: { focus: `open radio ${r.id}` }, onclick: () => show(r) }) : bold(radioName(r)), make("small", { textContent: status }), ...(r.now && regionDoubt() ? [make("span", { className: "needs-you", textContent: "Check its region" })] : [])),
    gearButton(radioName(r), () => {
      if (show) chooseEquipment(`radio ${r.id}`); // so that its page is below
      return r.now ? showRadioSettings() : visitRadio(r);
    }),
    ...(r.now ? [] : [make("div", { className: "radio-more" }, r.simulated ? other("Activate", () => showSimulated(r)) : activateButton(r))]),
    ...(several && picking === r.id ? [swatches(r)] : []));
}

const radioCards = (show) => [...state.radios].sort((a, b) => b.now - a.now || a.simulated - b.simulated || a.id - b.id).map((r) => radioCard(r, show));

let radiosDrawn = ""; // so that the cards, and the focus on them, stay until something changes

/** In the row of the equipment. Below them are the repeaters (devices.js). */
function drawRadios() {
  if (!ADVANCED) return;
  const key = JSON.stringify([state.radios, state.radio.status, noRadio(), regionDoubt(), state.photos, picking, theChosen(), where.page, roomForHome.matches]);
  if (key === radiosDrawn) return;
  radiosDrawn = key;
  const cards = radioCards((r) => chooseEquipment(`radio ${r.id}`));
  const focused = focusedIn($("radio-list"));
  $("radio-list").replaceChildren(
    make("div", { className: "radio-cards" }, ...(noRadio() ? [make("button", { type: "button", className: "secondary add-radio", textContent: "Connect your radio", onclick: () => showGuide("radio") })] : cards)),
    ...(state.radios.length > 1 ? [quiet("You see the messages, people and groups of the active one. For the others, new messages wait on the radio itself.")] : []));
  refocus($("radio-list"), focused);
}

/** What the row of the equipment says while it is closed, the worst first. */
function signEquipment() {
  const { status, stats } = state.radio;
  const off = state.people.devices.filter((d) => repeating(d) === "off").length;
  const wrong = noRadio() ? "None yet" : status !== "connected" ? RADIO[status] : regionDoubt() ? "Check its region" : stats?.battery_mv < 3500 ? "Battery low" : off ? "Not repeating" : "";
  signRow("equipment", wrong || (stats ? `${(stats.battery_mv / 1000).toFixed(2)} V` : RADIO[status]), wrong ? "needs-you" : "quiet-sign");
  countFold("equipment", state.radios.length + state.people.devices.filter((d) => d.kind === "repeater").length, true, "");
}

const addEquipment = () => openSheet("Add equipment",
  choice("A radio", "Another one that you write with", () => {
    closeSheet();
    showGuide("radio");
  }),
  choice("A repeater", "One that you look after, or a new one to put up", chooseRepeater),
  quiet("Rooms and sensors have rows of their own."));

/** So that others can add you. Silent radios are unknown to everyone. */
async function announceRadio() {
  $("announce").disabled = true;
  try {
    await api("POST", "/advert");
    toast("Your radio’s name is on its way, so others can add you.");
    await reload();
  } catch (error) {
    toastFailed(error);
  }
  $("announce").disabled = false;
}

/** At the end of its settings, also when it cannot be reached: it may be broken or gone. */
const removeChoice = (r) => (r.simulated ? [make("div", {}, choice("Remove this radio", "With its pretend people", () => removeSimulated(r)))] : state.looking_around || (r.now && noRadio()) ? [] : [make("div", {}, choice("Remove this radio", "Shows first what stays on it, and what is deleted here", () => removeRadio(r)))]);

function removeRadio(r) {
  const next = ownRadios().find((one) => (r.now ? !one.now : one.now));
  const list = (...items) => make("ul", { className: "points" }, ...items.map((words) => make("li", { textContent: words })));
  const { contacts } = state.people;
  const groups = state.conversations.filter((c) => c.kind === "channel" && c.active).length;
  const counts = r.now ? ` Now: ${countWords(contacts.length, "contact", "contacts")}, ${countWords(groups, "group or channel", "groups and channels")}` : "";
  openSheet(`Remove ${radioName(r)}?`,
    quiet("Meshy lets go of it. Nothing on the radio itself is changed, so it does not have to be on."),
    make("h3", { textContent: "Stays on the radio" }),
    list("Its name, and its key: others still know it as the same radio", `Its contacts, groups and channels.${counts}`, "Its region, place and other settings", "New messages that Meshy has not fetched yet"),
    make("h3", { textContent: "Deleted from Meshy" }),
    list("All its messages and bulletins, also those not sent yet. The radio has no copy", "The names you gave people, and whom you invited to groups", "The passwords of its repeaters, rooms and sensors, and what they measured", "Who gets your messages first, and when you last practised", "Its photo, and those of its repeaters"),
    make("h3", { textContent: "Stays in Meshy" }),
    list("Your own name, your neighbourhood, the access code and your settings", ...(state.radios.length > 1 ? ["Your other radios, with all that is theirs"] : [])),
    make("p", { className: "warning", textContent: "This is for everyone at home, and can’t be undone. If you connect the radio again, its contacts and groups come back, but not the messages." }),
    other("Save a backup first", () => {
      closeSheet();
      showGuide("backup", { radio: r, from: () => removeRadio(state.radios.find((one) => one.id === r.id)) });
    }),
    quiet("A backup keeps its key, contacts, groups, photos and the names you gave people, but no messages."),
    holdChoice("remove this radio", !r.now ? `${radioName(next)} stays active.` : next ? `${radioName(next)} becomes the active radio.` : "Then Meshy has no radio, until you connect one.", async () => {
      sessionStorage.setItem("say", `${radioName(r)} is removed.`);
      try {
        await api("DELETE", `/radios/${r.id}`);
      } catch (error) {
        sessionStorage.removeItem("say");
        throw error;
      }
      if (r.now) return; // every open page starts again
      sessionStorage.removeItem("say");
      toast(`${radioName(r)} is removed.`);
      await reload();
      showRadios();
      forgetBelow();
    }));
}
