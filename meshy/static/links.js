"use strict";

// What can be pressed inside a message: channels, mentions, places, addresses and numbers.
// Others wrote it, so nothing happens without a press, and it is only ever put in as text.
// Loaded before app.js, which provides the helpers used here.

const LINK_KINDS = {
  meshcore: /meshcore:\/\/[^\s<>"]+/,
  web: /https?:\/\/[^\s<>"]+/,
  email: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/,
  mention: /@\[[^\]\n]{1,40}\]/, // how MeshCore apps write one
  place: /-?\d{1,2}\.\d{3,8}\s*,\s*-?\d{1,3}\.\d{3,8}/,
  phone: /(?:\+?1[ .-]?)?(?:\(\d{3}\) ?|\d{3}[ .-])\d{3}[ .-]\d{4}/,
  channel: /#[a-z0-9_-]*[a-z][a-z0-9_-]*/, // with a letter, so that "#2" is only a number
};
const FIND_LINKS = new RegExp(Object.entries(LINK_KINDS).map(([kind, shape]) => `(?<${kind}>${shape.source})`).join("|"), "gi");

/** The text of a message as page parts. */
function richText(text) {
  const parts = [];
  let last = 0;
  for (const found of text.matchAll(FIND_LINKS)) {
    const [kind, all] = Object.entries(found.groups).find(([, value]) => value);
    // Not in the middle of a word or a longer number
    if (["channel", "phone", "place", "mention"].includes(kind) && /[\w.]/.test(text[found.index - 1] ?? "")) continue;
    if (["phone", "place"].includes(kind) && /\d/.test(text[found.index + all.length] ?? "")) continue;
    const words = ["web", "meshcore"].includes(kind) ? all.replace(/[.,;:!?)\]'”’]+$/, "") : all;
    const link = LINKS[kind](words);
    if (!link) continue;
    parts.push(text.slice(last, found.index), link);
    last = found.index + words.length;
  }
  return [...parts, text.slice(last)].filter((part) => part !== "");
}

const linkButton = (words, title, onclick, className = "") => make("button", { type: "button", className: `link ${className}`, title, textContent: words, onclick });
const outside = (words, href, title) => make("a", { className: "link", href, title, textContent: words, target: "_blank", rel: "noopener noreferrer" });

const LINKS = {
  web: (words) => outside(words, words, "Opens in a new page, and needs the internet"),
  email: (words) => outside(words, `mailto:${words}`, "Write an email"),
  phone: (words) => outside(words, `tel:${words.replace(/[^\d+]/g, "")}`, "Call this number"),
  meshcore: (words) => linkButton(words.length > 34 ? `${words.slice(0, 33)}…` : words, "Add what this link holds", () => openSheet("Add from this link?", quiet("Someone shared a person or a channel. Only add it if you know who sent it."), linkForm(words))),
  channel: (words) => linkButton(words, "A channel", () => showChannel(words)),
  mention(words) {
    const name = words.slice(2, -1);
    const you = name === state.radio.name;
    return linkButton(`@${who(name)}`, you ? "That is you" : aliasOf(name) ? `Radio ${name}` : "Who is this?", () => showMention(name), you ? "you" : "");
  },
  place(words) {
    const [lat, lon] = words.split(",").map(Number);
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    const spot = { lat, lon, id: `${lat},${lon}` };
    return tieToMap(linkButton(words, "Show this place", () => showSpot(spot), "place"), () => ({ spot }));
  },
};

/** A channel that somebody named: open it, or join it after asking. */
function showChannel(name) {
  const known = state.conversations.find((c) => c.active && c.kind === "channel" && c.title.toLowerCase() === name.toLowerCase());
  if (known) return known.id === current ? toast("You are in it.") : openChat(known.id);
  // Its key is made from the name, so another capital is another channel.
  const field_ = field("Its name", { value: name, required: true, maxLength: 31, autocapitalize: "off", autocomplete: "off" });
  openSheet(`Join ${name}?`,
    make("p", { textContent: "This is an open channel. Anyone who knows the name can read it and write in it." }),
    sheetForm("Join it", [field_.row], () => api("POST", "/channels", { kind: "hashtag", name: field_.input.value }), joined),
    quiet("Capital letters count. Most channels use small ones. You can leave it at any time."));
}

function showMention(name) {
  if (name === state.radio.name) return openSheet(`@${name}`, make("p", { textContent: "That is your radio: someone means you." }), ...(conversation() ? [writtenBy(name)] : []));
  const people = state.people.contacts.filter((p) => p.radio_name === name);
  const parts = [quiet("In a channel anyone can use any name, so it may be someone else.")];
  if (people.length) parts.unshift(make("p", { textContent: people.length === 1 ? "One of your contacts has a radio with this name." : `${people.length} of your contacts have a radio with this name.` }), make("div", {}, ...people.map((p) => choice(p.name, heardWords(p), () => showPerson(p)))));
  else parts.unshift(make("p", { textContent: state.people.found.some((p) => p.radio_name === name) ? "Your radio has heard a radio with this name. It is not one of your contacts." : "None of your contacts has a radio with this name." }));
  if (conversation()) parts.unshift(writtenBy(name));
  if (conversation()?.can_send) parts.push(make("button", { type: "button", className: "secondary", textContent: "Mention them", onclick: () => mention(name) }));
  openSheet(aliasOf(name) ? `${who(name)} (${name})` : `@${name}`, ...parts);
}

/** Puts a name in the message box, the way other MeshCore apps show it. */
function mention(name) {
  if ($("sheet").open) $("sheet").close();
  const box = $("text");
  box.value = `${box.value.trimEnd()}${box.value.trim() ? " " : ""}@[${name}] `;
  box.dispatchEvent(new Event("input"));
  box.focus();
}

function spotWords({ lat, lon }) {
  const home = me();
  return home ? `${kilometres(distance(home, { lat, lon }))} ${inFull[compass(bearing(home, { lat, lon }))]} of you` : "Your radio has no position, so the distance is not known";
}

function showSpot(spot) {
  if (ADVANCED && mapOpen()) return selectOnMap({ spot });
  openSheet("A place",
    make("p", {}, make("b", { textContent: spotWords(spot) })),
    ...mapAppLink(spot),
    ...linkRows(`${spot.lat}, ${spot.lon}`),
    ...(ADVANCED ? [make("button", { type: "button", className: "primary", textContent: "Show on the map", onclick: () => {
      $("sheet").close();
      selectOnMap({ spot });
    } })] : []));
}
