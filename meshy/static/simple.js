"use strict";

// The simple level: one screen with the people, groups and channels, the two check-in
// buttons, and one button for everything else, which opens the guide. No menus. Loaded
// before app.js, which provides the helpers used here.

const FEW = 6; // more people than this wait behind "Show everyone"
let everyoneShown = false;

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

function drawPlain() {
  if (ADVANCED || !state) return;
  drawPlainStatus();
  const focused = document.activeElement?.dataset?.focus;
  const { people, groups, channels } = whoAndWhere();
  const parts = [...plainNews()];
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
  $("plain-to").textContent = emergency?.target?.can_send ? `Goes to ${emergency.target.title}. ` : "";
  const left = emergency ? setupLeft() : [];
  $("open-guide").textContent = left.length ? "Help me get set up" : "Help me do something else";
  $("open-guide").classList.toggle("start", left.length > 0);
  if (focused) $("plain").querySelector(`[data-focus="${CSS.escape(focused)}"]`)?.focus();
  refreshGuide();
}

/** What matters now, above everything else: calls for help, your check-in, practice. */
function plainNews() {
  if (!emergency?.target) return [];
  const { target, mine, people, practice, active } = emergency;
  const line = (title, detail, className, onclick) => make("button", { type: "button", className: `line ${className}`, data: { focus: `line ${title}` }, onclick }, make("b", { textContent: title }), make("span", { textContent: detail }));
  const helping = people.filter((p) => p.help);
  const news = helping.map((p) => line(`${p.name} needs help`, `${p.help.text} · ${ago(p.help.at)}`, "needs-help", () => openTarget(target)));
  if (mine && now() - mine.created_at < 2 * DAY) news.push(line("Your check-in", outcomeWords(mine), "", () => openTarget(target)));
  if (practice.due && !helping.length && !active && !setupLeft().length) news.push(line("Time to practise", practice.last_success ? `Last worked ${daysAgo(practice.last_success.at)}` : "Try it once, so that you know it works", "due", () => showGuide("practice")));
  return news.length ? [make("div", { className: "lines" }, ...news)] : [];
}

const pigeon = (asleep) => draw("svg", { viewBox: "0 0 132 100", class: asleep ? "pigeon asleep" : "pigeon", "aria-hidden": "true" }, draw("use", { href: "#pigeon" }));

function drawPlainStatus() {
  if (ADVANCED || !state) return;
  const { status, name, stats } = state.radio;
  const reachable = $("banner").hidden;
  const ready = reachable && status === "connected";
  const low = ready && stats?.battery_mv < 3500;
  const [word, detail] = !reachable
    ? ["Can’t reach the computer", "Is it on, and is this phone on the home Wi-Fi?"]
    : ready
      ? ["Ready", low ? "The radio’s battery is low. Plug it in." : `Connected to ${name}${state.simulated ? ", which is simulated" : ""}`]
      : [status === "connecting" ? "Looking for the radio…" : "Radio not connected", "Meshy keeps trying"];
  const box = $("plain-status");
  const key = [word, detail].join("|");
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.className = ready && !low ? "ready" : "not-ready";
  const words = make("div", { role: "status" }, make("b", { textContent: word }), make("p", { textContent: detail }));
  const fix = make("button", { type: "button", className: "secondary", textContent: "Help me fix it", onclick: () => showGuide("fix") });
  box.replaceChildren(words, ...(reachable && !ready && status !== "connecting" ? [fix] : []), pigeon(!ready));
}

function plainCheckIn(kind) {
  if (emergency?.target?.can_send) return showCheckIn(kind);
  showGuide("checkins", { then: () => showCheckIn(kind) });
}
