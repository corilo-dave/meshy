"use strict";

// The emergency page: am I connected, tell my people, who has been heard. It opens first,
// and must make sense to someone who has never seen it. Loaded before app.js, which
// provides the helpers used here.

let emergency = null;
let homeTimer = 0;
let homeTurn = 0;

const CHECK_INS = {
  ok: { button: "I’m OK", title: "Tell them you’re OK", hint: "Where you are, who is with you" },
  help: { button: "I need help", title: "Ask for help", hint: "What you need, and where you are" },
  test: { button: "Practise now", title: "Send a practice message", hint: "" },
};
const PERIODS = [[7, "1 week"], [14, "2 weeks"], [30, "1 month"], [90, "3 months"], [182, "6 months"]];
const periodWords = (days) => PERIODS.find(([n]) => n === days)?.[1] ?? `${days} days`;

const homeOpen = () => $("app").classList.contains("homing");

/** Ask the PC again, soon. Several changes often come together. */
function refreshHome(wait = 300) {
  clearTimeout(homeTimer);
  homeTimer = setTimeout(async () => {
    const turn = ++homeTurn;
    const fresh = await api("GET", "/emergency").catch(() => null);
    if (!fresh || turn !== homeTurn) return;
    emergency = fresh;
    drawHome();
  }, wait);
}
setInterval(() => {
  if (state && !document.hidden) refreshHome(0); // "3 min ago" and reminders move on
}, 60000);

/** The radio's figures and the latest transmissions, for the advanced level. */
function drawTelemetry() {
  if (!ADVANCED || !state || !homeOpen()) return;
  const { radio } = state;
  const figures = [
    ["Last heard", radio.heard_at ? ago(radio.heard_at) : "–"],
    ["Heard", radio.heard_count.toLocaleString()],
    ["Battery", radio.stats ? `${(radio.stats.battery_mv / 1000).toFixed(2)} V` : "–"],
    ["Noise", radio.stats ? `${radio.stats.noise_floor} dBm`.replace("-", "−") : "–"],
    ["Last delivered", radio.last_delivery ? ago(radio.last_delivery.at) : "–"],
    ["Frequency", radio.frequency ? `${radio.frequency} MHz` : "–"],
  ];
  const recent = recentSignals();
  const low = signalFloor();
  const columns = recent.map((s) => {
    const column = make("i", { className: strength(s.snr)[0] === 1 ? "weak" : "", title: `${clock(s.at)} · ${decibels(s.snr)}${s.hops === null ? "" : ` · ${hopWords(s.hops)}`}` });
    column.style.height = `${Math.max(4, Math.min(100, ((s.snr - low) / (15 - low)) * 100))}%`;
    return column;
  });
  const latest = recent.at(-1);
  const words = latest ? `${strength(latest.snr)[1]} ${decibels(latest.snr)}${latest.hops === null ? "" : ` · ${hopWords(latest.hops)}`}` : "Nothing heard yet";
  $("telemetry").replaceChildren(
    make("dl", {}, ...figures.map(([name, value]) => make("div", {}, make("dt", { textContent: name }), make("dd", { textContent: value })))),
    make("figure", {},
      make("figcaption", {}, make("span", { textContent: "Live traffic, by signal strength" }), make("span", { textContent: words })),
      make("div", { id: "live", role: "img", ariaLabel: `The last ${recent.length} transmissions heard. Latest: ${words}` }, ...Array.from({ length: SHOWN - recent.length }, () => make("i", { className: "none" })), ...columns)),
  );
}

function drawHomeStatus() {
  if (!state) return;
  drawTelemetry();
  const { status, name, stats, detail } = state.radio;
  const reachable = $("banner").hidden;
  const ready = reachable && status === "connected";
  const box = $("home-status");
  const parts = [];
  let word = "Ready";
  if (!reachable) {
    word = "Can’t reach the computer";
    parts.push("Is the computer on, and is this phone on the home Wi-Fi?");
  } else if (ready) {
    parts.push(`Connected to your two-way radio, ${name}.`);
    if (stats?.battery_mv < 3500) parts.push("Its battery is low. Plug it in.");
  } else {
    word = status === "connecting" ? "Looking for the radio…" : "Radio not connected";
    parts.push("Is its screen on? Bring it near the computer, and turn off Bluetooth on phones nearby. Meshy keeps trying.");
    if (/different radio/.test(detail)) parts.splice(0, 1, detail);
  }
  const key = [word, ...parts, state.simulated].join("|");
  if (box.dataset.key === key) return; // so that it is read aloud only when it changes
  box.dataset.key = key;
  box.className = ready ? "ready" : "not-ready";
  if (state.simulated) parts.push("This one is simulated, for trying things out. Nothing is really sent.");
  box.replaceChildren(
    make("div", {}, make("b", { textContent: word }), ...parts.map((textContent) => make("p", { textContent }))),
    draw("svg", { viewBox: "0 0 132 100", class: ready ? "pigeon" : "pigeon asleep", "aria-hidden": "true" }, draw("use", { href: "#pigeon" })),
  );
}

function drawHome() {
  if (!state || !emergency) return;
  const { target, mine, people, practice, active } = emergency;
  const helping = people.some((p) => p.help);
  $("show-home").classList.toggle("alarm", helping);
  $("show-home").classList.toggle("due", practice.due && !helping);
  $("show-home").ariaLabel = helping ? "Home, someone needs help" : practice.due ? "Home, time to practise" : "Home";
  if (!homeOpen()) return;
  drawHomeStatus();
  const unread = state.conversations.reduce((sum, c) => sum + c.unread, 0);
  $("leave-home").textContent = unread ? `Messages · ${unread} new` : "Messages";
  const focused = document.activeElement?.dataset?.focus;
  // While something is really going on, nobody needs a reminder to practise.
  const busy = helping || active;
  const recent = mine && Date.now() / 1000 + clockGap - mine.created_at < 7 * DAY;
  const parts = [target?.can_send ? checkInButtons(target) : chooseFirst(target)];
  if (ADVANCED) {
    if (recent) parts.push(myLast(mine));
    const everyone = target ? [peopleBlock(target, people)] : [];
    everyone[0]?.classList.add("everyone");
    parts.push(...(busy ? [...everyone, practiceBlock(target, practice, true)] : [practiceBlock(target, practice, false), ...everyone]));
  } else if (target) {
    parts.push(make("div", { className: "lines" }, ...homeLines(busy, recent)));
  }
  $("home-body").replaceChildren(...parts);
  if (focused) $("home-body").querySelector(`[data-focus="${CSS.escape(focused)}"]`)?.focus();
  redrawHomeSheet();
}

/** At the simple level, the rest of the page is a few lines. Each opens its details. */
function homeLines(busy, recent) {
  const { mine, people, practice } = emergency;
  const line = (kind, title, detail, className = "") =>
    make("button", { type: "button", className: `line ${className}`, data: { focus: `line ${kind}` }, onclick: () => showHomeSheet(kind) }, make("b", { textContent: title }), make("span", { textContent: detail }));
  const helping = people.filter((p) => p.help);
  const lines = helping.slice(0, 2).map((p, i) => {
    const row = line("people", `${p.name} needs help`, p.help.text, "needs-help");
    row.dataset.focus += i;
    return row;
  });
  if (helping.length > 2) lines.push(line("people", `${helping.length - 2} more need help`, "See everyone", "needs-help"));
  if (recent) lines.push(line("mine", "Your last check-in", `${ago(mine.created_at)}. ${outcomeWords(mine)}`));
  if (!helping.length) lines.push(line("people", "Your people", people.length ? `${people[0].name}, ${ago(people[0].at)}: ${people[0].text}` : "Nobody has written yet"));
  if (!busy) {
    const success = practice.last_success;
    const waiting = practice.last_try?.status === "waiting" ? "Sent. Waiting for an answer" : "";
    lines.push(line("practice", practice.due ? "Time to practise" : "Practice", waiting || (success ? `Last worked ${daysAgo(success.at)}` : "Try it once, so that you know it works"), practice.due ? "due" : ""));
  }
  return lines;
}

const HOME_SHEETS = {
  people: ["Your people", () => peopleBlock(emergency.target, emergency.people)],
  practice: ["Practice", () => practiceBlock(emergency.target, emergency.practice, false)],
  mine: ["Your last check-in", () => myLast(emergency.mine)],
};

function showHomeSheet(kind) {
  const [title, draw] = HOME_SHEETS[kind];
  openSheet(title, make("div", { className: "home-sheet", data: { kind } }, draw()));
}

function redrawHomeSheet() {
  const box = $("sheet").open && $("sheet-body").querySelector(".home-sheet");
  if (box && emergency.target && !box.contains(document.activeElement)) box.replaceChildren(HOME_SHEETS[box.dataset.kind][1]());
}

const block = (title, ...content) => make("section", {}, ...(title ? [make("h3", { textContent: title })] : []), ...content);

function chooseFirst(target) {
  return block(
    "Who should know?",
    make("p", { textContent: target ? `You can no longer write to ${target.title}. Choose someone else.` : "Choose once who gets your check-ins: a group you share with your people, or one person." }),
    make("button", { type: "button", className: "primary", textContent: "Choose", data: { focus: "choose" }, onclick: showTargets }),
  );
}

function checkInButtons(target) {
  const button = (kind) => make("button", { type: "button", className: `check-in ${kind}`, textContent: CHECK_INS[kind].button, data: { focus: kind }, onclick: () => showCheckIn(kind) });
  return block(
    "",
    button("ok"),
    button("help"),
    make("p", { className: "goes-to" }, "Goes to ", make("b", { textContent: target.title })),
  );
}

/** What became of a check-in, in words that do not promise too much. */
function outcomeWords({ status, answer, to }) {
  if (answer) return answer.how === "delivered" ? `Delivered to ${answer.by}’s radio ${ago(answer.at)}.` : `${answer.by} has written since, ${ago(answer.at)}. Open the chat to read it.`;
  return {
    queued: "Not sent yet. It goes out by itself as soon as the radio is connected.",
    sending: "Sending…",
    waiting: `Sent to ${to}. No answer yet.`,
    unanswered: `Sent to ${to}, but nobody answered within a day.`,
    failed: "It may not have arrived.",
  }[status];
}

function retryButton(message) {
  const button = make("button", { type: "button", className: "secondary", textContent: "Send it again", data: { focus: `retry ${message.id}` } });
  button.onclick = async () => {
    button.disabled = true;
    await api("POST", `/messages/${message.id}/retry`).catch((error) => toast(error.message));
    refreshHome(0);
  };
  return button;
}

function myLast(mine) {
  return block(
    "Your last check-in",
    make("p", { className: "said", textContent: mine.text }),
    make("p", { className: mine.answer ? "good" : "", textContent: `${ago(mine.created_at)}. ${outcomeWords(mine)}` }),
    ...(mine.status === "failed" ? [retryButton(mine)] : []),
  );
}

function peopleBlock(target, people) {
  const open = make("button", { type: "button", className: "secondary", textContent: "Open the chat", data: { focus: "chat" }, onclick: () => openTarget(target) });
  if (!people.length) return block("Your people", quiet(`Nobody has written in ${target.title} yet.`), open);
  const rows = people.map((p) => {
    const row = make("li", { className: p.help ? "needs-help" : "" }, make("b", { textContent: p.name }), make("small", { textContent: ago(p.at) }));
    if (p.help) row.append(make("p", { className: "said" }, make("b", { textContent: "Needs help" }), ` · ${ago(p.help.at)}`, make("br"), p.help.text));
    if (!p.help || p.text !== p.help.text) row.append(make("p", { className: `said ${p.kind ?? ""}`, textContent: p.text }));
    if (p.kind === "test") row.append(make("button", { type: "button", className: "secondary", textContent: "Answer their practice", data: { focus: `answer ${p.name}` }, onclick: () => openTarget(target, "Got your practice message. All good here.") }));
    return row;
  });
  return block("Your people", make("ul", { className: "heard-from" }, ...rows), ...(target.kind === "dm" ? [] : [quiet("The latest from each radio. Radios choose their own names, so they are not proof of who it is.")]), open);
}

function openTarget(target, draft) {
  if ($("sheet").open) $("sheet").close();
  // Never throw away something that was already being written.
  if (draft && !localStorage.getItem(draftKey(target.id))) saveDraft(target.id, draft);
  if (state.conversations.some((c) => c.id === target.id)) return openChat(target.id);
  startDirect(state.people.contacts.find((p) => `dm-${p.public_key}` === target.id));
}

function practiceBlock(target, practice, later) {
  const { days, due, last_success: success, last_try: last } = practice;
  const lines = [];
  if (success) lines.push(make("p", {}, "Last successful practice: ", make("b", { textContent: daysAgo(success.at) }), success.how === "delivered" ? `. It reached ${success.by}’s radio.` : `. ${success.by} wrote back.`));
  else lines.push(make("p", { textContent: "You have not had a successful practice yet." }));
  if (last && !last.answer) lines.push(make("p", { textContent: `Latest try, ${ago(last.created_at)}: ${outcomeWords(last)}` }));
  if (due && !later) lines.unshift(make("p", { className: "warning", textContent: success ? `It has been more than ${periodWords(days)}. Time to practise again.` : "Practise once now, so that you know it works." }));
  const go = make("button", { type: "button", className: due && !later ? "primary" : "secondary", textContent: CHECK_INS.test.button, disabled: !target?.can_send, data: { focus: "test" }, onclick: () => showCheckIn("test") });
  const box = block("Practice", ...lines, go);
  box.classList.toggle("is-due", due && !later);
  return box;
}

/** After how long to be reminded to practise. */
function practicePeriod() {
  const { days } = emergency.practice;
  const period = make("select", { ariaLabel: "Remind me to practise after" }, ...PERIODS.map(([n, words]) => make("option", { value: n, textContent: words })));
  if (!PERIODS.some(([n]) => n === days)) period.append(make("option", { value: days, textContent: periodWords(days) }));
  period.value = days;
  period.onchange = async () => {
    try {
      emergency = await api("PUT", "/emergency", { days: Number(period.value) });
    } catch (error) {
      period.value = emergency.practice.days;
      toast(error.message);
    }
    drawHome();
  };
  return make("label", { className: "period" }, "Remind me to practise after ", period);
}

function daysAgo(seconds) {
  const days = Math.floor((Date.now() / 1000 + clockGap - seconds) / DAY);
  if (days < 1) return ago(seconds);
  const date = new Date(seconds * 1000).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" });
  return `${days === 1 ? "1 day" : `${days} days`} ago, on ${date}`;
}

function showTargets() {
  const pick = (id) => async () => {
    try {
      emergency = await api("PUT", "/emergency", { target: id });
      $("sheet").close();
      drawHome();
    } catch (problem) {
      error.textContent = problem.message;
    }
  };
  const error = make("p", { className: "error", role: "alert" });
  const channels = state.conversations.filter((c) => c.kind === "channel" && c.active);
  const groups = channels.filter((c) => c.channel_kind === "private");
  const open = channels.filter((c) => c.channel_kind !== "private");
  const rows = (title, list) => (list.length ? [make("h3", { textContent: title }), make("div", {}, ...list)] : []);
  openSheet(
    "Who should get your check-ins?",
    quiet("A private group is best: everyone hears you at once, and only people you invite can read it."),
    error,
    ...rows("Private groups", groups.map((c) => choice(c.title, "Everyone in the group", pick(c.id)))),
    ...(groups.length ? [] : [make("button", { type: "button", className: "secondary", textContent: "Create a private group", onclick: () => showPrivate(false) })]),
    ...rows("One person", state.people.contacts.map((p) => choice(p.name, heardWords(p), pick(`dm-${p.public_key}`)))),
    ...rows("Open channels: anyone can read these", open.map((c) => choice(c.title, "Strangers can read and answer", pick(c.id)))),
  );
}

function showCheckIn(kind) {
  const { target, words } = emergency;
  const about = CHECK_INS[kind];
  const clientId = uuid(); // pressing the button twice must not send it twice
  const name = field("Your own name", { value: localStorage.getItem("my name") ?? "", required: true, maxLength: 30, autocapitalize: "words" });
  const note = field(kind === "test" ? "Message" : "Message (short)", { value: kind === "test" ? "Practice, please answer" : "", placeholder: about.hint, autocapitalize: "sentences" });
  const preview = make("p", { className: "said" });
  const left = make("p", { className: "quiet" });
  const draw = () => {
    const text = `${words[kind]} - ${name.input.value.trim() || "…"}${note.input.value.trim() ? `: ${note.input.value.trim()}` : ""}`;
    const room = target.limit - new TextEncoder().encode(text).length;
    preview.textContent = text;
    left.textContent = room < 0 ? `${-room} characters too long` : room < 30 ? `${room} left` : "";
    left.classList.toggle("error", room < 0);
  };
  name.input.oninput = note.input.oninput = draw;
  draw();
  const everyone = target.kind === "dm" ? "" : target.channel_kind === "private" ? "" : " Anyone can read it.";
  const form = sheetForm(
    `Send to ${target.title}`,
    [name.row, note.row, make("div", {}, quiet("They will see:"), preview, left)],
    () => api("POST", "/emergency/check-in", { kind, name: name.input.value, note: note.input.value, client_id: clientId }),
    () => {
      localStorage.setItem("my name", name.input.value.trim());
      $("sheet").close();
      refreshHome(0);
    },
  );
  const parts = [form];
  if (kind === "help") parts.unshift(make("p", { className: "warning", textContent: "This does not reach 911. If any phone works, call 911 first." }));
  if (kind === "test") parts.unshift(quiet(target.kind === "dm" ? "It counts as a success when their radio confirms it." : "It counts as a success when someone writes back within a day. Agree on a time with your people first."));
  if (everyone) parts.unshift(quiet(everyone.trim()));
  if (state.radio.status !== "connected") parts.unshift(make("p", { className: "warning", textContent: "The radio is not connected. Your message will wait, and go out when it is." }));
  openSheet(about.title, ...parts);
  (name.input.value ? note : name).input.focus();
}

// An icon on the phone. Browsers only install by themselves from HTTPS sites, so this shows
// the steps. An iPhone keeps the logins of an icon apart from the browser's, so while the
// steps are open the address carries the access code, and the icon saves that address.

const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isAndroid = /Android/.test(navigator.userAgent);
const isIcon = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
const canInstall = !isIcon && (isApple || isAndroid);

async function showInstall() {
  const before = location.hash || "#home";
  let code;
  try {
    code = (await api("GET", "/card")).access_code;
  } catch (error) {
    return toast(error.message);
  }
  const steps = isApple
    ? ["Tap the Share button: a square with an arrow pointing up. If you don’t see it, tap ••• first.", "Scroll down and tap Add to Home Screen.", "Tap Add."]
    : ["Tap the browser’s menu: ⋮, usually at the top right.", "Tap Add to Home screen. Some phones call it Install.", "Tap Add."];
  openSheet(
    "Add Meshy to this phone",
    quiet("Keep this open while you do these steps."),
    make("ol", { className: "steps" }, ...steps.map((textContent) => make("li", { textContent }))),
    quiet(`The icon opens ${location.host} and signs in by itself. It works on this home’s Wi-Fi, while Meshy is running on the computer. If the computer’s address changes, scan its code and add the icon again.`),
  );
  history.replaceState(history.state, "", `#code=${encodeURIComponent(code)}`);
  $("sheet").addEventListener("close", () => {
    if (location.hash.startsWith("#code=")) history.replaceState(history.state, "", before);
  }, { once: true });
}

function leaveHome() {
  history.pushState(null, "", "/");
  followAddress();
}
