"use strict";

// "Me": who I am to others. That is two names. My own is kept on this device, because a home shares
// one radio, and the radio's goes in front of all that is sent. Sharing them sends one ordinary
// message, with the link that MeshCore apps use for a contact. Loaded before app.js.

const myName = () => (localStorage.getItem("my name") ?? "").trim();
const asWriter = (name) => name.replace(/[,:()\n]/g, " ").replace(/\s+/g, " ").trim();
/** Who a hello comes from. A name is optional: without one it is the radio. */
const signer = () => asWriter(myName() || state.radio.name || "");

// A hello, a bulletin or an invitation has its own form, and says itself who it is from.
const OWN_FORM = /meshcore:\/\/|^[A-Z][A-Z ]+ - /;
// The writer in parentheses comes first, so that it stands beside the name that the radio puts in
// front: "Oak Street: (Dave) Home by six". In a reply it comes after the "@[Name]", which other apps
// expect at the very start.
const WRITER = /^(@\[[^\]\n]{1,40}\]\s*)?\(([^()\n]{1,30})\) (?=\S)/;

// How Meshy wrote a label until the end of 2026: "NEED HELP - Dave: Tree on the house"
const OLD_LABELS = { OK: "OK", "HEADS UP": "HEADS UP", "NEED HELP": "HELP!", TEST: "TEST", "CAN HELP": "CAN HELP", "ON MY WAY": "COMING", "MEET HERE": "MEET", QUESTION: "QUESTION", UPDATE: "UPDATE" };
const OLD_FORM = new RegExp(`^(${Object.keys(OLD_LABELS).join("|")}) - ([^:\\n]+)(?:: *([\\s\\S]*))?$`);

/** Who wrote it, and the words without that, with the label in front if there is one. */
function writerOf(text) {
  const [, before, by, rest = ""] = OLD_FORM.exec(text) ?? [];
  if (before) return { writer: by.trim(), words: `[${OLD_LABELS[before]}] ${rest}`.trim() };
  const [all, reply = "", writer] = WRITER.exec(text) ?? [];
  return writer ? { writer, words: reply + text.slice(all.length) } : { writer: "", words: text };
}

/** The message with the name of who writes it. Left out if there is no room for it. */
function signed(text, limit = 160, person = myName()) {
  const [name, words] = [asWriter(person), text.trim()];
  if (!words || !name || name === state.radio.name || OWN_FORM.test(words) || WRITER.test(words)) return text;
  const reply = /^@\[[^\]\n]{1,40}\]\s*/.exec(words)?.[0] ?? "";
  const whole = `${reply}(${name}) ${words.slice(reply.length)}`;
  return bytes(whole) > limit ? text : whole;
}

/** As it is read in a group: "Oak Street (Dave): Home by six". */
function asRead(radioName, text) {
  const { writer, words } = writerOf(text);
  return `${radioName}${writer ? ` (${writer})` : ""}: ${words}`;
}
const meWords = () => (noRadio() ? "No radio yet" : `Radio ${state.radio.name || "not reached yet"}`);

const ME_TABS = { me: "Me", code: "My code", meshy: "Share Meshy" };

/** While its page is open, Me is the one that is chosen in the list, and no chat is (app.css). */
function markMe() {
  const titles = [$("sheet-title").textContent, ...sheetsBelow.map((page) => page.title)];
  $("app").classList.toggle("on-page", $("sheet").open);
  $("app").classList.toggle("on-me", $("sheet").open && titles.some((title) => Object.values(ME_TABS).includes(title)));
}

/** From the list, as one chooses a chat: whatever page was open makes way. */
function chooseMe() {
  showMe();
  sheetsBelow = [];
  sheetButtons();
}

/** Three things to give away: who I am, how to reach me, and Meshy itself. */
function showMe(tab = "me") {
  const button = (key) => make("button", { type: "button", textContent: ME_TABS[key], ariaPressed: String(key === tab), onclick: () => showMe(key) });
  const parts = { me: aboutMe, code: myCode, meshy: shareMeshyParts }[tab]();
  openSheet(ME_TABS[tab], make("nav", { className: "sheet-tabs", ariaLabel: "About me" }, ...Object.keys(ME_TABS).map(button)), ...parts);
}

const noCodeYet = () => quiet("Once a radio is connected, you can share here how to reach you.");

/** What others read, beside the fields for the names. No label: it only shows the names. */
const readBy = (radioName, person) => make("p", { className: "key", textContent: asRead(radioName, signed("Home by six", 160, person)) });

/** A form with its fields on the page. It can be saved once something in it has changed. */
function changeForm(label, fields, inputs, action, done) {
  const values = () => JSON.stringify(inputs.map((one) => (one.type === "checkbox" ? one.checked : one.value.trim())));
  const form = sheetForm(label, fields, action, done);
  const button = form.querySelector(".primary");
  const before = values();
  const check = () => (button.disabled = values() === before);
  form.addEventListener("input", check);
  check();
  return { form, check };
}

/** What Meshy keeps and what is written to the radio are two parts: other apps see the second too. */
function aboutMe() {
  const { radio } = state;
  const name = field("My name (optional)", { value: myName(), maxLength: 30, autocapitalize: "words" });
  const { hood, city, save } = placeFields();
  const radioNamed = field("Name of the radio", { value: radio.name, required: true, maxLength: 31 });
  const seen = make("div", { className: "read-by" });
  const example = () => seen.replaceChildren(readBy(radioNamed.input.value.trim() || radio.name, name.input.value.trim()));
  example();
  const mine = changeForm("Save", [name.row, ...(radio.public_key ? [make("div", {}, quiet("In a group, others read:"), seen)] : []), hood.row, city.row,
    quiet("Your name is for this device. The neighbourhood and city are the same for everyone at home, and only go along when you choose so.")],
  [name.input, hood.input, city.input], async () => {
    await save();
    localStorage.setItem("my name", name.input.value.trim());
  }, () => {
    toast("Saved.");
    drawMe();
    fitTell();
    fitText();
    showMe();
  });
  mine.form.addEventListener("input", example);
  return [
    ...myPigeon(name.input),
    make("section", { className: "me-part" }, make("h3", { textContent: "In Meshy" }), quiet("Kept in Meshy at home, and never written to the radio."), mine.form),
    ...(radio.public_key ? [onMyRadio(radioNamed, example)] : [noCodeYet()]),
  ];
}

function onMyRadio(name, example) {
  const { radio } = state;
  const online = radio.status === "connected";
  const [lat, lon] = [["Latitude", 90, 0], ["Longitude", 180, 1]].map(([label, most, i]) => field(label, { type: "number", step: "any", min: -most, max: most, value: radio.position ? radio.position[i] : "" }));
  const share = make("input", { type: "checkbox", checked: radio.shares_position });
  const theMap = placeMap(radio.position, (place) => {
    [lat.input.value, lon.input.value] = place.map((n) => n.toFixed(5));
    theirs.check();
  });
  const placeTyped = () => {
    if (lat.input.value && lon.input.value && lat.input.checkValidity() && lon.input.checkValidity()) theMap.set([Number(lat.input.value), Number(lon.input.value)]);
  };
  lat.input.addEventListener("input", placeTyped);
  lon.input.addEventListener("input", placeTyped);
  const how = quiet(radio.position ? "This is where your radio is, for distances and the map." : "No place is set yet. With one, Meshy can tell you how far away others are.");
  const move = other(radio.position ? "Change the place" : "Set the place", () => {
    theMap.edit();
    move.hidden = true;
    how.textContent = "Drag the map until the pin is on the right place. Then press Save to the radio.";
  });
  const theirs = changeForm("Save to the radio", [name.row, quiet("You can change it. It stands in front of all that is sent from this radio. Announce it afterwards, so that others see the new one."),
    make("h4", { textContent: "Its place" }), theMap.box, how, move, make("div", { className: "two" }, lat.row, lon.row),
    make("label", { className: "tick" }, share, "Tell others when it announces itself"), quiet("Anyone who hears that can see where you live. Leave it off to keep it to yourself.")],
  [name.input, lat.input, lon.input, share], async () => {
    const id = activeRadio().id;
    const named = name.input.value.trim();
    if (named !== radio.name) await api("PUT", `/radios/${id}/name`, { name: named });
    const place = [lat.input.value, lon.input.value];
    if (!place[0] !== !place[1]) throw new Error("Fill in both the latitude and the longitude.");
    if (place[0] && (share.checked !== radio.shares_position || place.some((n, i) => Number(n) !== radio.position?.[i]))) await api("PUT", `/radios/${id}/position`, { lat: Number(place[0]), lon: Number(place[1]), share: share.checked });
    else if (!place[0] && share.checked) throw new Error("Set the place first. Without one there is nothing to tell.");
  }, async () => {
    toast("Saved to the radio.");
    await reload().catch(() => {});
    showMe();
  });
  theirs.form.addEventListener("input", example);
  if (!online) for (const one of theirs.form.querySelectorAll("input, button")) one.disabled = true;
  const list = make("dl");
  for (const [title, value] of [["Key", `${radio.public_key.slice(0, 8)}…${radio.public_key.slice(-4)}`], ["Region", radio.frequency ? `${radio.frequency} MHz, ${radio.bandwidth} kHz, SF${radio.spreading}` : "–"]]) list.append(make("dt", { textContent: title }), make("dd", { textContent: value }));
  return make("section", { className: "me-part" }, make("h3", { textContent: "On the radio" }),
    quiet("Written to the radio itself. It is the same for everyone who uses this radio, and in every app."),
    ...(online ? [] : [make("p", { className: "warning", textContent: "The radio is not connected, so you can only look at these now." })]),
    theirs.form,
    make("h4", { textContent: "Not changed here" }), list,
    quiet(`The key can never be changed: it is how other radios know yours, whatever its name. The region is ${ADVANCED ? "in My equipment, under Set up" : "in Settings, under your radio"}, and has to be the same as your neighbours’.`));
}

function myCode() {
  if (!state.radio.public_key) return [noCodeYet()];
  return [
    quiet("They scan it in the MeshCore app, or you send them the link. It holds only your radio’s name and public key."),
    qrPicture(myCardLink(), "QR code of your contact card"), ...linkRows(myCardLink()),
    make("button", { type: "button", className: "primary", textContent: "Send it in a message", onclick: () => showShareMe() }),
  ];
}

/** "I'm Dave: meshcore://…", as short as it can be, because a message holds 160 bytes. Without
 *  the name if there is no room for it, and nothing if even that is too long. */
function introduction(limit) {
  const size = (text) => new TextEncoder().encode(text).length;
  const name = myName().replace(/[:\n]/g, " ").trim();
  return [...(name ? [`I'm ${name}: ${myCardLink()}`] : []), myCardLink()].find((text) => size(text) <= limit) ?? null;
}

function showShareMe() {
  const { groups, people, open, first } = tellChoices();
  const part = (title, rows) => (rows.length ? [make("optgroup", { label: title }, ...rows.map(([value, words]) => make("option", { value, textContent: words })))] : []);
  const to = make("select", { ariaLabel: "With whom" }, ...part("Groups", groups), ...part("One person", people), ...part("Channels, which strangers can read", open));
  if (!to.options.length) return openSheet("Share who I am", quiet("There is nobody to send it to yet. Someone beside you can scan your code."), make("button", { type: "button", className: "secondary", textContent: "Show my code", onclick: () => showMe("code") }));
  if (first) to.value = first;
  const text = make("p", { className: "key" });
  const note = make("p", { className: "quiet" });
  const clientId = uuid();
  const chat = () => chatBy(to.value);
  const draw = () => {
    const words = introduction(chat()?.limit ?? 160);
    text.textContent = words ?? "";
    note.textContent = !words ? "Your radio’s name is too long for one message. Show your code instead."
      : to.value.startsWith("dm-") ? "They can only read this if they already have you as a contact. If not, show them your code."
      : chat()?.channel_kind === "private" ? "Everyone in the group can then add you, and write to you alone."
      : `Anyone can read ${chat()?.title}, so strangers can then write to you too.`;
    note.className = isOpenChannel(chat()) ? "warning" : "quiet";
    form.querySelector("button").disabled = !words;
  };
  const form = sheetForm("Send it", [make("label", {}, "With whom?", to), note, make("div", {}, quiet("They will see a card, or in other apps:"), text)],
    () => api("POST", `/conversations/${encodeURIComponent(to.value)}/messages`, { client_id: clientId, text: text.textContent }),
    () => {
      $("sheet").close();
      openChat(to.value);
    });
  to.onchange = draw;
  openSheet("Share who I am", form);
  draw();
}

/** The contact that a message holds, if it holds just that. */
function sharedContact(text) {
  const found = /^(?:I['’]m ([^:\n]{1,30}): )?(meshcore:\/\/contact\/add\?\S+)$/i.exec(text.trim());
  if (!found) return null;
  const values = new URLSearchParams(found[2].slice(found[2].indexOf("?") + 1));
  const key = (values.get("public_key") ?? "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(key) || (values.get("type") || "1") !== "1" || !values.get("name")) return null;
  return { name: found[1]?.trim() || values.get("name"), radio: values.get("name"), key, link: found[2] };
}

/** In place of the raw link. Anybody can write anything here, so nothing is added by itself. */
function contactCard(shared, mine) {
  const contact = contactBy(shared.key);
  const add = async () => {
    const { person } = await api("POST", "/contacts", { link: shared.link });
    // The name they gave themselves, unless you have one for them already.
    const named = shared.name !== person.radio_name && person.name === person.radio_name ? await api("PUT", `/contacts/${person.public_key}/nickname`, { name: shared.name }) : person;
    added({ ...person, ...named });
  };
  const button = mine || shared.key === state.radio.public_key ? []
    : [contact ? make("button", { type: "button", className: "secondary", textContent: "Message", onclick: () => startDirect(contact) }) : doing(make("button", { type: "button", className: "primary", textContent: "Add to my people" }), add)];
  return make("div", { className: "bubble invite contact-card" }, make("small", { textContent: mine ? "You shared who you are" : "How to reach" }),
    make("b", { textContent: shared.name }), make("small", { textContent: `Radio ${shared.radio} · key ${shared.key.slice(0, 8)}` }), ...button);
}

function drawMe() {
  if (!state) return;
  if (ADVANCED) drawTopCards();
  else drawPlain();
}
