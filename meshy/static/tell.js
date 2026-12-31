"use strict";

// Letting one's circle know, on its page (basic) and on the overview (advanced).
// Loaded before app.js, which provides the helpers.

/** The label on the message, if any. The last one is kept, but never a call for help: the next
 *  ordinary message would look like one. */
let quickLabel = localStorage.getItem("last label") ?? "";
let tellLoud = false; // whether this message sounds an alarm. Never kept for the next one
let chosenLabel = false; // by hand, for this message: then it can go without any words
let tellId = null; // {text, id}: so that pressing Send twice sends one message
let told = null; // {to, title}: what was just sent, until the next one is written

/** Everyone one can write to, one's circle first. */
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

/** It always goes to one's circle (the owner's decision). Others are written to in their chats. */
const tellTo = () => (emergency?.target?.can_send ? emergency.target.id : "");

// "" or "hood", which stays until it is changed. "exact" is only for the one message.
let tellPlace = localStorage.getItem("tell place") ?? "";
const placeChosen = () => (tellPlace === "hood" && !placeInWords() ? "" : tellPlace);

/** With the place at the end, where it is part of the sentence for everyone. */
function withPlace(text, room = 99) {
  const { position } = state.radio;
  const chosen_ = placeChosen();
  if (chosen_ === "exact" && position) return `${text}${text ? " at " : ""}${position.map((n) => n.toFixed(5)).join(",")}`;
  const words = chosen_ === "hood" ? placeInWords(room - 3) : "";
  return words ? (text ? `${text} (${words})` : words) : text;
}

/** All of it: "(Dave) [OK] Home by six". The place gives way first, and then the name. */
function tellText() {
  const text = $("tell-text").value.trim();
  const limit = chatBy(tellTo())?.limit ?? 160;
  const label = quickLabel || tellLoud ? `[${quickLabel ? signWord(quickLabel) : ""}${tellLoud ? "!" : ""}]` : "";
  const room = limit - bytes(signed(`${label} ${text}`.trim()));
  return signed(`${label} ${withPlace(text, room)}`.trim(), limit);
}

/** The labels that this home chose, each as it will look. */
function drawLabels() {
  const { labels } = state.signs;
  if (quickLabel && !labels.includes(quickLabel)) quickLabel = "";
  const button = $("tell-label");
  button.replaceChildren(quickLabel ? signChip(quickLabel) : "None");
  const box = $("tell-labels");
  button.ariaExpanded = String(!box.hidden);
  if (box.hidden) return;
  const pick = (key, content) => make("button", { type: "button", ariaPressed: String(key === quickLabel), onclick: () => {
    // A call for help turns it on, in sight, and it can be turned off again.
    if (key === "help") tellLoud = true;
    else if (quickLabel === "help") tellLoud = false;
    quickLabel = key;
    chosenLabel = true;
    told = null;
    box.hidden = true;
    fitTell();
    $("tell-text").focus();
  } }, content);
  box.replaceChildren(pick("", make("span", { className: "sign none", textContent: "None" })), ...labels.map((key) => {
    const button_ = pick(key, signChip(key));
    if (key === "help") button_.append(alarmMark("Turns the alarm on"));
    return button_;
  }));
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
  $("tell-box").hidden = !tellTo(); // the place of the circle says how to choose one
  fitTell();
}

/** What depends on what is written and chosen. */
function fitTell() {
  if (!state || !emergency) return;
  drawPlaces();
  drawLabels();
  $("tell-label-row").querySelector("span").hidden = Boolean(quickLabel);
  $("tell-text").placeholder = quickLabel ? SIGNS[quickLabel][2] : "Write a message…";
  const to = tellTo();
  const chat = chatBy(to);
  const limit = chat?.limit ?? 160;
  const text = tellText();
  const written = Boolean($("tell-text").value.trim()) || (chosenLabel && Boolean(quickLabel)) || (tellLoud && Boolean(quickLabel));
  const left = limit - bytes(text);
  const open = isOpenChannel(chat);
  // A label, a place or a name changes what they read. In a group or channel the radio puts its name in front.
  $("tell-preview").hidden = !written || text === $("tell-text").value.trim();
  $("tell-preview").querySelector("p").textContent = chat?.kind === "channel" ? asRead(state.radio.name, text) : text;
  $("tell-preview").querySelector("small").textContent = "They will read:";
  $("tell-left").textContent = left < 0 ? `${-left} characters too long` : left < 30 ? `${left} left` : "";
  $("tell-911").hidden = !["help", "heads", "warning"].includes(quickLabel); // the owner's wish: only when it matters
  $("tell-warning").textContent = [state.looking_around ? "This is a simulation: nobody gets it." : "", open ? `Anyone can read ${chat.title}${placeChosen() === "exact" ? ", and see exactly where you are" : ""}.` : "", state.radio.status === "connected" ? "" : "The radio is not connected. Your message waits, and goes out when it is."].filter(Boolean).join(" ");
  $("tell").classList.toggle("started", written);
  $("tell-send").disabled = !to || left < 0 || !written;
  $("tell-loud").querySelector("input").checked = tellLoud;
  warnOfAlarm($("tell-alarm"), $("tell-send"), tellLoud, true);
  $("tell-send").textContent = `${tellLoud ? "Sound the alarm in your circle" : "Send to your circle"}${state.looking_around ? " (pretend)" : ""}`;
  $("tell-sent").hidden = !told;
  if (told) $("tell-sent").replaceChildren(`Sent to ${told.title}. ${isOpenChannel(chat) ? "" : chat?.kind === "dm" ? "The ring closes when it arrives. " : ADVANCED ? "The lights show who got it. " : "The ring shows who got it. "}`, make("button", { type: "button", className: "plain", textContent: "Open the chat", onclick: () => openChat(told.to) }));
}

async function sendTell(event) {
  event.preventDefault();
  if ($("tell-send").disabled) return;
  const error = $("tell-error");
  error.textContent = "";
  const [to, title, text] = [tellTo(), emergency.target.title, tellText()];
  const key = `${to} ${text}`;
  if (tellId?.key !== key) tellId = { key, id: uuid() };
  $("tell-send").disabled = true;
  try {
    await api("POST", `/conversations/${encodeURIComponent(to)}/messages`, { client_id: tellId.id, text });
    tellId = null;
    told = { to, title };
    if (quickLabel === "help") quickLabel = "";
    localStorage.setItem("last label", quickLabel);
    chosenLabel = tellLoud = false;
    if (tellPlace === "exact") tellPlace = localStorage.getItem("tell place") ?? "";
    $("tell-text").value = "";
    refreshHome(0);
  } catch (problem) {
    error.textContent = problem.message;
  }
  drawTell();
}

function startTell() {
  $("tell-label").onclick = () => {
    $("tell-labels").hidden = !$("tell-labels").hidden;
    drawLabels();
  };
  $("tell-place").oninput = (event) => {
    event.stopPropagation();
    if ($("tell-place").value === "add") {
      showPlace();
      return fitTell();
    }
    tellPlace = $("tell-place").value;
    if (tellPlace !== "exact") localStorage.setItem("tell place", tellPlace);
    fitTell();
  };
  $("tell-loud").querySelector("input").oninput = (event) => { // before the form hears of it, which draws it again
    tellLoud = event.target.checked;
  };
  $("tell").onsubmit = sendTell;
  $("tell").oninput = () => {
    if ($("tell-text").value) told = null;
    $("tell-error").textContent = "";
    fitTell();
  };
}
