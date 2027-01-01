"use strict";

// Letting one's circle know, on its page (basic) and on the overview (advanced).
// Loaded before app.js, which provides the helpers.

let quickLabel = ""; // the label on this message, if any. It is never kept for the next one
let tellLoud = false; // whether this message sounds an alarm. Never kept for the next one
let tellId = null; // {text, id}: so that pressing Send twice sends one message
let told = null; // {to, title}: what was just sent, until the next one is written

/** Everyone one can write to, one's circle first. */
function tellChoices() {
  const usual = myCircle()[0]?.id ?? null;
  const channels = state.conversations.filter((c) => c.kind === "channel" && c.active && c.can_send);
  const groups = channels.filter((c) => c.channel_kind === "private");
  return {
    groups: groups.map((c) => [c.id, c.title]),
    people: state.people.contacts.map((p) => [`dm-${p.public_key}`, nameAndRadio(p), p.name]),
    open: channels.filter(isOpenChannel).map((c) => [c.id, c.title]),
    first: usual ?? groups[0]?.id ?? "",
  };
}

/** It always goes to all of one's circle (the owner's decision). Others are written to in their
 *  chats. The words must fit everywhere, and a radio with a long name leaves a group less room. */
const tellLimit = () => Math.min(160, ...myCircle().map((one) => one.limit));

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
  const limit = tellLimit();
  const label = quickLabel || tellLoud ? `[${quickLabel ? signWord(quickLabel) : ""}${tellLoud ? "!" : ""}]` : "";
  const room = limit - bytes(signed(`${label} ${text}`.trim()));
  return signed(`${label} ${withPlace(text, room)}`.trim(), limit);
}

const QUICK = ["ok", "help"]; // always in sight. Every home has them (signs.py)

/** Small labels along the top edge of the box: they say something about this message, and send
 *  nothing (the owner: this is no SOS button). Pressing one again takes it off. */
function drawLabels() {
  const { labels } = state.signs;
  if (quickLabel && !labels.includes(quickLabel)) quickLabel = "";
  const pick = (key) => () => {
    // A call for help turns the sound on, in sight, and it can be turned off again.
    if (key === "help" && quickLabel !== "help") tellLoud = true;
    else if (quickLabel === "help") tellLoud = false;
    quickLabel = quickLabel === key ? "" : key;
    told = null;
    $("tell-labels").hidden = true;
    fitTell();
  };
  // One colour for whichever is chosen. Its own colour is in the message, where it means something.
  const chip = (key) => make("button", { type: "button", ariaPressed: String(key === quickLabel), data: { focus: `label ${key}` }, onclick: pick(key) }, signIcon(key), SIGNS[key][0]);
  const more = $("tell-labels");
  const others = labels.filter((key) => !QUICK.includes(key) && key !== quickLabel);
  const focused = focusedIn($("tell-quick"));
  $("tell-quick").replaceChildren(...QUICK.map(chip), ...(quickLabel && !QUICK.includes(quickLabel) ? [chip(quickLabel)] : []),
    ...(others.length ? [make("button", { type: "button", className: "more", textContent: more.hidden ? "More" : "Fewer", ariaExpanded: String(!more.hidden), data: { focus: "label more" }, onclick: () => {
      more.hidden = !more.hidden;
      drawLabels();
    } })] : []));
  refocus($("tell-quick"), focused);
  more.replaceChildren(...(more.hidden ? [] : others.map((key) => make("button", { type: "button", onclick: pick(key) }, signIcon(key), SIGNS[key][0]))));
}

let seenAsText = false;
/** As Meshy draws it in the chat of whoever gets it, or as the words that go out: the same small pigeon
 *  as in a chat changes between them (the owner's wish). In a group or channel, the radio puts its name
 *  in front of those. */
function drawSeen(text) {
  const focused = focusedIn($("tell-seen"));
  const { writer, words } = writerOf(text);
  const said = labelOf(words);
  const meta = make("p", { className: "meta" }, pigeonSwitch(seenAsText, "seen as text", () => {
    seenAsText = !seenAsText;
    drawSeen(text);
  }));
  $("tell-seen").replaceChildren(...(seenAsText ? [make("div", { className: "bubble as-sent", textContent: myCircle()[0]?.kind === "channel" ? asRead(state.radio.name, text) : text })] : [make("p", { className: "sender", textContent: `${state.radio.name}${writer ? ` (${writer})` : ""}` }), make("div", { className: "bubble" }, ...labelParts(said), ...typedWords(said, [said.rest]), ...spotMap(said.rest, "mine"))]), meta);
  refocus($("tell-seen"), focused);
}

/** The neighbourhood, the exact place of the radio, or none. */
function drawPlaces() {
  const words = placeInWords();
  const options = [["", placeChosen() ? "No place" : "Add my place"], [words ? "hood" : "add", words || "Add my neighbourhood…"], ...(state.radio.position ? [["exact", "Exact, from my radio"]] : [])];
  const list = $("tell-place");
  const key = JSON.stringify(options);
  if (list.dataset.key !== key) {
    list.dataset.key = key;
    list.replaceChildren(...options.map(([value, textContent]) => make("option", { value, textContent })));
  }
  list.value = placeChosen();
}


/** On a narrow page the form takes the place of the circle while one writes (the owner's wish: the
 *  circle is what one sees, and it says what became of the last message). */
function startWriting() {
  if (offline) return toast(OFFLINE_WORDS);
  told = null;
  $("tell-labels").hidden = true;
  $("my-circle").classList.add("writing");
  fitTell();
  $("tell-text").focus();
  $("tell-box").scrollIntoView({ block: "nearest" });
}

function stopWriting() {
  $("my-circle").classList.remove("writing");
  $("tell-labels").hidden = true;
  quickLabel = ""; // it was not sent, and must not stay for the next one
  tellLoud = false;
  fitTell();
}

function drawTell() {
  if (!state || !emergency) return;
  $("tell-box").hidden = !myCircle().length; // the place of the circle says how to choose one
  fitTell();
}

/** What depends on what is written and chosen. */
function fitTell() {
  if (!state || !emergency) return;
  drawPlaces();
  drawLabels();
  $("tell-text").placeholder = quickLabel ? SIGNS[quickLabel][2] : "Write a message…";
  const all = myCircle();
  const limit = tellLimit();
  const text = tellText();
  const wordless = !$("tell-text").value.trim();
  const written = !wordless || Boolean(quickLabel); // a label can go without any words
  const left = limit - bytes(text);
  $("tell-who").textContent = `To ${circleNames()}`;
  // A label, a place or a name changes what they read.
  $("tell-preview").hidden = !written || text === $("tell-text").value.trim();
  if (!$("tell-preview").hidden) drawSeen(text);
  $("tell-left").textContent = left < 0 ? `${-left} characters too long` : left < 30 ? `${left} left` : "";
  $("tell-911").hidden = !["help", "heads", "warning"].includes(quickLabel); // the owner's wish: only when it matters
  $("tell-warning").textContent = [state.looking_around ? "This is a simulation: nobody gets it." : "", state.radio.status === "connected" ? "" : "The radio is not connected. Your message waits, and goes out when it is."].filter(Boolean).join(" ");
  $("tell").classList.toggle("started", written);
  $("tell-send").disabled = !all.length || left < 0 || !written;
  $("tell-loud").ariaPressed = String(tellLoud);
  warnOfAlarm($("tell-alarm"), $("tell-send"), tellLoud, true);
  // What goes out with a call for help, or without words, is on the button: so that nobody sends it by mistake.
  const named = quickLabel && (wordless || quickLabel === "help") ? `Send “${SIGNS[quickLabel][0]}”` : "";
  $("tell-send").textContent = `${named || "Send to your circle"}${state.looking_around ? " (pretend)" : ""}`;
  if (tellLoud) $("tell-send").append(soundMark());
  $("tell-sent").hidden = !told;
  if (told) $("tell-sent").replaceChildren(`Sent to ${told.title}. ${ADVANCED ? "The lights show who got it. " : "The ring shows who got it. "}`, ...(told.to ? [make("button", { type: "button", className: "plain", textContent: "Open the chat", onclick: () => openChat(told.to) })] : []));
}

async function sendTell(event) {
  event.preventDefault();
  if ($("tell-send").disabled) return;
  const error = $("tell-error");
  error.textContent = "";
  const [ids, title, text] = [myCircle().map((one) => one.id), circleNames(), tellText()];
  const key = `${ids} ${text}`;
  if (tellId?.key !== key) tellId = { key, id: uuid() };
  $("tell-send").disabled = true;
  try {
    await api("POST", "/emergency/messages", { client_id: tellId.id, text });
    tellId = null;
    told = { to: ids.length === 1 ? ids[0] : null, title };
    refreshCircles(0);
    quickLabel = "";
    tellLoud = false;
    if (tellPlace === "exact") tellPlace = localStorage.getItem("tell place") ?? "";
    $("tell-text").value = "";
    $("my-circle").classList.remove("writing");
    if (!$("tell-box").offsetParent) toast(`On its way to ${title}.`);
    refreshHome(0);
  } catch (problem) {
    error.textContent = problem.message;
  }
  drawTell();
}

function startTell() {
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
  $("tell-loud").onclick = () => {
    tellLoud = !tellLoud;
    told = null;
    fitTell();
  };
  $("tell-cancel").onclick = stopWriting;
  $("tell").onsubmit = sendTell;
  $("tell").oninput = () => {
    if ($("tell-text").value) told = null;
    $("tell-error").textContent = "";
    fitTell();
  };
}
