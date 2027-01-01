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
    box.replaceChildren(search.row, list, quiet("Or move the map until the pin is about right."), theMap.box, chosenWords, save,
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
  const link = make("a", { className: "button secondary", href: `${DOWNLOAD.replace("releases/latest", "issues/new")}?${words}`, target: "_blank", rel: "noopener noreferrer", textContent: "Ask for a map of my area" });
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

/** Two steps of setting up. Either can be left out. */
const AREA_STEPS = {
  area: {
    part: "names",
    title: "About where do you live?",
    draw: ({ then }) => [say(WHY_AREA), areaChooser(() => guideTo("areaMap", { then }), "Continue"), other("Not now", guideOn)],
  },
  areaMap: {
    part: "names",
    title: "A map with streets",
    draw: () => [
      say("Would you like one? It is nice to have, and works without the internet once it is here. You need none to send messages."),
      mapsPart(),
      big("Continue", guideOn),
      quiet("You find it again in Settings, under “Your area and maps”."),
    ],
  },
};
/** After the names and the photo of the radio, once. */
const onToArea = () => (state.area || state.looking_around ? guideOn() : guideTo("area", { then: guide.data.then }));

/** A map came or went: the large map begins again with what there is now. */
function mapsChanged(maps) {
  const files = ({ world: w, fonts, region, areas }) => JSON.stringify([w, fonts, region, areas.map((a) => a.file)]);
  const other_ = files(maps) !== files(state.maps);
  const finished = state.maps.doing && !maps.doing && !maps.problem && maps.areas.length && other_;
  state.maps = maps;
  drawMaps();
  drawSettings();
  if (!other_) return;
  restartStreets();
  if (finished) toast("The map is here. It works without the internet.");
}
