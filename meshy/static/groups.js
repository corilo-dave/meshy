"use strict";

// Private groups: inviting people, and what is known about who is in one. Loaded before
// app.js, which provides the helpers used here.

const INVITE_WARNING = "Anyone with this invite can read and write in the group, and can pass it on.";

/** A list of contacts to choose from, with a search box when it is long. */
function contactPicker(onpick) {
  const people = state.people.contacts;
  const list = make("div");
  const find = make("input", { type: "search", placeholder: "Find a contact", ariaLabel: "Find a contact", autocomplete: "off", spellcheck: false });
  const about = (p) => heardWords(p) + (p.name === p.radio_name ? "" : ` · ${p.radio_name}`);
  find.oninput = () => {
    const wanted = find.value.trim().toLowerCase();
    const found = people.filter((p) => `${p.name}\n${p.radio_name}`.toLowerCase().includes(wanted));
    list.replaceChildren(...found.map((p) => choice(p.name || "No name", about(p), () => onpick(p))));
    if (!found.length) list.append(quiet(people.length ? "No contact has that name." : "You have no contacts yet."));
  };
  find.oninput();
  return people.length > 6 ? [find, list] : [list];
}

/** First who it is for, then how to send it. */
function showInvite(c) {
  openSheet(
    `Invite to ${c.title}`,
    quiet(INVITE_WARNING),
    make("button", { type: "button", className: "secondary", textContent: "Someone not in my contacts", onclick: () => showKey(c) }),
    ...contactPicker((p) => showInviteWays(c, p)),
  );
}

function showInviteWays(c, person) {
  const clientId = uuid(); // pressing the button again must not send a second invite
  const code = make("button", { type: "button", className: "secondary", textContent: "Show the QR code", onclick: () => showKey(c, person) });
  const send = c.invite_fits
    ? sheetForm("Send in a direct message", [], () => api("POST", `/channels/${c.id}/invites`, { public_key: person.public_key, how: "message", client_id: clientId }), (sent) => joined(sent.conversation))
    : quiet("This group’s name makes the link too long for a direct message, so use the QR code.");
  openSheet(
    `Invite ${person.name}`,
    make("p", { textContent: `To the group ${c.title}` }),
    quiet(INVITE_WARNING),
    send,
    quiet("If they are beside you, they can scan the code instead."),
    code,
  );
}

/** The code, link and key. For a contact, it also notes that they were shown it. */
async function showKey(c, person) {
  const box = make("div", {}, quiet("Loading…"));
  openSheet(`Join ${c.title}`, box);
  try {
    if (person) await api("POST", `/channels/${c.id}/invites`, { public_key: person.public_key, how: "qr" });
    const { key } = await api("GET", `/channels/${c.id}/key`);
    const link = `meshcore://channel/add?name=${encodeURIComponent(c.title)}&secret=${key}`;
    box.replaceWith(
      quiet(`Scan this in the MeshCore app, or send the link. ${INVITE_WARNING}`),
      qrPicture(link, `QR code to join ${c.title}`),
      ...linkRows(link),
      quiet("The key by itself:"),
      make("p", { className: "key", textContent: key }),
    );
  } catch (error) {
    box.replaceChildren(make("p", { className: "error", textContent: error.message }));
  }
}

// People in this group. MeshCore has no member list, so never say "members", "joined" or
// "online" here. Say what you did, or what your radio heard.

let groupTurn = 0;
let groupFocus = null; // what was just pressed: it is replaced when the list is drawn again

function showGroup(c) {
  const box = make("div", { className: "group-people", data: { id: c.id } }, quiet("Loading…"));
  openSheet("People in this group", box);
  loadGroup(box);
}

/** Draws the list again if it is open, for one group or for whichever is shown. */
function refreshGroup(id) {
  if (!id || id === current) relateGroup();
  const box = $("sheet-body").querySelector(".group-people");
  if ($("sheet").open && box && (!id || id === box.dataset.id)) loadGroup(box);
}

async function loadGroup(box) {
  const turn = ++groupTurn;
  try {
    const people = await api("GET", `/channels/${box.dataset.id}/people`);
    if (turn === groupTurn && box.isConnected) drawGroup(box, people);
  } catch (error) {
    if (turn === groupTurn) box.replaceChildren(make("p", { className: "error", textContent: error.message }));
  }
}

const on = (seconds) => (now() - seconds < DAY ? ago(seconds) : `${dayName(seconds)} at ${clock(seconds)}`);

function drawGroup(box, { id, you, invited, heard }) {
  const c = state.conversations.find((other) => other.id === id);
  const focused = document.activeElement?.dataset?.focus ?? groupFocus;
  groupFocus = null;
  const names = `${heard.length} ${heard.length === 1 ? "name" : "names"} heard`;
  const section = (title, rows, empty) => [make("h3", { textContent: title }), rows.length ? make("ul", {}, ...rows) : quiet(empty)];
  box.replaceChildren(
    make("p", {}, make("b", { textContent: c.title }), ` · ${invited.length} invited · ${names}`),
    quiet("MeshCore has no member list. This is what you did and what your radio heard. Others may have the key."),
    make("button", { type: "button", className: "primary", textContent: "Invite someone", onclick: () => showInvite(c) }),
    ...section("You", [make("li", {}, make("b", { textContent: you }))], ""),
    ...section("Invited by you", invited.map((p) => invitedRow(c, p)), "Nobody yet from Meshy. Someone else may have invited people."),
    ...section("Names heard here", heard.map((name) => heardRow(c, name)), "Nobody has written here since Meshy started keeping messages."),
  );
  if (focused) box.querySelector(`[data-focus="${CSS.escape(focused)}"]`)?.focus();
}

/** A small button that changes something on the PC. The list is then drawn again. */
function groupAction(box, label, focus, action) {
  const button = make("button", { type: "button", className: "plain", textContent: label, data: { focus } });
  button.onclick = async () => {
    groupFocus = focus;
    button.disabled = true;
    try {
      await action();
    } catch (error) {
      button.disabled = false;
      box.querySelector(".error")?.remove();
      box.append(make("p", { className: "error", role: "alert", textContent: error.message }));
    }
  };
  return button;
}

const INVITE_STATUS = { queued: "waiting to be sent", sending: "sending", sent: "sent, not confirmed yet", delivered: "delivered to their radio", failed: "not confirmed" };

function invitedRow(c, p) {
  const path = `/channels/${c.id}/people/${p.public_key}`;
  const contact = state.people.contacts.find((other) => other.public_key === p.public_key);
  const row = make("li");
  const line = (textContent, className = "") => row.append(make("p", { className, textContent }));
  row.append(contact ? make("button", { type: "button", className: "about", textContent: p.name, data: { focus: `about ${p.public_key}` }, onclick: () => showPerson(contact) }) : make("b", { textContent: p.name }));
  if (p.radio_name !== p.name) line(`Radio name: ${p.radio_name}`);
  line(p.how === "qr" ? `You showed them the QR code, ${on(p.invited_at)}` : `Invited by direct message, ${on(p.invited_at)}${p.status ? ` · ${INVITE_STATUS[p.status]}` : ""}`);
  line(contact ? [heardWords(contact), ...(p.hops === null || !ADVANCED ? [] : [`last known route: ${hopWords(p.hops).toLowerCase()}`])].join(" · ") : "No longer in your contacts");
  if (p.matched.length) line(`Matched by you to the name ${p.matched.join(", ")}`, "told");

  const tick = make("input", { type: "checkbox", checked: Boolean(p.marked_at), data: { focus: `mark ${p.public_key}` } });
  tick.onchange = async () => {
    groupFocus = tick.dataset.focus;
    tick.disabled = true;
    try {
      await api("PUT", path, { marked: tick.checked });
    } catch (error) {
      tick.checked = !tick.checked;
      toast(error.message);
    } finally {
      tick.disabled = false;
    }
  };
  row.append(make("label", { className: "tick" }, tick, p.marked_at ? "You marked them as in the group" : "Mark as in the group"));

  const actions = make("div", { className: "row-actions" });
  if (ADVANCED && p.shares_position) actions.append(make("button", { type: "button", className: "plain", textContent: "Show on the map", onclick: () => showOnMap(p.public_key) }));
  actions.append(make("button", { type: "button", className: "plain", textContent: "Take off this list", onclick: () => showForget(c, p) }));
  row.append(actions);
  return row;
}

function showOnMap(key) {
  $("sheet").close();
  if (!mapOpen()) showPanel("map");
  if (!view) fitMap();
  choosePlace(key, true);
}

function showForget(c, p) {
  openSheet(
    `Take ${p.name} off this list?`,
    sheetForm("Take off this list", [quiet("This only removes your note. They can still read the group.")], () => api("DELETE", `/channels/${c.id}/people/${p.public_key}`), () => showGroup(c)),
    make("button", { type: "button", className: "secondary", textContent: "Cancel", onclick: () => showGroup(c) }),
  );
}

function heardRow(c, n) {
  const row = make("li");
  const match = (public_key) => () => api("PUT", `/channels/${c.id}/names`, { name: n.name, public_key });
  const line = (textContent, className = "") => row.append(make("p", { className, textContent }));
  row.append(make("b", { textContent: n.name }));
  if (n.yours) line("Someone else is using your name", "alarm");
  line(`${n.messages} ${n.messages === 1 ? "message" : "messages"} · ${n.messages === 1 ? "" : `first ${on(n.first_at)}, `}last ${on(n.last_at)}`);
  const signal = [n.hops === null ? "" : hopWords(n.hops), n.snr === null ? "" : `${strength(n.snr)[1].toLowerCase()} signal, ${decibels(n.snr)}`].filter(Boolean);
  if (ADVANCED && signal.length) line(`Latest: ${signal.join(" · ")}`);
  line("Name not verified");
  const actions = make("div", { className: "row-actions" });
  if (n.match) {
    line(`Matched by you to ${n.match.name}`, "told");
    actions.append(groupAction(row, "Undo the match", `match ${n.name}`, match("")));
  } else {
    if (n.maybe) {
      line(`Is this ${n.maybe.name}? Your contact’s radio uses the same name.`, "told");
      actions.append(groupAction(row, `Yes, it’s ${n.maybe.name}`, `match ${n.name}`, match(n.maybe.public_key)));
    }
    const pick = make("button", { type: "button", className: "plain", textContent: n.maybe ? "Someone else" : "Match to a contact", onclick: () => showMatch(c, n) });
    actions.append(pick);
  }
  row.append(actions);
  return row;
}

function showMatch(c, n) {
  const error = make("p", { className: "error" });
  const pick = async (p) => {
    try {
      await api("PUT", `/channels/${c.id}/names`, { name: n.name, public_key: p.public_key });
      showGroup(c);
    } catch (problem) {
      error.textContent = problem.message;
    }
  };
  openSheet(`Who is ${n.name}?`, quiet("This is only a label for you on this list. It does not change how messages are shown."), error, ...contactPicker(pick));
}
