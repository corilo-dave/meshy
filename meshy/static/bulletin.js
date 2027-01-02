"use strict";

// Adding a bulletin: a name on a pin. That is all one has to say. The rest has a value that will do,
// and waits behind "More options". It is sent as a NOTICE or, if it should sound an alarm, as an
// ALERT (bulletins.py). Loaded before app.js, which provides the helpers used here.

const REACHES = [0.2, 0.5, 1, 2, 5, 10, 25, 50]; // km
const HOURS = [[1, "1 hour"], [3, "3 hours"], [6, "6 hours"], [12, "12 hours"], [24, "1 day"], [48, "2 days"], [96, "4 days"]];
const USUAL_HOURS = 24;
const PIN_FOR = { phones: "phone", gathering: "people", surveillance: "eye", medic: "medical" }; // the kinds from before

/** What the form starts with to change one that was sent. One of an older kind becomes a pin. */
function fromService(s) {
  const { values } = s;
  const words = inWords(s.kind) ? values : { title: s.kind === "weather" ? [values.temperature === undefined ? "" : degrees(values.temperature), values.sky].filter(Boolean).join(" ") || "Weather" : stateText(s.kind, values), symbol: PIN_FOR[s.kind] ?? s.kind, note: values.note, within: values.within };
  return { replaces: s, ...words, title: words.title.slice(0, 24), alert: s.kind === "alert", place: placeWords(s.place), valid: s.valid, position: s.position, conversation_id: s.conversation_id };
}

/** A page of its own, with the place on a small map (the owner's wish). Only the advanced level has this.
 *  `near` is {lat, lon, size}: where that map begins. */
const addBulletin = (before = {}) => openSheet(before.replaces ? "Change this bulletin" : "Add a bulletin", ...bulletinForm(before, () => $("sheet").close()));

/** "Where is it?": folded until it is wanted, because a bulletin needs no place. `changed` gets the
 *  place, or null. `look` gives the bulletin as it is now, for its pin (the owner's wish). */
function wherePart(position, near, look, changed) {
  const now_ = make("small", {});
  const part = make("details", { className: "where-fold" }, make("summary", {}, lineIcon("M12 21c-4-5.5-6.5-8.6-6.5-11.5a6.5 6.5 0 1 1 13 0C18.5 12.4 16 15.5 12 21zM12 7.4a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4z"), make("b", { textContent: "Where is it?" }), now_));
  const home = me();
  const how = quiet("");
  const told = (place) => {
    position = place;
    now_.textContent = !place ? "No place" : home && distance(home, { lat: place[0], lon: place[1] }) < 0.05 ? "Where my radio is" : capital(spotWords({ lat: place[0], lon: place[1] }));
    how.textContent = place ? "Tap or drag to move the pin." : "Tap the place.";
    mine.hidden = !home || Boolean(place);
    none.hidden = !place;
  };
  const mine = other("Where my radio is", () => put([home.lat, home.lon]));
  const none = make("button", { type: "button", className: "plain", textContent: "Remove the pin", onclick: () => put(null) });
  let chooser = null; // made when it is first opened, as it holds a part of the graphics card
  const tell = () => {
    told(chooser.place());
    changed(position);
  };
  const put = (place) => {
    chooser.set(place);
    tell();
  };
  part.ontoggle = () => {
    if (!part.open || chooser) return;
    chooser = placeChooser(position, tell, { tap: true, look, near: near ?? home, size: near?.size ?? (home ? 700000 : 0) });
    for (const { input } of [chooser.lat, chooser.lon]) {
      input.addEventListener("input", () => {
        // One number alone is no place.
        [chooser.lat.input.required, chooser.lon.input.required] = [Boolean(chooser.lon.input.value), Boolean(chooser.lat.input.value)];
        tell();
      });
      input.addEventListener("invalid", () => (part.open = true));
    }
    const [map, ...numbers] = chooser.parts;
    part.append(make("div", {}, map, how, ...numbers, make("div", { className: "where-buttons" }, mine, none)));
  };
  told(position);
  part.open = Boolean(near);
  return { part, repaint: () => chooser?.map.repaint() };
}

/** Buttons of which one is chosen, such as the pins or the colours. */
function pickOne(label_, className, options, now_, chosen) {
  const box = make("div", { className, role: "group", ariaLabel: label_ });
  const buttons = options.map(({ key, words, content }) => make("button", { type: "button", title: words, ariaLabel: words, ariaPressed: String(key === now_), data: { key }, onclick: () => {
    for (const one of box.children) one.ariaPressed = String(one.dataset.key === key);
    chosen(key);
  } }, content));
  box.append(...buttons);
  return box;
}

function bulletinForm(before, done) {
  const to = whereToSend(before);
  if (!to) return [quiet("Add someone, make a group or join a channel first, so that there is somebody to tell.")];
  if (before.fixed) { // it was started in a chat, so it goes there
    to.row.hidden = true;
    if (to.input.value !== before.conversation_id) return [quiet("You can’t write there now.")];
  }
  let { symbol = state.signs.pins[0], colour = "", position = null } = before;
  const title = field("What is it?", { value: before.title ?? "", placeholder: state.signs.set === "protest" ? "Such as: Way out blocked" : "Such as: Road closed", required: true, maxLength: 24, autocapitalize: "sentences", autocomplete: "off" });
  const offeredPins = [...new Set([...state.signs.pins, symbol])];
  const pins = pickOne("Pin", "pins", offeredPins.map((key) => ({ key, words: SYMBOLS[key][0], content: reportIcon("notice", { symbol: key }) })), symbol, (key) => {
    symbol = key;
    preview();
  });
  const alarm = make("input", { type: "checkbox", checked: Boolean(before.alert) });
  const alarmRow = make("label", { className: "switch" }, alarm, make("span", {}, make("b", { textContent: "Play a sound" })));
  const loud = () => alarm.checked && isMine(to.input.value); // only for one's circle
  const colours = pickOne("Colour", "pin-colours", [["", "Usual"], ...Object.keys(PIN_COLOURS).map((key) => [key, capital(key)])].map(([key, words]) => {
    const dot = make("i");
    if (key) dot.style.background = PIN_COLOURS[key];
    return { key, words, content: dot };
  }), colour, (key) => {
    colour = key;
    preview();
  });
  const sizes = before.within && !REACHES.includes(before.within) ? [before.within, ...REACHES].sort((a, b) => a - b) : REACHES;
  const within = select("How far does it reach?", [["", "Just this spot"], ...sizes.map((km) => [km, `About ${kilometres(km)} around`])], before.within ?? "");
  const hours = before.valid && !HOURS.some(([n]) => n === before.valid) ? [...HOURS, [before.valid, `${before.valid} hours`]].sort((a, b) => a[0] - b[0]) : HOURS;
  const valid = select("How long does it hold?", [...hours, ["", "Until I remove it"]], before.replaces ? before.valid ?? "" : before.valid ?? USUAL_HOURS);
  const note = field("Details", { value: before.note ?? "", placeholder: "Such as: Use the side street", maxLength: 80, autocapitalize: "sentences" });
  const place = field("The place in words", { value: before.place ?? "", placeholder: "Such as: Main St and 4th", maxLength: 30, autocapitalize: "words" });
  const spot = wherePart(position, before.near, () => ({ kind: loud() ? "alert" : "notice", values: values().values }), (place_) => {
    position = place_;
    preview();
  });
  const text = make("p", { className: "key" });
  const room = make("p", { className: "quiet" });
  const strangers = make("p", { className: "warning" });
  const loudNote = make("p", { className: "sound-note", hidden: true });
  loudNote.setAttribute("role", "status");
  const [clientId, endId] = [uuid(), uuid()];
  const chat = () => chatBy(to.input.value);

  /** Two of the same name would be taken for one that changed, so number them. */
  const unique = (wanted) => {
    const clean = (words) => words.trim().toLowerCase();
    const taken = services.filter((s) => s.mine && !s.ended && s.id !== before.replaces?.id && s.conversation_id === to.input.value && inWords(s.kind) && clean(placeWords(s.place)) === clean(place.input.value)).map((s) => clean(s.values.title));
    let name = wanted;
    for (let n = 2; taken.includes(clean(name)); n++) name = `${wanted.slice(0, 21)} ${n}`;
    return name;
  };
  const same = (a, b) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();
  /** Under another name or place it is still the same bulletin, if it says what it was. */
  const formerly = () => {
    const old = before.replaces;
    if (!old || !inWords(old.kind) || old.ended || old.removed || old.conversation_id !== to.input.value) return null;
    return same(old.values.title, title.input.value) && same(placeWords(old.place), place.input.value) ? null : old.values.title;
  };
  const values = () => ({
    kind: loud() ? "alert" : "notice",
    place: place.input.value,
    values: { title: unique(title.input.value.trim()), symbol, colour: colour || null, within: Number(within.input.value) || null, note: note.input.value, was: formerly() },
    valid: Number(valid.input.value) || null,
    position,
  });
  let turn = 0;
  const preview = async () => {
    spot.repaint();
    const open = isOpenChannel(chat());
    alarmRow.hidden = !isMine(to.input.value);
    strangers.hidden = !open;
    strangers.textContent = open ? `Anyone can read ${chat().title}, and see the place.` : "";
    const button = form.querySelector(".primary");
    warnOfAlarm(loudNote, button, loud(), true);
    button.textContent = before.replaces ? "Send the change" : "Send";
    if (loud()) button.append(soundMark());
    const mine = ++turn;
    const shown_ = await api("POST", "/services", values()).catch(() => null);
    if (mine !== turn || !shown_) return;
    const left = (chat()?.limit ?? 150) - shown_.bytes;
    text.textContent = shown_.ok ? shown_.text : "Give it a name.";
    room.textContent = left < 0 ? `${-left} characters too long. Write less in the details.` : "";
    room.classList.toggle("error", left < 0);
  };
  const more = make("details", { className: "more-options" }, make("summary", { textContent: "More options" }),
    make("div", {}, make("b", { textContent: "Colour" }), colours),
    make("div", { className: "two" }, within.row, valid.row), note.row, place.row,
    make("div", {}, quiet("Without Meshy, they read:"), text));
  const form = sheetForm(before.replaces ? "Send the change" : "Send", [
    title.row, make("div", {}, make("b", { textContent: "Pin" }), pins), spot.part, to.row,
    ...(before.fixed ? [make("p", {}, "Goes to ", make("b", { textContent: chat()?.title ?? "them" }))] : []),
    alarmRow,
    loudNote, strangers, more, room,
  ], async () => {
    const sent = values();
    await api("POST", "/services", { ...sent, conversation_id: to.input.value, client_id: clientId });
    // One of an older kind cannot become a pin, so it has to go.
    const old = before.replaces;
    if (old && !inWords(old.kind) && !old.ended && !old.removed && old.conversation_id === to.input.value) await api("POST", `/services/${old.id}/end`, { client_id: endId });
  }, () => {
    if (!before.fixed) localStorage.setItem("report to", to.input.value);
    refreshServices(0);
    toast("Your bulletin is on its way.");
    done();
  });
  form.oninput = form.onchange = preview;
  preview();
  setTimeout(() => title.input.isConnected && !title.input.value && title.input.focus());
  return [form];
}
