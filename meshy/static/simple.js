"use strict";

// The simple level: one screen with the people, groups and channels, what one comes for
// (tell.js), and one button for everything else, which opens the guide. No menus. Loaded
// before app.js, which provides the helpers used here.

const FEW = 6; // more people than this wait behind "Show everyone"
let everyoneShown = false;
const roomForHome = matchMedia("(min-width: 48rem)"); // as in simple.css

/** On a phone it is all one page. Beside the list there is room for a home page. */
function placeButtons() {
  if (ADVANCED) { // the same form, with the people
    $("people-now").prepend($("tell-box"));
    (roomForHome.matches ? $("people-page") : $("people")).prepend($("people-now"));
    return drawHome();
  }
  if (roomForHome.matches) $("plain-home").firstElementChild.append($("plain-start"), $("plain-do"), $("practise"), $("plain-foot"));
  else {
    $("plain-invites").after($("plain-start"), $("plain-do"), $("practise"));
    $("plain").append($("plain-foot"));
  }
  drawPlain();
}
roomForHome.addEventListener("change", placeButtons);

/** Without a radio nothing else can work, so nothing else is shown (simple.css). */
function drawStart() {
  const box = $("plain-start");
  box.hidden = !noRadio();
  if (box.hidden || box.children.length) return;
  box.append(make("h2", { textContent: "Start with your radio" }),
    say("Meshy sends your messages from radio to radio, without phone network or internet. So first it needs a two-way radio (a transceiver)."),
    big("Set up my radio", () => showGuide("radio", {}, true)),
    make("div", {}, lookChoice()));
}

const latestFirst = (a, b) => (b.at ?? 0) - (a.at ?? 0) || a.name.localeCompare(b.name);

/** Everyone and everything to write to, each with its latest news. */
function whoAndWhere() {
  const row = (c) => ({ id: c.id, name: c.title, radio: c.kind === "dm" ? c.radio_name : null, at: c.last_message?.created_at ?? null, text: c.last_message ? preview(c) : "", unread: c.unread });
  const chats = state.conversations.filter((c) => c.kind === "dm" && !c.device && (c.last_message || c.can_send)).map(row);
  const known = new Set(chats.map((c) => c.id));
  const others = state.people.contacts
    .filter((p) => !known.has(`dm-${p.public_key}`))
    .map((p) => ({ id: `dm-${p.public_key}`, name: p.name, radio: p.radio_name, at: null, text: "", unread: 0, person: p }));
  const channels = state.conversations.filter((c) => c.kind === "channel" && c.active);
  return {
    people: [...chats.sort(latestFirst), ...others],
    groups: channels.filter((c) => c.channel_kind === "private").map(row).sort(latestFirst),
    channels: channels.filter(isOpenChannel).map(row).sort(latestFirst),
  };
}

/** Where there can be no small print, as in a list to choose from. */
const nameAndRadio = (p) => (p.name && p.radio_name && p.name !== p.radio_name ? `${p.name} (${p.radio_name})` : p.name || "No name");

const initialsOf = (name) => (name.match(/[\p{L}\p{N}]+/gu) ?? []).map((word) => [...word][0]).slice(0, 2).join("").toUpperCase() || "?";

function badgeFor(kind, name) {
  if (kind === "channels") return make("span", { className: "face hash", textContent: "#", ariaHidden: "true" });
  const tint = [...name].reduce((sum, letter) => sum + letter.codePointAt(0), 0) % 4;
  return make("span", { className: `face tint${tint}${kind === "groups" ? " many" : ""}`, textContent: initialsOf(name), ariaHidden: "true" });
}

function plainRow(kind, item) {
  const today = item.at && dayName(item.at) === "Today";
  const button = make(
    "button",
    { type: "button", className: `who${item.unread ? " unread" : ""}${item.id === current ? " current" : ""}`, data: { focus: item.id }, onclick: () => (item.person ? startDirect(item.person) : openChat(item.id)) },
    badgeFor(kind, item.name),
    make("b", {}, ...withRadio(kind === "channels" ? item.name.replace(/^#/, "") : item.name, item.radio)),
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
  drawStatusPanels();
  drawStart();
  const focused = focusedIn($("plain"));
  const { people, groups, channels } = whoAndWhere();
  // Calls for help stay above the list, where they are seen from any chat.
  const news = plainNews();
  const urgent = news.filter((line) => line.classList.contains("needs-help"));
  // On a phone the list starts low, so say at the top who wrote. Channels can wait.
  const wrote = roomForHome.matches ? [] : [...people, ...groups].filter((item) => item.unread);
  if (wrote.length) urgent.push(plainLine(`New from ${listed.format(wrote.length > 3 ? [...wrote.slice(0, 2).map((item) => item.name), `${wrote.length - 2} more`] : wrote.map((item) => item.name))}`, wrote[0].text, "", () => openChat(wrote[0].id)));
  urgent.push(...updateNews()); // at the top: below the form, nobody found it
  // One next step until the household is prepared. Without a radio, the panel above has it.
  const [next] = emergency ? planLeft() : [];
  if (next && !noRadio() && !state.looking_around && !state.plan.includes("rest") && !emergency.active) urgent.push(plainLine(`Next: ${PLAN[next][0].replace(/^(A|The|Your) /, (word) => word.toLowerCase())}`, `Your emergency plan: ${7 - planLeft().length} of 7 done`, "next-step", () => showGuide(next, { then: "plan" }, SETUP.includes(next))));
  $("plain-urgent").replaceChildren(...urgent);
  if (emergency) placeJobs();
  $("plain-news").replaceChildren(...news.filter((line) => !urgent.includes(line)), ...bulletinsNow());
  const parts = [];
  const section = (title, kind, items, ...more) => {
    const mine = kind === "people" ? [make("li", {}, meRow())] : [];
    if (items.length || mine.length) parts.push(make("section", {}, make("h2", { textContent: title }), make("ul", {}, ...mine, ...items.map((item) => plainRow(kind, item))), ...more));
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
  if (!people.length && !groups.length) parts.push(make("div", { className: "empty" }, pigeon(), make("p", { textContent: "Nobody here yet. Find your people first." })));
  $("plain-rows").replaceChildren(...parts);
  drawTell();
  drawFindPeople();
  if (emergency) drawPractise();
  refocus($("plain"), focused);
  refreshGuide();
}

/** Finding people comes first until there is somebody to tell. After that, telling them does. */
function placeJobs() {
  const [box, find, tell] = [$("plain-do"), $("find-people"), $("tell-box")];
  const first = emergency.target?.can_send ? tell : find;
  if (box.firstElementChild === first || box.contains(document.activeElement)) return;
  if (first === tell) box.append(find); // below the bulletins
  else box.prepend(find);
}

const plainLine = (title, detail, className, onclick) => make("button", { type: "button", className: `line ${className}`, data: { focus: `line ${title}` }, onclick }, make("b", { textContent: title }), make("span", { textContent: detail }));

const FEW_BULLETINS = 3; // more than this wait behind a button

/** One bulletin in words: what, where from here, until when and from whom. */
function bulletinLine(s) {
  const [news, tone] = reportNews(s);
  const doubt = askAgain(s);
  const yours = s.mine ? (doubt ? "is this still true?" : tone === "late" ? news : "from you") : "";
  const words = [farWords(s), s.values.within ? `reaches about ${kilometres(s.values.within)}` : "", s.valid ? `until ${when(s.until)}` : "", yours || `from ${reportRoute(s)}`].filter(Boolean).join(" · ");
  const alert = s.kind === "alert";
  const line = plainLine(`${alert ? "Alert: " : ""}${reportWords(s)}`, capital(words), alert ? "needs-help is-alert" : s.mine && (doubt || tone === "late") ? "due" : "", () => showBulletin(s));
  line.dataset.focus = `bulletin ${s.first}`;
  return line;
}

const openBulletin = (s) => !isBlip(s) && (!s.ended || unsent(s));

/** What is happening around here, to read. There is no map here, and adding one is for the advanced
 *  level. Alerts are above, with the calls for help. Nothing is shown when nothing is reported. */
function bulletinsNow() {
  const all = services.filter((s) => openBulletin(s) && s.kind !== "alert");
  // Without this, hiding the only one could not be undone.
  const hidden = removed.some((s) => s.removed === "here" && !isBlip(s));
  if (!all.length && !hidden) return [];
  const more = all.length > FEW_BULLETINS || hidden;
  return [make("section", {}, make("h2", { textContent: "Bulletins" }), ...all.slice(0, FEW_BULLETINS).map(bulletinLine),
    ...(more ? [make("button", { type: "button", className: "plain", textContent: all.length > FEW_BULLETINS ? `Show all ${all.length} bulletins` : "Show hidden bulletins", data: { focus: "all bulletins" }, onclick: () => showGuide("reports") })] : []))];
}

/** What matters now, above everything else: calls for help, alerts, and your check-in. */
function plainNews() {
  const reports = services.filter((s) => openBulletin(s) && s.kind === "alert").map(bulletinLine);
  if (!emergency?.target) return reports;
  const { target, mine, people } = emergency;
  const line = plainLine;
  const helping = people.filter((p) => p.help);
  const news = helping.map((p) => line(`${p.name} needs help`, `${p.help.text} · ${ago(p.help.at)}`, "needs-help", () => openTarget(target)));
  if (mine && !told && now() - mine.created_at < 2 * DAY) news.push(line("Your check-in", outcomeWords(mine), "", () => openTarget(target)));
  return [...news, ...reports];
}

/** On the advanced screen it is on duty in the control room. */
const [PIGEON, ITS_DOUBLE] = ADVANCED ? ["#headset-pigeon", "#pigeon"] : ["#pigeon", "#headset-pigeon"];
for (const drawn of document.querySelectorAll(".pigeon use")) drawn.setAttribute("href", PIGEON);
const pigeon = (asleep, which = PIGEON) => draw("svg", { viewBox: "0 0 132 100", class: asleep ? "pigeon asleep" : "pigeon", "aria-hidden": "true" }, draw("use", { href: which }));

/** The pigeon, with the sun or the moon above it. Pressing the pigeon leads to the other screen, where its double lives. Under the mouse
 *  that one is shown. */
function pigeonButton(asleep) {
  const words = ADVANCED ? "Back to the basic screen" : "Show the advanced screen";
  const double = pigeon(asleep, ITS_DOUBLE);
  double.classList.add("double");
  const bird = make("button", { type: "button", className: "pigeon-button", title: words, ariaLabel: words, onclick: switchLevel }, pigeon(asleep), double);
  return make("div", { className: "scene" }, bird, skyButton());
}

/** The page starts again under a mouse that is still on the pigeon. Showing the double at once
 *  would look like a flicker, so it waits until the mouse has really left (theme.js). */
function switchLevel(event) {
  if (event.detail) sessionStorage.setItem("switched at", `${event.screenX} ${event.screenY}`); // not from the keyboard
  changeView("level", ADVANCED ? "simple" : "advanced");
}
addEventListener("pointermove", (event) => {
  if (!("switched" in document.documentElement.dataset) || event.target.closest?.(".pigeon-button")) return;
  // Without a real move, this only comes from the page being drawn under the mouse.
  if (`${event.screenX} ${event.screenY}` !== switchedAt) delete document.documentElement.dataset.switched;
});

/** The sun by day, the moon by night: pressing it changes the colours. */
function skyButton() {
  const night = THEME === "dark";
  const words = night ? "Light colours" : "Dark colours";
  return make("button", { type: "button", className: "sky-button", title: words, ariaLabel: words, onclick: () => changeView("theme", night ? "light" : "dark") },
    lineIcon(night ? "M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z" : "M12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"));
}

/** The same panel at the top of both screens, so that nothing jumps when one changes over. */
function drawStatusPanels() {
  if (!state) return;
  const { status, name, stats, detail: why } = state.radio;
  const reachable = $("banner").hidden;
  const ready = reachable && status === "connected";
  const low = ready && stats?.battery_mv < 3500;
  const missing = reachable && noRadio();
  // The basic screen has a line for this above its list.
  const helping = ADVANCED && emergency?.people.find((p) => p.help);
  const [word, detail] = helping
    ? [`${helping.name} needs help`, "Press to read it"]
    : missing
    ? ["No radio yet", "Let’s connect it"]
    : !reachable
    ? ["Can’t reach the computer", "Is it on, and is this phone on the home Wi-Fi?"]
    : ready && state.looking_around
      ? ["Simulation", "None of this is real"]
    : ready
      ? ["Ready", low ? "The radio’s battery is low. Plug it in." : `Connected to ${name}${state.simulated ? ", which is simulated" : ""}`]
      : [status === "connecting" ? "Looking for the radio…" : "Radio not connected", /different radio/.test(why) ? why : "Meshy keeps trying"];
  const key = [word, detail].join("|");
  for (const box of document.querySelectorAll(".status-panel")) {
    if (box.dataset.key === key) continue; // so that it is read aloud only when it changes
    box.dataset.key = key;
    for (const [name_, on_] of [["ready", ready && !low], ["alarm", Boolean(helping)]]) box.classList.toggle(name_, on_);
    // The way home from anywhere: beside the list, no other button is needed for it.
    const words = make("button", { type: "button", className: "words", title: helping ? "Read it" : ADVANCED ? "My equipment" : "Home", onclick: helping ? showPeople : ADVANCED ? () => openPage("home") : goHome }, make("span", { role: "status" }, make("b", { textContent: word }), make("small", { textContent: detail })));
    const fix = make("button", { type: "button", className: "secondary", textContent: missing ? "Connect my radio" : "Help me fix it", onclick: () => (missing ? showGuide("radio", {}, true) : showGuide(reachable ? "fix" : "unreachable")) });
    box.replaceChildren(words, pigeonButton(!ready), ...((missing ? ADVANCED : !reachable || (!ready && status !== "connecting")) ? [fix] : []));
  }
}

/** Practising is for everyone, so it is here and not on the advanced screen: how long ago it
 *  was, and now or later. */
function drawPractise() {
  const box = $("practise");
  const { practice, target, active, people } = emergency;
  const { last_success: success, last_try: last, due, remind_at: next } = practice;
  // Only when it is time, or while one has no answer yet. When the next one is, is in the settings.
  // With nobody to write to, or while something is really going on, it would be in the way.
  const waiting = last && !last.answer && now() - last.created_at < 2 * DAY;
  box.hidden = !target?.can_send || active || people.some((p) => p.help) || !(waiting || (due && success));
  if (box.hidden || box.contains(document.activeElement)) return;
  box.classList.toggle("due", due);
  const later = make("select", { ariaLabel: "Remind me to practise in" }, make("option", { value: "", textContent: "Remind me in…" }), ...PERIODS.map(([n, words]) => make("option", { value: n, textContent: words })));
  later.onchange = async () => {
    const words = later.selectedOptions[0].textContent;
    try {
      emergency = await api("PUT", "/emergency", { days: Number(later.value) });
      toast(`Meshy reminds you in ${words}.`);
    } catch (error) {
      toast(error.message);
    }
    later.blur();
    drawPlain();
  };
  box.replaceChildren(
    make("h2", { id: "practise-title", textContent: due ? "Time to practise" : "Practice" }),
    make("p", {}, ...(success ? ["Your last practice was ", make("b", { textContent: daysAgo(success.at) }), "."] : ["You have not practised yet. Try it once, so that you know it works."])),
    ...(last && !last.answer ? [quiet(`Latest try, ${ago(last.created_at)}: ${outcomeWords(last)}`)] : []),
    ...(!due && next ? [quiet(`Next reminder: ${new Date(next * 1000).toLocaleDateString([], { day: "numeric", month: "long" })}.`)] : []),
    make("div", { className: "practise-now" }, make("button", { type: "button", className: due ? "primary" : "secondary", textContent: "Practise now", data: { focus: "practise" }, onclick: () => showGuide("practice") }), later));
}
