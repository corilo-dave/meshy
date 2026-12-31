"use strict";

// Adding people, starting and joining groups and channels, and leaving them.

$("add-group").onclick = () =>
  openSheet(
    "Add a group or channel",
    make(
      "div",
      {},
      choice("Create a private group", "Only people you invite can read it", () => showPrivate(false)),
      choice("Join a private group", "With a key someone gave you", () => showPrivate(true)),
      choice("Join a channel", "By name, or one that is active near you. Strangers can read it", showJoin),
    ),
  );

function added(person) {
  clearFind();
  if (person.type !== 1) return reload().then(() => showDevice(person.public_key), () => {});
  reload().catch(() => {});
  showCard(person);
}

function linkForm(text) {
  return sheetForm("Add from this link", [], () => api("POST", "/contacts", { link: text }), (result) => {
    if (result.person) return added(result.person);
    clearFind();
    joined(result.channel, result.region);
  });
}

function showAdd() {
  const link = field("Their link", { placeholder: "meshcore://…", required: true });
  openSheet(
    "Add a person",
    quiet("In the MeshCore app, they can share their contact as a link. Paste it here."),
    sheetForm("Add", [link.row], () => api("POST", "/contacts", { link: link.input.value }), (result) => (result.person ? added(result.person) : joined(result.channel, result.region))),
    quiet("No link? Ask them to announce their radio. They then appear under People, where you can add them."),
    make("button", { type: "button", className: "secondary", textContent: "Show them my card", onclick: () => showCard() }),
  );
  link.input.focus();
}

function qrPicture(text, name) {
  const grid = qrCode(text);
  const size = grid.length + 8; // scanners need the white edge
  const path = grid.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x + 4} ${y + 4}h1v1h-1z` : ""))).join("");
  return draw("svg", { viewBox: `0 0 ${size} ${size}`, class: "qr", role: "img", "aria-label": name, "shape-rendering": "crispEdges" }, draw("path", { d: path }));
}

function linkRows(link) {
  const box = make("textarea", { value: link, readOnly: true, rows: Math.min(4, Math.ceil(link.length / 34)), ariaLabel: "Link", className: "key" });
  const button = make("button", { type: "button", className: "secondary", textContent: "Copy link" });
  button.onclick = () => {
    // The newer way to copy needs HTTPS.
    box.focus();
    box.setSelectionRange(0, link.length);
    button.textContent = document.execCommand("copy") ? "Copied" : "Press and hold the link to copy it";
  };
  return [box, button];
}

function nameForm(key, name, radioName, label, done) {
  const input = field("Your name for them", { value: name === radioName ? "" : name, placeholder: radioName, maxLength: 60, autocapitalize: "words" });
  const note = quiet(`Only you see it. Their radio calls itself ${radioName}. Leave this empty to use that.`);
  return sheetForm(label, [input.row, note], () => api("PUT", `/contacts/${key}/nickname`, { name: input.input.value }), done);
}

/** Your contact card. After adding someone, it explains why they need it too. */
function showCard(person) {
  if (!person || !state.radio.public_key) return showMe("code");
  const link = myCardLink();
  const parts = [quiet("They can scan this in the MeshCore app, or you can send them the link. It holds only your radio’s name and public key.")];
  parts.unshift(nameForm(person.public_key, person.name, person.radio_name, "Save name", showCard), make("p", { textContent: `One more step: ${person.name} also needs you as a contact, or their radio can’t read your messages. Skip this if they already have you.` }));
  parts.push(make("button", { type: "button", className: "secondary", textContent: "Start writing", onclick: () => startDirect(person) }));
  parts.push(qrPicture(link, "QR code of your contact card"), ...linkRows(link));
  openSheet(`${person.name} is added`, ...parts);
}

const removeContact = (c) => holdChoice("Remove from contacts", "Your messages stay. You can’t write to each other until you add them again.", async () => {
  await api("DELETE", `/contacts/${c.public_key}`);
  $("sheet").close();
  toast(`${c.title} is removed.`);
  reload().catch(() => {});
});

/** A room or a sensor, from its own page. Afterwards one is back in the list of them. */
const removeDevice = (d) => holdChoice(`Remove this ${d.kind}`, "Your radio and Meshy forget it, with its password. Its messages stay here, and you can add it again.", async () => {
  const box = $("sheet-body").querySelector(".device-now");
  box.leaving = true; // or else its page closes as soon as the radio has forgotten it
  try {
    await api("DELETE", `/contacts/${d.public_key}`);
  } catch (error) {
    box.leaving = false;
    throw error;
  }
  await reload().catch(() => {});
  state.people.devices = state.people.devices.filter((one) => one.public_key !== d.public_key);
  toast(`${d.name} is removed.`);
  if (!box.isConnected) return; // another page was opened meanwhile
  chooseDevice(d.kind);
  sheetsBelow = sheetsBelow.filter((page) => page.title !== d.name);
  sheetButtons();
});

$("add-person").onclick = () => showAdd();
$("my-card").onclick = () => (state.radio.public_key ? showShareMe() : showMe());

function startDirect(person) {
  const id = `dm-${person.public_key}`;
  if (!state.conversations.some((c) => c.id === id)) {
    // The PC creates it with the first message.
    state.conversations.push({
      id, kind: "dm", title: person.name, radio_name: person.radio_name, public_key: person.public_key, active: true,
      can_send: true, limit: 160, unread: 0, last_message: null, unsaved: true,
    });
  }
  if ($("sheet").open) $("sheet").close();
  openChat(id);
  $("text").focus();
}

function joined(channel, region) {
  onUpdate.conversation(channel);
  $("sheet").close();
  openChat(channel.id);
  if (region) toast(REGION);
}

function showJoin() {
  const name = field("Channel name", { placeholder: "#hiking", required: true });
  openSheet(
    "Join a channel",
    sheetForm("Join", [name.row, quiet("Anyone who knows the name can read this channel. Capital letters matter.")],
      () => api("POST", "/channels", { kind: "hashtag", name: name.input.value }), joined),
    make("div", { className: "nearby" }, quiet("Listening…")),
  );
  refreshNearby();
}

/** Open channels that the radio heard someone use. Drawn only while the sheet shows them. */
async function refreshNearby(known) {
  const box = $("guide-body").querySelector(".nearby") ?? ($("sheet").open ? $("sheet-body").querySelector(".nearby") : null);
  if (!box) return;
  const found = known ?? (await api("GET", "/nearby").catch(() => null));
  if (!found || !box.isConnected) return;
  const typing = box.querySelector("input")?.value ?? "";
  const focused = box.contains(document.activeElement) && document.activeElement.tagName === "INPUT";
  const rows = found.active.map((c) => {
    const join = make("button", { type: "button", className: "secondary", textContent: "Join", ariaLabel: `Join ${c.name}` });
    join.onclick = async () => {
      join.disabled = true;
      try {
        joined(await api("POST", "/channels", { kind: "hashtag", name: c.name }));
      } catch (error) {
        toast(error.message);
        join.disabled = false;
      }
    };
    const about = `Heard ${ago(c.last_at)} · ${c.messages} ${c.messages === 1 ? "message" : "messages"}`;
    return make("li", { className: "found" }, make("div", {}, make("b", { textContent: c.name }), make("small", { textContent: about })), join);
  });
  const others = found.unknown === 1 ? "1 more channel is" : `About ${found.unknown} more channels are`;
  const more = field("Listen for another name", { placeholder: "#name", required: true, value: typing });
  box.replaceChildren(
    make("h3", { textContent: "Active near you" }),
    ...(rows.length ? [make("ul", {}, ...rows)] : [quiet(`None found yet. Meshy knows ${found.names} likely names, and tries them on every message your radio overhears while it is running.`)]),
    ...(found.unknown ? [quiet(`${others} in use with a name Meshy can’t tell. Private groups are always like that.`)] : []),
    sheetForm("Listen for it", [more.row], () => api("POST", "/nearby", { name: more.input.value }), (result) => {
      const name = `#${more.input.value.trim().replace(/^#+/, "")}`;
      more.input.value = "";
      refreshNearby(result);
      toast(result.active.some((c) => c.name === name) ? `${name} is in use near you.` : `Now listening for ${name}.`);
    }),
  );
  box.querySelector("form .primary").className = "secondary";
  if (focused) box.querySelector("input").focus();
}

function showPrivate(hasKey) {
  const name = field("Group name", { required: true, autocapitalize: "sentences" });
  const key = field("Key", { required: hasKey, placeholder: "32 characters" });
  const fields = hasKey ? [name.row, key.row] : [name.row, quiet("Afterwards, open the group’s menu and choose Invite someone.")];
  openSheet(
    hasKey ? "Join a private group" : "Create a private group",
    sheetForm(hasKey ? "Join" : "Create", fields,
      () => api("POST", "/channels", { kind: "private", name: name.input.value, ...(hasKey && { key: key.input.value }) }), joined),
  );
  name.input.focus();
}
