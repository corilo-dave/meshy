"use strict";

// The guide: one question or one job at a time, in plain words, instead of menus. It walks
// through setting up, and helps with everything else later. It takes the place of a chat, and
// is in the address as #guide. The arrow and the phone's back gesture lead one step back, and out
// of the guide from its first one. Loaded before app.js.

let guide = null; // {step, data, walk, trail}

const WHERE_REGION = ADVANCED ? "in My equipment, under Set up" : "in Settings, under your radio";
/** What is walked through in one go, each with a word that stays in sight. Few, because a
 *  household does this once and wants to be done. The rest of the plan is offered at the end. */
const SETUP_WORDS = { radio: "Radio", names: "Names", people: "People", group: "Circle", practice: "Practice" };
const SETUP = Object.keys(SETUP_WORDS);
const privateGroups = () => state.conversations.filter((c) => c.active && c.channel_kind === "private");
const isDone = {
  radio: () => !noRadio(),
  names: () => localStorage.getItem("my name") !== null, // asked on this device: it may stay empty
  people: () => state.people.contacts.length > 0,
  group: () => myCircle().length > 0,
  practice: () => Boolean(emergency?.practice.last_success),
  backup: () => state.radio.backed_up,
  phones: () => state.plan.includes("phones"),
  paper: () => state.plan.includes("paper"),
};
/** The emergency plan of a household, in the order that makes sense: what it is called, why, and
 *  how it is once it is done. */
const PLAN = {
  radio: ["A radio that works", "From what to look for to the first connection", () => state.radio.name],
  people: ["Your people", "Who matters most when nothing else works", () => countWords(state.people.contacts.length, "contact", "contacts")],
  group: ["Your circle", "The people you check in with first", () => circleNames()],
  practice: ["A practice that worked", "A check-in, only to try it", () => `The last one was ${daysAgo(emergency.practice.last_success.at)}`],
  backup: ["A backup of the radio", "If it breaks, a new one takes its place", () => "Save a new one when you join a group"],
  phones: ["Meshy on your phones", "Nice to have. Without power there is no Wi-Fi, and the computer does it all", () => "Add another whenever you like"],
  paper: ["The printed sheet", "For whoever is at home when no screen works", () => "Print it again when something changes"],
};
/** All that it takes (the owner's words): a circle, and a practice with it now and then. */
const isReady = () => isDone.radio() && state.radio.status === "connected" && isDone.group() && isDone.practice() && !emergency.practice.due;
const READY_WORDS = "To be ready for an emergency you need a circle, and to practise with it now and then. That is all.";
const planLeft = () => Object.keys(PLAN).filter((part) => !isDone[part]());
/** One part of it, from elsewhere than the plan itself. */
const doPart = (part) => showGuide(part, { then: "plan" });
const markPlan = (part) => {
  if (!state.plan.includes(part)) state.plan.push(part);
  api("PUT", `/plan/${part}`, { marked: true }).catch((error) => toast(error.message));
};

function showGuide(step = "start", data = {}, walk = false) {
  guide = { step, data, walk, trail: [] };
  if (location.hash !== "#guide") openPage("guide"); // this draws it
  else drawGuide();
}

/** Leaves the guide, for the list or for whatever comes next. */
function closeGuide() {
  // Not history.back(): that takes a moment, and what comes next would be undone.
  if (location.hash === "#guide") goHome();
}

/** Called when the address changes. */
function showGuidePane(open) {
  $("app").classList.toggle("guiding", open);
  if (!open) {
    guide = null;
    $("guide-body").replaceChildren();
  } else {
    guide ??= { step: "start", data: {}, walk: false, trail: [] }; // the page was loaded here
    // Coming back from a page on top of it: keep what was being typed.
    if ($("guide-body").children.length) refreshGuide();
    else drawGuide();
  }
}

function guideTo(step, data = {}) {
  guide.trail.push({ step: guide.step, data: guide.data });
  // One entry in the history for all steps, so that going back is noticed (goneBack).
  if (!history.state?.step) history.pushState({ ...history.state, step: true, sheet: false, spare: false }, "");
  Object.assign(guide, { step, data });
  drawGuide();
}

const guideBack = () => (history.state?.step ? history.back() : goneBack());

/** One step back, by the arrow or the phone's gesture. False if there is none. */
function goneBack() {
  if (!guide) return false;
  const { from } = guide.data;
  if (!guide.trail.length && from) { // it began on another page
    closeGuide();
    from();
    return true;
  }
  if (!guide.trail.length) return false;
  Object.assign(guide, guide.trail.pop());
  if (guide.trail.length) history.pushState({ ...history.state, step: true }, "");
  drawGuide();
  return true;
}

/** What comes after a job: whatever was waiting for it, the next part of setting up, or home. */
function guideOn() {
  const { then } = guide.data;
  if (typeof then === "function") {
    closeGuide();
    return then();
  }
  if (then) return guideTo(then);
  if (!guide.walk) return closeGuide();
  if (guide.step === "hello") return guideTo("plan");
  const at = SETUP.indexOf(STEPS[guide.step].part ?? guide.step);
  const next = SETUP.slice(at + 1).find((step) => !isDone[step]());
  // Once, at the very end. It is offered again among the ways to bring others in.
  const greet = !next && !state.plan.includes("hello") && !state.looking_around;
  guideTo(next ?? (greet ? "hello" : "plan"));
}

function drawGuide() {
  if (!guide || !state || !emergency) return;
  const step = STEPS[guide.step];
  const part = SETUP.indexOf(step.part ?? guide.step);
  const box = make("div", { className: "guide" });
  if (guide.walk && part >= 0) {
    box.append(make("ol", { className: "progress", ariaLabel: `Getting ready, part ${part + 1} of ${SETUP.length}` }, ...SETUP.map((one, i) => make("li", { className: i < part ? "past" : i === part ? "now" : "", textContent: SETUP_WORDS[one] }))));
  }
  box.append(...step.draw(guide.data));
  const live = box.querySelector(".live") ?? make("div", { className: "live" }); // a step can say where
  if (!live.parentNode) box.append(live);
  if (step.live) live.replaceChildren(...step.live(guide.data));
  const nav = make("div", { className: "guide-nav" });
  // Without a radio, its name and its region, none of the later parts can work.
  if (guide.walk && part > SETUP.indexOf("names")) nav.append(make("button", { type: "button", className: "plain skip", textContent: "Skip this", hidden: goesOn(step, guide.data), onclick: () => {
    delete guide.data.then;
    guideOn();
  } }));
  if (nav.children.length) box.append(nav);
  $("guide-back").hidden = !guide.trail.length && !guide.data.from;
  $("guide-title").textContent = typeof step.title === "function" ? step.title(guide.data) : step.title;
  $("guide-body").replaceChildren(box);
  $("guide-body").scrollTop = 0;
  box.querySelector("input:not([type=checkbox])")?.focus();
}

/** News from the PC redraws only the part that shows it, and never what is being typed. */
function refreshGuide() {
  if (guide && !$("guide-body").children.length) return drawGuide(); // it waited for the PC
  const live = $("guide-body").querySelector(".live");
  const step = guide && STEPS[guide.step];
  if (live && step?.live && !live.contains(document.activeElement)) live.replaceChildren(...step.live(guide.data));
  const skip = live && $("guide-body").querySelector(".skip");
  if (skip) skip.hidden = goesOn(step, guide.data);
}

/** Whether a step has a button of its own to go on, so that there is nothing to skip. */
const goesOn = (step, data) => isDone[step.part ?? guide.step]() || Boolean(step.underWay?.(data));

/** A practice of the last two days: how it is doing comes before sending another. */
const practiceSent = (data) => {
  const last = emergency.practice.last_try;
  return last && !data.again && now() - last.created_at < 2 * DAY ? last : null;
};

const say = (textContent) => make("p", { textContent });
const big = (textContent, onclick) => make("button", { type: "button", className: "primary", textContent, onclick });
const other = (textContent, onclick) => make("button", { type: "button", className: "secondary", textContent, onclick });

/** A button that asks the PC for something and shows what went wrong beside it. */
function doing(button, action) {
  const box = make("div", { className: "doing" }, button);
  button.onclick = async () => {
    button.disabled = true;
    box.querySelector(".error")?.remove();
    try {
      await action();
    } catch (error) {
      box.append(make("p", { className: "error", role: "alert", textContent: error.message }));
    }
    button.disabled = false;
  };
  return box;
}

/** What it is all for. Said before anybody is asked to choose. */
const circleWords = () => [
  say("Your circle is the people you’d think of first: family, friends, the neighbours next door. It can be a group, just one person, or several of each."),
  say("When something happens, you check in with them. You write one message, and they all get it. If it can’t wait, you can sound an alarm in their homes, and theirs sounds in yours. Set it up once, and practise now and then: that’s all it takes to be ready."),
];

/** There is a group, and nobody has said yet that it should hear from them. */
const onlyChoose = () => Boolean(guide?.walk) && !isDone.group() && privateGroups().length > 0;

const myCardLink = () => `meshcore://contact/add?name=${encodeURIComponent(state.radio.name)}&public_key=${state.radio.public_key}&type=1`;
const inviteIds = {}; // so that pressing Invite twice sends one message

const PRACTICE_WORDS = "Practice, please answer";
/** Sends it to the whole circle, or to one part that has not answered. */
const practise = (button, data, clientId, to = null) => doing(button, async () => {
  await api("POST", "/emergency/check-in", { kind: "test", name: myName(), note: PRACTICE_WORDS, client_id: clientId, to });
  emergency = await api("GET", "/emergency");
  data.again = false;
  refreshCircles(0);
  drawGuide();
});

const STEPS = {
  // Where to begin

  start: {
    title: "Help",
    draw: () => offline ? offlineHelp() : [make("div", {},
      choice("What are MeshCore and Meshy?", "Two-way radios, messages and your circle, in plain words", showPrimer),
      choice("How circles work", "Who hears you, whose alarm sounds, and who got it", showCircleHelp),
      choice("How do I reach someone?", "Add a person, start a group, or find a local channel", () => guideTo("reach")),
      choice("Something isn’t working", "We’ll find out what is wrong, together", () => guideTo("trouble"))),
    make("h3", { textContent: "To watch, in a few minutes" }),
    make("div", {},
      choice("When the pigeons fly", "How messages travel by two-way radio", () => (location.href = "/slides")),
      choice("Meshy completes the circle", "What Meshy does for families and neighbours", () => (location.href = "/meshy"))),
    quiet("Setting up, and changing or removing something, is in Settings.")],
  },
  primer: {
    title: "How MeshCore works",
    draw: () => primerParts(), // app.js, which is loaded later
  },
  // The one place for everything that is done once: a household that is prepared, and then a
  // neighbourhood. What is done shows by itself, except for phones and paper.
  plan: {
    title: "Set up and share",
    draw: () => [],
    live() {
      const left = planLeft();
      const row = (part, i) => {
        const [title, why, done] = PLAN[part];
        const open = left.includes(part) ? "" : " is-done";
        const button = choice(title, open ? done() : why, () => (part === "group" && open ? guideTo("checkins", { then: "plan" }) : part === "radio" && open ? showRadios() : guideTo(part, { then: "plan" })));
        button.className += ` part${open}${part === left[0] ? " is-next" : ""}`;
        button.prepend(make("i", { textContent: open ? "" : i + 1, ariaHidden: "true" }));
        if (open) button.ariaLabel = `${title}, done`;
        return button;
      };
      const next = left.find((part) => SETUP.includes(part));
      return [
        make("h3", { textContent: "Your emergency plan" }),
        left.length ? quiet(isReady() ? `You’re ready: you have a circle, and a practice reached it. ${7 - left.length} of 7 done, and the rest is extra.` : `${READY_WORDS} The rest makes it easier. ${7 - left.length} of 7 done.`) : make("div", { className: "worked" }, pigeon(), make("div", {}, bold("You’re ready!"), say("Practise now and then. Meshy reminds you."))),
        ...(next ? [big(left.length === 7 ? "Start" : "Carry on", () => showGuide(next, {}, true))] : []),
        make("div", {}, ...Object.keys(PLAN).map(row)),
        ...(!ADVANCED && left.length && !state.plan.includes("rest") ? [make("button", { type: "button", className: "plain", textContent: "Stop reminding me of the rest", onclick: () => {
          markPlan("rest");
          drawHome();
          refreshGuide();
        } })] : []),
        make("h3", { textContent: "Bring others in" }),
        quiet("The more radios there are around you, the further your messages reach."),
        make("div", {},
          ...(privateGroups().length ? [choice("Invite someone to your group", "Anyone who has a radio", () => guideTo("whichGroup"))] : []),
          choice(`Say hello on ${MESHY_CHANNEL}`, state.plan.includes("hello") ? "You did. An open channel for people who use Meshy" : "An open channel for people who use Meshy", () => guideTo("hello", { then: "plan" })),
          choice("Give a neighbour Meshy", "It is free. A code to scan, and the steps", showShareMeshy),
          choice("Help someone choose a radio", "What they need, and what to avoid", () => guideTo("buy")),
          choice("Find people nearby", "Open channels in use around you", () => guideTo("channel")),
          ...(ADVANCED ? [
            choice("Put up a repeater", "It passes on everyone’s messages, so all of you reach further", () => guideTo("ownRepeater")),
            choice("Make a room", "It keeps messages for those whose radio was off", () => guideTo("ownRoom"))] : [])),
      ];
    },
  },
  reach: {
    title: "Who do you want to reach?",
    draw: () => [make("div", {},
      choice("One person", "Someone with their own two-way radio", () => guideTo("people")),
      choice("Several people at once", "Start a private group", () => guideTo("group")),
      ...(privateGroups().length ? [choice("Bring someone into a group", "Send them an invitation", () => guideTo("whichGroup"))] : []),
      choice("People nearby I don’t know", "Find an open channel in use near you", () => guideTo("channel")),
    )],
  },
  change: {
    title: "What would you like to change?",
    draw: () => [make("div", {},
      ...(state.people.contacts.length ? [choice("What I call someone", "Only you see it", () => guideTo("rename")), choice("Remove someone", "", () => guideTo("remove"))] : []),
      ...(ADVANCED ? [choice("Labels and bulletins", "Which ones everyone at home can choose from", showSigns)] : []),
      choice("Leave a group or channel", "", () => guideTo("leave")),
      choice("Add a radio, or use another", "This one is " + (state.radio.name || "not connected yet"), () => guideTo("radio")),
      choice("The photo of my radio", "So that anyone at home can recognize it", showRadios),
      choice("My own name", myName() || "Not set: your messages only carry the radio’s name", () => guideTo("name")),
      choice("How Meshy looks", "Dark colours, or more detail", () => guideTo("look")),
    )],
  },
  trouble: {
    title: "What isn’t working?",
    draw: () => [big("Check everything for me", () => guideTo("checkup")), quiet("Or choose what you see:"), make("div", {},
      choice("It says the radio isn’t connected", "", () => guideTo(!noRadio() ? "fix" : "radio")),
      choice("I hear nobody at all", "", () => guideTo("unheard")),
      choice("Nobody answers me", "", () => guideTo("silence")),
      choice("It says “Not confirmed”", "", () => guideTo("notConfirmed")),
      choice("A phone can’t open Meshy", "", () => guideTo("phoneHelp")),
      choice("The power is out", "What to switch off, and what to keep", () => guideTo("powerOut")),
      choice("My radio broke, or is lost", "A new one can take its place", () => guideTo("broken")),
      choice("The computer doesn’t work", "Use the radio with a phone", () => guideTo("withoutPC")),
    )],
  },
  checkup: {
    title: "Checking everything",
    draw(data) {
      api("GET", "/health").then((health) => {
        data.health = health;
        refreshGuide();
      }, (error) => {
        data.error = error.message;
        refreshGuide();
      });
      return [];
    },
    live(data) {
      if (data.error) return [make("p", { className: "warning", textContent: data.error }), other("Help with that", () => guideTo("unreachable"))];
      if (!data.health) return [make("p", { className: "looking", role: "status", textContent: "Looking…" })];
      const all = checks(data.health);
      const wrong = [...all.filter((c) => c.level === "bad"), ...all.filter((c) => c.level === "poor")];
      const fine = all.filter((c) => c.level === "good");
      const row = (c) => make("li", { className: "check" }, make("i", { className: c.level, ariaHidden: "true" }), make("div", {}, make("b", { textContent: c.title }), make("p", { textContent: c.words })), ...(c.step ? [other(c.button ?? "Show me", () => guideTo(c.step))] : []));
      return [
        wrong.length ? make("p", { className: "count", textContent: wrong.length === 1 ? "One thing needs you:" : `${wrong.length} things need you, the most important first:` }) : make("div", { className: "worked" }, pigeon(), make("div", {}, make("b", { textContent: "All is well!" }), say("Practise now and then, so that it stays that way."))),
        ...(wrong.length ? [make("ul", { className: "checks" }, ...wrong.map(row))] : []),
        ...(fine.length ? [make("details", { open: !wrong.length }, make("summary", { textContent: `${fine.length} ${fine.length === 1 ? "thing is" : "things are"} fine` }), make("ul", { className: "checks" }, ...fine.map(row)))] : []),
        other("Check again", drawGuide),
      ];
    },
  },

  ...RADIO_STEPS, // setup.js
  hello: HELLO_STEP, // hello.js

  // Setting up, part by part

  name: {
    title: "What’s your name?",
    draw() {
      const name = field("Your first name (optional)", { value: myName(), maxLength: 30, autocapitalize: "words" });
      return [
        say("Everyone at home can write through the same radio. With your name, Meshy adds it to what you write, so that others know which of you it is. Without one, they only see the radio’s name."),
        sheetForm("Save", [name.row], async () => localStorage.setItem("my name", name.input.value.trim()), guideOn),
      ];
    },
  },

  people: {
    title: "Find your people",
    draw(data) {
      const button = data.called ? other("Announce again") : big("Announce my radio");
      const link = field("Paste their link here", { placeholder: "meshcore://…", required: true });
      const mine = myCardLink();
      return [
        say("Radios are silent until they announce themselves. This tells every radio in reach that yours is here, so that others can add you."),
        doing(button, async () => {
          await api("POST", "/advert");
          data.called = true;
          button.textContent = "Announce again";
          button.className = "secondary"; // what matters now is who answers
          refreshGuide();
        }),
        quiet(`It sends your radio’s name, ${state.radio.name}${state.radio.shares_position ? ", and its place" : ""}, and no message.`),
        say("Ask your people to do the same now: this button in their Meshy, or Advert in the MeshCore app. They appear here, and you add them."),
        make("div", { className: "live" }),
        make("details", { className: "far-away" }, make("summary", { textContent: "They aren’t nearby? Swap links" }),
          sheetForm("Add them", [link.row], () => api("POST", "/contacts", { link: link.input.value }), async (result) => {
            await reload();
            link.input.value = "";
            document.activeElement?.blur();
            if (!result.person) return openChat(result.channel.id);
            (data.added ??= []).push(result.person.public_key);
            refreshGuide();
            toast(`${result.person.name} is added.`);
          }),
          quiet("And they need yours. They can scan this in the MeshCore app, or you send them the link:"),
          qrPicture(mine, "QR code of your contact details"),
          ...linkRows(mine)),
      ];
    },
    live(data) {
      const added = (data.added ?? []).map((key) => contactBy(key)).filter(Boolean);
      const found = state.people.found.filter((p) => p.type === 1).slice(0, 8);
      const before = state.people.contacts.length - added.length;
      return [
        ...(added.length || found.length ? [make("ul", {},
          ...added.map((p) => make("li", { className: "found" }, make("div", {}, make("b", { textContent: p.name }), make("small", { className: "good", textContent: "Added" })), other("Change name", () => guideTo("added", { person: p })))),
          ...found.map((p) => make("li", { className: "found" }, make("div", {}, make("b", { textContent: p.name }), make("small", { textContent: `Heard ${ago(p.heard_at)}` })),
            doing(other("Add"), async () => {
              const { person } = await api("POST", "/contacts", { public_key: p.public_key });
              (data.added ??= []).push(person.public_key);
              document.activeElement?.blur();
              await reload();
              refreshGuide();
            }))))]
          : [make("p", { className: data.called ? "looking" : "quiet", role: "status", textContent: data.called ? "Listening. It can take a minute…" : "Whoever your radio hears appears here." })]),
        ...(before > 0 ? [quiet(`Already in your contacts: ${state.people.contacts.filter((p) => !added.includes(p)).map((p) => p.name).slice(0, 6).join(", ")}${before > 6 ? ` and ${before - 6} more` : ""}.`)] : []),
        ...(state.people.contacts.length ? [big("Continue", guideOn)] : []),
      ];
    },
  },
  added: {
    part: "people",
    title: "What do you call them?",
    draw({ person }) {
      const input = field("Their name", { value: person.name === person.radio_name ? "" : person.name, placeholder: `Now shown as ${person.radio_name}`, maxLength: 60, autocapitalize: "words" });
      return [
        say(`Their radio calls itself ${person.radio_name}. You can use a name you’ll recognise. Only you see it.`),
        sheetForm("Save", [input.row], () => api("PUT", `/contacts/${person.public_key}/nickname`, { name: input.input.value }), async () => {
          await reload();
          Object.assign(guide, guide.trail.pop());
          drawGuide();
        }),
      ];
    },
  },
  card: {
    part: "people",
    title: "They need you, too",
    draw() {
      const link = myCardLink();
      return [
        say("Send them this link, or let them scan the code in the MeshCore app. Ask them to send you theirs."),
        qrPicture(link, "QR code of your contact details"),
        ...linkRows(link),
        big("I’ve sent it", guideOn),
      ];
    },
  },

  group: {
    // With a group already there, it only has to be chosen.
    title: () => (onlyChoose() || !isDone.group() ? STEPS.checkins.title : "Make a group"),
    draw(data) {
      if (onlyChoose()) return STEPS.checkins.draw(data);
      const name = field("What shall we call it?", { value: privateGroups().length ? "" : "Family", required: true, maxLength: 31, autocapitalize: "sentences" });
      const ticks = state.people.contacts.map((p) => {
        const input = make("input", { type: "checkbox" });
        return { p, input, row: make("label", { className: "switch" }, input, make("span", {}, make("b", { textContent: p.name }), make("small", { textContent: heardWords(p) }))) };
      });
      const first = !isDone.group();
      return [
        ...(first ? circleWords() : []),
        say(`${first ? "The easiest way is a private group: one" : "In a group, one"} message reaches everyone, and only people you invite can read it.`),
        sheetForm("Make the group", [name.row, ...(ticks.length ? [make("b", { textContent: "Who belongs in it?" }), make("div", { className: "pick-people" }, ...ticks.map((t) => t.row)), quiet("Those you tick get a message that lets them in. You can invite more later.")] : [])],
          () => api("POST", "/channels", { kind: "private", name: name.input.value }), async (made) => {
            if (first) emergency = await api("PUT", "/emergency", { circle: [made.id] }).catch(() => emergency);
            const chosen = ticks.filter((t) => t.input.checked);
            const failed = [];
            for (const { p } of chosen) await api("POST", `/channels/${made.id}/invites`, { public_key: p.public_key, how: "message", client_id: uuid() }).catch(() => failed.push(p.name));
            await reload();
            drawPlain();
            if (failed.length) toast(`Not invited: ${failed.join(", ")}. Try again here.`);
            // It asked for a group so as to choose it, and that is done now.
            const then = data.then === "checkins" && first ? data.after : data.then;
            if (!chosen.length || failed.length) return guideTo("invite", { id: made.id, then });
            guide.data = { then };
            guideOn();
          }),
        ...(guide.walk ? [other("It’s just one person", () => guideTo("checkins"))] : []),
      ];
    },
  },
  whichGroup: {
    title: "Which group?",
    draw: () => [make("div", {}, ...privateGroups().map((c) => choice(c.title, "", () => guideTo("invite", { id: c.id }))))],
  },
  invite: {
    part: "group",
    title: "Who belongs in it?",
    draw(data) {
      api("GET", `/channels/${data.id}/people`).then((people) => {
        data.people = people;
        refreshGuide();
      }, () => {});
      const c = chatBy(data.id);
      return [say(`Invite people to ${c.title}. They get a message with a link that lets them in.`), quiet(INVITE_WARNING)];
    },
    live(data) {
      const c = chatBy(data.id);
      const invited = new Map((data.people?.invited ?? []).map((p) => [p.public_key, p]));
      const rows = state.people.contacts.map((p) => {
        const before = invited.get(p.public_key);
        const words = !before ? "" : before.how === "qr" ? "You showed them the code" : `Invitation ${INVITE_STATUS[before.status] ?? "sent"}`;
        const key = `${data.id} ${p.public_key}`;
        const button = doing(other(before ? "Again" : "Invite"), async () => {
          await api("POST", `/channels/${data.id}/invites`, { public_key: p.public_key, how: "message", client_id: (inviteIds[key] ??= uuid()) });
          delete inviteIds[key];
          document.activeElement?.blur();
          data.people = await api("GET", `/channels/${data.id}/people`);
          refreshGuide();
        });
        return make("li", { className: "found" }, make("div", {}, make("b", { textContent: p.name }), make("small", { textContent: words })), ...(c.invite_fits ? [button] : []));
      });
      return [
        ...(rows.length ? [make("ul", {}, ...rows)] : [quiet("You have nobody to invite yet. You can add people first, and invite them later.")]),
        other("Show a code to someone beside me", () => guideTo("code", { id: data.id, then: data.then })),
        big("Continue", guideOn),
      ];
    },
  },
  code: {
    part: "group",
    title: "Let them scan this",
    draw({ id }) {
      const c = chatBy(id);
      const box = make("div", {}, quiet("Loading…"));
      api("GET", `/channels/${id}/key`).then(({ key }) => {
        const link = `meshcore://channel/add?name=${encodeURIComponent(c.title)}&secret=${key}`;
        box.replaceWith(qrPicture(link, `QR code to join ${c.title}`), ...linkRows(link));
      }, (error) => box.replaceChildren(make("p", { className: "error", textContent: error.message })));
      return [say(`In the MeshCore app, it adds them to ${c.title}.`), quiet(INVITE_WARNING), box, big("Continue", guideOn)];
    },
  },

  checkins: {
    part: "group",
    title: "Who is in your circle?",
    draw(data) {
      const go = big("Continue", guideOn);
      const ready = () => {
        go.disabled = !isDone.group();
        nav.hidden = go.disabled; // no way out twice
      };
      const nav = quiet("You can change this at any time, on the page of your circle.");
      const picker = circlePicker(ready);
      ready();
      return [
        ...circleWords(),
        make("button", { type: "button", className: "plain", textContent: "How circles work", onclick: showCircleHelp }),
        picker,
        ...(privateGroups().length ? [] : [other("Make a group", () => guideTo("group", { then: "checkins", after: data.then }))]),
        ...(state.people.contacts.length ? [] : [other("Add a person", () => guideTo("people", { then: "checkins" }))]),
        go, nav,
      ];
    },
  },

  practice: {
    title: "Practise a check-in",
    underWay: practiceSent,
    draw(data) {
      const all = myCircle();
      if (!all.length) return [say("First we choose who hears it."), big("Choose", () => guideTo("checkins", { then: "practice" }))];
      if (practiceSent(data)) return [];
      const text = signed(`[TEST] ${PRACTICE_WORDS}`);
      const groups = all.filter((one) => one.kind === "channel").map((one) => one.title);
      const people = all.filter((one) => one.kind === "dm").map((one) => one.title);
      const clientId = uuid();
      return [
        say(`Let’s try it. This is a check-in marked TEST, so nobody worries. It goes to your circle: ${circleNames()}.`),
        ...(groups.length ? [say(`In ${listed.format(groups)}, somebody has to press “Got it” or write back. One is enough${groups.length > 1 ? " in each" : ""}, so tell them it’s coming, if you can.`)] : []),
        ...(people.length ? [say(`${listed.format(people)} ${people.length > 1 ? "need" : "needs"} to do nothing: their radio confirms it by itself.`)] : []),
        make("div", {}, quiet("They will read:"), make("p", { className: "key", textContent: groups.length ? asRead(state.radio.name, text) : text })),
        practise(big("Send the practice check-in"), data, clientId),
      ];
    },
    live(data) {
      const { practice } = emergency;
      const last = practiceSent(data);
      const { last_success: success } = practice;
      if (!isDone.group()) return [];
      if (!last) return success ? [quiet(`It last worked ${daysAgo(success.at)}.`)] : [];
      const again = make("button", { type: "button", className: "plain", textContent: "Send another to everyone", onclick: () => {
        data.again = true;
        drawGuide();
      } });
      const words = ({ id, last_try: one }) => {
        if (!one) return "Not practised with yet";
        if (one.answer) return one.answer.how === "delivered" ? `It arrived at their radio ${ago(one.answer.at)}` : `${who(one.answer.by)} answered ${ago(one.answer.at)}`;
        return { queued: "It waits for your radio", sending: "On its way…", waiting: id.startsWith("dm-") ? "Sent. Their radio has not confirmed it yet" : "Sent. Nobody has answered yet", unanswered: "Nobody answered within a day", failed: "It may not have arrived" }[one.status];
      };
      const open = practice.parts.filter((one) => !one.last_try?.answer);
      const stuck = open.filter((one) => !one.last_try || ["failed", "unanswered"].includes(one.last_try.status));
      const list = make("ol", { className: "so-far", role: "status" }, ...practice.parts.map((one) => make("li", { className: open.includes(one) ? "now" : "past" }, bold(one.title), make("small", { textContent: words(one) }))));
      if (!open.length) return [good("It worked!", practice.parts.length > 1 ? "Every part of your circle answered." : ""), list, say("Your circle hears you. Meshy reminds you to practise again."), big("Continue", guideOn), again];
      const lost = stuck.length > 0;
      return [
        list,
        ...stuck.map((one) => practise(other(`Practise with ${one.title}${one.last_try ? " again" : ""}`), data, uuid(), one.id)),
        ...(lost ? [] : [say("You don’t have to wait here. Meshy keeps listening, and this part of your plan gets its tick by itself.")]),
        big("Continue", guideOn),
        other("Nobody answers", () => guideTo("silence")),
        again,
      ];
    },
  },

  phones: {
    title: "Use it on your phones",
    draw() {
      const box = make("div", { className: "guide" }, quiet("Loading…"));
      api("GET", "/card").then(({ phones, access_code }) => {
        const parts = phones.length
          ? [say("This is nice to have. In a power cut the Wi-Fi is usually off, and then you use Meshy on this computer."), say("Connect the phone to the same Wi-Fi as this computer. Then point its camera at this code."), qrPicture(`${phones[0]}/#code=${encodeURIComponent(access_code)}`, "QR code that opens Meshy on a phone"), quiet(`Or type ${phones[0]} in its browser. The access code is ${access_code}.`)]
          : [say("Meshy is set to work only on this computer. In the file config.toml, change host to \"0.0.0.0\" and start Meshy again.")];
        box.replaceChildren(...parts);
      }, (error) => box.replaceChildren(make("p", { className: "error", textContent: error.message })));
      const go = () => {
        markPlan("phones");
        guideOn();
      };
      return [
        ...(canInstall ? [say("You’re on a phone now. Put Meshy on its home screen, so that it’s easy to find."), other("Show me how", showInstall), quiet("For someone else’s phone:")] : []),
        box,
        big("That’s done", go),
        other("The phone can’t open it", () => guideTo("phoneHelp")),
      ];
    },
  },
  phoneHelp: {
    title: "When a phone can’t open Meshy",
    draw: () => [
      make("ol", { className: "steps" },
        make("li", { textContent: "Is the phone on your home Wi-Fi, and not on a guest network or mobile data?" }),
        make("li", { textContent: "Does the phone say the Wi-Fi has no internet? Choose to stay connected." }),
        make("li", { textContent: "On the computer, open the Meshy folder, double-click allow-phones and choose Yes." }),
        make("li", { textContent: "Did it work before? The computer’s address may have changed. Scan the new code." })),
      big("Show me the code", () => guideTo("phones")),
    ],
  },

  paper: {
    title: "Put it on paper",
    draw: () => [
      say("Print one sheet that anyone at home can follow, even if they have never used this. It has your radio’s name and photo, the address and the access code, and the repeaters that you look after."),
      big("Open the sheet", () => {
        markPlan("paper");
        location.href = "/card";
      }),
      quiet("Keep it with the radio."),
    ],
  },
  // All bulletins, for the basic level. The advanced one has a tab for them.

  reports: {
    title: "Bulletins",
    draw: () => [say("What others have reported. To tell your people something, write to them on the first screen, with the label Heads up."), make("button", { type: "button", className: "plain", textContent: "How bulletins work", onclick: showAboutBulletins })],
    live() {
      const rows = [...reportRows(), ...removedPart((s) => reportRow(s))];
      return [...(services.length ? [] : [quiet("Nothing is reported now.")]), ...(rows.length ? [make("ul", { className: "services" }, ...rows)] : [])];
    },
  },

  // Later

  channel: {
    title: "Channels near you",
    draw() {
      setTimeout(refreshNearby); // once it is on the page
      const name = field("Its name", { placeholder: "Such as: #hiking", required: true });
      return [
        say("Open channels are for anyone. Strangers can read what you write there."),
        make("div", { className: "nearby" }, quiet("Listening…")),
        make("details", {}, make("summary", { textContent: "I know the name of a channel" }), sheetForm("Join it", [name.row], () => api("POST", "/channels", { kind: "hashtag", name: name.input.value }), joined)),
      ];
    },
  },
  rename: {
    title: "Whose name?",
    draw: () => contactPicker((p) => guideTo("newName", { person: p })),
  },
  newName: {
    title: "What do you call them?",
    draw: ({ person }) => [nameForm(person.public_key, person.name, person.radio_name, "Save", async () => {
      await reload();
      closeGuide();
    })],
  },
  remove: {
    title: "Who would you like to remove?",
    draw: () => contactPicker((p) => guideTo("reallyRemove", { person: p })),
  },
  reallyRemove: {
    title: "Are you sure?",
    draw: ({ person }) => [
      say(`${person.name} can no longer write to you, and you can’t write to them, until you add them again.`),
      doing(big(`Remove ${person.name}`), async () => {
        await api("DELETE", `/contacts/${person.public_key}`);
        await reload();
        closeGuide();
      }),
    ],
  },
  leave: {
    title: "Which one would you like to leave?",
    draw() {
      const all = state.conversations.filter((c) => c.kind === "channel" && c.active);
      return [make("div", {}, ...all.map((c) => choice(c.title, c.channel_kind === "private" ? "Private group" : "Open channel", () => guideTo("reallyLeave", { c })))), ...(all.length ? [] : [quiet("You aren’t in any.")])];
    },
  },
  reallyLeave: {
    title: "Are you sure?",
    draw: ({ c }) => [
      say(c.channel_kind === "private" ? `You need a new invitation to come back to ${c.title}.` : `You can join ${c.title} again at any time.`),
      doing(big(`Leave ${c.title}`), async () => {
        await api("DELETE", `/channels/${c.id}`);
        await reload();
        closeGuide();
      }),
    ],
  },
  look: {
    title: "How should it look?",
    draw() {
      const set = (key, value) => () => {
        changeView(key, value);
      };
      return [
        make("div", {},
          THEME === "light" ? choice("Darker, for the night", "The same screen in dark colours", set("theme", "dark")) : choice("Lighter, for the day", "The same screen in pink and sage", set("theme", "light")),
          choice("Show me everything", "The advanced screen, with a map and radio figures. The pigeon with the headset brings you back.", set("level", "advanced"))),
        quiet("Only this device changes."),
      ];
    },
  },

  // Fixing the radio: one question at a time. If it connects, that is said at once.

  fix: {
    title: "Let’s fix the radio",
    draw: () => (state.radio.status === "connected" ? [] : [
      say("Look at the two-way radio. Is its little screen, or a light on it, on?"),
      big("Yes, it’s on", () => guideTo("fixPhones")),
      other("No, it’s dark", () => guideTo("fixPower")),
    ]),
    live: () => radioNow(),
  },
  fixPower: {
    title: "Give it power",
    draw: () => [say("Plug it into a USB charger, the computer or a power bank. If the screen stays dark, try another cable: some only carry power for certain devices."), big("It’s lit now", () => guideTo("fixPhones"))],
    live: () => radioNow(),
  },
  fixPhones: {
    title: "Free it from phones",
    draw: () => [say("Only one thing can use the radio at a time. Turn off Bluetooth on every phone nearby, or close the MeshCore app. If the radio is on a cable, unplug it and plug it in again."), big("Done. What’s next?", () => guideTo("fixReset"))],
    live: () => radioNow(),
  },
  fixReset: {
    title: "Wake it up",
    draw: () => [say("Bring the radio next to the computer. Press its small RST button once, and wait a minute."), quiet("Then turn Bluetooth off and on again on the computer: click the icons at the right end of the bar at the bottom of the screen."), big("Still not connected", () => guideTo("fixLast"))],
    live: () => radioNow(),
  },
  fixLast: {
    title: "Use a phone instead",
    draw: () => [say("Close Meshy on the computer. On a phone, turn Bluetooth on and open the MeshCore app. Connect to your radio there: your people and groups are on it."), quiet("Restarting the computer also helps sometimes."), other("Pair the radio again", () => guideTo("find")), other("It’s broken", () => guideTo("broken"))],
    live: () => radioNow(),
  },
  unheard: {
    title: "When you hear nobody",
    draw: () => [
      ...(state.radio.heard_at ? [make("p", { className: "warning", textContent: `Your radio did hear something, ${ago(state.radio.heard_at)}. So it works, and others are out there.` })] : []),
      say("Try these in order. Wait ten minutes after each one: the mesh can be quiet for a while."),
      make("ol", { className: "steps" },
        make("li", { textContent: "Is the antenna screwed on tightly? Never use the radio without it: that can break it." }),
        make("li", { textContent: "Take the radio higher: upstairs, to a window, or outside. Walls, hills and cars get in the way." }),
        make("li", { textContent: `Did it ever hear anyone? If not, its region setting may be wrong. You can change it ${WHERE_REGION}. It must be the same as your neighbours’.` }),
        make("li", { textContent: "Is the power out? Then the repeaters may be off too, and you only hear radios near you." })),
      big("The power is out", () => guideTo("repeaters")),
      other("Check everything", () => guideTo("checkup")),
    ],
  },
  repeaters: {
    title: "Without repeaters",
    draw: () => [
      say("Repeaters are radios on hills and roofs that pass messages on. In a long power cut, they can fall silent one by one. Then two radios must hear each other directly."),
      make("ol", { className: "steps" },
        make("li", { textContent: "Go high. From a hill or a top floor, a radio can reach many times further than from a kitchen." }),
        make("li", { textContent: "Agree on fixed times, such as every full hour, and go to your best place for a few minutes." }),
        make("li", { textContent: "Ask someone who hears both of you to pass messages on by hand." }),
        make("li", { textContent: "Keep messages short, and say when you will be on again." })),
      big("Send a message to try it", () => guideTo("practice")),
    ],
  },
  notConfirmed: {
    title: "What “Not confirmed” means",
    draw: () => [
      say("Meshy sent the message up to three times, and their radio did not answer. It may still have arrived: sometimes only the answer gets lost."),
      make("ol", { className: "steps" },
        make("li", { textContent: "Press Retry under the message. They may then see it twice, which does no harm." }),
        make("li", { textContent: "Try again in a few minutes, or from a higher place." }),
        make("li", { textContent: "Send it to your group as well. Others there may hear you, and can pass it on." }),
        make("li", { textContent: "New to each other? They must have you as a contact, too." })),
      other("Send them my details", () => guideTo("card")),
      other("Nobody answers me", () => guideTo("silence")),
    ],
  },
  powerOut: {
    title: "When the power is out",
    draw: () => [
      make("ol", { className: "steps" },
        make("li", { textContent: "Check in with your circle now, while everything still runs. Say when you will be on again." }),
        make("li", { textContent: "Write and read on the computer itself, in its browser. It needs no Wi-Fi and no internet." }),
        make("li", { textContent: "Make a laptop last: dim its screen, and close every other program. If you can, charge it from a power bank made for laptops, or in the car. The radio takes very little, and can run from the laptop’s USB port." }),
        make("li", { textContent: "Phones can’t open Meshy while the Wi-Fi is off. Nothing is missed: it is all on the computer." }),
        make("li", { textContent: "Is the battery getting low? Agree with your circle on times to check in, and turn everything off in between. At the very end, the radio also works with a phone." }),
        make("li", { textContent: ADVANCED ? "Report the power cut, so that others know how far it reaches." : "Tell others where the power is out, on the first screen, with the label Heads up." })),
      ...(ADVANCED ? [big("Report it", () => addBulletin({ title: "Power is out", symbol: "power" }))] : []),
      other("Use the radio with a phone", () => guideTo("withoutPC")),
      other("I hear nobody", () => guideTo("repeaters")),
    ],
  },
  withoutPC: {
    title: "The radio with a phone",
    draw: () => [
      say("Your people and groups are on the radio itself, so a phone can take over. It needs the MeshCore app, which must be installed while there is internet. Do that today."),
      make("ol", { className: "steps" },
        make("li", { textContent: "Close Meshy on the computer, or turn the computer off. Otherwise it keeps the radio." }),
        make("li", { textContent: "Turn on Bluetooth on the phone, and open the MeshCore app." }),
        make("li", { textContent: `Connect to MeshCore-${state.radio.name || "and the name of your radio"}. The number is on the radio’s screen. If it has none, try 123456.` }),
        make("li", { textContent: "To come back, close that app and start Meshy again. Messages you read on the phone stay on the phone." })),
      quiet("This is also on the printed sheet, and in help.txt in the Meshy folder."),
      ...(offline ? [] : [other("Print the sheet now", () => guideTo("paper"))]),
    ],
  },
  unreachable: {
    title: "When this can’t reach the computer",
    draw: () => [
      make("ol", { className: "steps" },
        make("li", { textContent: "Is the computer on and awake, and is the black Meshy window still open? If not, double-click the Meshy icon." }),
        make("li", { textContent: "Is this phone on your home Wi-Fi? If it says there is no internet, stay connected." }),
        make("li", { textContent: "Is the Wi-Fi box on? In a power cut, use Meshy on the computer itself." }),
        make("li", { textContent: "Did the computer get a new address? On the computer, open Settings, then Connect a phone, and scan the new code." })),
      quiet("This page comes back by itself when it can."),
      other("Use the radio with this phone instead", () => guideTo("withoutPC")),
    ],
  },
  silence: {
    title: "When nobody answers",
    draw: () => [
      make("ol", { className: "steps" },
        make("li", { textContent: "Is your antenna screwed on? Never use the radio without it: that can break it." }),
        make("li", { textContent: "Their radio must be on, and near someone who looks at it. Agree on times to check." }),
        make("li", { textContent: "Put your radio higher up, or by a window. This often helps most." }),
        make("li", { textContent: `Both radios need the same region setting. It is ${WHERE_REGION}. If you hear nobody at all, check that first.` }),
        make("li", { textContent: "In a group, “Sent” only means that it left your radio. To one person, “Delivered” means that it arrived." }),
        make("li", { textContent: "New to each other? Both of you need the other as a contact." })),
      big("Practise again", () => guideTo("practice", { again: true })),
      other("Send them my details", () => guideTo("card")),
    ],
  },
};

/** Everything that can be checked from here, with what to do about it. `health` is what the
 *  PC says about itself. */
function checks(health) {
  const { radio, signals } = state;
  const found = [];
  const add = (level, title, words, step, button) => found.push({ level, title, words, step: level === "good" ? null : step, button });
  const connected = radio.status === "connected";
  if (noRadio()) add("bad", "Your radio", "None is connected yet.", "radio", "Connect it");
  else if (!connected) add("bad", "Your radio", "It is not connected.", "fix", "Fix it");
  else add("good", "Your radio", `${radio.name} is connected.`);

  const volts = radio.stats?.battery_mv / 1000;
  if (connected && volts) {
    if (volts < 3.5) add("bad", "The radio’s battery", `Nearly empty, at ${volts.toFixed(2)} V. Plug it in now.`);
    else if (volts < 3.7) add("poor", "The radio’s battery", `Getting low, at ${volts.toFixed(2)} V. Plug it in when you can.`);
    else add("good", "The radio’s battery", `${volts.toFixed(2)} V.`);
  }
  if (connected) {
    const quietFor = now() - (radio.heard_at ?? health.started_at);
    if (radio.heard_at && quietFor < 3600) add("good", "Hearing others", `Your radio heard something ${ago(radio.heard_at)}.`);
    else if (!radio.heard_at && quietFor < 900) add("poor", "Hearing others", "Nothing yet. Meshy started a few minutes ago, so give it a little time.", "unheard");
    else add("bad", "Hearing others", radio.heard_at ? `Nothing since ${when(radio.heard_at)}.` : "Your radio has heard nobody since Meshy started.", "unheard");
    const hops = signals.map((s) => s.hops).filter((n) => n !== null);
    if (hops.length >= 5) {
      const direct = hops.filter((n) => n === 0).length;
      if (direct) add("good", "Without repeaters", `You hear ${direct} of the last ${hops.length} transmissions directly.`);
      else add("poor", "Without repeaters", "Everything you hear comes through repeaters. If they lose power, you may hear nobody.", "repeaters", "What to do");
    }
  }
  if (health.waiting) add(connected ? "poor" : "bad", "Your messages", `${health.waiting} ${health.waiting === 1 ? "is" : "are"} waiting to be sent.`, connected ? null : "fix");
  else if (health.failed) add("poor", "Your messages", `${health.failed} in the last day ${health.failed === 1 ? "was" : "were"} not confirmed.`, "notConfirmed", "What it means");
  if (!state.people.contacts.length) add("poor", "Your people", "You have nobody to write to yet.", "people", "Add someone");
  if (!isDone.group()) add("bad", "Your circle", "Nobody hears your check-ins yet.", "checkins", "Choose");
  else add("good", "Your circle", `Your check-ins go to ${circleNames()}.`);
  const { practice } = emergency;
  if (practice.due || !practice.last_success) add("poor", "Practice", practice.last_success ? `It last worked ${daysAgo(practice.last_success.at)}.` : "You have never had an answer. Try it before you need it.", "practice", "Practise");
  else add("good", "Practice", `It last worked ${daysAgo(practice.last_success.at)}.`);

  if (health.power && !health.power.plugged) add(health.power.percent < 30 ? "bad" : "poor", "This computer’s power", `It runs on its battery, with ${health.power.percent}% left. Windows can put it to sleep, and then no alarm sounds.`, "powerOut", "What to do");
  else if (!health.power && state.awake.can) add("poor", "This computer’s power", "It has no battery, so it stops in a power cut. A laptop with a charged battery keeps you connected.", "powerOut", "What to do");
  else if (health.power) add("good", "This computer’s power", `Plugged in, with ${health.power.percent}% in the battery.`);
  if (state.awake.can && state.awake.plugged_in && !state.awake.holding) add("poor", "Staying awake", state.awake.wanted ? "Windows did not let Meshy keep this computer awake. Turn off sleep in its settings." : "This computer may go to sleep, and then no alarm sounds. Settings has a switch for that.");
  if (!health.open_to_phones) add("poor", "Phones at home", "Meshy is set to work only on this computer.", "phones");
  else if (!health.network) add("poor", "Phones at home", "The computer is on no network, so phones can’t open Meshy. Is the Wi-Fi box on?", "phoneHelp");
  else add("good", "Phones at home", "The computer is on your network.");
  if (health.free_mb < 500) add(health.free_mb < 50 ? "bad" : "poor", "Room on this computer", `Only ${health.free_mb} MB is free. Meshy can’t save messages when it is full.`);
  const { backup } = health;
  if (!backup && !noRadio()) add("poor", "A backup of the radio", "There is none. If the radio breaks, you start again as somebody new.", "backup", "Save it");
  else if (backup?.new_groups) add("poor", "A backup of the radio", `Saved ${daysAgo(backup.at)}. Since then you joined ${countWords(backup.new_groups, "group or channel", "groups and channels")}.`, "backup", "Save it again");
  else if (backup) add("good", "A backup of the radio", `Saved ${daysAgo(backup.at)}.`);
  if (!isDone.paper()) add("poor", "The printed sheet", "You may need it when no screen works.", "paper", "Print it");
  return found;
}

/** Said on every page about fixing the radio, as soon as it is true. */
function radioNow() {
  if (state.radio.status === "connected") return [make("div", { className: "worked" }, pigeon(), make("div", {}, make("b", { textContent: "It’s connected!" }), say("You can close this now.")))];
  return [quiet(state.radio.status === "connecting" ? "Meshy is looking for it now…" : "Not connected yet. Meshy keeps trying by itself.")];
}
