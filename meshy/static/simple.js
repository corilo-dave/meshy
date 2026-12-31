"use strict";

// The simple level: one screen with the people, groups and channels, the two check-in
// buttons, and one button for everything else, which opens the guide. No menus. Loaded
// before app.js, which provides the helpers used here.

const FEW = 6; // more people than this wait behind "Show everyone"
let everyoneShown = false;
const roomForHome = matchMedia("(min-width: 48rem)"); // as in simple.css

/** The buttons are at the foot of the list on a phone, and on the home page beside it. */
function placeButtons() {
  if (ADVANCED) return;
  if (roomForHome.matches) $("plain-news").after($("plain-foot"));
  else $("plain").append($("plain-foot"));
  drawPlain();
}
roomForHome.addEventListener("change", placeButtons);

const latestFirst = (a, b) => (b.at ?? 0) - (a.at ?? 0) || a.name.localeCompare(b.name);

/** Everyone and everything to write to, each with its latest news. */
function whoAndWhere() {
  const row = (c) => ({ id: c.id, name: c.title, at: c.last_message?.created_at ?? null, text: c.last_message ? preview(c) : "", unread: c.unread });
  const chats = state.conversations.filter((c) => c.kind === "dm" && !c.device && (c.last_message || c.can_send)).map(row);
  const known = new Set(chats.map((c) => c.id));
  const others = state.people.contacts
    .filter((p) => !known.has(`dm-${p.public_key}`))
    .map((p) => ({ id: `dm-${p.public_key}`, name: p.name, at: null, text: "", unread: 0, person: p }));
  const channels = state.conversations.filter((c) => c.kind === "channel" && c.active);
  return {
    people: [...chats.sort(latestFirst), ...others],
    groups: channels.filter((c) => c.channel_kind === "private").map(row).sort(latestFirst),
    channels: channels.filter((c) => c.channel_kind !== "private").map(row).sort(latestFirst),
  };
}

function badgeFor(kind, name) {
  if (kind === "channels") return make("span", { className: "face hash", textContent: "#", ariaHidden: "true" });
  const letters = (name.match(/[\p{L}\p{N}]+/gu) ?? []).map((word) => [...word][0]);
  const tint = [...name].reduce((sum, letter) => sum + letter.codePointAt(0), 0) % 4;
  return make("span", { className: `face tint${tint}${kind === "groups" ? " many" : ""}`, textContent: letters.slice(0, 2).join("").toUpperCase() || "?", ariaHidden: "true" });
}

function plainRow(kind, item) {
  const today = item.at && dayName(item.at) === "Today";
  const button = make(
    "button",
    { type: "button", className: `who${item.unread ? " unread" : ""}${item.id === current ? " current" : ""}`, data: { focus: item.id }, onclick: () => (item.person ? startDirect(item.person) : openChat(item.id)) },
    badgeFor(kind, item.name),
    make("b", { textContent: kind === "channels" ? item.name.replace(/^#/, "") : item.name }),
    make("small", { textContent: item.at ? (today ? clock(item.at) : dayName(item.at)) : "" }),
    make("span", { className: "news", textContent: item.text || "Say hello" }),
  );
  if (item.unread) button.append(make("i", { className: "new", ariaLabel: `${item.unread} new` }));
  return make("li", {}, button);
}

let asked = false; // for a radio, once each time the page is opened

function drawPlain() {
  if (ADVANCED || !state) return;
  if (noRadio() && !asked && emergency) {
    asked = true;
    if (!location.hash) showGuide("radio", {}, true);
  }
  drawPlainStatus();
  const focused = document.activeElement?.dataset?.focus;
  const { people, groups, channels } = whoAndWhere();
  // Beside the list there is room for a home page. Calls for help stay in the list, where
  // they are seen from any chat.
  const news = plainNews();
  const parts = roomForHome.matches ? news.filter((line) => line.classList.contains("needs-help")) : news;
  if (parts.length) parts.splice(0, parts.length, make("div", { className: "lines" }, ...parts));
  $("plain-news").replaceChildren(...(roomForHome.matches ? news.filter((line) => !line.classList.contains("needs-help")) : []));
  // On a phone this list is the home page itself.
  if (roomForHome.matches) parts.unshift(make("button", { type: "button", className: "home go-home", onclick: goHome, data: { focus: "home" } }, draw("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, draw("path", { d: HOME_PATH })), "Home"));
  const section = (title, kind, items, ...more) => {
    if (items.length) parts.push(make("section", {}, make("h2", { textContent: title }), make("ul", {}, ...items.map((item) => plainRow(kind, item))), ...more));
  };
  const few = everyoneShown || people.length <= FEW + 1 ? people : people.slice(0, FEW);
  const more = make("button", { type: "button", className: "plain", textContent: `Show all ${people.length} people`, data: { focus: "everyone" } });
  more.onclick = () => {
    everyoneShown = true;
    drawPlain();
  };
  section("People", "people", few, ...(few.length < people.length ? [more] : []));
  section("Groups", "groups", groups);
  section("Channels", "channels", channels);
  if (!people.length && !groups.length) parts.push(make("div", { className: "empty" }, pigeon(), make("p", { textContent: "Nobody here yet. Let’s add your people." })));
  $("plain-list").replaceChildren(...parts);
  lightIcons($("plain"));
  $("plain-goes").hidden = !emergency?.target?.can_send;
  $("plain-to").textContent = emergency?.target ? `Goes to ${emergency.target.title}` : "";
  const left = emergency ? setupLeft() : [];
  $("next-step").hidden = !left.length;
  $("next-step").textContent = NEXT[left[0]] ?? "";
  $("next-step").onclick = () => showGuide(left[0], {}, true);
  if (focused) $("plain").querySelector(`[data-focus="${CSS.escape(focused)}"]`)?.focus();
  refreshGuide();
}

const plainLine = (title, detail, className, onclick) => make("button", { type: "button", className: `line ${className}`, data: { focus: `line ${title}` }, onclick }, make("b", { textContent: title }), make("span", { textContent: detail }));

/** What matters now, above everything else: calls for help, your check-in, practice. */
function plainNews() {
  const open = services.filter((s) => !s.ended && (BULLETINS ? s.kind !== "telemetry" : s.kind === "alert"));
  const rest = open.length > 1 ? ` and ${open.length - 1} more` : "";
  // Always there with bulletins on, so that everyone knows where to look and where to report.
  const lost = services.find((s) => s.status === "failed");
  const doubt = services.find((s) => askAgain(s) && !s.ended);
  const latest = lost ? `Your report was not confirmed: ${reportWords(lost)}` : doubt ? `Is this still true? ${reportWords(doubt)}` : open.length ? `${reportWords(open[0])}${rest}` : "Nothing reported. Power out? Road closed? Tell others";
  const alert = !lost && open[0]?.kind === "alert"; // they come first
  const reports = !BULLETINS ? (alert ? [plainLine("Alert", latest, "needs-help", () => openChat(open[0].conversation_id))] : []) : [plainLine(alert ? "Alert" : "Bulletins", latest, lost ? "due" : alert ? "needs-help" : "", () => showGuide("reports"))];
  if (!emergency?.target) return reports;
  const { target, mine, people, practice, active } = emergency;
  const line = plainLine;
  const helping = people.filter((p) => p.help);
  const news = helping.map((p) => line(`${p.name} needs help`, `${p.help.text} · ${ago(p.help.at)}`, "needs-help", () => openTarget(target)));
  if (mine && now() - mine.created_at < 2 * DAY) news.push(line("Your check-in", outcomeWords(mine), "", () => openTarget(target)));
  if (practice.due && !helping.length && !active && !setupLeft().length) news.push(line("Time to practise", practice.last_success ? `Last worked ${daysAgo(practice.last_success.at)}` : "Try it once, so that you know it works", "due dot-due", () => showGuide("practice")));
  return [...news, ...reports];
}

/** On the advanced screen it is a robot. */
const [PIGEON, ITS_DOUBLE] = ADVANCED ? ["#robot-pigeon", "#pigeon"] : ["#pigeon", "#robot-pigeon"];
for (const drawn of document.querySelectorAll(".pigeon use")) drawn.setAttribute("href", PIGEON);
const pigeon = (asleep, which = PIGEON) => draw("svg", { viewBox: "0 0 132 100", class: asleep ? "pigeon asleep" : "pigeon", "aria-hidden": "true" }, draw("use", { href: which }));

/** The pigeon, with the sun or the moon above it. Pressing the pigeon leads to the other screen, where its double lives. Under the mouse
 *  that one is shown. */
function pigeonButton(asleep) {
  const words = ADVANCED ? "Back to the basic screen" : "Show the advanced screen";
  const double = pigeon(asleep, ITS_DOUBLE);
  double.classList.add("double");
  const bird = make("button", { type: "button", className: "pigeon-button", title: words, ariaLabel: words, onclick: () => changeView("level", ADVANCED ? "simple" : "advanced") }, pigeon(asleep), double);
  return make("div", { className: "scene" }, bird, skyButton());
}

/** In the headers of the advanced screen: beside the lists, and on a phone also at home. Drawn again only when it falls asleep or wakes up. */
function drawMascot() {
  const asleep = state.radio.status !== "connected";
  for (const place of document.querySelectorAll(".mascot")) {
    place.closest("header").classList.toggle("ready", !asleep);
    if (place.dataset.asleep === String(asleep)) continue;
    place.dataset.asleep = asleep;
    place.replaceChildren(pigeonButton(asleep));
  }
}

/** The sun by day, the moon by night: pressing it changes the colours. */
function skyButton() {
  const night = THEME === "dark";
  const words = night ? "Light colours" : "Dark colours";
  return make("button", { type: "button", className: "sky-button", title: words, ariaLabel: words, onclick: () => changeView("theme", night ? "light" : "dark") },
    draw("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, draw("path", { d: night ? "M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z" : "M12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" })));
}

function drawPlainStatus() {
  if (ADVANCED || !state) return;
  const { status, name, stats } = state.radio;
  const reachable = $("banner").hidden;
  const ready = reachable && status === "connected";
  const low = ready && stats?.battery_mv < 3500;
  const missing = reachable && noRadio();
  const [word, detail] = missing
    ? ["No radio yet", "Let’s connect it"]
    : !reachable
    ? ["Can’t reach the computer", "Is it on, and is this phone on the home Wi-Fi?"]
    : ready
      ? ["Ready", low ? "The radio’s battery is low. Plug it in." : `Connected to ${name}${state.simulated ? ", which is simulated" : ""}`]
      : [status === "connecting" ? "Looking for the radio…" : "Radio not connected", "Meshy keeps trying"];
  const box = $("plain-status");
  const key = [word, detail].join("|");
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.className = ready && !low ? "ready" : "not-ready";
  const words = make("div", { className: "words", role: "status" }, make("b", { textContent: word }), make("span", { textContent: detail }));
  const fix = make("button", { type: "button", className: "secondary", textContent: missing ? "Connect my radio" : "Help me fix it", onclick: () => (missing ? showGuide("radio", {}, true) : showGuide(reachable ? "fix" : "unreachable")) });
  box.replaceChildren(words, pigeonButton(!ready), ...(missing || !reachable || (!ready && status !== "connecting") ? [fix] : []));
}

function plainCheckIn(kind) {
  if (emergency?.target?.can_send) return showCheckIn(kind);
  showGuide("checkins", { then: () => showCheckIn(kind) });
}
