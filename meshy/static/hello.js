"use strict";

// Where one is, in words, and saying hello to the neighbours. A hello is an ordinary sentence that
// anyone can read or write, and Meshy draws it as a card:
//     HELLO - Dave, Mount Pleasant, Vancouver: New on Meshy
// Loaded before app.js, which provides the helpers used here.

const MESHY_CHANNEL = "#meshy";
const bytes = (text) => new TextEncoder().encode(text).length;

/** The neighbourhood and its city, as much as there is room for. */
function placeInWords(room = 99) {
  const { hood, city } = state.place;
  return [[hood, city].filter(Boolean).join(", "), hood || city].find((words) => words && bytes(words) <= room) ?? "";
}

/** The two fields, for the page where one starts and for a page of their own. */
function placeFields() {
  const hood = field("Your neighbourhood", { value: state.place.hood, maxLength: 30, autocapitalize: "words" });
  const city = field("Your city or town", { value: state.place.city, maxLength: 30, autocapitalize: "words" });
  // The same towns as when setting up. One of them is also where the maps begin. Any other words are fine.
  let town = null;
  const towns_ = make("div", { className: "towns" });
  const pick = (found) => {
    town = found;
    city.input.value = town.name;
    towns_.replaceChildren();
    city.input.dispatchEvent(new Event("change"));
  };
  const find = () => {
    town = null;
    towns_.replaceChildren(...findTowns(city.input.value, 4).map((one) => choice(one.name, townWhere(one), () => pick(one))), ...(city.input.value ? [] : hereButton((at) => pick(townNear(at)))));
  };
  city.input.onfocus = () => loadWorld().then(() => city.input.value || find(), () => {});
  city.input.addEventListener("input", find);
  const save = async () => {
    if (town && town.name !== state.area?.name) await keepArea(town);
    const wanted = { hood: hood.input.value.trim(), city: city.input.value.trim() }; // now: one may type on meanwhile
    if (wanted.hood === state.place.hood && wanted.city === state.place.city) return;
    await api("PUT", "/place", wanted);
    state.place = wanted;
  };
  return { hood, city, towns: towns_, save };
}

const WHY_PLACE = "When phones are down, neighbours are the ones who can help. Name your neighbourhood, not your address.";

function showPlace(done = () => $("sheet").close()) {
  const { hood, city, towns: found, save } = placeFields();
  openSheet("Your neighbourhood", say(WHY_PLACE), sheetForm("Save", [hood.row, city.row, found, quiet("It goes along when you say hello, and with a message when you choose it under Place. It is the same for everyone at home.")], save, () => {
    toast("Saved.");
    fitTell();
    done();
  }));
}

const helloText = (note) => `HELLO - ${signer()}${placeInWords() ? `, ${placeInWords()}` : ""}${note ? `: ${note}` : ""}`;

/** What a message says if it is a hello: {name, place, note}. */
function readHello(text) {
  const found = /^HELLO - ([^,:\n]{1,30})(?:, ([^:\n]{1,65}))?(?:: ([^\n]+))?$/.exec(text.trim());
  return found && { name: found[1].trim(), place: found[2]?.trim() ?? "", note: found[3]?.trim() ?? "" };
}

/** Somebody introduces themselves. As with any name in a channel, nothing proves who it is. */
function helloCard(m) {
  const { name, place, note } = readHello(m.text);
  const radio = m.sender_name || (m.direction === "out" ? state.radio.name : conversation()?.title);
  const same = (list) => list.filter((p) => (p.radio_name ?? p.name) === radio && (p.type ?? 1) === 1);
  const [contacts, found] = [same(state.people.contacts), same(state.people.found)];
  const buttons = [];
  if (m.direction === "in") {
    if (conversation()?.can_send) buttons.push(make("button", { type: "button", className: "secondary", textContent: "Say hello back", onclick: () => {
      mention(radio);
      $("text").value += `Hello ${name}, and welcome!`;
      $("text").dispatchEvent(new Event("input"));
    } }));
    if (contacts.length === 1) buttons.push(make("button", { type: "button", className: "secondary", textContent: "Message", onclick: () => startDirect(contacts[0]) }));
    else if (!contacts.length && found.length === 1) buttons.push(doing(make("button", { type: "button", className: "primary", textContent: "Add to my people" }), async () => added((await api("POST", "/contacts", { public_key: found[0].public_key })).person)));
  }
  return make("div", { className: "bubble invite hello-card" },
    make("div", { className: "hello-who" }, badgeFor("people", name), make("div", {}, cardKind("M4 5h16v11.5H10L5.5 20v-3.5H4zM8 9.5h8M8 12.5h5", m.direction === "out" ? "You said hello" : "Says hello"), make("b", { textContent: name }), ...(place ? [make("span", { textContent: place })] : []))),
    ...(note ? [make("p", {}, ...richText(note))] : []), make("small", { textContent: `Radio ${radio}` }), ...buttons);
}

/** The last thing in setting up, and later among the ways to bring others in. */
const HELLO_STEP = {
  title: "Say hello to the neighbours",
  draw() {
    const joined_ = state.conversations.some((c) => c.active && c.title === MESHY_CHANNEL);
    const note = field("A few words, if you like", { value: "New on Meshy", maxLength: 60, autocapitalize: "sentences" });
    const seen = make("p", { className: "key" });
    const example = () => (seen.textContent = `${state.radio.name}: ${helloText(note.input.value.trim())}`);
    note.input.oninput = example;
    example();
    const join = async () => (await api("POST", "/channels", { kind: "hashtag", name: MESHY_CHANNEL })).id;
    const clientId = uuid();
    const done = async (words) => {
      await api("PUT", "/plan/hello", { marked: true });
      await reload();
      toast(words);
      guideOn();
    };
    return [
      make("p", {}, bold(MESHY_CHANNEL), " is an open channel for people who use Meshy. Say hello there, ask something, and see who else is around. We recommend it."),
      make("p", { className: "warning", textContent: "Anyone nearby can read it. So never give your address there." }),
      ...(placeInWords() ? [] : [other("Add my neighbourhood first", () => showPlace(() => {
        $("sheet").close();
        drawGuide();
      }))]),
      note.row, make("div", {}, quiet("They will read:"), seen),
      doing(big(joined_ ? "Say hello" : `Join ${MESHY_CHANNEL} and say hello`), async () => {
        const id = await join();
        await api("POST", `/conversations/${encodeURIComponent(id)}/messages`, { client_id: clientId, text: helloText(note.input.value.trim()) });
        await api("POST", "/advert").catch(() => {}); // so that they can add this radio
        await done("Hello is on its way.");
      }),
      ...(joined_ ? [] : [doing(other(`Only join ${MESHY_CHANNEL}`), async () => {
        await join();
        await done(`You are in ${MESHY_CHANNEL}.`);
      })]),
      make("button", { type: "button", className: "plain", textContent: "Not now", onclick: () => {
        guideOn();
      } }),
      quiet("Your radio also announces itself, so that others can add you. Once is enough: everyone nearby shares the air."),
    ];
  },
};

/** On a phone, its own map app knows the place, also without internet if it has the map. */
function mapAppLink({ lat, lon }) {
  const href = isApple ? `maps://?q=${lat},${lon}` : isAndroid ? `geo:${lat},${lon}?q=${lat},${lon}` : "";
  return href ? [make("a", { className: "map-app", href, textContent: "Open in this phone’s map app" })] : [];
}
