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
  const mine = c.id === emergency?.target?.id;
  const making = mine ? quiet("This is your circle: your messages, check-ins and practices go here first.") : doing(other("Make this my circle", null), async () => {
    await makeCircle(c.id);
    showGroup(c);
  });
  openSheet("People in this group", ...circleOf(c.id), making, box);
  loadGroup(box);
}

/** Draws the list again if it is open, for one group or for whichever is shown. */
function refreshGroup(id) {
  if (!id || id === current) {
    relateGroup();
    countGroup();
    drawChatGroups();
  }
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

/** One entry for each person: whoever you invited, with the names that you matched to them, and
 *  then every other name. The latest to write comes first. */
function groupEntries({ invited, heard }) {
  const entries = new Map(invited.map((p) => [p.public_key, { id: p.public_key, name: p.name, radio: p.radio_name, invited: p, heard: [] }]));
  for (const n of heard) {
    const id = n.match?.public_key ?? `name ${n.name}`;
    if (!entries.has(id)) entries.set(id, { id, name: n.match?.name ?? who(n.name), radio: n.name, invited: null, heard: [] });
    entries.get(id).heard.push(n);
  }
  const last = (entry) => Math.max(0, ...entry.heard.map((n) => n.last_at));
  return [...entries.values()].sort((x, y) => last(y) - last(x) || x.name.localeCompare(y.name));
}

function entryWords({ invited, heard }) {
  if (heard.some((n) => n.yours)) return "Someone else is using your name";
  const count = heard.reduce((sum, n) => sum + n.messages, 0);
  if (count) return `${count} ${count === 1 ? "message" : "messages"} · last ${on(Math.max(...heard.map((n) => n.last_at)))}${heard[0].maybe ? " · perhaps your contact" : ""}`;
  return `${invited.marked_at ? "In the group, as you marked" : invited.seen === "name" ? "Invited by you · probably here under that name" : "Invited by you"}${invited.seen === "name" ? "" : " · nothing written yet"}`;
}

/** Invited, and nothing shows that they came in. They may still be reading along. */
const isWaiting = (entry) => Boolean(entry.invited) && !entry.invited.seen && !entry.heard.length;

function waitingRow(c, { id, name, invited }) {
  const contact = state.people.contacts.some((p) => p.public_key === id);
  const how = invited.how === "qr" ? "You showed them the code" : `Invitation ${INVITE_STATUS[invited.status] ?? "sent"}`;
  const about = make("button", { type: "button", className: "who-waits", data: { focus: `waits ${id}` }, onclick: () => showGroupPerson(c, { id, name, heard: [] }) }, make("b", {}, ...withRadio(name || "No name", invited.radio_name)), make("small", { textContent: `${how}, ${on(invited.invited_at)}` }));
  const row = make("li", { className: "found" }, about);
  if (contact && c.invite_fits) row.append(doing(make("button", { type: "button", className: "secondary", textContent: "Invite again" }), async () => {
    await api("POST", `/channels/${c.id}/invites`, { public_key: id, how: "message", client_id: uuid() });
    toast(`${name} gets a new invitation.`);
    refreshGroup(c.id);
  }));
  return row;
}

function drawGroup(box, people) {
  const c = chatBy(people.id);
  const entries = groupEntries(people);
  const waiting = entries.filter(isWaiting);
  if (c.id === current) showGroupCount(entries);
  const focused = focusedIn(box) ?? groupFocus;
  groupFocus = null;
  if (box.dataset.person) drawGroupPerson(box, c, entries);
  else {
    box.replaceChildren(
      make("div", { className: "group-list" },
        ...entries.filter((entry) => !waiting.includes(entry)).map((entry) => choice(withRadio(entry.name || "No name", entry.radio), entryWords(entry), () => showGroupPerson(c, entry))),
        choice(`${people.you} (you)`, "Your radio", () => openSheet(people.you, writtenBy(people.you), backToGroup(c)))),
      ...(waiting.length ? [make("h3", { textContent: `Invited, not seen here yet (${waiting.length})` }), make("ul", {}, ...waiting.map((entry) => waitingRow(c, entry))), quiet("Nobody is told when somebody joins. Whoever only reads stays here too, until they write or you mark them as in the group.")] : []),
      make("button", { type: "button", className: "primary", textContent: "Invite someone", onclick: () => showInvite(c) }),
      quiet("MeshCore has no member list. These are the people you invited and the names your radio heard. Others may have the key."),
    );
  }
  refocus(box, focused);
}

const backToGroup = (c) => make("button", { type: "button", className: "secondary", textContent: "Everyone in this group", onclick: () => showGroup(c) });

/** One of them: what they wrote here, and what is known about them. */
function showGroupPerson(c, { id, name, heard }) {
  const box = make("div", { className: "group-people", data: { id: c.id, person: id, heard: heard[0]?.name ?? "" } }, quiet("Loading…"));
  openSheet(name || "No name", box);
  loadGroup(box);
}

function drawGroupPerson(box, c, entries) {
  // A match that was just made or undone puts the name under another entry.
  const { person, heard } = box.dataset;
  const entry = (heard && entries.find((one) => one.heard.some((n) => n.name === heard))) || entries.find((one) => one.id === person);
  if (!entry) return showGroup(c);
  $("sheet-title").textContent = entry.name || "No name";
  const names = entry.heard.map((n) => n.name);
  // Kept if it is still right, so that it does not flicker when something else changes.
  const before = names.length ? box.querySelector(".written") : null;
  const perhaps = entries.find((one) => one.heard.some((n) => n.maybe?.public_key === entry.id));
  const written = before?.dataset.names === names.join("\n") ? before : make("div", { className: "written", data: { names: names.join("\n") } }, ...(names.length ? names.map(writtenBy) : perhaps ? [
    make("p", { textContent: `Somebody writes here as ${perhaps.heard[0].name}, the name of their radio. Anyone can use a name, so Meshy does not decide that it is them.` }),
    make("button", { type: "button", className: "secondary", textContent: "See if it’s them", onclick: () => showGroupPerson(c, perhaps) }),
  ] : [quiet("Nothing from them in this group yet. If they write under another name, it is on the list as that name.")]));
  const contact = contactBy(entry.id);
  const home = me();
  const facts = contact ? [["Radio last heard", contact.last_heard ? on(contact.last_heard) : "Never"]] : [];
  if (contact && ADVANCED && home && contact.lat !== null) facts.push(["Distance", `${kilometres(distance(home, contact))} ${compass(bearing(home, contact))}`]);
  const list = make("dl", {}, ...facts.flatMap(([name, value]) => [make("dt", { textContent: name }), make("dd", { textContent: value })]));
  const rows = [...(entry.invited ? [invitedRow(c, entry.invited)] : []), ...entry.heard.map((n) => heardRow(c, n))];
  box.replaceChildren(
    written,
    make("h3", { textContent: "About them" }),
    ...(facts.length ? [list] : []),
    make("ul", {}, ...rows),
    ...(contact ? [make("button", { type: "button", className: "primary", textContent: "Message privately", onclick: () => startDirect(contact) }), choice("More about this person", "Their name, key and route", () => showPerson(contact))]
      : names.length && c.can_send ? [make("button", { type: "button", className: "primary", textContent: "Mention them", onclick: () => mention(names[0]) })] : []),
    backToGroup(c),
  );
}

// The button above the chat, with how many are on the list

let groupWaits = { id: null, words: "" }; // who has not shown up yet, for the line under the name

function showGroupCount(entries) {
  const waiting = entries.filter(isWaiting);
  const count = entries.length - waiting.length + 1;
  $("group-count").textContent = count;
  $("show-group").ariaLabel = `People in this group: ${count}${waiting.length ? `, and ${waiting.length} invited` : ""}`;
  groupWaits = { id: current, words: waiting.length ? ` · waiting for ${waiting.length > 2 ? `${waiting.length} people` : listed.format(waiting.map((entry) => entry.name))}` : "" };
  $("chat-about").textContent = `Private group${groupWaits.words}`;
}

async function countGroup() {
  const c = conversation();
  if (c?.channel_kind !== "private" || !c.active) return;
  const people = await api("GET", `/channels/${c.id}/people`).catch(() => null);
  if (people && c.id === current) showGroupCount(groupEntries(people));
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
  const contact = contactBy(p.public_key);
  const row = make("li");
  const line = (textContent, className = "") => row.append(make("p", { className, textContent }));
  if (p.radio_name !== p.name) line(`Radio name: ${p.radio_name}`);
  line(p.how === "qr" ? `You showed them the QR code, ${on(p.invited_at)}` : `Invited by direct message, ${on(p.invited_at)}${p.status ? ` · ${INVITE_STATUS[p.status]}` : ""}`);
  line(contact ? p.hops === null || !ADVANCED ? "In your contacts" : `Last known route: ${hopWords(p.hops).toLowerCase()}` : "No longer in your contacts");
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
  row.append(make("b", { textContent: `Writes as ${n.name}` }));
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
      showGroupPerson(c, { id: p.public_key, name: p.name, heard: [n] });
    } catch (problem) {
      error.textContent = problem.message;
    }
  };
  openSheet(`Who is ${n.name}?`, quiet("This is only a label for you on this list. It does not change how messages are shown."), error, ...contactPicker(pick));
}

// On the page about a person: the groups they are in, as far as anyone can tell.

const IN_GROUP = { in: "In the group", name: "Probably in it: somebody writes there under their radio’s name", invited: "Invited, not seen there yet" };

function groupsOfPerson(person) {
  const box = make("div", { className: "their-groups" }, quiet("Looking…"));
  api("GET", `/contacts/${person.public_key}/groups`).then(({ groups }) => {
    const theirs = groups.filter((g) => g.state);
    const others = groups.filter((g) => !g.state);
    const chat = (id) => chatBy(id);
    const open = (g) => () => {
      $("sheet").close();
      openChat(g.id);
    };
    box.replaceChildren(
      ...(theirs.length ? [make("div", {}, ...theirs.map((g) => choice(g.title, `${IN_GROUP[g.state]}${g.state === "invited" ? `, ${on(g.at)}` : ""}`, open(g))))]
        : [quiet(groups.length ? "None of yours, as far as Meshy knows." : "You have no private groups yet.")]),
      ...(others.length ? [make("button", { type: "button", className: "secondary", textContent: theirs.length ? "Invite to another group" : "Invite to a group", onclick: () => (others.length === 1 ? showInviteWays(chat(others[0].id), person)
        : openSheet(`Invite ${person.name}`, quiet("To which group?"), make("div", {}, ...others.map((g) => choice(g.title, "", () => showInviteWays(chat(g.id), person)))))) })] : []),
      make("button", { type: "button", className: "plain", textContent: "Make a new group", onclick: () => showPrivate(false) }));
  }, (error) => box.replaceChildren(quiet(error.message)));
  return box;
}

/** Under the name of whoever the open chat is with: the groups you share, and more about them. */
async function drawChatGroups() {
  const c = conversation();
  const person = c?.kind === "dm" && !c.device && contactBy(c.public_key);
  const box = $("chat-groups");
  if (!person) return (box.hidden = true);
  const answer = await api("GET", `/contacts/${person.public_key}/groups`).catch(() => null);
  if (!answer || current !== c.id) return;
  const theirs = answer.groups.filter((g) => g.state);
  const words = { in: "", name: "probably", invited: "invited" };
  box.replaceChildren(make("span", { textContent: theirs.length ? "Groups:" : "No groups together yet" }),
    ...theirs.map((g) => make("button", { type: "button", className: "group-chip", title: IN_GROUP[g.state], onclick: () => openChat(g.id) }, g.title, ...(words[g.state] ? [make("small", { textContent: words[g.state] })] : []))),
    make("button", { type: "button", className: "plain", textContent: `About ${person.name}`, onclick: () => showPerson(person) }));
  box.hidden = false;
}

// Invitations that others sent. Without this they are only a message among others.

let justJoined = null; // the group whose empty chat says what the hello is for

async function acceptInvite(id) {
  const channel = await api("POST", `/messages/${id}/join`);
  // The one who invited you is not told that you came in, so offer to say it.
  if (channel.channel_kind === "private" && !localStorage.getItem(draftKey(channel.id))) {
    saveDraft(channel.id, "Hello, I’m in the group now.");
    justJoined = channel.id;
  }
  joined(channel, channel.region);
}

function openInvites() {
  const inIt = (id) => state.conversations.some((c) => c.id === id && c.active); // joined another way
  return state.invites.filter((invite) => !inIt(invite.group)).map((invite) => make("section", { className: "invitation" },
    make("b", { textContent: `${invite.from} invited you to ${invite.name}` }),
    make("small", { textContent: `${invite.kind === "private" ? "A private group" : "An open channel, which strangers can read"} · ${ago(invite.at)}` }),
    make("div", { className: "report-actions" },
      doing(make("button", { type: "button", className: "primary", textContent: "Join" }), () => acceptInvite(invite.message)),
      make("button", { type: "button", className: "secondary", textContent: "Not now", onclick: () => api("POST", `/messages/${invite.message}/decline`).then(() => toast("It stays in the chat, if you change your mind."), (error) => toast(error.message)) }))));
}

function drawInvites() {
  $(ADVANCED ? "invites" : "plain-invites").replaceChildren(...openInvites());
}
