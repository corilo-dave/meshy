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

/** First where, on the map, and then what. Only the advanced level has this. */
function addBulletin(before = {}) {
  pickOnMap((p) => showBulletinForm({ ...before, position: [p.lat, p.lon] }), () => {}, () => showBulletinForm(before));
}

const showBulletinForm = (before = {}) => openSheet(before.replaces ? "Change this bulletin" : "Add a bulletin", ...bulletinForm(before, () => $("sheet").close()));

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
  const title = field("What is it?", { value: before.title ?? "", placeholder: state.signs.set === "protest" ? "Way out blocked" : "Road closed", required: true, maxLength: 24, autocapitalize: "sentences", autocomplete: "off" });
  const offeredPins = [...new Set([...state.signs.pins, symbol])];
  const pins = pickOne("Pin", "pins", offeredPins.map((key) => ({ key, words: SYMBOLS[key][0], content: reportIcon("notice", { symbol: key }) })), symbol, (key) => {
    symbol = key;
    preview();
  });
  const alarm = make("input", { type: "checkbox", checked: Boolean(before.alert) });
  const alarmWords = make("small");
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
  const note = field("Details", { value: before.note ?? "", placeholder: "Use the side street", maxLength: 80, autocapitalize: "sentences" });
  const place = field("The place in words", { value: before.place ?? "", placeholder: "Main St and 4th", maxLength: 30, autocapitalize: "words" });
  const spot = make("div", { className: "spot" });
  const text = make("p", { className: "key" });
  const room = make("p", { className: "quiet" });
  const strangers = make("p", { className: "warning" });
  const loudNote = make("p", { className: "alarm-note", hidden: true });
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
    kind: alarm.checked ? "alert" : "notice",
    place: place.input.value,
    values: { title: unique(title.input.value.trim()), symbol, colour: colour || null, within: Number(within.input.value) || null, note: note.input.value, was: formerly() },
    valid: Number(valid.input.value) || null,
    position,
  });
  const draft = () => ({ replaces: before.replaces, fixed: before.fixed, title: title.input.value, symbol, colour, alert: alarm.checked, within: Number(within.input.value) || null, valid: Number(valid.input.value) || null, note: note.input.value, place: place.input.value, position, conversation_id: to.input.value, more: more.open });
  const drawSpot = () => {
    const home = me();
    const set = (value) => () => {
      position = value;
      drawSpot();
      preview();
    };
    spot.replaceChildren(make("span", { textContent: position ? "On the map" : "Not on the map" }),
      other(position ? "Move it" : "Choose on the map", () => pickOnMap((p) => showBulletinForm({ ...draft(), position: [p.lat, p.lon] }), () => showBulletinForm(draft()))),
      ...(home && !position ? [other("Put it where my radio is", set([home.lat, home.lon]))] : []),
      ...(position ? [make("button", { type: "button", className: "plain", textContent: "Take it off", onclick: set(null) })] : []));
  };
  let turn = 0;
  const preview = async () => {
    const open = isOpenChannel(chat());
    alarmWords.textContent = !open ? "Off, it is only shown. On, it is heard in every home that gets it. For what cannot wait"
      : "In an open channel it is shown as an alert, but sounds no alarm, because strangers write there";
    strangers.hidden = !open;
    strangers.textContent = open ? `Anyone can read ${chat().title}, and see the place.` : "";
    const button = form.querySelector(".primary");
    warnOfAlarm(loudNote, button, alarm.checked, open);
    button.textContent = `${alarm.checked && !open ? "Sound the alarm and send" : before.replaces ? "Send the change" : "Send"}`;
    const mine = ++turn;
    const shown_ = await api("POST", "/services", values()).catch(() => null);
    if (mine !== turn || !shown_) return;
    const left = (chat()?.limit ?? 150) - shown_.bytes;
    text.textContent = shown_.ok ? shown_.text : "Give it a name.";
    room.textContent = left < 0 ? `${-left} characters too long. Write less in the details.` : "";
    room.classList.toggle("error", left < 0);
  };
  const more = make("details", { className: "more-options", open: Boolean(before.more) }, make("summary", { textContent: "More options" }),
    make("div", {}, make("b", { textContent: "Colour" }), colours),
    make("div", { className: "two" }, within.row, valid.row), note.row, place.row,
    make("div", {}, quiet("Without Meshy, they read:"), text));
  const form = sheetForm(before.replaces ? "Send the change" : "Send", [
    title.row, make("div", {}, make("b", { textContent: "Pin" }), pins), spot, to.row,
    ...(before.fixed ? [make("p", {}, "Goes to ", make("b", { textContent: chat()?.title ?? "them" }))] : []),
    make("label", { className: "switch" }, alarm, make("span", {}, make("b", { textContent: "Sound an alarm" }), alarmWords)),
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
  drawSpot();
  preview();
  setTimeout(() => title.input.isConnected && !title.input.value && title.input.focus());
  return [form];
}
