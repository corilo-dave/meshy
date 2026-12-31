"use strict";

// The home page of the basic screen has two jobs: finding your people, and letting them know.
// Anything else is behind one button. The form to let them know is on the advanced one as well. Loaded before app.js, which provides the helpers.

const LABELS = { ok: "I’m OK", help: "I need help", heads: "Heads up", can: "I can help", way: "On my way", meet: "Meet here", ask: "Question", news: "Update" };
const LABEL_HINTS = { ok: "Where you are, who is with you", help: "What you need, and where you are", heads: "What they should know", can: "What you have, or can do", way: "Where to, and when you will be there", meet: "Where, and when", ask: "What would you like to know?", news: "What has changed?" };
/** The label on the message, if any. The last one is kept, but never a call for help: the next
 *  ordinary message would sound everyone's alarm. */
let quickLabel = localStorage.getItem("last label") ?? "";
let chosenLabel = false; // by hand, for this message: then it can go without any words
let tellId = null; // {text, id}: so that pressing Send twice sends one message
let told = null; // {to, title}: what was just sent, until the next one is written

/** Everyone one can write to, the ones who usually hear from you first. */
function tellChoices() {
  const usual = emergency?.target?.can_send ? emergency.target.id : null;
  const channels = state.conversations.filter((c) => c.kind === "channel" && c.active && c.can_send);
  const groups = channels.filter((c) => c.channel_kind === "private");
  return {
    groups: groups.map((c) => [c.id, c.title]),
    people: state.people.contacts.map((p) => [`dm-${p.public_key}`, nameAndRadio(p), p.name]),
    open: channels.filter(isOpenChannel).map((c) => [c.id, c.title]),
    first: usual ?? groups[0]?.id ?? "",
  };
}

const tellTo = () => $("tell-to").value;
const tellTitle = () => $("tell-to").selectedOptions[0]?.dataset.name ?? "";
const tellName = () => $("tell-name").value.trim();

let tellPlace = null; // chosen for this message: "", "hood" or "exact". Else it goes with labels only

const placeChosen = () => tellPlace ?? (quickLabel && placeInWords() ? "hood" : "");

/** With the place at the end, where it is part of the sentence for everyone. */
function withPlace(text, room = 99) {
  const { position } = state.radio;
  const chosen_ = placeChosen();
  if (chosen_ === "exact" && position) return `${text}${text ? " at " : ""}${position.map((n) => n.toFixed(5)).join(",")}`;
  const words = chosen_ === "hood" ? placeInWords(room - 3) : "";
  return words ? (text ? `${text} (${words})` : words) : text;
}

/** The words after the label and the name, and the whole of it. */
function tellParts() {
  const text = $("tell-text").value.trim();
  const limit = chatBy(tellTo())?.limit ?? 160;
  if (!quickLabel) return { note: withPlace(text, limit - bytes(text)), start: "" };
  const start = `${emergency.words[quickLabel]} - ${tellName() || "…"}`;
  const note = text.replace(/\s+/g, " ");
  return { start, note: withPlace(note, limit - bytes(start) - bytes(note) - 2) };
}

function tellText() {
  const { start, note } = tellParts();
  return start ? `${start}${note ? `: ${note}` : ""}` : note;
}

/** The neighbourhood, the exact place of the radio, or none. */
function drawPlaces() {
  const words = placeInWords();
  const options = [["", "None"], [words ? "hood" : "add", words || "Add my neighbourhood…"], ...(state.radio.position ? [["exact", "Exact, from my radio"]] : [])];
  const list = $("tell-place");
  const key = JSON.stringify(options);
  if (list.dataset.key !== key) {
    list.dataset.key = key;
    list.replaceChildren(...options.map(([value, textContent]) => make("option", { value, textContent })));
  }
  list.value = placeChosen();
  $("tell-place-row").querySelector("span").hidden = Boolean(placeChosen());
}


function drawTell() {
  if (!state || !emergency) return;
  const { groups, people, open, first } = tellChoices();
  const list = $("tell-to");
  const key = JSON.stringify([groups, people, open, first]);
  if (list.dataset.key !== key) {
    const before = list.dataset.touched ? list.value : "";
    list.dataset.key = key;
    const part = (title, rows) => (rows.length ? [make("optgroup", { label: title }, ...rows.map(([value, words, name = words]) => make("option", { value, textContent: words, data: { name } })))] : []);
    list.replaceChildren(...(first ? [] : [make("option", { value: "", textContent: groups.length + people.length + open.length ? "Choose who…" : "Nobody yet" })]),
      ...part("Groups", groups), ...part("One person", people), ...part("Channels, which strangers can read", open));
    list.value = [before, first].find((id) => id && [...list.options].some((o) => o.value === id)) ?? "";
  }
  fitTell();
}

/** What depends on what is written and chosen. */
function fitTell() {
  if (!state || !emergency) return;
  drawPlaces();
  $("tell-label").value = quickLabel;
  $("tell-label-row").dataset.label = quickLabel;
  $("tell-label-row").querySelector("span").hidden = Boolean(quickLabel);
  $("tell-name-row").hidden = !quickLabel || Boolean(localStorage.getItem("my name"));
  $("tell-text").placeholder = quickLabel ? LABEL_HINTS[quickLabel] : "Write a message…";
  const to = tellTo();
  const chat = chatBy(to);
  const limit = chat?.limit ?? 160;
  const text = tellText();
  const written = Boolean($("tell-text").value.trim()) || (chosenLabel && Boolean(quickLabel));
  const left = limit - bytes(text);
  const open = isOpenChannel(chat);
  // A label or a place changes what they read. In a group or channel the radio puts its name in front.
  $("tell-preview").hidden = !written || !(quickLabel || placeChosen());
  $("tell-preview").querySelector("p").textContent = `${chat?.kind === "channel" ? `${state.radio.name}: ` : ""}${text}`;
  $("tell-preview").querySelector("small").textContent = "They will read:";
  $("tell-left").textContent = left < 0 ? `${-left} characters too long` : left < 30 ? `${left} left` : "";
  $("tell-911").hidden = !["help", "heads"].includes(quickLabel); // the owner's wish: only when it matters
  $("tell-warning").textContent = [state.looking_around ? "This is a simulation: nobody gets it." : "", quickLabel === "help" ? (open ? "In an open channel, most people get no alarm: a group is better." : "It sounds an alarm in every Meshy that gets it.") : "", open ? `Anyone can read ${chat.title}${placeChosen() === "exact" ? ", and see exactly where you are" : ""}.` : "", state.radio.status === "connected" ? "" : "The radio is not connected. Your message waits, and goes out when it is."].filter(Boolean).join(" ");
  $("tell-to-row").querySelector("span").textContent = to ? "Change who gets it:" : "First choose who gets it:";
  $("tell-to-row").classList.toggle("needed", !to);
  $("tell").classList.toggle("started", written);
  $("tell-send").disabled = !to || left < 0 || !written;
  $("tell-send").textContent = `${to ? `Send to ${tellTitle()}` : "Send"}${state.looking_around ? " (pretend)" : ""}`;
  $("tell-sent").hidden = !told;
  if (told) $("tell-sent").replaceChildren(`Sent to ${told.title}. `, make("button", { type: "button", className: "plain", textContent: "Open the chat", onclick: () => openChat(told.to) }));
}

async function sendTell(event) {
  event.preventDefault();
  if ($("tell-send").disabled) return;
  const error = $("tell-error");
  error.textContent = "";
  if (quickLabel && !tellName()) {
    error.textContent = "Write your first name, so that they know who it is.";
    return $("tell-name").focus();
  }
  const [to, title, text] = [tellTo(), tellTitle(), tellText()];
  const key = `${to} ${text}`;
  if (tellId?.key !== key) tellId = { key, id: uuid() };
  $("tell-send").disabled = true;
  try {
    if (quickLabel) {
      localStorage.setItem("my name", tellName());
      await api("POST", "/emergency/check-in", { kind: quickLabel, name: tellName(), note: tellParts().note, client_id: tellId.id, to });
    } else await api("POST", `/conversations/${encodeURIComponent(to)}/messages`, { client_id: tellId.id, text });
    // Whoever is told first is suggested from then on.
    if (!emergency.target?.can_send) emergency = await api("PUT", "/emergency", { target: to }).catch(() => emergency);
    tellId = null;
    told = { to, title };
    if (quickLabel === "help") quickLabel = "";
    localStorage.setItem("last label", quickLabel);
    chosenLabel = false;
    tellPlace = null; // the exact place is only for the one message
    $("tell-text").value = "";
    refreshHome(0);
  } catch (problem) {
    error.textContent = problem.message;
  }
  drawTell();
}

/** Finding people: those you have, those your radio heard, or a link. */
function drawFindPeople() {
  if (ADVANCED || !state) return;
  const text = $("plain-find").value.trim();
  const box = $("plain-found");
  if (box.contains(document.activeElement) && document.activeElement.matches("input")) return; // a link being added
  if (!text) return box.replaceChildren();
  if (looksLikeLink(text)) return box.replaceChildren(quiet("That is a MeshCore link."), linkForm(text));
  const wanted = text.toLowerCase();
  const matches = (...names) => names.some((name) => name?.toLowerCase().includes(wanted));
  const { people, groups, channels } = whoAndWhere();
  const known = [...people.map((p) => ["people", p]), ...groups.map((g) => ["groups", g]), ...channels.map((c) => ["channels", c])]
    .filter(([, item]) => matches(item.name, contactIn(item.id)?.radio_name)).slice(0, 8);
  const heard = state.people.found.filter((p) => p.type === 1 && matches(p.name, p.radio_name)).slice(0, 8);
  box.replaceChildren(
    ...(known.length ? [make("ul", { className: "rows" }, ...known.map(([kind, item]) => plainRow(kind, item)))] : []),
    ...(heard.length ? [quiet("Heard by your radio:"), make("ul", {}, ...heard.map(foundRow))] : []),
    ...(known.length || heard.length ? [] : [
      make("p", { className: "looking", role: "status", textContent: `Listening for “${text}”…` }),
      quiet("Ask them to press “Announce my radio” in Meshy, or Advert in the MeshCore app. They appear here as soon as your radio hears them."),
    ]));
}

function startTell() {
  $("tell-name").value = localStorage.getItem("my name") ?? "";
  $("tell-label").replaceChildren(...Object.entries({ "": "None", ...LABELS }).map(([value, textContent]) => make("option", { value, textContent })));
  $("tell-label").oninput = () => { // before the form hears of it, which draws it again
    quickLabel = $("tell-label").value;
    chosenLabel = true;
    told = null;
    fitTell();
  };
  $("tell-place").oninput = (event) => {
    event.stopPropagation();
    if ($("tell-place").value === "add") {
      showPlace();
      return fitTell();
    }
    tellPlace = $("tell-place").value;
    fitTell();
  };
  $("tell").onsubmit = sendTell;
  $("tell").oninput = () => {
    if ($("tell-text").value) told = null;
    $("tell-error").textContent = "";
    fitTell();
  };
  $("tell-to").onchange = () => {
    $("tell-to").dataset.touched = "yes";
    fitTell();
  };
  $("plain-find").oninput = drawFindPeople;
  $("plain-find").onkeydown = (event) => {
    if (event.key !== "Escape") return;
    $("plain-find").value = "";
    drawFindPeople();
  };
  $("add-another-way").onclick = () => showGuide("people");
}
