"use strict";

// "Your area and maps": about where the home is, and a map with streets for it. The area is a town,
// kept in Meshy. It is not the place of the radio, which others can see. The maps are ready made and
// lie on GitHub (maps.py); the whole list comes from there, and the right one is chosen here, so that
// nobody is told where one lives. Everything works without any of it. Loaded before app.js.

let mapList = null; // {base, areas}, or {problem}
let areaPick = null; // {name, lat, lon}, while one chooses

const megabytes = (bytes) => `${Math.max(1, Math.round(bytes / 1e6))} MB`;
const inBox = ({ box: [west, south, east, north] }, { lat, lon }) => lon > west && lon < east && lat > south && lat < north;
const hasStreets = () => Boolean(state.maps.world && state.maps.fonts);
const areaWords = () => {
  const { areas, region, doing: now_ } = state.maps;
  if (now_) return `Downloading the map of ${now_.name}…`;
  const maps = areas.length || region ? "with streets" : "a simple map";
  return state.area ? `${state.area.name} · ${maps}` : "Not chosen yet";
};

/** The device says where it is, if its browser allows that: only for a page on the computer itself, or
 *  a secure one. So a phone, or a PC that opens Meshy on a Raspberry Pi, never sees this button. */
function hereButton(found) {
  if (!isSecureContext || !navigator.geolocation) return [];
  return [doing(other("Find where I am", () => {}), async () => {
    const at = await new Promise((done, failed) => navigator.geolocation.getCurrentPosition(done, () => failed(new Error("This device doesn’t say where it is. Type your town.")), { timeout: 15000, maximumAge: 600000 }));
    found({ lat: at.coords.latitude, lon: at.coords.longitude });
  })];
}

/** Search for the town, or move the map. `done` comes once it is saved. */
function areaChooser(done, button = "This is my area") {
  const box = make("div", { className: "guide" }, looking("Opening the map…"));
  const open = () => {
    areaPick = state.area;
    const search = field("Your town or the nearest city", { type: "search", value: state.area ? "" : state.place.city, placeholder: "Type its name", autocapitalize: "words", enterKeyHint: "search" });
    const list = make("div", { className: "towns" });
    const chosenWords = make("p", { className: "area-now", role: "status" });
    const save = doing(big(button, () => {}), async () => {
      await api("PUT", "/area", areaPick);
      state.area = areaPick;
      done();
    });
    const say_ = (words) => {
      chosenWords.textContent = words;
      save.firstChild.disabled = !areaPick;
    };
    const near = state.area ?? null;
    const theMap = placeMap(near && [near.lat, near.lon], ([lat, lon]) => {
      const town = townNear({ lat, lon });
      areaPick = { name: !town ? "My area" : town.km < 15 ? town.name : `Near ${town.name}`, lat, lon };
      say_(areaPick.name);
    }, { size: near ? 60000 : 500, free: true });
    const choose_ = (town) => {
      areaPick = { name: town.name, lat: town.lat, lon: town.lon };
      theMap.set([town.lat, town.lon], 60000);
      list.replaceChildren();
      search.input.value = "";
      search.input.blur();
      say_(`${town.name}, ${townWhere(town)}`);
    };
    const draw_ = () => {
      const found = findTowns(search.input.value);
      list.replaceChildren(...found.map((town) => choice(town.name, townWhere(town), () => choose_(town))),
        ...(!found.length && search.input.value.trim().length > 2 ? [quiet("Not in the list. Type a larger town nearby, or move the map.")] : []));
    };
    search.input.oninput = draw_;
    search.input.onkeydown = (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      const [first] = findTowns(search.input.value, 1);
      if (first) choose_(first);
    };
    box.replaceChildren(search.row, list, ...hereButton((at) => choose_(townNear(at))), quiet("Or move the map until the pin is about right."), theMap.box, chosenWords, save,
      quiet("It stays in Meshy, and is never sent over the radio. A town is enough: this is not the place of your radio, which is under Me."));
    say_(state.area?.name ?? "");
    draw_();
  };
  loadWorld().then(open, () => box.replaceChildren(make("p", { className: "warning", textContent: "The map did not open. Load the page again." })));
  return box;
}

/** The map for where one lives, and the others. Drawn again whenever something about it changes. */
function mapsPart() {
  const box = make("div", { className: "maps-now guide" });
  drawMaps(box);
  if (!mapList?.areas) readMapList();
  return box;
}

async function readMapList() {
  mapList = null;
  mapList = await api("GET", "/maps").catch((error) => ({ problem: error.message }));
  drawMaps();
}

function drawMaps(box = document.querySelector(".maps-now")) {
  if (!box) return;
  const { areas: here, region, doing: now_, problem } = state.maps;
  const km = (a) => (state.area ? distance(state.area, a) : 0);
  const listed = [...(mapList?.areas ?? [])].sort((a, b) => km(a) - km(b) || a.name.localeCompare(b.name));
  const mine = state.area && listed.find((a) => inBox(a, state.area));
  const extra = hasStreets() ? 0 : mapList?.base ?? 0;
  const get = (a, words) => doing((a === mine ? big : other)(words, () => {}), async () => {
    await api("POST", `/maps/${a.id}`);
  });
  const made = (a) => new Date(`${a.made}T12:00`).toLocaleDateString([], { month: "long", year: "numeric" });
  const row = (title, words, ...buttons) => make("li", { className: "found" }, make("div", {}, bold(title), make("small", { textContent: words })), ...buttons);
  const remove = (id) => doing(other("Remove"), () => api("DELETE", `/maps/${id}`));
  const parts = [];
  if (now_) {
    const share = Math.floor((now_.done / now_.total) * 100);
    const bar = make("progress", { max: 100, value: share });
    bar.setAttribute("aria-label", `${share}% done`);
    parts.push(say(`Downloading the map of ${now_.name}: ${share}% of ${megabytes(now_.total)}.`), bar,
      quiet("You can go on using Meshy meanwhile. Keep the computer on and online."), doing(other("Stop"), () => api("POST", "/maps/stop")));
  }
  if (problem && !now_) parts.push(make("p", { className: "warning", role: "alert", textContent: problem }));
  const have = mine && here.find((a) => a.id === mine.id);
  if (!now_ && !have) {
    if (!mapList) parts.push(looking("Looking for a map of your area…"));
    else if (mapList.problem) parts.push(make("p", { className: here.length ? "quiet" : "warning", textContent: mapList.problem }), other("Try again", readMapList));
    else if (mine) parts.push(make("div", { className: "map-offer" }, bold(mine.name), say("Every street, and its name, for about 80 km around it."), get(mine, `Download it, ${megabytes(mine.bytes + extra)}`)));
    else if (state.area) parts.push(...askForMap());
  }
  if (here.length || region) {
    const rows = here.map((a) => {
      const newer = listed.find((one) => one.id === a.id && one.made > a.made);
      return row(a.name, `${megabytes(a.bytes)} · made in ${made(a)}`, ...(now_ ? [] : [...(newer ? [get(newer, "Update")] : []), remove(a.id)]));
    });
    if (region) rows.push(row("A map from before", `${megabytes(region)} · downloaded with get-maps`, ...(now_ ? [] : [remove("region")])));
    parts.push(make("h3", { textContent: "On this computer" }), make("ul", {}, ...rows));
  }
  const rest = listed.filter((a) => a !== mine && !here.some((one) => one.id === a.id));
  const heard = rest.find((a) => state.people.places.filter((p) => inBox(a, p) && ![...(mine ? [mine] : []), ...here].some((one) => inBox(one, p))).length >= 2);
  if (!now_ && heard) parts.push(quiet(`Your radio knows others in the area of ${heard.name}, beyond your map.`), get(heard, `Add ${heard.name}, ${megabytes(heard.bytes + extra)}`));
  if (!now_ && rest.length) {
    const open = box.querySelector("details.reveal")?.open;
    const others = reveal("Maps of other areas", make("ul", {}, ...rest.map((a) => row(a.name, [a.where, megabytes(a.bytes + extra), ...(state.area ? [`${kilometres(km(a))} from you`] : [])].join(" · "), get(a, "Add")))));
    others.open = Boolean(open);
    parts.push(others);
  }
  box.replaceChildren(...parts);
}

/** The request is an issue on GitHub that is filled in already (tools/map_packs.py answers it). */
function askForMap() {
  const { name, lat, lon } = state.area;
  const words = new URLSearchParams({ title: `Map request: ${name}`, body: `A map for Meshy, please.\n\nPlace: ${lat.toFixed(1)}, ${lon.toFixed(1)}\n` });
  const link = make("a", { className: "button secondary", href: `${REPOSITORY}/issues/new?${words}`, target: "_blank", rel: "noopener noreferrer", textContent: "Ask for a map of my area" });
  return [
    make("p", {}, bold(`There is no map with streets for ${name} yet.`), " The simple map works there, with its towns and shores."),
    link,
    quiet("It opens a filled-in request on GitHub, which needs a free account there. Press Create. The map is then made for everybody, usually within some minutes. The request is public and names your town, and nothing else about you."),
    other("Look again", readMapList),
  ];
}

const WHY_AREA = "Meshy has a simple map of the whole world. Say about where you live, and every map begins there.";

/** From the settings, or the map. */
function showArea(choosing = !state.area) {
  if (choosing) return openSheet("About where do you live?", say(WHY_AREA), areaChooser(() => {
    showArea(false);
    sheetsBelow = []; // back leads out, and not to the question again
    sheetButtons();
  }));
  openSheet("Your area and maps",
    make("div", { className: "area-row" }, make("div", {}, make("small", { textContent: "Your area" }), bold(state.area.name)), other("Change", () => showArea(true))),
    say("A map with streets works without the internet, once it is here. Download it while there is internet."),
    mapsPart(),
    quiet(`${ADVANCED ? "You see it beside your chats, and under Me." : "You see it under Me, where you set the place of your radio. On the advanced screen it also shows who is where."} Maps © OpenStreetMap, made by Protomaps. Towns from GeoNames, outlines from Natural Earth.`));
}

// The town, as one of the questions when setting up, and the region of the radio that follows from it

async function keepArea({ name, lat, lon }) {
  await api("PUT", "/area", { name, lat, lon });
  state.area = { name, lat, lon };
}

/** Asked once. Without one everything works, too. What is not in the list is kept as it was typed. */
function townPart(changed) {
  let town = state.area;
  let typed = "";
  const box = make("div", { className: "town-part" });
  const draw_ = () => {
    if (town) return box.replaceChildren(make("div", { className: "area-row" }, make("div", {}, make("small", { textContent: "Your town" }), bold(town.name), make("small", { textContent: town.country ? townWhere(town) : "" })), other("Change", () => {
      town = null;
      draw_();
      changed(null);
      box.querySelector("input").focus();
    })));
    const search = field("Your town, or the nearest city (optional)", { type: "search", value: state.place.city, autocapitalize: "words", placeholder: "Type its name" });
    const list = make("div", { className: "towns" });
    const pick = (found) => {
      town = found;
      draw_();
      changed(town);
    };
    const find = () => {
      typed = search.input.value.trim();
      const found = findTowns(typed, 5);
      list.replaceChildren(...found.map((one) => choice(one.name, townWhere(one), () => pick(one))), ...(!found.length && search.input.value.trim().length > 2 ? [quiet("Not in the list. You can keep it. For a map, type a larger town nearby.")] : []));
    };
    search.input.oninput = find;
    search.input.onkeydown = (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault(); // it chooses the town, and does not send the form
      const [first] = findTowns(search.input.value, 1);
      if (first) pick(first);
    };
    box.replaceChildren(search.row, list, ...hereButton((at) => pick(townNear(at))));
    find();
  };
  draw_();
  return {
    box,
    async save() {
      if (!town) { // typed in full, and only one town has that name
        const same = findTowns(typed, 9).filter((one) => one.plain === plainName(typed));
        if (same.length === 1) [town] = same;
      }
      const city = town?.name ?? typed.slice(0, 30);
      if (town && town !== state.area) await keepArea(town);
      if (city && (typed || !state.place.city)) await api("PUT", "/place", { hood: state.place.hood, city }).then(() => (state.place.city = city), () => {});
    },
  };
}

const EUROPE = "AT BE BG HR CY DK EE FI FR DE GR IE IT LV LT LU MT PL RO SI ES SE GB NO IS LI MC SM AD VA".split(" ");
/** What people use in each country, by the titles in regions.py. Where there are several, somebody
 *  has to say which one: one town can fit two, and the wrong one hears nobody. */
const REGIONS_OF = {
  CA: () => ["Canada"],
  US: ({ state: where, lat }) => (where === "California" && lat < 36 ? ["USA - Southern California", "USA"] : ["USA"]),
  AU: ({ state: where }) => (["South Australia", "Western Australia"].includes(where) ? ["Australia: SA, WA"] : where === "Queensland" ? ["Australia: QLD"] : ["Australia", "Australia (Narrow)", "Australia (Mid)"]),
  NZ: ({ state: where }) => (/Gisborne/.test(where) ? ["New Zealand (Gisborne)", "New Zealand (Narrow)"] : ["New Zealand (Narrow)"]),
  NL: ({ state: where }) => (where === "Limburg" ? ["Netherlands (Limburg)", "Netherlands"] : ["Netherlands"]),
  PT: () => ["Portugal 868", "Portugal 433"],
  BR: () => ["Brazil"], CR: () => ["Costa Rica"], CZ: () => ["Czech Republic (Narrow)"], HU: () => ["Hungary"], SK: () => ["Slovakia"],
  CH: () => ["Switzerland"], TH: () => ["Thailand"], VN: () => ["Vietnam (Narrow)"],
};
const regionsOf = (town) => REGIONS_OF[town.country]?.(town) ?? (EUROPE.includes(town.country) ? ["EU/UK (Narrow)"] : []);

const oneOf = (titles) => new Intl.ListFormat("en", { type: "disjunction" }).format(titles);
/** For another part of the world. Regions near each other may be right: neighbours can agree on any. */
const farOff = (a, b) => Math.min(a.frequency, b.frequency) > 800 && Math.abs(a.frequency - b.frequency) > 20;

/** It is never set without somebody seeing which: the button says it, too. A radio that is set for
 *  nothing that Meshy knows is not passed over in silence (the owner’s, which heard nobody): one
 *  chooses a region, or says that its numbers are right. */
function regionPart(radio, fresh) {
  const before = fresh ? undefined : regionList.find(inRegion(radio));
  const odd = !fresh && !before && Boolean(radio.frequency);
  const list = select("The region of the radio", [["", "Choose your region"], ...regionList.map((r) => [r.title, r.title]), ...(odd ? [["own", `Keep its numbers: ${radio.frequency} MHz, ${radio.bandwidth} kHz, SF${radio.spreading}`]] : [])], before?.title ?? "");
  if (before) list.input.options[0].remove();
  list.input.required = Boolean(fresh || odd);
  const words = quiet("");
  const said = (text, warns = false) => {
    words.textContent = text;
    words.className = warns ? "warning" : "quiet";
  };
  const unset = "This radio is not set for any region that Meshy knows, so it may hear nobody.";
  const first = () => (odd ? said(`${unset} Choose yours.`, true) : said(fresh ? "Choose your town first, and Meshy suggests one." : "It has to be the same as your neighbours’."));
  first();
  const chosen = () => regionList.find((r) => r.title === list.input.value);
  let suggested = null;
  return {
    box: make("div", { className: "region-part" }, list.row, words),
    chosen,
    kept: () => list.input.value === "own",
    button: () => (chosen() && !(before && inRegion(before)(chosen())) ? `Continue with ${chosen().title}` : "Continue"),
    suggest(town) {
      const titles = town ? regionsOf(town) : [];
      const where = town && countryNames.of(town.country);
      // What was suggested for another town goes. What somebody chose by hand stays.
      if (suggested && list.input.value === suggested) list.input.value = before?.title ?? "";
      suggested = null;
      if (!town) return first();
      if (!titles.length) return said(`${odd ? `${unset} ` : ""}Meshy knows no usual region for ${where}. Ask the people near you which one they use.`, odd);
      const usual = titles.map((title) => regionList.find((r) => r.title === title)).filter(Boolean);
      if (before && usual.some(inRegion(before))) return said(`That is usual around ${town.name}.`);
      const wrong = before && usual.length && usual.every((r) => farOff(r, before));
      const why = odd ? `${unset} ` : wrong ? `This radio is set for ${before.title}, so it would hear nobody here. ` : "";
      const untouched = !list.input.value || list.input.value === before?.title;
      if (titles.length > 1) return said(`${why}Around ${town.name}, people use ${oneOf(titles)}. Ask your neighbours which one.`, Boolean(why));
      if (before && !wrong) return said(`Around ${town.name}, ${titles[0]} is usual. Change it if your neighbours use that.`);
      if (untouched) list.input.value = suggested = titles[0];
      said(`${why}${why ? `${titles[0]} is` : "That is"} usual around ${town.name}. Do your neighbours use another one? Then choose theirs.`, Boolean(why));
    },
  };
}

/** A map came or went: the large map begins again with what there is now. */
function mapsChanged(maps) {
  const files = ({ world: w, fonts, region, areas }) => JSON.stringify([w, fonts, region, areas.map((a) => a.file)]);
  const other_ = files(maps) !== files(state.maps);
  const finished = state.maps.doing && !maps.doing && !maps.problem && maps.areas.length && other_;
  state.maps = maps;
  drawMaps();
  drawSettings();
  if (!other_) return refreshGuide();
  restartStreets();
  if (guide?.step === "place") drawGuide(); // with the streets. The pin stays
  else refreshGuide();
  if (finished) toast("The map is here. It works without the internet.");
}
