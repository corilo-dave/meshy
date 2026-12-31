"use strict";

// "Me": who I am to others. That is two names. My own is kept on this device, because a home shares
// one radio, and the radio's goes in front of all that is sent. Sharing them sends one ordinary
// message, with the link that MeshCore apps use for a contact. Loaded before app.js.

const myName = () => (localStorage.getItem("my name") ?? "").trim();
const asWriter = (name) => name.replace(/[,:()\n]/g, " ").replace(/\s+/g, " ").trim();
/** Who a label or a hello comes from. A name is optional: without one it is the radio. */
const signer = () => asWriter(myName() || state.radio.name || "");

// A hello, a check-in or an invitation has its own form, and says itself who it is from.
const OWN_FORM = /meshcore:\/\/|^[A-Z][A-Z ]+ - /;
// The writer in parentheses comes first, so that it stands beside the name that the radio puts in
// front: "Oak Street: (Dave) Home by six". In a reply it comes after the "@[Name]", which other apps
// expect at the very start.
const WRITER = /^(@\[[^\]\n]{1,40}\]\s*)?\(([^()\n]{1,30})\) (?=\S)/;

/** Who wrote it, and the words without that. */
function writerOf(text) {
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

/** Above the people of the advanced level, and not one of them: this opens a page and not a chat.
 *  The basic level has a card (drawTopCards). */
function meRow() {
  const name = myName();
  return make("button", { type: "button", className: "who me-row", data: { focus: "me" }, onclick: chooseMe },
    badgeFor("people", name || "Me", "me"), make("b", { textContent: name ? `Me: ${name}` : "Me" }), make("small"), make("span", { className: "news", textContent: name ? meWords() : `${meWords()} · add your name` }));
}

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

/** What others read, for a page where names are being changed. */
function readBy(radioName, person, where) {
  const label = `OK - ${asWriter(person) || asWriter(radioName)}: All well here${where ? ` (${where})` : ""}`;
  return [asRead(radioName, signed("Home by six", 160, person)), asRead(radioName, label)].map((textContent) => make("p", { className: "key", textContent }));
}

/** What Meshy keeps and what is written to the radio are apart: other apps see the second too. */
function aboutMe() {
  const { radio } = state;
  const name = field("My name (optional)", { value: myName(), maxLength: 30, autocapitalize: "words", placeholder: "Your first name is enough" });
  const seen = make("div", { className: "read-by" });
  const about = quiet("");
  const example = () => {
    const person = name.input.value.trim();
    seen.replaceChildren(...readBy(radio.name, person, placeInWords()));
    about.textContent = person ? "Meshy adds your name beside the radio’s, on what you write on this device." : "Without a name, the radio is all that others see. That is fine if you are the only one who uses it.";
  };
  name.input.oninput = example;
  example();
  const online = radio.status === "connected";
  const change = (what) => () => (online ? changeRadio(activeRadio(), what) : toast("The radio has to be connected first."));
  return [
    ...myPigeon(name.input),
    ...(radio.public_key ? [make("div", {}, quiet("In a group, others read, without and with a label:"), seen)] : [noCodeYet()]),
    make("h3", { textContent: "Kept in Meshy" }),
    sheetForm("Save my name", [name.row, about], async () => localStorage.setItem("my name", name.input.value.trim()), () => {
      toast("Saved.");
      drawMe();
      fitTell();
      fitText();
      showMe();
    }),
    make("div", {}, choice("My neighbourhood", `${placeInWords() || "Not set"}. The same for everyone at home`, () => showPlace(() => showMe()))),
    ...(radio.public_key ? [make("h3", { textContent: "Written to the radio" }),
      quiet("The radio keeps these itself, so they are the same for everyone who uses it, and in every app."),
      make("div", {},
        choice("The radio’s name", `${radio.name}. In front of all that is sent from it`, change("name")),
        choice("The exact place of the radio", radio.position ? (radio.shares_position ? "Shared when the radio announces itself" : "Only you see it") : "Not set", change("position")))] : []),
  ];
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
  if (ADVANCED) $("me").replaceChildren(meRow());
  else drawPlain();
}
