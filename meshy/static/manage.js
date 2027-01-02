"use strict";

// Three short pages, one each for people, groups and channels: how to add
// one, and the list, where each can be removed (the owner's wish: no wizard). A small tool beside
// each heading leads to them. Loaded before app.js, which provides the helpers used here.

const MANAGE = { people: "People", groups: "Groups", channels: "Channels" };
let managing = null; // {kind, list, find}: what is on the page now

const MANAGE_WORDS = { people: "Add or manage people", groups: "Manage groups", channels: "Manage channels" };
/** The heading of a part of the list, with a quiet tool that is always there. */
const headingWithTool = (kind, title = MANAGE[kind]) => make("div", { className: "with-tool" }, make("h2", { textContent: title }),
  make("button", { type: "button", className: "icon tool", title: MANAGE_WORDS[kind], ariaLabel: MANAGE_WORDS[kind], data: { focus: `manage ${kind}` }, onclick: () => showManage(kind) }, lineIcon(kind === "people" ? "M12 5v14M5 12h14" : "M5 12v.01M12 12v.01M19 12v.01")));

function showManage(kind) {
  if (kind === "bulletins") return showBulletinsPage();
  managing = { kind, list: make("ul", { className: "managed" }) };
  openSheet(MANAGE[kind], ...{ people: addPeople, groups: addGroups, channels: addChannels }[kind](), make("h3", { textContent: { people: "Your people", groups: "Your groups", channels: "Your channels" }[kind] }), managing.list);
  drawManaged();
}

/** To add one, and what there is to choose from. How they work is the icon at the top (the owner's wish). */
function showBulletinsPage() {
  openSheet("Bulletins", make("div", { className: "bulletins-page" }, big("Add a bulletin", () => addBulletin()), reveal("Labels and pins to choose from", make("div", { className: "sign-page" }))));
  drawSigns();
}

/** Called whenever something changed. What is being pressed or typed stays as it is. */
function drawManaged() {
  if (!managing?.list.isConnected) return;
  drawFound();
  const { kind, list } = managing;
  if (list.querySelector(".hold")) return;
  const rows = { people: state.people.contacts.map(personToManage), groups: privateGroups().map(chatToManage), channels: state.conversations.filter((c) => c.active && isOpenChannel(c)).map(chatToManage) }[kind];
  list.replaceChildren(...(rows.length ? rows : [make("li", {}, quiet("None yet."))]));
}

/** One line, with what one can do to it. Removing opens a button to hold, right below. */
function managedRow({ face, name, about, card }, verb, consequence, action, ...tools) {
  const row = make("li");
  const remove = make("button", { type: "button", className: "plain", textContent: verb, ariaLabel: `${verb} ${name}` });
  remove.onclick = () => {
    const open = row.querySelector(".hold");
    if (open) {
      open.remove();
      return drawManaged();
    }
    row.append(holdChoice(`Hold to ${verb.toLowerCase()} ${name}`, consequence, async () => {
      await action();
      row.querySelector(".hold").remove();
      await reload().catch(() => {});
      drawManaged();
      toast(verb === "Leave" ? `You left ${name}.` : `${name} is removed.`);
    }));
  };
  row.append(make("div", { className: "managed-row" }, face, make("div", {}, card ? make("button", { type: "button", className: "link", textContent: name, title: "About them", onclick: card }) : bold(name), make("small", { textContent: about })), ...tools, remove));
  return row;
}

const personToManage = (p) => managedRow({ face: badgeFor("people", p.name || "?"), name: p.name || "No name", about: isMine(`dm-${p.public_key}`) ? "In your circle" : heardWords(p), card: () => showPerson(p) }, "Remove",
  `${isMine(`dm-${p.public_key}`) ? "They are in your circle, and would no longer hear your check-ins. " : ""}Your messages stay. You can’t write to each other until you add them again.`, () => api("DELETE", `/contacts/${p.public_key}`));

function chatToManage(c) {
  const group = c.channel_kind === "private";
  const invite = make("button", { type: "button", className: "plain", textContent: "Invite", ariaLabel: `Invite someone to ${c.title}`, onclick: () => showInvite(c) });
  return managedRow({ face: badgeFor(group ? "groups" : "channels", c.title, c.id), name: c.title, about: isMine(c.id) ? "In your circle" : group ? "Only people you invite" : "Anyone can read it" }, "Leave",
    `${isMine(c.id) ? "It is in your circle, and would no longer hear your check-ins. " : ""}${group ? "You need a new invitation to come back." : "You can join again at any time."}`, () => api("DELETE", `/channels/${c.id}`), ...(group ? [invite] : []));
}

/** One box for a name, a radio or a link. It keeps listening for a name that it does not know. */
function addPeople() {
  const input = make("input", { type: "search", ariaLabel: "A name, a radio, or a link they sent you", placeholder: "A name, a radio, or their link", autocomplete: "off", autocapitalize: "off", spellcheck: false, oninput: drawFound });
  managing.find = { input, box: make("div", { className: "found-people" }) };
  return [make("h3", { textContent: "Add someone" }), input, managing.find.box, choice("They are beside me, or far away", "Swap codes or links, one step at a time", () => showGuide("people", { from: () => showManage("people") })),
    make("details", { className: "history" }, make("summary", { textContent: "How contacts work" }), $("about-contacts").content.cloneNode(true))];
}

/** Those your radio heard, or a link. Without any words, whoever could be added now. */
function drawFound() {
  if (!managing?.find?.box.isConnected) return;
  const { input, box } = managing.find;
  if (box.contains(document.activeElement) && document.activeElement.matches("input")) return; // a link being added
  const text = input.value.trim();
  if (looksLikeLink(text)) return box.replaceChildren(quiet("That is a MeshCore link."), linkForm(text));
  const matches = (p) => !text || [p.name, p.radio_name].some((name) => name?.toLowerCase().includes(text.toLowerCase()));
  const heard = state.people.found.filter((p) => (p.type === 1 || ADVANCED) && matches(p)).slice(0, 8);
  const known = text ? state.people.contacts.filter(matches).slice(0, 4) : [];
  box.replaceChildren(
    ...(known.length ? [quiet(`You have ${listed.format(known.map((p) => p.name))} already.`)] : []),
    ...(heard.length ? [make("h3", { textContent: "Nearby radios" }), quiet("Your radio heard these announce themselves."), make("ul", {}, ...heard.map(foundRow))] : known.length ? [] : [
      ...(text ? [make("p", { className: "looking", role: "status", textContent: `Listening for “${text}”…` })] : []),
      quiet("Ask them to press “Announce my radio” in Meshy, or Advert in the MeshCore app. They appear here as soon as your radio hears them.")]));
}

/** Something more that one can open: a bar with an arrow, which looks like it can be pressed. */
const reveal = (title, ...content) => make("details", { className: "reveal" }, make("summary", { textContent: title }), make("div", {}, ...content));

function addGroups() {
  const name = field("Name of a new group", { required: true, autocapitalize: "sentences", placeholder: "Such as: Family" });
  const joining = field("Its name", { required: true, autocapitalize: "sentences" });
  const key = field("Its key", { required: true, placeholder: "32 characters", autocomplete: "off", autocapitalize: "off", spellcheck: false });
  return [sheetForm("Make the group", [name.row], () => api("POST", "/channels", { kind: "private", name: name.input.value }), async (made) => {
    name.input.value = "";
    await reload().catch(() => {});
    drawManaged();
    showInvite(chatBy(made.id));
  }), reveal("Join with a key", quiet("For a group that somebody else made. They give you its name and its key."),
    sheetForm("Join the group", [joining.row, key.row], () => api("POST", "/channels", { kind: "private", name: joining.input.value, key: key.input.value }), joined))];
}

function addChannels() {
  const name = field("Name of a channel", { required: true, placeholder: "Such as: #hiking" });
  return [sheetForm("Join it", [name.row, quiet("Strangers can read it, and anyone who knows the name can join.")], () => api("POST", "/channels", { kind: "hashtag", name: name.input.value }), async (made) => {
    name.input.value = "";
    await reload().catch(() => {});
    drawManaged();
    toast(`You are in ${made.title}.`);
  }), nearbyChannels()];
}

/** It is read when it is opened, and follows what the radio hears. */
function nearbyChannels() {
  const box = reveal("Nearby channels", quiet("Open channels that your radio overheard others using."), make("div", { className: "nearby" }, quiet("Listening…")));
  box.ontoggle = () => box.open && refreshNearby();
  return box;
}
