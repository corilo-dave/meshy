"use strict";

// A group as a circle (the owner's idea): everybody is a point on it, oneself at the bottom. One's
// own circle can have several groups and people, and then each of those is a point. The
// middle writes to all. After a message of ours, the part of the ring at
// each of them is dotted once there is a sign of somebody, and solid once all of them said "Got it".
// The words in the middle count the people who did. Never say more than that: in an emergency, somebody
// could stop looking for the others (the owner's feedback). Loaded before app.js, which provides the helpers used here.

let circles = []; // each private group
let myNodes = []; // the groups and people of one's own circle, with the last message to all of it
let wrote = []; // what they wrote to us lately, the newest first (groups.py)
let asks = []; // who has us in their circle, and is not in ours
let circlesTimer = 0;
const MOST_POINTS = 10; // more people than this are one point together

/** Several changes often come together, such as a message and its group. */
function refreshCircles(wait = 400) {
  clearTimeout(circlesTimer);
  circlesTimer = setTimeout(async () => {
    const fresh = await api("GET", "/circles").catch(() => null);
    if (!fresh) return;
    ({ groups: circles, mine: myNodes, asks, wrote } = fresh);
    keepSoon();
    drawCircles();
    if (ADVANCED) {
      drawOverview();
      drawSide();
    } else drawPlain(); // who belongs to it is in the list, too
  }, wait);
}

const RADIUS = 37; // of 100
const spotOn = (angle) => [50 + RADIUS * Math.cos(radians(angle)), 50 + RADIUS * Math.sin(radians(angle))];

/** The part of the ring at one person. */
function arc(angle, half, className) {
  const [[x, y], [p, q]] = [spotOn(angle - half), spotOn(angle + half)];
  return draw("path", { class: className, d: `M${x} ${y}A${RADIUS} ${RADIUS} 0 ${half > 90 ? 1 : 0} 1 ${p} ${q}` });
}

/** What the middle says, the most important first. */
function middleWords({ id, unread, mentioned_at: called, message, people }, own = false) {
  const inside = people.filter((p) => p.in);
  const got = inside.filter((p) => p.got).length;
  // To read and answer comes before how far our own got (the owner's wish).
  const open = own ? wrote.filter(isOpen_) : [];
  if (open.length) return [open.some((m) => m.urgent) ? "called" : "new", open.length === 1 ? `New from ${writtenBy_(open[0])}` : `${open.length} to read`];
  // For the whole circle, how far the message got comes first: what is new is in the list.
  if (!id && message?.status === "sent") {
    const [answered, all] = answeredOf(myNodes);
    return all && answered === all && myNodes.every(heardCount) ? ["complete", `All ${all} have answered`] : ["", answered ? `${answered} of ${all} have answered` : "Nobody has answered yet"];
  }
  if (called) return ["called", "You were mentioned"];
  if (unread) return ["new", `${unread} new`];
  const one = id.startsWith("dm-");
  if (!message) return ["", one ? "Write to them" : "Write to all"];
  if (message.status === "failed") return ["lost", "Not sent"];
  if (message.status === "queued") return ["", "Waiting to be sent"];
  if (!inside.length) return ["", "Nobody heard here yet"];
  if (one) return inside[0].seen ? ["complete", "They got it"] : got ? ["", "Arrived, no answer yet"] : ["", "Sent, not confirmed yet"];
  return got === inside.length ? ["complete", inside.length > 1 ? `All ${got} got it` : "They got it"] : ["", `${got} of ${inside.length} got it`];
}

// What the circle wrote: on its page, to read and to answer. The middle of the ring opens all of it, and
// writing to everybody is one step further (the owner's wish).

const isAnswered = (m) => m.replied || Boolean(m.i_got && m.i_got !== "failed");
/** What still waits for somebody here. Words without a label do so until they are read. */
const isOpen_ = (m) => !isAnswered(m) && (m.unread || m.urgent || Boolean(labelOf(writerOf(m.text).words).label));
const writtenBy_ = (m) => writerOf(m.text).writer || (m.sender ? who(m.sender) : m.title);

/** Once all that is new there was shown or answered, it is no longer new. */
function readWrote(ids) {
  for (const node of myNodes) {
    const fresh = wrote.filter((m) => m.conversation_id === node.id && m.unread);
    if (fresh.length && fresh.length === node.unread && fresh.every((m) => ids.includes(m.id))) tellRead(node.id, fresh[0].id).then(() => refreshCircles(0));
  }
}

function wroteCard(m) {
  const { writer, words } = writerOf(m.text);
  const said = labelOf(words);
  const radio = m.sender ? who(m.sender) : m.title;
  const where_ = [writer && writer !== radio ? radio : "", m.sender ? m.title : ""].filter(Boolean).join(", ");
  const tools = make("div", { className: "wrote-tools" });
  const answer = async (button, done = () => {}) => {
    button.disabled = true;
    try {
      await api("POST", `/conversations/${encodeURIComponent(m.conversation_id)}/got`, { message_ids: [m.id], client_id: uuid() });
      done();
      m.i_got = "queued"; // what the PC says comes in a moment
      readWrote([m.id]);
      drawCircles();
      refreshCircles();
    } catch (error) {
      button.disabled = false;
      toastFailed(error);
    }
  };
  /** The first time it shows what will go out, right here. */
  const explain = async (button) => {
    button.disabled = true;
    try {
      const { text } = await api("POST", `/conversations/${encodeURIComponent(m.conversation_id)}/got`, { message_ids: [m.id] });
      const once = onceOnly();
      explaining = m.id;
      const send = make("button", { type: "button", className: "primary", textContent: "Send “Got it”", onclick: () => answer(send, () => {
        once.save();
        explaining = null;
      }) });
      tools.replaceChildren(gotPreview(text, m.sender ? { title: m.title } : { kind: "dm", title: m.title }, "their message", `Got by ${state.radio.name}`), once.row, make("div", { className: "wrote-buttons" }, send, other("Cancel", () => {
        explaining = null;
        drawCircles();
      })));
      send.focus();
    } catch (error) {
      button.disabled = false;
      toastFailed(error);
    }
  };
  const got = make("button", { type: "button", className: "secondary got", data: { focus: `wrote got ${m.id}` }, onclick: () => (knows("got it") ? answer(got) : explain(got)) }, tick(), "Got it");
  if (m.i_got === "failed") tools.append(make("p", { className: "got late", textContent: "Your “Got it” was not confirmed" }));
  if (!offline) tools.append(make("div", { className: "wrote-buttons" }, ...(m.i_got && m.i_got !== "failed" ? [make("span", { className: "got" }, tick(), "You got it")] : [got]),
    make("button", { type: "button", className: "plain", textContent: "Reply", ariaLabel: `Reply to ${writtenBy_(m)}`, data: { focus: `wrote reply ${m.id}` }, onclick: () => writeTo(m.conversation_id) })));
  return make("article", { className: `wrote${m.urgent && !isAnswered(m) ? " urgent" : isOpen_(m) ? " open" : ""}`, data: { message: String(m.id) } },
    make("div", { className: "wrote-by" }, badgeFor("people", writer || radio), make("div", {}, bold(writer || radio), make("small", { textContent: [where_, ago(m.at)].filter(Boolean).join(" · ") }))),
    drawLabelled(make("div", { className: "wrote-words" }), said, [...richText(said.rest)]), tools);
}
let explaining = null; // the message whose "Got it" is being explained: it stays as it is meanwhile

const WROTE_TITLE = "From your circle";
/** On the page itself: what waits for an answer, calls for help first. */
function wroteParts() {
  const open = wrote.filter(isOpen_).sort((a, b) => b.urgent - a.urgent);
  if (!open.length) return [];
  const here = roomForHome.matches ? 2 : 1; // the circle has to be in sight, too
  const rest = open.length - here;
  return [make("section", { className: "wrote-here", ariaLabel: WROTE_TITLE }, ...open.slice(0, here).map(wroteCard), ...(rest > 0 ? [make("button", { type: "button", className: "plain", textContent: `Show ${rest} more`, data: { focus: "wrote more" }, onclick: showWrote })] : []))];
}

/** All of the last days. Without any, the middle of the ring is for writing. */
function showWrote() {
  if (!wrote.length) return startWriting();
  const box = make("div", { className: "wrote-all" });
  openSheet(WROTE_TITLE, box, ...(offline ? [] : [make("div", { className: "wrote-write" }, big("Write to everyone", () => {
    closeSheet();
    startWriting();
  }))]));
  drawWrote();
  readWrote(wrote.map((m) => m.id));
}

function drawWrote() {
  const box = $("sheet").open && $("sheet-body").querySelector(".wrote-all");
  if (!box || (explaining && box.querySelector(`[data-message="${explaining}"] .got-preview`))) return;
  const focused = focusedIn(box);
  box.replaceChildren(...wrote.map(wroteCard));
  refocus(box, focused);
}

/** How many people pressed "Got it", of all that Meshy knows of. Whoever is there twice counts once. */
function answeredOf(nodes) {
  const all = new Map();
  for (const node of nodes) for (const p of node.people) {
    const key = p.public_key ?? p.name;
    if (p.in) all.set(key, all.get(key) || (isPerson(node) ? p.seen : p.got));
  }
  return [[...all.values()].filter(Boolean).length, all.size];
}

/** Whether there is a sign of anybody at this point, and whether all of them said "Got it". */
const hasAll = (p) => p.all ?? (p.seen ?? p.got);

/** Everybody on it, whether all have it, and whether anybody is waited for. */
function pointsOf({ message, people }) {
  const waiting = Boolean(message) && message.status !== "failed";
  const inside = people.filter((p) => p.in);
  const complete = waiting && inside.length > 0 && inside.every(hasAll);
  // Those who were never heard come last, and are the first to be left out of a full circle.
  const sorted = [...inside, ...people.filter((p) => !p.in)];
  const rest = sorted.length > MOST_POINTS ? sorted.splice(MOST_POINTS - 1) : [];
  const me_ = { me: true, name: myName() || "Me", in: true, got: true };
  const points = [me_, ...sorted, ...(rest.length ? [{ more: rest.length, in: true, got: rest.some((p) => p.got), all: rest.every((p) => hasAll(p) || !p.in), name: `${rest.length} more` }] : [])];
  return { points, waiting, complete };
}

function ringOf(circle) {
  const { points, waiting, complete } = pointsOf(circle);
  const step = 360 / points.length;
  return draw("svg", { viewBox: "0 0 100 100", "aria-hidden": "true" },
    ...(points.length === 1 ? [draw("circle", { cx: 50, cy: 50, r: RADIUS, class: "alone" })] : points.map((p, i) => arc(90 + i * step, step / 2 - (complete ? -0.5 : 2.5), complete || (waiting && p.got && p.in) ? (complete || hasAll(p) ? "lit" : "lit some") : p.in ? "" : "faint"))));
}

const myCircle = () => emergency?.circle ?? [];
const isMine = (id) => myCircle().some((one) => one.id === id);
const circleNames = () => listed.format(myCircle().map((one) => one.title));
/** Whether somebody belongs to one's circle, in person or by a group. */
const inMyCircle = (key) => isMine(`dm-${key}`) || myNodes.some((node) => node.people.some((p) => p.in && p.public_key === key));
const gotCount = (node) => node.people.filter((p) => p.in && p.got).length;
const heardCount = (node) => node.people.filter((p) => p.in).length;
const isPerson = (node) => node.id.startsWith("dm-");

/** One's circle as it is drawn. A single group shows its people. Otherwise each group and person
 *  is one point. */
function wholeCircle() {
  if (myNodes.length < 2) return myNodes[0];
  const sent = myNodes.map((node) => node.message).filter(Boolean);
  const every = (status) => sent.every((m) => m.status === status);
  return {
    id: "", title: "My circle", can_send: true,
    unread: myNodes.reduce((sum, node) => sum + node.unread, 0),
    mentioned_at: Math.max(0, ...myNodes.map((node) => node.mentioned_at ?? 0)) || null,
    message: sent.length ? { ...sent[0], status: every("failed") ? "failed" : every("queued") ? "queued" : "sent" } : null,
    people: myNodes.map((node) => ({ node, name: node.title, public_key: isPerson(node) ? node.id.slice(3) : null, in: true, got: gotCount(node) > 0, all: isPerson(node) ? node.people[0].seen : gotCount(node) > 0 && gotCount(node) === heardCount(node) })),
  };
}

/** What is known about one part of the circle, in a few words. */
function nodeWords(node) {
  const { message } = node;
  if (!message) return isPerson(node) ? "One person" : countWords(heardCount(node), "person", "people");
  if (message.status === "failed") return "Not confirmed";
  if (message.status === "queued") return "Waiting to be sent";
  if (isPerson(node)) return node.people[0].seen ? "Got it" : node.people[0].got ? "Arrived" : "No sign yet";
  return heardCount(node) ? `${gotCount(node)} of ${heardCount(node)} got it` : "Nobody heard yet";
}

/** Lines about somebody's radio: how asking it went the last time, and when it last answered, if that was
 *  before (checks.py). Advanced adds when it was heard, if that was later, and how far away it is. */
function radioLines(contact) {
  if (!contact) return [];
  const { asking, waiting, silent_at: silent, at } = contact.check;
  const lines = [];
  const add = (textContent, className = "") => lines.push(make("small", { className, textContent }));
  if (!offline && asking) add("Asking their radio…", "looking");
  else if (!offline && waiting) add("Waiting…");
  else if (silent) {
    add(`No answer ${ago(silent)}`, "silent");
    add(at ? `Last answered ${ago(at)}` : "Never answered yet");
  } else if (at) add(`Radio answered ${ago(at)}`);
  if (ADVANCED) {
    const far = contact.hops === null ? "" : contact.hops ? `${countWords(contact.hops, "repeater", "repeaters")} away` : "direct";
    const words = [at && contact.last_heard <= at ? "" : heardWords(contact), far].filter(Boolean).join(", ");
    if (words) add(capital(words));
  }
  return lines;
}

/** Asks the radios of the whole circle, one after the other, and says how far it is or how it went. */
function checkAll() {
  const { doing: now_, last } = state.people.checked ?? {}; // what a device saved for offline may be older
  const run = make("button", { type: "button", className: "secondary", textContent: now_ ? "Stop" : "Check all radios", data: { focus: "check all" }, onclick: async () => {
    run.disabled = true;
    await api(now_ ? "DELETE" : "POST", "/circle/check").catch((error) => {
      run.disabled = false;
      toastFailed(error);
    });
  } });
  const words = now_ ? [make("p", { className: "looking", role: "status", textContent: `Checked ${now_.done} of ${now_.of}. This can take a few minutes…` })]
    : last ? [make("p", { role: "status" }, bold(`${last.answered} of ${last.of} radios answered`), make("small", { textContent: ago(last.at) })),
      ...(last.answered < last.of ? [quiet("No answer says nothing about the person. Their radio may be off, out of reach, or not allowed to answer you.")] : [])] : [];
  return [make("div", { className: "circle-tools" }, run, make("button", { type: "button", className: "secondary", textContent: "Choose my circle", data: { focus: "change circle" }, onclick: showTargets })),
    ...(words.length ? [make("div", { className: "checked" }, ...words)] : [])];
}

/** Everybody that a message to the circle goes to, in one list below the ring (the owner's wish: nothing
 *  to press on the ring). One row for each: who, whether they got the message, and below it what is known
 *  of their radio. Those two never share a line: a radio that answers is not a person who did. */
function recipients() {
  const line = (node, p) => {
    const contact = p.public_key && contactBy(p.public_key);
    const status = !p.in ? "Not heard here yet" : !node.message ? "" : p.got ? "Got it" : "Not yet"; // "no answer" is about radios
    const parts = [
      make("i", { className: !p.in ? "faint" : node.message && p.got ? "lit" : "" }),
      make("span", { className: "row-words" }, make("b", {}, p.name, ...(p.counts_at ? [make("span", { className: "counts", title: `Has you in their circle (${ago(p.counts_at)})`, role: "img", ariaLabel: "Has you in their circle" }, lineIcon(RING))] : [])), ...radioLines(contact)),
      ...batteryOf(contact), ...(status ? [make("small", { className: "got-words", textContent: status })] : [])];
    return make("li", { className: contact?.check.silent_at ? "old-battery" : "" }, contact ? make("button", { type: "button", title: "About them", data: { focus: `who ${node.id} ${p.public_key}` }, onclick: () => showPerson(contact) }, ...parts) : make("div", {}, ...parts));
  };
  const part = (node) => {
    const person = isPerson(node);
    const contact = person && contactIn(node.id);
    const icon = (title, d, onclick) => make("button", { type: "button", className: "icon", title, ariaLabel: `${title}: ${node.title}`, data: { focus: `${title} ${node.id}` }, onclick }, lineIcon(d));
    const words = person && !node.message ? [] : [make("small", { textContent: nodeWords(node) })]; // one person is no news
    return make("section", {},
      make("header", {}, badgeFor(person ? "people" : "groups", node.title, person ? node.id.slice(3, 19) : node.id, node.people), make("div", { className: "row-words" }, make("span", {}, bold(node.title), ...words), ...radioLines(contact)), ...(contact ? batteryOf(contact) : []),
        icon("Open the chat", "M4 5h16v11.5H10L5.5 20v-3.5H4z", () => writeTo(node.id)),
        ...(offline ? [] : person ? (contact ? [icon("About them", SYMBOLS.info[1], () => showPerson(contact))] : []) : chatBy(node.id) ? [icon("About this group", SYMBOLS.info[1], () => showGroup(chatBy(node.id)))] : [])),
      ...(person || !node.people.length ? [] : [make("ul", { className: node.message ? "" : "unsent" }, ...node.people.map((p) => line(node, p)))]));
  };
  const everyone = new Set(myNodes.flatMap((node) => node.people.filter((p) => p.in).map((p) => p.public_key ?? p.name)));
  const box = make("details", { className: "reveal recipients", open: localStorage.getItem("recipients") !== "closed" },
    make("summary", { data: { focus: "recipients" } }, make("span", {}, "Who gets it", make("small", { textContent: countWords(everyone.size, "person", "people") }))),
    make("div", {}, ...(offline ? [] : checkAll()), ...myNodes.map(part)));
  box.ontoggle = () => localStorage.setItem("recipients", box.open ? "open" : "closed");
  return box;
}

/** While radios are asked, only this list changes, and not the page around it. */
function refreshRecipients() {
  const box = $("main-circle").querySelector(".recipients");
  if (!box) return;
  const focused = focusedIn(box);
  box.replaceWith(recipients());
  refocus($("main-circle"), focused);
}

/** What our own radio tells the circle when theirs asks (checks.py). Advanced calls it what MeshCore does. */
const LET_CHECK = ADVANCED ? "Allow telemetry requests from my circle" : "Allow my circle to check my radio";
const WHAT_CHECK = ADVANCED ? "Battery and status, not location" : "They see that it is on, and its battery. Never where you are";
/** Said once, where one chooses the circle, because it changes what the radio tells others. Basic only says
 *  it (the owner's wish), and Advanced has a box, ticked already. Returns what to show, and what to do when
 *  one goes on. */
function offerCheck() {
  if (state.radio.circle_checks_chosen || state.radio.status !== "connected") return { parts: [], save() {} };
  const input = make("input", { type: "checkbox", checked: true });
  return {
    parts: [ADVANCED ? make("label", { className: "switch let-check" }, input, make("span", {}, bold(LET_CHECK), make("small", { textContent: WHAT_CHECK })))
      : make("div", { className: "let-check" }, quiet("Your circle will be able to check your radio status: that it is on, and its battery. Never where you are. You can turn this off in Settings."))],
    save: () => void api("PUT", "/circle/checks", { marked: input.checked }).catch(toastFailed), // it can take a while, and nobody has to wait for it
  };
}
async function saveLetCheck(on) {
  try {
    await api("PUT", "/circle/checks", { marked: on });
    toast(on ? "Saved. Your circle can check your radio now." : "Saved. Your circle can’t see any more whether your radio works.");
  } catch (error) {
    toastFailed(error);
  }
  document.activeElement?.blur();
  await reload().catch(() => {});
}
/** On the page of the circle. Basic only says how it is: the switch is in the settings, and turning it off is
 *  nothing to suggest (the owner's wish). It never says that they can while they can't. */
function letThemCheck() {
  const { circle_checks: on, answers, status } = state.radio;
  if (ADVANCED) return letCheckSwitch();
  const allow = make("button", { type: "button", className: "secondary", textContent: answers === 2 ? "Only let my circle" : "Allow it", disabled: status !== "connected", data: { focus: "let them check" }, onclick: () => {
    allow.disabled = true;
    allow.textContent = "Saving it on your radio…";
    return saveLetCheck(true);
  } });
  return make("div", { className: "let-check" }, ...(on
    ? [make("p", { className: "quiet" }, "People in your circle can check your radio status. ", make("button", { type: "button", className: "link", textContent: "Turn this off in Settings", data: { focus: "to the switch" }, onclick: () => {
      openPage("settings");
      $("settings-body").querySelector(".let-check")?.scrollIntoView({ block: "center" });
    } }))]
    : [quiet(answers === 2 ? "All your contacts can check your radio status." : "People in your circle can’t check your radio status yet. In an emergency, it shows them that your radio works. It never says where you are."), allow]));
}
/** The switch itself, in the settings of both levels. */
function letCheckSwitch() {
  const { circle_checks: on, answers, status } = state.radio;
  const input = make("input", { type: "checkbox", checked: on, disabled: status !== "connected", data: { focus: "circle checks" } });
  const words = make("small", { textContent: answers === 2 ? "Now everybody you have as a contact can. Turn this on to let only your circle" : ADVANCED ? WHAT_CHECK : `${WHAT_CHECK}. Best left on: in an emergency, it shows them that your radio works` });
  input.onchange = () => {
    input.disabled = true;
    words.textContent = "Saving it on your radio…";
    return saveLetCheck(input.checked);
  };
  return make("label", { className: "switch let-check" }, input, make("span", {}, bold(LET_CHECK), words));
}

/** People who are in the circle one by one and have meanwhile written in a group of ours. There one
 *  message reaches them all, and otherwise they would get it twice. Only the owner changes it. */
function groupCards() {
  const single = myNodes.filter(isPerson);
  const left = new Set(JSON.parse(localStorage.getItem("circle as it is") ?? "[]"));
  return circles.flatMap((group) => {
    const there = single.filter((node) => group.people.some((p) => p.in && p.public_key === node.id.slice(3)));
    const key = `${group.id} ${there.map((node) => node.id).join(" ")}`;
    if (!there.length || (there.length < 2 && !isMine(group.id)) || left.has(key)) return [];
    const names = listed.format(there.map((node) => node.title));
    const both = there.length > 1;
    return [make("section", { className: "ask-card" }, bold(`${names} ${both ? "are" : "is"} in ${group.title} now`),
      quiet(isMine(group.id) ? `The group is in your circle, too, so they get each message twice.` : "One message to the group reaches them all, and there they can answer each other."),
      make("div", { className: "node-tools" },
        make("button", { type: "button", className: "secondary", textContent: isMine(group.id) ? "Only use the group" : `Use ${group.title} instead`, data: { focus: `use ${group.id}` }, onclick: async () => {
          const ids = myCircle().map((one) => one.id).filter((id) => id !== group.id && !there.some((node) => node.id === id));
          try {
            emergency = await api("PUT", "/emergency", { circle: [group.id, ...ids] });
          } catch (error) {
            return toastFailed(error);
          }
          toast(`Your circle now reaches ${names} in ${group.title}.`);
          drawHome();
          refreshCircles(0);
        } }),
        make("button", { type: "button", className: "plain", textContent: "Leave it as it is", data: { focus: `leave ${group.id}` }, onclick: () => {
          localStorage.setItem("circle as it is", JSON.stringify([...left, key]));
          drawCircles();
        } })))];
  });
}

/** Somebody has us in their circle and is not in ours. Only the owner can add them. */
function askCards() {
  return asks.map((ask) => {
    const person = ask.kind === "dm";
    const who_ = ask.who.length > 2 ? `${ask.who[0]} and ${ask.who.length - 1} others` : listed.format(ask.who.map((name) => who(name)));
    const has = ask.who.length > 1 ? "have" : "has";
    return make("section", { className: "ask-card" }, bold(person ? `${ask.title} counts on you` : `${who_} ${has} ${ask.title} in their circle`),
      quiet(person ? "You are in their circle, and they are not in yours. So if they play a sound with a message, it would not play here." : `You are in that group, and it is not in your circle. So a sound from there would not play here${ask.who.length > 1 ? "" : ", unless it comes from somebody in your circle"}.`),
      make("div", { className: "node-tools" },
        make("button", { type: "button", className: "secondary", textContent: `Add ${ask.title} to my circle`, data: { focus: `add ${ask.id}` }, onclick: () => changeCircle(ask.id, true) }),
        make("button", { type: "button", className: "plain", textContent: "No, leave it", data: { focus: `decline ${ask.id}` }, onclick: async () => {
          await api("PUT", "/emergency", { decline: ask.id }).catch((error) => toastFailed(error));
          refreshCircles(0);
        } })));
  });
}

/** Adds or removes one group or person. */
let circleChange = Promise.resolve(true);
/** One after the other: each sends the whole circle, so two at once would lose somebody. */
const changeCircle = (id, on) => (circleChange = circleChange.then(() => saveCircle(id, on)));

async function saveCircle(id, on) {
  const ids = myCircle().map((one) => one.id).filter((one) => one !== id);
  const title = myCircle().find((one) => one.id === id)?.title;
  try {
    emergency = await api("PUT", "/emergency", { circle: on ? [...ids, id] : ids });
    homeTurn++; // what was asked for before this is old by now
  } catch (error) {
    toastFailed(error);
    return false;
  }
  toast(on ? `${myCircle().find((one) => one.id === id)?.title} is in your circle now.` : `${title} is no longer in your circle.`);
  drawHome();
  drawSettings();
  refreshCircles(0);
  refreshHome(0);
  return true;
}

/** To tick any mix of groups and people. Every change is kept at once. When setting up it is `short`:
 *  first the people, and a field to find one right away. */
function circlePicker(changed = () => {}, short = false) {
  const box = make("div", { className: "circle-picker" });
  const many = state.people.contacts.length > 6;
  const search = field("Find somebody", { type: "search", autocapitalize: "words" });
  search.input.oninput = () => draw_();
  const draw_ = () => {
    const focused = focusedIn(box);
    const row = (kind, id, name, about) => {
      const input = make("input", { type: "checkbox", checked: isMine(id), data: { focus: `pick ${id}` } });
      input.onchange = async () => {
        await changeCircle(id, input.checked);
        draw_();
        changed();
      };
      return make("label", { className: "switch" }, input, badgeFor(kind, name, kind === "people" ? id.slice(3, 19) : id), make("span", {}, bold(name), make("small", { textContent: about })));
    };
    const part = (title, about, rows, none) => [make("h3", { textContent: title }), quiet(rows.length ? about : none), ...rows];
    const n = myCircle().length;
    if (short) {
      const words = plainName(search.input.value);
      const rows = [
        ...state.people.contacts.filter((p) => plainName(`${p.name} ${p.radio_name}`).includes(words)).map((p) => row("people", `dm-${p.public_key}`, p.name || "No name", circleAbout(`dm-${p.public_key}`, heardWords(p)))),
        ...privateGroups().filter((c) => plainName(c.title).includes(words)).map((c) => row("groups", c.id, c.title, circleAbout(c.id, "Everyone in this group"))),
      ];
      const parts = [make("div", { className: "pick-rows" }, ...(rows.length ? rows : [quiet(words ? "Nobody by that name." : "You have nobody here yet.")])), make("p", { className: "picked-circle", role: "status" }, bold(n ? `${circleNames()} ${n > 1 || myCircle()[0].kind === "channel" ? "are" : "is"} in your circle` : "Nobody is in your circle yet"), ...(n > 5 ? [make("small", { textContent: `Each message is sent ${n} times, so the last ones hear of it late.` })] : []))];
      if (!box.children.length) box.append(...(many ? [search.row] : []), make("div", {}));
      box.lastChild.replaceChildren(...parts); // and the field keeps what is typed
      return refocus(box, focused);
    }
    box.replaceChildren(
      make("p", { className: "picked-circle", role: "status" }, bold(n ? `In your circle: ${circleNames()}` : "Nobody is in your circle yet"), make("small", { textContent: n > 5 ? `Each message is sent ${n} times, one after the other. That takes a while, so with more than five, the last ones hear of it late.` : n > 1 ? `Each message is sent ${n} times, once to each. Groups go first.` : n ? "You can add more, or leave it at that." : "Tick a group, a person, or several." })),
      ...part("Groups", "Everyone in the group hears you, with one message.", privateGroups().map((c) => row("groups", c.id, c.title, circleAbout(c.id, "Private group"))), "You are not in a private group yet."),
      ...part("People", "For somebody who is in none of these groups. Whoever is in one hears you already.", state.people.contacts.map((p) => row("people", `dm-${p.public_key}`, p.name || "No name", circleAbout(`dm-${p.public_key}`, inMyCircle(p.public_key) && !isMine(`dm-${p.public_key}`) ? "Already hears you through a group" : heardWords(p)))), "You have no contacts yet."),
      quiet("Open channels are not here: anyone can write in them, so any stranger could play a sound in your home."));
    refocus(box, focused);
  };
  draw_();
  return box;
}

function circleAbout(id, otherwise) {
  const ask = asks.find((one) => one.id === id);
  return ask ? (ask.kind === "dm" ? "Has you in their circle" : `In the circle of ${listed.format(ask.who.slice(0, 3).map((name) => who(name)))}`) : otherwise;
}

/** On the page of a group or person. */
function circleChoice(id, name, again) {
  const mine = isMine(id);
  const person = id.startsWith("dm-");
  const words = mine
    ? `${person ? "They are" : "This group is"} in your circle. Your check-ins go ${person ? "to them" : "here"}, and ${person ? "they" : "people here"} can play a sound in your home.`
    : person && inMyCircle(id.slice(3)) ? "They are in your circle through a group. They can play a sound in your home, and they hear your check-ins there."
    : `${person ? "They are" : "This group is"} not in your circle. A sound from ${person ? "them" : "here"} does not play in your home${person ? "" : ", unless somebody of your circle sends it"}.`;
  return make("div", { className: "circle-choice" }, quiet(myCircle().length ? words : "You have not chosen a circle yet: the groups and people that hear your check-ins, and who can play a sound in your home."),
    doing(other(mine ? "Take out of my circle" : "Add to my circle", null), async () => {
      if (await changeCircle(id, !mine)) again();
    }));
}

/** The whole of it on one page, for whoever wonders. */
function showCircleHelp() {
  const part = (title, ...words) => [make("h3", { textContent: title }), ...words.map(quiet)];
  openSheet("How circles work",
    ...part("A group is shared. A circle is yours.", "A group is a chat: everyone in it reads the same messages. Your circle is your own list of the groups and people to tell first when something happens. Every home makes its own.", "So you can be in a group with somebody without being in each other’s circle."),
    ...part("When you check in", "Your message goes to each group and person in your circle, one after the other. You write it once."),
    ...part("Who got it", "A person’s radio confirms by itself that a message arrived. That does not mean that anybody has read it.", "In a group, nothing is confirmed until somebody presses “Got it”. The list below the ring says who did.", "On the ring, grey means no sign yet. Dotted green means that there is a sign of somebody, but not everyone has answered. Solid green means that everyone Meshy knows of there pressed “Got it”."),
    ...part("Playing a sound", "Somebody can play a sound together with a message, so that you notice it. It is loud. Only people in your circle can do that in your home: a person you added, or anybody in a group you added.", "Yours plays in the homes that have you in their circle. That is their choice, so ask them. It is no warning system: they may not hear it."),
    ...part("Checking a radio", "“Check all radios” asks everyone in your circle, one after the other, whether their radio is on and how full its battery is. On the page of a person you can ask only theirs. It answers by itself, if its owner allows that. No answer does not mean that something is wrong.", `“${LET_CHECK}”, in Settings, lets everybody in your circle ask yours. It never says where you are.`),
    ...part("Who has you in theirs", "Nobody is told whom you chose. But a practice only goes to one’s own circle, so when Ann practises with you, Meshy knows that you are in hers. And when you press “Got it” in a chat of your circle, your answer says so.", "Meshy shows this beside each name, with how long ago it was. If nothing is shown, that does not mean no: they may have an older Meshy, or not have answered yet."),
    ...part("Who is in a group", "The radio network keeps no list of members. Meshy shows who wrote there, and whom you invited. Somebody who only listens may be missing."),
    ...part("What to agree on", "Ask the people in your group to add it to their circles too, and practise once in a while."),
    big("Choose who is in my circle", showTargets));
}
const RING = "M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM12 5v.01M5.9 15.5v.01M18.1 15.5v.01M12 12v.01";
/** On the picture of whoever is in one's circle. A button of its own, beside that of the row. */
const circleMark = (on) => (on ? [make("button", { type: "button", className: "circle-mark", title: "In my circle. Press to open it", ariaLabel: "In my circle. Open it", onclick: showCircle }, lineIcon(RING))] : []);

/** Only its middle can be pressed. `tell` is for one's own circle, where that opens the form. In a
 *  `still` one nothing can: in an open group, the message box is beside it already. */
function circlePicture(circle, tell = null, still = false) {
  const { id, title } = circle;
  const [state_, words] = middleWords(circle, Boolean(tell));
  const toRead = Boolean(tell) && wrote.length > 0;
  const { points, waiting, complete } = pointsOf(circle);
  const step = 360 / points.length;
  const box = make("div", { className: `circle ${state_}${complete ? " whole" : ""}${points.length > 5 || !id ? " large" : ""}${points.length > 8 ? " crowd" : ""}`, data: { id } }, ringOf(circle));
  points.forEach((p, i) => {
    const what = p.node ? `${p.name}: ${nodeWords(p.node)}` : p.me ? "You" : !p.in ? `${p.name}, invited but not heard here yet` : waiting ? `${p.name}, ${p.got ? "got it" : "has not confirmed yet"}` : p.name;
    const face = p.more ? make("span", { className: "face", textContent: `+${p.more}` }) : badgeFor(p.node && !p.public_key ? "groups" : "people", p.name, p.me ? "me" : p.public_key?.slice(0, 16) ?? p.node?.id, p.node?.people);
    const point_ = make("span", { className: `point${p.in ? "" : " faint"}${waiting && !p.me ? (p.got && p.in ? (hasAll(p) ? " got" : " got some") : p.in ? " waits" : "") : ""}`, title: what }, face, make("small", {}, p.me ? "Me" : p.name, ...(p.node ? [make("em", { textContent: nodeWords(p.node) })] : [])));
    const [x, y] = spotOn(90 + i * step);
    point_.style.left = `${x}%`;
    point_.style.top = `${y}%`;
    point_.classList.toggle("above", y < 40); // its name, so that it stays clear of the middle
    box.append(point_);
  });
  const press = still ? {} : { type: "button", ariaLabel: `${title}: ${words}. ${toRead ? "Read what they wrote" : "Write to everyone"}`, data: { focus: `circle ${id}` }, onclick: tell ?? (() => writeTo(id)) };
  box.append(make(still ? "div" : "button", { className: "middle", ...press },
    make("b", { textContent: toRead ? (wrote.some(isOpen_) ? "Read" : "Messages") : id || offline ? title : "Tell all" }), make("span", { textContent: still && !circle.message ? "Shows who got your last message" : words }), ...(still && !complete ? [] : [lineIcon(toRead ? "M3.5 6h17v12h-17zM3.5 7l8.5 6.5L20.5 7" : complete ? "M5 12.5l4.5 4.5L19 7" : "M4 12 20 4l-5 16-3.5-6.5z")])));
  return box;
}

function writeTo(id) {
  if (offline && !chatBy(id)) return toast("No messages from there are saved on this device.");
  if (!chatBy(id)) return startDirect(contactIn(id)); // nobody wrote yet
  openChat(id);
  $("text").focus();
}

/** The open group as a circle, beside its messages or above them: who got the last one of ours.
 *  In the lists a group is a row like any other, and only one's own circle is drawn (the owner's wish). */
function drawChatCircle() {
  const box = $("chat-circle");
  const circle = circles.find((c) => c.id === current);
  box.hidden = !circle || noRadio();
  if (box.hidden) return box.replaceChildren();
  const calm = { ...circle, unread: 0, mentioned_at: null }; // that is on the screen already
  // On a phone the messages come first.
  const folded = (localStorage.getItem("group circle") ?? (roomForHome.matches ? "open" : "folded")) === "folded";
  const { message } = circle;
  const words = message ? middleWords(calm)[1] : "";
  const focused = focusedIn(box);
  const fold = make("button", { type: "button", className: "plain", textContent: folded ? (words ? `${words} · Show who` : "Show who is here") : "Hide the picture", ariaExpanded: String(!folded), data: { focus: "fold circle" }, onclick: () => {
    localStorage.setItem("group circle", folded ? "open" : "folded");
    drawChatCircle();
  } });
  box.classList.toggle("folded", folded);
  box.replaceChildren(...(folded ? [] : [circlePicture(calm, null, true),
    ...(message ? [make("p", { className: "last-told" }, `“${labelInWords(writerOf(message.text).words)}”`, make("small", { textContent: ago(message.at) }))] : [])]), fold);
  refocus(box, focused);
}

/** While the room for the messages changes, the latest stays in view. */
let atEnd = true;
$("scroll").addEventListener("scroll", () => (atEnd = atBottom()));
new ResizeObserver(() => atEnd && ($("scroll").scrollTop = $("scroll").scrollHeight)).observe($("scroll"));

/** One's own circle, on the first page of both levels. */
function drawCircles() {
  if (!state) return;
  const main = wholeCircle();
  const fill = (id, ...content) => {
    const box = $(id);
    box.hidden = noRadio() || !content.length;
    if (box.hidden) return;
    const focused = focusedIn(box);
    box.replaceChildren(...content);
    refocus(box, focused);
  };
  // On its own page in the basic level, the title is there already.
  const heading = ADVANCED ? [make("h2", { textContent: "Your circle" })] : [];
  if (main) {
    const { message } = main;
    if (!explaining || !$("main-circle").querySelector(".got-preview")) fill("main-circle", ...heading, ...wroteParts(),
      ...(message ? [make("p", { className: "last-told" }, `“${labelInWords(writerOf(message.text).words)}”`, make("small", { textContent: ago(message.at) }))] : ADVANCED ? [quiet("Nothing sent to them in the last three days.")] : []),
      ...(ADVANCED ? [make("div", { className: "chart-page" }, ...chartParts())] : [make("div", { className: "circles one" }, circlePicture(main, showWrote))]),
      make("div", { className: "write-tools" },
        make("button", { type: "button", className: "secondary write", textContent: "Write a message", data: { focus: "write" }, onclick: () => startWriting() }),
        ...(ADVANCED && wrote.length ? [make("button", { type: "button", className: "plain", textContent: "What they wrote", data: { focus: "what they wrote" }, onclick: showWrote })] : [])),
      ...askCards(), ...(offline ? [] : groupCards()), recipients(), ...(offline ? practiceHistory() : [letThemCheck()]));
  } else fill("main-circle", ...heading, quiet("The people you check in with first: groups, single people, or some of each. Choose once, and practise now and then. That is all it takes to be ready."), other("Choose your circle", showTargets));
  drawWrote();
  drawChatCircle();
  drawTopCards();
}
