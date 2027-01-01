"use strict";

// Without the computer: the help, one's circle with its practices, and its latest messages. Nothing
// can be sent, and nothing comes in. A phone refuses the usual way to keep a page (a service worker)
// for a plain address at home, so the browser keeps the page itself for a month (web.py), and what
// is shown in it is saved here, on this device. Loaded before app.js, which provides the helpers.

let offline = false;
let keepTimer = 0;
const OFFLINE_WORDS = "You are offline. This needs the computer that runs Meshy.";
const savedPlace = "saved for offline";

function savedCopy() {
  try {
    return JSON.parse(localStorage.getItem(savedPlace));
  } catch {
    return null;
  }
}
const forgetCopy = () => localStorage.removeItem(savedPlace);

/** Soon, because changes often come together. */
function keepSoon() {
  keepTimer ||= setTimeout(() => {
    keepTimer = 0;
    keepCopy().catch(() => {});
  }, 3000);
}

/** Only one's circle: no other people, groups or channels. */
async function keepCopy() {
  if (offline || !state || !emergency || state.looking_around) return;
  const before = state;
  const chats = state.conversations.filter((c) => isMine(c.id));
  const messages = {};
  for (const { id } of chats) messages[id] = await api("GET", `/conversations/${encodeURIComponent(id)}/messages?limit=${PAGE}`);
  if (offline || state !== before) return; // what came meanwhile is saved by its own turn
  const copy = {
    at: now(), emergency, messages,
    circles: { groups: circles.filter((c) => isMine(c.id)), mine: myNodes, asks: [] },
    state: {
      ...state, conversations: chats, signals: [], invites: [], alert: { ...state.alert, calls: [] }, update: { ...state.update, new: null },
      people: { ...state.people, contacts: state.people.contacts.filter((p) => inMyCircle(p.public_key)), found: [], devices: [], places: [] },
      radio: { ...state.radio, chosen: true, status: "disconnected", stats: null },
    },
  };
  try {
    localStorage.setItem(savedPlace, JSON.stringify(copy));
  } catch { // no room: the help matters more than old messages
    localStorage.setItem(savedPlace, JSON.stringify({ ...copy, messages: {} }));
  }
}

/** The slideshows, so that they also open without the computer. Each is fetched, which is enough for
 *  Chrome and Edge, and then really opened once, out of sight: an iPhone did not show what was only
 *  fetched, and Chrome keeps what is opened inside another page apart. */
async function keepPages() {
  if (keeping || localStorage.getItem("kept pages") === PAGE_VERSION) return;
  keeping = true;
  for (const name of HELP_PICTURES) helpPicture(name).loading = "eager";
  for (const page of ["/slides", "/meshy"]) {
    const frame = make("iframe", { src: page, tabIndex: -1, className: "kept-page" });
    frame.ariaHidden = "true";
    const opened = () => new Promise((done, failed) => {
      frame.onload = done;
      setTimeout(failed, 20000);
    });
    try {
      const text = await (await fetch(page, { cache: "reload" })).text();
      for (const [, file] of text.matchAll(/(?:href|src)="(\/static\/[^"]+)"/g)) await (await fetch(file)).arrayBuffer(); // all of it, or it is not kept
      const first = opened();
      document.body.append(frame);
      await first;
      const second = opened(); // what was kept before can be older
      frame.contentWindow.location.reload();
      await second;
    } catch {
      keeping = false;
      return;
    } finally {
      frame.remove();
    }
  }
  localStorage.setItem("kept pages", PAGE_VERSION);
}
let keeping = false;

/** Opens a slideshow. Without the computer it may not be on this device, and then a phone would wait
 *  for a long time and do nothing else. */
function openSlides(page) {
  if (offline) {
    toast("Opening it…");
    setTimeout(() => {
      window.stop();
      toast("This slideshow is not saved on this device yet. Open Meshy once while the computer is on.");
    }, 5000);
  }
  location.href = page;
}

let offlineCopy = null;

function goOffline() {
  const copy = savedCopy();
  if (!copy || offline) return;
  offline = true;
  offlineCopy = copy;
  sessionStorage.setItem("offline", "yes");
  if ($("sheet").open) $("sheet").close();
  ({ state, emergency } = copy);
  ({ groups: circles, mine: myNodes, asks } = copy.circles);
  services = [];
  setZone(state.utc_offset);
  $("app").classList.add("offline");
  $("login").hidden = true;
  $("app").hidden = false;
  $("banner").hidden = true;
  if (!["", "#circle", "#guide"].includes(location.hash) && !chatBy(decodeURIComponent(location.hash.slice(1)))) backToList();
  drawOffline();
  drawRadio();
  drawAlarm();
  drawList();
  drawHome();
  if (current) loadChat().catch(() => {});
  refreshGuide();
}

/** The computer answered. Everything is drawn again from what it says. */
function goOnline() {
  if (!offline) return;
  offline = false;
  offlineCopy = null;
  sessionStorage.removeItem("offline");
  $("app").classList.remove("offline");
  drawOffline();
}

/** What the page would ask the computer for, from the saved copy. */
function askCopy(method, path) {
  const chat = method === "GET" && path.match(/^\/conversations\/([^/]+)\/messages\?limit/);
  const messages = chat && offlineCopy.messages[decodeURIComponent(chat[1])];
  if (messages) return messages;
  throw new Error(OFFLINE_WORDS);
}

/** What one may need at once, and the way to all the rest, which is the same as with the computer. */
const offlineHelp = () => [
  make("div", {},
    choice("Reach the computer again", "What to look at first", () => showGuide("unreachable")),
    choice("The power is out", "What to switch off, and what to keep", () => showGuide("powerOut")),
    choice("Use the radio with this phone", "If the computer doesn’t work at all", () => showGuide("withoutPC")),
    choice("All about Meshy", "How it works, and what it does for you", () => showGuide("start"))),
  make("div", { className: "covers" },
    slidesCover("cover-pigeons", "When the pigeons fly", "How a message gets through when phones and the internet are down", "/slides"),
    slidesCover("cover-circle", "Meshy completes the circle", "What Meshy does for your family and your neighbours", "/meshy"))];

function drawOffline() {
  const box = $("offline-box");
  box.hidden = !offline;
  if (!offline) return box.replaceChildren();
  box.replaceChildren(
    make("p", { className: "warning", textContent: "Nothing can be sent or received here, and no alarm sounds." }),
    make("h2", { textContent: "Help" }), ...offlineHelp());
}

/** On the page of the circle: when one practised with each, and how it went. */
function practiceHistory() {
  const rows = emergency.practice.parts.map(({ title, last_try: last, last_success: success }) =>
    make("li", {}, bold(title), make("small", { textContent: [success ? `Answered ${since(success.at)}` : "Never answered yet", ...(last && !last.answer ? [`last tried ${since(last.created_at)}`] : [])].join(", ") })));
  return rows.length ? [make("h3", { textContent: "Practices" }), make("ul", { className: "practice-history" }, ...rows)] : [];
}
