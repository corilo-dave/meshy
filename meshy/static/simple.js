"use strict";

// The simple level: one screen with the people, groups and channels, what one comes for
// (tell.js), and one button for everything else, which opens the guide. No menus. Loaded
// before app.js, which provides the helpers used here.

const FEW = 6; // more people than this wait behind "Show everyone"
let everyoneShown = false;
const roomForHome = matchMedia("(min-width: 48rem)"); // as in simple.css

/** On a phone it is all one page. Beside the list there is room for a home page. */
function placeButtons() {
  if (ADVANCED) {
    // The list of the equipment is beside its page, and on a phone at the top of it.
    const parts = [$("radio-list"), $("device-panels")];
    if (roomForHome.matches) $("side-equipment").append(...parts);
    else {
      $("home-page").prepend(parts[0]);
      $("home-page").append(parts[1]);
    }
    $("list").append($("plain-foot"));
    $("cards").after($("offline-box"));
    drawSides();
    return drawHome();
  }
  // Without a radio there is only one thing to do, and it goes where one looks first.
  if (roomForHome.matches) $("my-circle").before($("plain-start"));
  else $("plain-invites").after($("plain-start"));
  drawPlain();
}
roomForHome.addEventListener("change", placeButtons);

/** Without a radio nothing else can work, so nothing else is shown (simple.css). */
function drawStart() {
  const box = $("plain-start");
  box.hidden = !noRadio();
  if (box.hidden || box.children.length) return;
  box.append(make("h2", { textContent: "Start with your two-way radio" }),
    say("Meshy sends your messages from radio to radio, without phone network or internet. So first it needs a two-way radio (a transceiver): one that sends as well as it listens."),
    big("Set up my two-way radio", beginSetup),
    make("div", {}, choice("What is this for?", "One family’s evening, in a minute", () => watchSlides("radio", "/story")), lookChoice()));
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

function badgeFor(kind, name, id, people) {
  if (kind === "people" && pigeonsOn()) return pigeonFace(name, id);
  if (kind === "groups") return groupFace(id, people);
  if (kind === "channels") return make("span", { className: "face hash", textContent: "#", ariaHidden: "true" });
  const tint = [...name].reduce((sum, letter) => sum + letter.codePointAt(0), 0) % 4;
  return make("span", { className: `face tint${tint}`, textContent: initialsOf(name), ariaHidden: "true" });
}

/** A group is three small circles, so that nobody takes it for a person (the owner's wish). They
 *  are people who were heard in it, and empty as long as there are fewer. */
function groupFace(id, known) {
  const people = known ?? (circles.find((c) => c.id === id) ?? myNodes.find((node) => node.id === id))?.people ?? [];
  const small = (p, i) => {
    if (!p) return make("i", { className: `tint${i + 1}` });
    return pigeonsOn() ? make("i", {}, pigeonHead(p.public_key?.slice(0, 16) ?? pigeonId(p.name))) : make("i", { className: `tint${i + 1}`, textContent: initialsOf(p.name).slice(0, 1) });
  };
  return make("span", { className: "face many", ariaHidden: "true" }, ...[0, 1, 2].map((i) => small(people.filter((p) => p.in)[i], i)));
}

function plainRow(kind, item) {
  const today = item.at && dayName(item.at) === "Today";
  const button = make(
    "button",
    { type: "button", className: `who${item.unread ? " unread" : ""}${item.id === current ? " current" : ""}`, data: { focus: item.id }, onclick: () => (item.person ? startDirect(item.person) : openChat(item.id)) },
    badgeFor(kind, item.name, kind === "groups" ? item.id : undefined),
    make("b", {}, ...withRadio(kind === "channels" ? item.name.replace(/^#/, "") : item.name, item.radio)),
    make("small", { textContent: item.at ? (today ? clock(item.at) : dayName(item.at)) : "" }),
    make("span", { className: "news", textContent: item.text || "Say hello" }),
  );
  if (item.unread) button.append(make("i", { className: "new", ariaLabel: `${item.unread} new` }));
  return make("li", {}, button, ...circleMark(kind === "people" ? inMyCircle(item.id.slice(3)) : isMine(item.id)));
}

let asked = false; // for a radio, once each time the page is opened

function drawPlain() {
  if (ADVANCED || !state) return;
  if (noRadio() && !asked && emergency) {
    asked = true;
    if (!location.hash) beginSetup();
  }
  drawStatusPanels();
  drawStart();
  const focused = focusedIn($("plain"));
  const { people, groups, channels } = whoAndWhere();
  // Calls for help stay above the list, where they are seen from any chat.
  const news = plainNews();
  const urgent = news.filter((line) => line.classList.contains("needs-help"));
  // The list starts low, on a laptop too, so say at the top who wrote. Channels can wait.
  const wrote = [...people, ...groups].filter((item) => item.unread);
  if (wrote.length) urgent.push(plainLine(`New from ${listed.format(wrote.length > 3 ? [...wrote.slice(0, 2).map((item) => item.name), `${wrote.length - 2} more`] : wrote.map((item) => item.name))}`, wrote[0].text, "", () => openChat(wrote[0].id)));
  urgent.push(...regionNews(), ...addingNews(), ...updateNews()); // at the top: below the form, nobody found it
  $("plain-urgent").replaceChildren(...urgent);
  $("plain-news").replaceChildren(...news.filter((line) => !urgent.includes(line)), ...bulletinsNow());
  const parts = [];
  const section = (kind, items, ...more) => {
    parts.push(make("section", {}, headingWithTool(kind), ...(items.length ? [make("ul", {}, ...items.map((item) => plainRow(kind, item)))] : [quiet(kind === "people" ? "Nobody yet." : "None yet.")]), ...more));
  };
  const few = everyoneShown || people.length <= FEW + 1 ? people : people.slice(0, FEW);
  const more = make("button", { type: "button", className: "plain", textContent: `Show all ${people.length} people`, data: { focus: "everyone" } });
  more.onclick = () => {
    everyoneShown = true;
    drawPlain();
  };
  section("people", few, ...(few.length < people.length ? [more] : []));
  section("groups", groups);
  section("channels", channels);
  $("plain-rows").replaceChildren(...parts);
  drawTopCards();
  drawTell();
  drawManaged();
  if (emergency) drawTwo();
  drawCircles();
  refocus($("plain"), focused);
  refreshGuide();
}

/** Me and my circle: whom one thinks of first. The advanced level also has the equipment. Each
 *  opens its own page. */
function drawTopCards() {
  const { practice, people } = emergency ?? {};
  const chosen_ = myCircle();
  const circle = wholeCircle();
  const words = circle ? middleWords(circle)[1].replace(" have", "").replace("Nobody has answered yet", "No answer yet") : "";
  const helping = people?.some((p) => p.help);
  // The words say what the colour means: what is new comes first, and then who counts on us.
  const news = helping ? "Somebody needs help" : !chosen_.length ? "Not chosen yet" : circle?.mentioned_at ? "You were mentioned" : circle?.unread ? `${circle.unread} new` : asks.length ? "Somebody counts on you" : circle?.message ? words : practice.due ? "Time to practise" : "Ready";
  // A title and one line: what matters most just now. The rest is on the page that it opens.
  const card = (className, picture_, title, line, onclick, more = "") => make("button", { type: "button", className: `top-card ${className}`, title: more, data: { focus: `card ${title}` }, onclick }, picture_, make("b", { textContent: title }), make("small", { textContent: line }));
  const mine = chosen_.length > 1 ? make("span", { className: "face tint1", textContent: chosen_.length, ariaHidden: "true" }) : !chosen_.length ? make("span", { className: "face", textContent: "?", ariaHidden: "true" }) : chosen_[0].id.startsWith("dm-") ? badgeFor("people", chosen_[0].title, chosen_[0].id.slice(3, 19)) : groupFace(chosen_[0].id);
  const { stats, status } = state.radio;
  const low = stats?.battery_mv < 3500;
  const lost = state.people.devices.some((d) => d.problem);
  const equipment = () => card(`equipment-card${status !== "connected" || low || lost ? " due" : ""}`, lineIconFace("M12 9v12M8 21h8M8.5 10.5a4.5 4.5 0 0 1 0-6M15.5 4.5a4.5 4.5 0 0 1 0 6M5.5 13a8.5 8.5 0 0 1 0-11M18.5 2a8.5 8.5 0 0 1 0 11"), "Equipment", status !== "connected" ? RADIO[status] : low ? "Battery low" : lost ? "One does not answer" : stats ? `${(stats.battery_mv / 1000).toFixed(2)} V` : RADIO[status], () => openPage("home"));
  // In Advanced, the chats are beside Me. So its card says what is new there, also while another panel is open.
  const fresh = ADVANCED ? freshChats().length : 0;
  const focused = focusedIn($(ADVANCED ? "cards" : "plain-cards"));
  $(ADVANCED ? "cards" : "plain-cards").replaceChildren(
    card("me-row", badgeFor("people", myName() || "Me", "me"), ADVANCED ? "Me & chats" : "Me", fresh ? `${fresh} new` : myName() || "Add your name", chooseMe),
    card(`circle-card${helping || circle?.mentioned_at || circle?.unread ? " new" : ""}`, make("div", { className: "ring" }, ...(circle ? [ringOf(circle)] : []), mine), "My circle", news, showCircle, chosen_.length ? circleNames() : ""),
    ...(ADVANCED ? [equipment()] : []));
  refocus($(ADVANCED ? "cards" : "plain-cards"), focused);
}
const lineIconFace = (d) => make("span", { className: "face device" }, lineIcon(d));

/** On a phone a page of its own. On a wide screen it is what the main area shows by itself. */
function showCircle() {
  if (roomForHome.matches && !ADVANCED) return goHome();
  openPage("circle");
}
$("leave-circle").onclick = leaveHome;
$("circle-help").onclick = showCircleHelp;

const plainLine = (title, detail, className, onclick) => make("button", { type: "button", className: `line ${className}`, data: { focus: `line ${title}` }, onclick }, make("b", { textContent: title }), make("span", { textContent: detail }));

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

/** What is happening around here, in one line: one's own people come first on this page (the owner's
 *  feedback). Alerts are above, with the calls for help. Nothing is shown when nothing is reported. */
function bulletinsNow() {
  const all = services.filter((s) => openBulletin(s) && s.kind !== "alert");
  // Without this, hiding the only one could not be undone.
  const hidden = removed.some((s) => s.removed === "here" && !isBlip(s));
  if (!all.length) return hidden ? [plainLine("Bulletins", "Some are hidden", "", () => showGuide("reports"))] : [];
  const mine = all.find((s) => s.mine && (askAgain(s) || reportNews(s)[1] === "late"));
  const words = mine ? `${askAgain(mine) ? "Is yours still true?" : "Yours may not have arrived:"} ${reportWords(mine)}` : listed.format(all.length > 2 ? [reportWords(all[0]), `${all.length - 1} more`] : all.map(reportWords));
  return [plainLine(`${countWords(all.length, "bulletin", "bulletins")} nearby`, words, mine ? "due" : "", () => showGuide("reports"))];
}

/** What matters now, above everything else: calls for help, alerts, and your check-in. */
function plainNews() {
  const reports = services.filter((s) => openBulletin(s) && s.kind === "alert").map(bulletinLine);
  if (!myCircle().length) return reports;
  const { mine, people } = emergency;
  const line = plainLine;
  const helping = people.filter((p) => p.help);
  const news = helping.map((p) => line(`${p.name} needs help`, `${p.help.text} · ${ago(p.help.at)}`, "needs-help", () => openTarget(p.help.conversation_id)));
  if (mine && !told && now() - mine.created_at < 2 * DAY) news.push(line("Your check-in", outcomeWords(mine), "", showCircle));
  return [...news, ...reports];
}

/** On the advanced screen it is on duty in the control room. */
const [PIGEON, ITS_DOUBLE] = ADVANCED ? ["#headset-pigeon", "#pigeon"] : ["#pigeon", "#headset-pigeon"];
for (const drawn of document.querySelectorAll(".pigeon use")) drawn.setAttribute("href", PIGEON);
const pigeon = (asleep, which = PIGEON) => draw("svg", { viewBox: "0 0 132 100", class: asleep ? "pigeon asleep" : "pigeon", "aria-hidden": "true" }, draw("use", { href: which }));

/** The pigeon, with the sun or the moon above it. It leads to the other screen, where its double lives: one holds
 *  it, in both directions, so that nobody changes over by accident (the owner's wish). */
function pigeonButton(asleep) {
  const words = ADVANCED ? "Hold for the basic screen" : "Hold for the advanced screen";
  const double = pigeon(asleep, ITS_DOUBLE);
  double.classList.add("double");
  const bird = make("button", { type: "button", className: "pigeon-button", title: words, ariaLabel: ADVANCED ? "Show the basic screen" : "Show the advanced screen", onclick: (event) => event.detail || switchLevel() }, pigeon(asleep), double, ...(ADVANCED ? [make("b", { className: "level-name", textContent: "Advanced" })] : []));
  if (justChanged) bird.classList.add("arrived");
  holdPigeon(bird);
  return make("div", { className: "scene" }, bird, skyButton());
}

const PIGEON_HOLD = 1500; // as long as it takes to put on the headset, or to take it off (simple.css)
const switchLevel = () => {
  sessionStorage.setItem("changed over", "yes");
  changeView("level", ADVANCED ? "simple" : "advanced");
};
// The page starts again, and goes on where the last one stopped: the disc is still there, and then fades.
let justChanged = sessionStorage.getItem("changed over") !== null;
sessionStorage.removeItem("changed over");
setTimeout(() => (justChanged = false), 2000);

/** While it is held, a disc grows behind the pigeon, and once it is full the headset is on. On the way back the disc
 *  shrinks, and once it is gone the headset is off. A short press says how it works.
 *  A keyboard or a screen reader sends a click without a pointer, which changes at once. */
function holdPigeon(bird) {
  const start = (down) => {
    if (down.button !== 0 || bird.classList.contains("holding")) return;
    bird.classList.remove("arrived"); // or its animation would go on in place of this one
    bird.classList.add("holding");
    const ends = ["pointerup", "pointercancel", "blur"];
    const end = () => {
      clearTimeout(timer);
      bird.classList.remove("holding");
      for (const name of ends) removeEventListener(name, letGo); // of the window: the panel may be drawn again meanwhile
    };
    const letGo = () => {
      end();
      toast(ADVANCED ? "Hold the pigeon until its headset is off. That leads back to Basic." : "Hold the pigeon until it has its headset on. That opens the advanced screen.");
    };
    const timer = setTimeout(() => {
      end();
      bird.classList.add("held"); // as it will be there, until the page is
      switchLevel();
    }, PIGEON_HOLD);
    for (const name of ends) addEventListener(name, letGo);
  };
  bird.onpointerdown = start;
  // As in holdChoice: a finger never keeps still, and a long press would bring up a menu.
  bird.addEventListener("touchstart", (event) => event.cancelable && event.preventDefault(), { passive: false });
  bird.oncontextmenu = (event) => event.preventDefault();
}

/** The sun by day, the moon by night: pressing it changes the colours. */
function skyButton() {
  const night = THEME === "dark";
  const words = night ? "Light colours" : "Dark colours";
  return make("button", { type: "button", className: "sky-button", title: words, ariaLabel: words, onclick: () => changeView("theme", night ? "light" : "dark") },
    lineIcon(night ? "M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z" : "M12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"));
}

/** The first time on the advanced screen: where one is, and that the pigeon leads back (the owner's wish).
 *  It stays until somebody answers it, on this device, and never beside a call for help. */
function drawLevelNote() {
  const box = $("level-note");
  box.hidden = !ADVANCED || noRadio() || localStorage.getItem("knows advanced") !== null || Boolean(emergency?.people.some((p) => p.help));
  if (box.hidden || box.children.length) return;
  const known = () => localStorage.setItem("knows advanced", "yes");
  box.append(make("b", { textContent: "You’re on the advanced screen" }),
    make("p", { textContent: "It has the map, your equipment and more detail. Hold the pigeon at the top to change between Basic and Advanced." }),
    make("div", {}, make("button", { type: "button", className: "secondary", textContent: "Back to Basic", onclick: () => {
      known();
      changeView("level", "simple");
    } }), make("button", { type: "button", className: "primary", textContent: "Stay here", onclick: () => {
      known();
      box.hidden = true;
    } })));
}

/** The same panel at the top of both screens, so that nothing jumps when one changes over. */
function drawStatusPanels() {
  if (!state) return;
  drawLevelNote();
  const { status, name, stats, detail: why } = state.radio;
  const reachable = $("banner").hidden;
  const ready = reachable && status === "connected";
  const low = ready && stats?.battery_mv < 3500;
  const missing = reachable && noRadio();
  // The basic screen has a line for this above its list.
  const helping = ADVANCED && emergency?.people.find((p) => p.help);
  const [word, detail] = offline
    ? ["Offline", `As it was ${since(offlineCopy.at).replace(", ", "\n")}`] // the time, and below it how long ago
    : helping
    ? [`${helping.name} needs help`, "Press to read it"]
    : missing
    ? ["No radio yet", "Let’s connect it"]
    : !reachable
    ? ["Can’t reach the computer", "Is it on, and is this phone on the home Wi-Fi?"]
    : ready && state.looking_around
      ? ["Simulation", "None of this is real"]
    : ready
      ? [ADVANCED ? "Radio connected" : "Ready", low ? "The radio’s battery is low. Plug it in." : `${ADVANCED ? name : `Connected to ${name}`}${state.simulated ? ", which is simulated" : ""}`]
      : [status === "connecting" ? "Looking for the radio…" : "Radio not connected", /different radio/.test(why) ? why : "Meshy keeps trying"];
  const key = [word, detail].join("|");
  for (const box of document.querySelectorAll(".status-panel")) {
    if (box.dataset.key === key) continue; // so that it is read aloud only when it changes
    box.dataset.key = key;
    for (const [name_, on_] of [["ready", ready && !low], ["alarm", Boolean(helping)]]) box.classList.toggle(name_, on_);
    // Only a call for help can be pressed. It led home otherwise, and the cards do that (the owner's feedback).
    const words = make(helping ? "button" : "div", { className: "words", ...(helping ? { type: "button", title: "Read it", onclick: showCircle } : {}) }, make("span", { role: "status" }, make("b", { textContent: word }), make("small", { textContent: detail })));
    const fix = offline ? make("button", { type: "button", className: "secondary", textContent: "Try to connect", onclick: () => {
      toast("Looking for the computer. Meshy also does that by itself.");
      connect();
    } }) : make("button", { type: "button", className: "secondary", textContent: missing ? "Connect my radio" : "Help me fix it", onclick: () => (missing ? beginSetup() : showGuide(reachable ? "fix" : "unreachable")) });
    box.replaceChildren(words, pigeonButton(!ready), ...((offline || (missing ? ADVANCED : !reachable || (!ready && status !== "connecting"))) ? [fix] : []));
  }
}
