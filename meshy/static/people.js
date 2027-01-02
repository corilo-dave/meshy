"use strict";

// People: the names one gives them, the People list, one person's sheet, and finding by name.

const shortKey = (p) => p.public_key.slice(0, 8);

// Changing the name of a person, in place

const pencil = () => lineIcon("M4 20l1-4L16 5l3 3L8 19l-4 1zM13.5 7.5l3 3", { class: "pencil" });
const nameWithPencil = (name) => [make("span", { textContent: name }), pencil()];

/** A text box in place of the name. Enter saves, Escape leaves it as it was. */
function nameEditor(person, close) {
  const input = make("input", { value: person.name, maxLength: 60, ariaLabel: `Your name for ${person.radio_name}`, autocomplete: "off", spellcheck: false, enterKeyHint: "done" });
  const error = make("p", { className: "error" });
  error.setAttribute("role", "alert");
  const form = make(
    "form",
    { className: "name-editor" },
    input,
    make("button", { className: "primary", textContent: "Save" }),
    make("button", { type: "button", className: "plain", textContent: "Cancel", onclick: close }),
    error,
  );
  form.onsubmit = async (event) => {
    event.preventDefault();
    const typed = input.value.trim();
    try {
      // Their radio's own name, or nothing, means no name of yours.
      await rename(person, typed === person.radio_name ? "" : typed);
      close();
    } catch (problem) {
      error.textContent = problem.message;
    }
  };
  form.onkeydown = (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault(); // or an open sheet would close as well
    event.stopPropagation();
    close();
  };
  requestAnimationFrame(() => {
    input.focus();
    input.select();
  });
  return form;
}

const setNickname = (key, name) => api("PUT", `/contacts/${key}/nickname`, { name });

async function rename(person, nickname) {
  const before = person.nickname;
  if (nickname === before) return person;
  const after = await setNickname(person.public_key, nickname);
  await reload();
  toast(nickname ? `Now called ${after.name}` : `Back to their radio’s name, ${after.name}`, "Undo", async () => {
    await setNickname(person.public_key, before);
    await reload();
    toast(`Undone. Called ${before || person.radio_name} again`);
  });
  return after;
}

function editChatName() {
  const person = contactBy(conversation()?.public_key);
  if (!person) return;
  const close = () => {
    $("name-edit").hidden = true;
    drawChatFrame();
    $("edit-name").focus();
  };
  $("name-edit").replaceChildren(nameEditor(person, close));
  $("name-edit").hidden = false;
  $("edit-name").hidden = true;
}
$("edit-name").onclick = editChatName;
$("show-group").onclick = () => showGroup(conversation());

async function showNames(person, box) {
  const { changes } = await api("GET", `/contacts/${person.public_key}/names`).catch(() => ({ changes: [] }));
  const names = (name) => name || `their radio’s name`;
  box.replaceChildren(
    ...changes.map((change) => {
      const when = `${dayName(change.at)} at ${clock(change.at)}`;
      const text = change.changed_by === "you" ? `You changed ${names(change.old)} to ${names(change.new)}` : `Their radio changed its name from ${change.old} to ${change.new}`;
      const row = make("li", {}, make("div", {}, text, make("small", { textContent: when })));
      if (change.changed_by === "you" && change.old !== person.nickname) {
        const back = make("button", { type: "button", className: "secondary", textContent: "Restore", ariaLabel: `Go back to ${names(change.old)}` });
        back.onclick = () => rename(person, change.old).then(() => reopenPerson(person.public_key)).catch((error) => toastFailed(error));
        row.append(back);
      }
      return row;
    }),
  );
  if (!changes.length) box.replaceChildren(make("li", {}, quiet("No changes yet.")));
}

function reopenPerson(key) {
  const person = contactBy(key);
  if (person && $("sheet").open) showPerson(person);
}

/** MeshCore has no "online". This is the last sign of their radio, whatever it was. */
function heardWords(p) {
  if (!p.last_heard) return "Not heard yet";
  const days = (now() - p.last_heard) / DAY;
  if (days < 1) return `Heard ${ago(p.last_heard)}`;
  if (days < 45) return `Heard ${Math.max(1, Math.round(days))} day${days < 1.5 ? "" : "s"} ago`;
  return `Not heard for ${Math.round(days / 30.4)} months`;
}

const aboutButton = (name, onclick) => make("button", { type: "button", className: "icon", ariaLabel: `About ${name}`, onclick }, lineIcon(SYMBOLS.info[1]));

function personRow(p) {
  const recent = p.last_heard && now() - p.last_heard < DAY;
  const chat = chatBy(`dm-${p.public_key}`);
  const row = make(
    "button",
    { className: `conversation with-face${chat?.unread ? " unread" : ""}${chat && chat.id === current ? " current" : ""}`, data: { focus: `person ${p.public_key}` }, onclick: () => startDirect(p) },
    badgeFor("people", p.name || "?"),
    make("span", { className: "name" }, ...withRadio(p.name || "No name", p.radio_name)),
    make("span", { className: "when" }, ...(p.hops === null || !ADVANCED ? [] : route(p.hops))),
    make("span", { className: `last${recent ? " recent" : ""}`, textContent: heardWords(p) }), ...unreadBadge(chat),
  );
  const about = aboutButton(p.name, () => showPerson(p));
  const edit = make("button", { type: "button", className: "icon edit", ariaLabel: `Change the name of ${p.name}`, title: "Change name" }, pencil());
  const item = make("li", { className: "person" }, row, edit, about, ...circleMark(inMyCircle(p.public_key)));
  edit.onclick = () => {
    const close = () => {
      item.replaceChildren(row, edit, about, ...circleMark(inMyCircle(p.public_key)));
      drawPeople();
    };
    item.replaceChildren(nameEditor(p, close));
  };
  return item;
}

/** Asking their radio, which answers by itself (checks.py). No answer says nothing about them, and the
 *  page has to say so: it may be off, too far away, or not allowed to answer us. */
function drawCheck(box) {
  const p = contactBy(box.dataset.check);
  if (!p) return;
  const { asking, silent_at: silent, at, battery, position } = p.check;
  const ask = doing(other(ADVANCED ? `Request telemetry${at || silent ? " again" : ""}` : at || silent ? "Check again" : "Check their radio", null), () => api("POST", `/contacts/${p.public_key}/check`));
  const volts = battery === null ? "" : `${battery.toFixed(2)} V, ${batteryWords(battery)}`;
  const where = position ? (me() ? capital(spotWords({ lat: position[0], lon: position[1] })) : position.map((n) => n.toFixed(4)).join(", ")) : "";
  const askThem = other("Ask them to allow it", () => {
    saveDraft(`dm-${p.public_key}`, "May I check your radio? In Meshy, open My circle and turn on “Allow my circle to check my radio”.");
    startDirect(p);
  });
  const focused = focusedIn(box);
  box.replaceChildren(
    ...(asking ? [make("p", { className: "looking", role: "status", textContent: "Asking their radio. This can take a minute…" })]
      : silent ? [make("p", { role: "status" }, bold(`No answer ${ago(silent)}.`), " Their radio may be off or out of reach, or it doesn’t let you check it. That says nothing about them.")] : []),
    ...(at ? [make("div", { className: "radio-answer" }, ...(battery === null ? [] : [batteryIcon(battery)]), make("div", {}, bold(`Their radio answered ${ago(at)}`), make("small", { textContent: [volts, where].filter(Boolean).join(" · ") })))] : []),
    ...(asking ? [] : [ask, ...(silent && !at ? [askThem] : [])]));
  refocus(box, focused);
}
/** Beside a name: how full it was, if their radio said so within the last two days. */
const batteryOf = (p) => (p?.check.battery != null && now() - p.check.at < 2 * DAY ? [batteryIcon(p.check.battery, `, ${ago(p.check.at)}`)] : []);
const refreshCheck = () => document.querySelectorAll("[data-check]").forEach(drawCheck);
function checkPart(p) {
  const box = make("div", { className: "radio-check", data: { check: p.public_key } });
  drawCheck(box);
  return box;
}

function showPerson(p) {
  const home = me();
  const facts = [
    ["Last heard", p.last_heard ? (now() - p.last_heard < DAY ? ago(p.last_heard) : `${dayName(p.last_heard)} at ${clock(p.last_heard)}`) : "Never"],
    ["Last delivered", p.last_delivered_at ? `Your message, ${ago(p.last_delivered_at)}` : "None of your messages yet"],
    ...(ADVANCED ? [["Route", p.hops === null ? "Not known yet" : hopWords(p.hops)]] : []),
  ];
  if (ADVANCED && home && p.lat !== null) facts.push(["Distance", `${kilometres(distance(home, p))} ${compass(bearing(home, p))}, from the position they share`]);
  facts.push(["Radio name", p.radio_name], ["Key", `${shortKey(p)}…${p.public_key.slice(-4)}`]);
  const list = make("dl");
  for (const [name, value] of facts) list.append(make("dt", { textContent: name }), make("dd", { textContent: value }));
  const why = p.added_at
    ? `You added them in Meshy on ${dayName(p.added_at)}.`
    : "They were already saved on your radio. Either you added them in the MeshCore app, or your radio saved them by itself when it heard them announce. It does not record which.";
  // The path runs from you to them.
  const way = p.hops ? [{ name: "You", ...(home ?? { lat: null, lon: null }) }, ...readPath(p.path), p] : null;
  const chat = { id: `dm-${p.public_key}`, public_key: p.public_key, title: p.name, radio_name: p.radio_name };
  const name = make("button", { type: "button", className: "edit-name", ariaLabel: `${p.name}. Change name` }, ...nameWithPencil(p.name));
  name.onclick = () => name.replaceWith(nameEditor(p, () => reopenPerson(p.public_key)));
  const history = make("ul", { className: "names" });
  showNames(p, history);
  openSheet(
    "About this person",
    ...pigeonCard(p.public_key.slice(0, 16), p.name, name),
    ...writersPart(p),
    make("h3", { textContent: "Why are they here?" }),
    quiet(why),
    make("h3", { textContent: "Are they there now?" }),
    quiet(p.last_heard
      ? "Radios say nothing while they are idle. But you can ask theirs: it answers by itself, and nobody has to press anything."
      : "Your radio has never heard them. They may be out of reach, or have not announced or written yet."),
    checkPart(p),
    list,
    make("button", { type: "button", className: "primary", textContent: "Message", onclick: () => startDirect(p) }),
    make("h3", { textContent: "Your circle" }),
    circleChoice(chat.id, p.name, () => reopenPerson(p.public_key)),
    make("h3", { textContent: "Groups with them" }),
    groupsOfPerson(p),
    make("div", {}, ...(ADVANCED && way && p.path ? [choice("Show the route", hopWords(p.hops), () => showRoute(`Route to ${p.name}`, way, `to ${p.public_key}`))] : []), removeContact(chat)),
    make("details", { className: "history" }, make("summary", { textContent: "Name history" }), history),
  );
}

const FOUND = { 3: "Room · ", 4: "Sensor · " };

function foundRow(p) {
  const button = make("button", { type: "button", className: "secondary", textContent: "Add", ariaLabel: `Add ${p.name}` });
  // Names can be copied, so show the start of the key, which cannot.
  const about = make("small", { textContent: `${FOUND[p.type] ?? ""}Heard ${ago(p.heard_at)} · key ${shortKey(p)}` });
  button.onclick = async () => {
    button.disabled = true;
    try {
      added((await api("POST", "/contacts", { public_key: p.public_key })).person);
    } catch (error) {
      about.textContent = error.message;
      about.className = "error";
      button.disabled = false;
    }
  };
  const face = p.type === 1 ? badgeFor("people", p.name) : deviceFace(p.type === 3 ? "room" : "sensor");
  return make("li", { className: "found" }, face, make("div", {}, make("b", { textContent: p.name }), about), button);
}

/** How many are in a row, or `none` in words. An empty row looks and opens like the others (the owner's wish), and
 *  then has one line, which leads to where one adds something. */
function countFold(name, count, always = false, none = count ? "" : "none yet") {
  const fold = $(`${name}-fold`);
  fold.hidden = !count && !always;
  fold.querySelector(".count").textContent = none || count;
  const tool = fold.querySelector(":scope > summary .tool");
  const line = fold.querySelector(":scope > .nothing");
  if (!none || !tool) return line?.remove();
  if (!line) fold.append(make("p", { className: "nothing" }, make("button", { type: "button", className: "plain", textContent: tool.title, onclick: () => tool.click() })));
}

function drawPeople() {
  // News from the mesh must not throw away a name that is being typed.
  if ($("people-list").querySelector(".name-editor")) return;
  drawMe();
  const { contacts, found } = state.people;
  // Anyone silent for over a month goes under a heading of their own.
  const silent = contacts.filter((p) => now() - p.last_heard > 30 * DAY);
  $("people-list").replaceChildren(...contacts.filter((p) => !silent.includes(p)).map(personRow));
  $("silent-list").replaceChildren(...silent.map(personRow));
  countFold("people", contacts.length, true, contacts.length ? "" : found.length ? `none yet · ${found.length} heard` : "none yet");
  countFold("silent", silent.length);
  $("people-note").textContent = found.length ? `${found.length} heard, and not added` : "";
}

// Finding: one box for chats, people and links

const looksLikeLink = (text) => text.toLowerCase().includes("meshcore:");

function drawResults() {
  const text = $("find").value.trim();
  const searching = Boolean(text);
  $("results").hidden = !searching;
  $("list").classList.toggle("searching", searching);
  if (!searching || !state) return;
  if (looksLikeLink(text)) {
    return $("results").replaceChildren(make("p", { className: "note", textContent: "That is a MeshCore link." }), make("div", { className: "actions" }, linkForm(text)));
  }
  const wanted = text.toLowerCase();
  // Your own name for someone, and the one their radio uses
  const matches = (...names) => names.some((name) => name?.toLowerCase().includes(wanted));
  const chats = state.conversations.filter((c) => matches(c.title, c.radio_name));
  const inChats = new Set(chats.map((c) => c.id));
  const contacts = state.people.contacts.filter((p) => matches(p.name, p.radio_name) && !inChats.has(`dm-${p.public_key}`));
  const found = state.people.found.filter((p) => matches(p.name, p.radio_name));
  const parts = [];
  const section = (title, rows) => rows.length && parts.push(make("h2", { className: "section", textContent: title }), make("ul", {}, ...rows));
  section("Chats", chats.map((c) => make("li", {}, choiceRow(c))));
  section("Contacts", contacts.map(personRow));
  section("Heard, not added yet", found.map(foundRow));
  if (!contacts.length && !found.length && !chats.some((c) => c.kind === "dm")) {
    const button = (label, onclick) => make("button", { type: "button", className: "secondary", textContent: label, onclick });
    parts.push(
      make("p", { className: "note", textContent: `Your radio has not heard a person called “${text}”. The mesh has no directory to look in, so they need to do one of these: announce their radio while yours is on, or send you their link.` }),
      make("div", { className: "actions" }, button("I have their link", () => showAdd()), button("Show them my card", () => showCard())),
    );
  }
  $("results").replaceChildren(...parts);
}

function choiceRow(c) {
  return make(
    "button",
    { className: "conversation with-face", onclick: () => openChat(c.id) },
    faceOf(c),
    make("span", { className: "name" }, ...withRadio(c.title, c.kind === "dm" ? c.radio_name : null)),
    make("span"),
    make("span", { className: "last", textContent: preview(c) }),
  );
}

$("find").oninput = drawResults;
$("find").onkeydown = (event) => {
  if (event.key === "Escape") {
    $("find").value = "";
    drawResults();
  }
  if (event.key === "Enter") $("results").querySelector("button")?.click();
};

function clearFind() {
  $("find").value = "";
  drawResults();
  drawManaged();
}
