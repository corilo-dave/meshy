"use strict";

// Bulletins stay in sight. They are pinned above the chat and always show how things are now, with
// what changed before. The chat itself only has a line for each change, which leads to the pinned one.
// Loaded before app.js, which provides the helpers used here.

const FEW_PINNED = 3; // more than this wait behind a button
let openPin = null; // the bulletin that is open, by its first version, which an update keeps
let allPinned = false;

const pinnedHere = () => services.filter((s) => s.conversation_id === current && !isBlip(s) && !s.ended);
const pinKey = (s) => s.history[0].id;
const pinTitle = (s) => (s.kind === "weather" ? reportWords(s) : stateText(s.kind, s.values));

/** What is different in a version, in words, compared with the one before. */
function changeWords(before, after) {
  const [a, b] = [before.values, after.values];
  const words = [];
  const quoted = (text) => `“${text}”`;
  if (a.title !== b.title && b.title) words.push(`now called ${quoted(b.title)}`);
  if (before.kind !== after.kind) words.push(after.kind === "alert" ? "now an alert" : "no longer an alert");
  if (a.state !== b.state && b.state) words.push(`now: ${stateText(after.kind, b)}`);
  if (after.kind === "weather" && reportWords(before) !== reportWords(after)) words.push(reportWords(after));
  if (placeWords(before.place) !== placeWords(after.place)) words.push(placeWords(after.place) ? `at ${placeWords(after.place)}` : "without a place in words");
  if (String(before.position) !== String(after.position)) {
    const at = (p) => ({ lat: p[0], lon: p[1] });
    words.push(!after.position ? "taken off the map" : !before.position ? "put on the map" : `moved ${kilometres(distance(at(before.position), at(after.position)))}`);
  }
  if ((a.within ?? 0) !== (b.within ?? 0)) words.push(b.within ? `now reaches about ${kilometres(b.within)}` : "now just this spot");
  if ((a.note ?? "") !== (b.note ?? "")) words.push(b.note ? quoted(b.note) : "details removed");
  if ((a.symbol ?? "") !== (b.symbol ?? "")) words.push("another pin");
  if ((a.colour ?? "") !== (b.colour ?? "")) words.push("another colour");
  if (before.valid !== after.valid || !words.length) words.push(after.valid ? `${words.length ? "" : "still true, "}until ${when(after.at + after.valid * 3600)}` : `${words.length ? "" : "still true, "}until it is removed`);
  return words.join(", ");
}

/** What a message did: which bulletin it is about, and in what words. */
function changeOf(m) {
  const s = [...services, ...removed].find((one) => one.history.some((v) => v.id === m.id));
  const at = s?.history.findIndex((v) => v.id === m.id) ?? -1;
  const version = { ...m.service, at: m.created_at };
  const title = pinTitle(m.service);
  if (at > 0) return { s, title: pinTitle(s.history[at - 1]), did: "changed", words: changeWords(s.history[at - 1], version) };
  const place = placeWords(m.service.place);
  return { s, title, did: m.service.kind === "alert" ? "sent an alert" : "added", words: [m.service.kind === "weather" ? "" : place, m.service.values.note].filter(Boolean).join(", ") };
}

/** The line in the chat. Pressing it opens the pinned bulletin, as it is now. */
function changeNote(m) {
  const { s, title, did, words } = changeOf(m);
  const by = m.direction === "out" ? "You" : who(m.sender_name) || conversation()?.title || "Somebody";
  const line = make("button", { type: "button", className: `bubble bulletin-note change-note${m.service.kind === "alert" ? " alert" : ""}`, title: "Show it as it is now", onclick: () => (s ? openPinned(s) : toast("This bulletin has ended.")) },
    reportIcon(m.service.kind, m.service.values), make("span", {}, `${by} ${did} `, make("b", { textContent: title }), words ? `${did === "changed" ? ": " : " · "}${words}` : ""));
  const onIt = () => (ADVANCED && s?.position && !s.ended && !s.removed ? { report: s } : null);
  tieToMap(line, onIt).dataset.message = m.id;
  return line;
}

/** One line for the list of chats. */
function changeLine(m) {
  const { title, did, words } = changeOf(m);
  return did === "changed" ? `${title}: ${words}` : reportWords(m.service);
}

/** Earlier versions, the latest first. */
function versionList(s) {
  if (s.history.length < 2) return [];
  const rows = s.history.map((v, i) => make("li", {}, make("small", { textContent: when(v.at) }), make("span", { textContent: i ? capital(changeWords(s.history[i - 1], v)) : `Added: ${pinTitle(v)}` }))).reverse();
  return [make("details", { className: "versions" }, make("summary", { textContent: `What changed (${s.history.length - 1})` }), make("ul", {}, ...rows))];
}

function drawPinned() {
  const box = $("pinned");
  const all = current ? pinnedHere() : [];
  box.hidden = !all.length;
  const focused = box.contains(document.activeElement) && document.activeElement.dataset.focus;
  const opened = [...box.querySelectorAll(".versions")].some((one) => one.open);
  const rows = allPinned || all.length <= FEW_PINNED + 1 ? all : all.slice(0, FEW_PINNED);
  const open = all.find((s) => pinKey(s) === openPin);
  if (open && !rows.includes(open)) rows.push(open);
  box.replaceChildren(...rows.map((s) => {
    const on_ = s === open;
    const ends = s.valid ? `until ${when(s.until)}` : "";
    const about = [placeWords(s.place), s.values.within ? kilometres(s.values.within) : "", ends].filter(Boolean).join(" · ");
    const head = make("button", { type: "button", className: "pinned-head", ariaExpanded: String(on_), data: { focus: `pin ${pinKey(s)}` }, onclick: () => {
      openPin = on_ ? null : pinKey(s);
      drawPinned();
      lightPinned(s, !on_);
    } }, reportIcon(s.kind, s.values), make("b", { textContent: pinTitle(s) }), make("small", { textContent: about }));
    tieToMap(head, () => (ADVANCED && s.position ? { report: s } : null));
    const item = make("section", { className: `pinned-one${s.kind === "alert" ? " alert" : ""}${on_ ? " open" : ""}` }, head);
    if (on_) item.append(make("ul", { className: "services" }, reportRow(s, (before) => showBulletinForm({ ...before, fixed: true }))));
    return item;
  }), ...(all.length > rows.length || (allPinned && all.length > FEW_PINNED + 1) ? [make("button", { type: "button", className: "plain", textContent: allPinned ? "Show fewer" : `Show all ${all.length} bulletins`, data: { focus: "all pins" }, onclick: () => {
    allPinned = !allPinned;
    drawPinned();
  } })] : []));
  if (opened) for (const one of box.querySelectorAll(".versions")) one.open = true;
  if (focused) box.querySelector(`[data-focus="${CSS.escape(focused)}"]`)?.focus();
}

/** An open map follows: the bulletin that is opened is lit, and let go when it is closed. */
function lightPinned(s, on) {
  if (ADVANCED && s.position && mapOpen() && isSelected({ report: s }) !== on) selectOnMap({ report: s });
}

/** Opens it where it is pinned. What has ended or was removed is only in the lists. */
function openPinned(s) {
  if (s.ended || s.removed || s.conversation_id !== current) return BULLETINS ? showBulletin(s) : toast(s.removed ? "It was removed." : "It has ended.");
  openPin = pinKey(s);
  drawPinned();
  lightPinned(s, true);
  $("pinned").querySelector(".open")?.scrollIntoView({ block: "nearest" });
}
