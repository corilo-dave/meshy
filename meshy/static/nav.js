"use strict";

// Where one is, and how one gets somewhere else. This is the only file that touches the address, the
// browser's history and which page shows. Loaded right after base.js.
//
// There are three layers, and each has one place that says what is open:
//   a page   `where`, from the address: the list, a chat, the circle, the equipment, … One at a time.
//   a sheet  a page on top of it, for one thing (openSheet). Sheets lead to sheets, and back.
//   the map  a panel beside the page, or over it on a small screen (showPanel).
// To go somewhere:  openPage(name), openChat(id), showGuide(step), openSheet(title, ...)
// To leave:         leavePage(): a button or gesture of the person, back to the list
//                   goHome(): at once, when something else comes next
//                   closeSheet(): the page below is what one wants to see now

const wide = matchMedia("(min-width: 72rem)"); // room for the map beside the page. As in app.css
const roomForHome = matchMedia("(min-width: 48rem)"); // room for a page beside the list. As in simple.css

// The history. Each entry knows how `deep` it is, so that one can leave in one go, and the address
// `below` it, so that one that a closed sheet left behind is used again and not piled up.

const entry = () => history.state ?? {};
const addEntry = (facts, address) => history.pushState({ ...entry(), ...facts, deep: (entry().deep ?? 0) + 1, below: location.hash }, "", address);
const changeEntry = (facts, address) => history.replaceState({ ...entry(), ...facts }, "", address);
const isLeftOver = () => Boolean(entry().deep) && entry().below === location.hash && !entry().sheet && !entry().step;
const nextEntry = (facts, address) => (isLeftOver() ? changeEntry : addEntry)(facts, address);

// Pages

const PAGES = ["circle", "home", "settings", "guide"]; // "home" is the equipment

/** What the address says: {page, id}. The page is "" for the list, or one of those, "chat" or "bulletin". */
function readAddress() {
  let name = location.hash.slice(1);
  try {
    name = decodeURIComponent(name);
  } catch {
    name = ""; // somebody typed it
  }
  if (name === "map") name = "home"; // where the map was before it was a panel
  if (!name || name === "people" || (name === "home" && !ADVANCED)) return { page: "", id: null };
  if (PAGES.includes(name)) return { page: name, id: null };
  if (name.startsWith("bulletin-")) return ADVANCED ? { page: "bulletin", id: Number(name.slice(9)) } : { page: "", id: null };
  return { page: "chat", id: name };
}
let where = { page: "", id: null };
const isAt = (page) => where.page === page;

/** Shows what the address says. Everything that opens or leaves a page ends here. */
function followAddress() {
  closeSheet();
  where = readAddress();
  $("app").dataset.at = where.page; // the styles show that page, and so never two
  uncover();
  reading = isAt("bulletin") ? { id: where.id } : null;
  showGuidePane(isAt("guide"));
  drawSettings();
  drawRows();
  if (!isAt("chat")) {
    drawHome();
    refreshHome(0);
  }
  if (isAt("home") && state) {
    drawFacts();
    drawSignals();
    reload().catch(() => {}); // the last check for messages is not sent live
  }
  drawBulletins();
  if (reading) centreOnReport(readingNow());
  changeChat(where.id && isAt("chat") ? where.id : null);
}

/** Opens a page or a chat. From one page to another it takes its place, so the way back stays short. */
function openPage(name) {
  closeSheet();
  if (location.hash === `#${name}`) return;
  const facts = { sheet: false, step: false };
  if (location.hash) changeEntry(facts, `#${name}`);
  else nextEntry(facts, `#${name}`);
  followAddress();
}

/** To the list, at once. Going back in the history takes a moment, and would undo what comes next. */
function goHome() {
  closeSheet();
  if (!location.hash) return;
  changeEntry({ sheet: false, step: false }, "/");
  followAddress();
}

let leaving = 0;
/** To the list, by a button. It goes back, so that the phone's gesture does not open the page again. */
function leavePage() {
  const { deep } = entry();
  if (!deep) return goHome();
  clearTimeout(leaving);
  leaving = setTimeout(haveLeft, 1000); // should the browser have nothing to go back to
  history.go(-deep);
}

function haveLeft() {
  clearTimeout(leaving);
  leaving = 0;
  if (location.hash) changeEntry({ sheet: false, step: false }, "/"); // this page was the first
  followAddress();
}

addEventListener("popstate", () => {
  if (leaving) return haveLeft();
  const onSheet = $("sheet").open;
  if (onSheet && !entry().sheet && sheetBack()) return;
  if (location.hash === "#guide" && !onSheet) {
    if (!guide) return history.back(); // left behind by a guide that something else took the place of
    if (goneBack()) return;
  }
  followAddress();
});
addEventListener("hashchange", () => {
  const { page, id } = readAddress(); // after going back it has been followed already
  if (page !== where.page || id !== where.id) followAddress();
});

// Sheets: pages in the place of a page, for one thing at a time. They are no boxes on top of the
// page (the owner's wish): only the alarm is, because it has to interrupt. They are not in the
// address, but the phone's back gesture closes one, so each has an entry in the history.

let sheetFrom = null; // what had the focus before
let sheetsBelow = []; // those that led to this one, {title, nodes, scroll}: the arrow goes back through them

const sheetTitle = () => $("sheet-title").textContent;
/** Whether one of these is open, or led to the one that is. */
const sheetsInclude = (...titles) => $("sheet").open && [sheetTitle(), ...sheetsBelow.map((one) => one.title)].some((title) => titles.includes(title));
/** What is done is not a place to go back to: the sheet with this title, or all below. */
function forgetBelow(title = null) {
  sheetsBelow = title === null ? [] : sheetsBelow.filter((one) => one.title !== title);
  sheetButtons();
}
function renameBelow(title, now_) {
  for (const one of sheetsBelow) if (one.title === title) one.title = now_;
}

/** What a new one does to those below. One that is there already takes its old place, as after a
 *  form: so nobody goes back into what is done. Tabs are one page. */
function stackSheet(title, content) {
  const now_ = { title: sheetTitle(), nodes: [...$("sheet-body").childNodes], scroll: $("sheet").scrollTop };
  const tabs = (node) => node instanceof Element && node.classList.contains("sheet-tabs");
  const before = sheetsBelow.findIndex((one) => one.title === title);
  if (before >= 0) sheetsBelow = sheetsBelow.slice(0, before);
  else if (now_.title !== title && !(tabs(now_.nodes[0]) && tabs(content[0]))) sheetsBelow.push(now_);
}

function openSheet(title, ...content) {
  const on = $("sheet").open;
  if (on) stackSheet(title, content);
  else sheetFrom = document.activeElement;
  $("sheet-title").textContent = title;
  $("sheet-body").replaceChildren(...content);
  if (!on) {
    nextEntry({ sheet: true });
    $("sheet").show();
    $("sheet").focus(); // the page, and not its cross
  }
  $("sheet").scrollTop = 0;
  sheetButtons();
  coverPage();
}

/** One sheet back. False if there is none. */
function sheetBack() {
  const last = sheetsBelow.pop();
  if (!last) return false;
  $("sheet-title").textContent = last.title;
  $("sheet-body").replaceChildren(...last.nodes);
  $("sheet").scrollTop = last.scroll;
  sheetButtons();
  addEntry({ sheet: true });
  drawManaged(); // what it lists may have changed meanwhile
  drawDevices(); // and so may a device whose settings were on top
  refreshCheck();
  return true;
}

/** Closes it with all below, if one is open. The page under it shows. */
function closeSheet() {
  if (!$("sheet").open) return;
  sheetsBelow = [];
  if (entry().sheet) changeEntry({ sheet: false });
  $("sheet").close();
  coverPage();
  if (document.activeElement === document.body && sheetFrom?.isConnected) sheetFrom.focus();
  sheetFrom = null;
}

/** The same by the person, with its cross: it also goes back in the history. */
function leaveSheet() {
  sheetsBelow = [];
  if (entry().sheet) history.back();
  else closeSheet();
}
$("close-sheet").onclick = leaveSheet;
$("sheet-back").onclick = () => (entry().sheet ? history.back() : sheetBack() || closeSheet());

function sheetButtons() {
  // The settings of a radio are one step deeper than its page, which is then below them (the owner's wish).
  const deeper = Boolean($("sheet-body").querySelector(".settings-of"));
  $("sheet-back").hidden = !guide && !sheetsBelow.length && !deeper;
  $("sheet-help").hidden = !$("sheet-body").querySelector(".bulletins-page");
  $("close-sheet").hidden = Boolean(guide) || (deeper && !sheetsBelow.length); // the way out is back to the guide
  markSheet();
}

/** What lies below cannot be reached with the keyboard. The lists beside it can. */
function coverPage() {
  const on = $("sheet").open;
  const beside = [...(roomForHome.matches ? [$("list"), $("plain")] : []), ...(wide.matches ? [$("map")] : []), $("sheet"), $("banner")];
  for (const part of $("app").children) part.inert = on && !beside.includes(part);
  markSheet();
}

/** While the page of Me is open, Me is the one that is chosen in the list, and no chat is (app.css). */
function markSheet() {
  $("app").classList.toggle("on-page", $("sheet").open);
  $("app").classList.toggle("on-me", sheetsInclude(...Object.values(ME_TABS)));
  drawOwnCards();
}

// The panels of the advanced level. There is one, the map: beside the page, or over it on a small screen.
// Each device remembers whether it is open. On a small screen it starts closed.

const PANELS = ["map"];
let panel = null; // the one that this device wants open
let cover = null; // the one that covers a small screen
const isOpen = (name) => $("app").classList.contains(`${name}-open`);
const mapOpen = () => isOpen("map");

function drawPanels() {
  // The settings take its place for as long as they are open.
  const open = isAt("settings") ? null : wide.matches ? panel : cover;
  for (const name of PANELS) {
    $("app").classList.toggle(`${name}-open`, name === open);
    $(`open-${name}`).ariaPressed = String(name === open);
  }
  if (open !== "map") growMap(false);
}

/** Without a name, it closes whichever is open. */
function setPanel(name = null) {
  if (wide.matches) {
    panel = name;
    localStorage.setItem("panel", panel ?? "none");
  } else cover = name;
  drawPanels();
}

function showPanel(name) {
  if (!ADVANCED) return;
  if (isAt("settings")) goHome();
  setPanel(name);
  if (!wide.matches) $(`close-${name}`).focus(); // it covers the button that opened it
  if (name === "map") openMap();
}

function closePanel(name) {
  setPanel();
  $(`open-${name}`).focus();
}

function growMap(on) {
  $("app").classList.toggle("map-wide", on);
  const words = on ? "Make the map smaller" : "Make the map larger";
  $("map-grow").ariaPressed = String(on);
  $("map-grow").ariaLabel = $("map-grow").title = words;
}

/** What was just opened must be seen: a panel or a large map would cover it. */
function uncover() {
  growMap(false);
  cover = null;
  drawPanels();
}

/** Once, when the rest of the page is there (app.js). */
function startPages() {
  if (ADVANCED) {
    const saved = localStorage.getItem("panel") ?? "none";
    panel = PANELS.find((name) => saved.split(" ").includes(name)) ?? null;
    wide.onchange = () => {
      drawPanels();
      if (mapOpen()) openMap();
    };
  }
  for (const name of PANELS) {
    $(`open-${name}`).onclick = () => (isOpen(name) ? closePanel(name) : showPanel(name));
    $(`close-${name}`).onclick = () => closePanel(name);
  }
  $("chat-map").onclick = () => showPanel("map");
  $("map-grow").onclick = () => growMap(!$("app").classList.contains("map-wide"));
  for (const id of ["back", "leave-bulletin", "leave-home", "leave-circle", "close-settings", "close-guide"]) $(id).onclick = leavePage;
  $("open-settings").onclick = () => openPage("settings");
  changeEntry({ sheet: false, step: false }); // the page was loaded again, so none is open
  followAddress();
}
