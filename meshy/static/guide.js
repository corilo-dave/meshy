"use strict";

// The guide: one question or one job at a time, in plain words, instead of menus. It walks
// through setting up, and helps with everything else later. It takes the place of a chat, and
// is in the address as #guide, so the phone's back gesture closes it. Loaded before app.js.

let guide = null; // {step, data, walk, trail}

// Few parts, because a household does this once and wants to be done. Phones and paper are
// offered at the end.
const SETUP = ["radio", "people", "group", "practice"];
const did = (step) => localStorage.getItem(`guide ${step}`) === "done";
const privateGroups = () => state.conversations.filter((c) => c.active && c.channel_kind === "private");
const isDone = {
  radio: () => !noRadio(),
  people: () => state.people.contacts.length > 0,
  group: () => Boolean(emergency?.target?.can_send),
  practice: () => Boolean(emergency?.practice.last_success),
};
const setupLeft = () => (did("setup") ? [] : SETUP.filter((step) => !isDone[step]()));

function showGuide(step = "start", data = {}, walk = false) {
  guide = { step, data, walk, trail: [] };
  if (location.hash !== "#guide") {
    if (location.hash) history.replaceState(history.state, "", "#guide");
    else history.pushState({ fromList: true }, "", "#guide");
    followAddress(); // this draws it
  } else drawGuide();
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
    drawGuide();
  }
}

function guideTo(step, data = {}) {
  guide.trail.push({ step: guide.step, data: guide.data });
  Object.assign(guide, { step, data });
  drawGuide();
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
  const at = SETUP.indexOf(STEPS[guide.step].part ?? guide.step);
  const next = SETUP.slice(at + 1).find((step) => !isDone[step]());
  guideTo(next ?? "ready");
}

function drawGuide() {
  if (!guide || !state || !emergency) return;
  const step = STEPS[guide.step];
  const part = SETUP.indexOf(step.part ?? guide.step);
  const box = make("div", { className: "guide" });
  if (guide.walk && part >= 0) {
    box.append(make("p", { className: "progress", ariaLabel: `Part ${part + 1} of ${SETUP.length}` }, ...SETUP.map((_, i) => make("i", { className: i < part ? "past" : i === part ? "now" : "" })), make("span", { textContent: `${part + 1} of ${SETUP.length}` })));
  }
  box.append(...step.draw(guide.data));
  const live = box.querySelector(".live") ?? make("div", { className: "live" }); // a step can say where
  if (!live.parentNode) box.append(live);
  if (step.live) live.replaceChildren(...step.live(guide.data));
  const nav = make("div", { className: "guide-nav" });
  if (guide.trail.length) {
    nav.append(make("button", { type: "button", className: "plain", textContent: "Back", onclick: () => {
      Object.assign(guide, guide.trail.pop());
      drawGuide();
    } }));
  }
  if (guide.walk && part >= 0) nav.append(make("button", { type: "button", className: "plain skip", textContent: "Skip this", hidden: isDone[SETUP[part]](), onclick: () => {
    delete guide.data.then;
    guideOn();
  } }));
  if (nav.children.length) box.append(nav);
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
  if (skip) skip.hidden = isDone[step.part ?? guide.step](); // it has a button of its own to go on
}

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

/** There is a group, and nobody has said yet that it should hear from them. */
const onlyChoose = () => Boolean(guide?.walk) && !emergency?.target?.can_send && privateGroups().length > 0;

const myCardLink = () => `meshcore://contact/add?name=${encodeURIComponent(state.radio.name)}&public_key=${state.radio.public_key}&type=1`;
const inviteIds = {}; // so that pressing Invite twice sends one message

/** The first radio is used at once. Any other is only added to the list. */
async function takeRadio(transport, where, then) {
  if (!state.radios.some((r) => r.key)) {
    await api("PUT", "/radio", { transport, where });
    state.radio.chosen = true;
    return guideTo("connecting", { then });
  }
  toast("Connecting to it. This can take a minute.");
  const { radio } = await api("POST", "/radios", { transport, where });
  guideTo("radioAdded", { radio });
}

const STEPS = {
  // Where to begin

  start: {
    title: "What would you like to do?",
    draw() {
      const left = setupLeft();
      const parts = [];
      if (left.length) {
        parts.push(say(left.length === SETUP.length ? "Let’s get you ready, one small step at a time. You can stop whenever you like." : "Let’s carry on getting you ready, one small step at a time."));
        parts.push(big(left.length === SETUP.length ? "Start" : "Carry on", () => showGuide(left[0], {}, true)));
        parts.push(quiet("Or tell me what you need:"));
      }
      parts.push(make("div", {},
        ...(BULLETINS ? [choice("I want to report what’s happening", "Power, water, roads, weather and more", () => guideTo("report"))] : []),
        choice("I want to reach someone", "Add a person, start a group, or find a local channel", () => guideTo("reach")),
        choice("I want to be ready for an emergency", "Practise, choose who hears from you, print the instructions", () => guideTo("prepare")),
        choice("I want to change or remove something", "Names, people, groups, and how Meshy looks", () => guideTo("change")),
        choice("Settings", "Your radio, phones, sound and more", () => openPage("settings")),
        choice("Something isn’t working", "We’ll find out what, together", () => guideTo("trouble")),
        choice("How does this work?", "Two-way radios and messages, in plain words", showPrimer),
      ));
      return parts;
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
  prepare: {
    title: "Let’s get you ready",
    draw: () => [make("div", {},
      choice("Practise", emergency?.practice.last_success ? `Last worked ${daysAgo(emergency.practice.last_success.at)}` : "Not done yet", () => guideTo("practice")),
      choice("Choose who hears from me", emergency?.target ? `Now: ${emergency.target.title}` : "Nobody chosen yet", () => guideTo("checkins")),
      choice("Use Meshy on a phone", "Yours, or anyone’s at home", () => guideTo("phones")),
      choice("Print the instructions", "One sheet that anyone at home can follow", () => guideTo("paper")),
    )],
  },
  change: {
    title: "What would you like to change?",
    draw: () => [make("div", {},
      ...(state.people.contacts.length ? [choice("What I call someone", "Only you see it", () => guideTo("rename")), choice("Remove someone", "", () => guideTo("remove"))] : []),
      choice("Leave a group or channel", "", () => guideTo("leave")),
      choice("Add a radio, or use another", "This one is " + (state.radio.name || "not connected yet"), () => guideTo("find")),
      choice("My own name", localStorage.getItem("my name") || "Not set on this device", () => guideTo("name")),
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

  // The radio

  radio: {
    title: "Let’s connect your radio",
    draw: () => [
      say("Your two-way radio (a transceiver) sends and receives your messages. Meshy needs it to do anything."),
      make("ol", { className: "steps" },
        make("li", { textContent: "Plug it into USB power, beside the computer that runs Meshy. If it has a little screen, it lights up." }),
        make("li", { textContent: "Close the MeshCore app on every phone nearby. The radio talks to one thing at a time." })),
      big("Find my radio", () => guideTo("find", { then: guide.data.then })),
      other("It’s a brand-new radio", () => guideTo("newRadio")),
      other("It doesn’t turn on", () => guideTo("darkScreen")),
    ],
  },
  newRadio: {
    part: "radio",
    title: "Prepare a new radio, once",
    draw: () => [
      say("A new radio needs three things before Meshy can use it. The MeshCore app or website does them, with internet."),
      make("ol", { className: "steps" },
        make("li", { textContent: "MeshCore’s companion firmware, for Bluetooth. Some radios are sold with it. If not, install it at flasher.meshcore.io." }),
        make("li", { textContent: "The same region setting as the people you want to reach. With another one, you hear nobody. Ask a neighbour or your local MeshCore group which it is." }),
        make("li", { textContent: "A name that your people will recognise." })),
      quiet("Then close the MeshCore app, so that Meshy can use the radio."),
      big("It’s ready", () => guideTo("find")),
    ],
  },
  darkScreen: {
    part: "radio",
    title: "Give it power",
    draw: () => [say("Try another USB cable or charger. If it has a battery, let it charge for a few minutes, then press its small RST button once."), big("It’s lit now", () => guideTo("find"))],
  },
  find: {
    part: "radio",
    title: "Which one is yours?",
    draw(data) {
      const box = make("div", { className: "guide" });
      const use = (transport, where) => () => takeRadio(transport, where, data.then);
      const look = async () => {
        again.disabled = true;
        box.replaceChildren(make("p", { className: "looking", role: "status", textContent: "Looking for radios nearby…" }));
        const found = await api("POST", "/radio/find").catch((error) => ({ radios: [], ports: [], problem: error.message }));
        again.disabled = false;
        if (!box.isConnected) return;
        const row = (name, about, button, action) => make("li", { className: "found" }, make("div", {}, make("b", { textContent: name }), make("small", { textContent: about })), doing(other(button), action));
        const near = (signal) => (signal > -60 ? "Very close" : signal > -80 ? "Nearby" : "Further away");
        const radios = found.radios.map((r) => row(r.name.replace(/^MeshCore-/, ""), `${near(r.signal)} · ${r.paired ? "paired before" : "over Bluetooth"}`, "This one", r.paired ? use("ble", r.address) : async () => guideTo("pin", { radio: r, then: data.then })));
        const ports = found.ports.filter((p) => p.likely).map((p) => row("On a USB cable", p.name, "This one", use("serial", p.port)));
        const rest = found.ports.filter((p) => !p.likely).map((p) => row(p.port, p.name, "Try it", use("serial", p.port)));
        box.replaceChildren(
          ...(found.problem ? [make("p", { className: "warning", textContent: found.problem })] : []),
          ...(radios.length || ports.length ? [make("ul", {}, ...radios, ...ports)] : [say("No radio answered. Is its screen lit? Is a phone still connected to it? Bring it closer and look again.")]),
          ...(rest.length ? [make("details", {}, make("summary", { textContent: "It’s on a cable, but not listed" }), quiet("Only a radio with MeshCore’s USB firmware works over a cable. With the Bluetooth firmware, the cable only gives it power."), make("ul", {}, ...rest))] : []),
        );
      };
      const again = other("Look again", look);
      setTimeout(look); // once it is on the page
      return [quiet(state.radio.status === "connected" ? `${state.radio.name} is in use now, so it is not in this list. Another one is added to your list. You choose afterwards whether it becomes the active one.` : "This takes about ten seconds."), box, again];
    },
  },
  pin: {
    part: "radio",
    title: "Type its number",
    draw({ radio, then }) {
      const pin = field("The six digits on the radio’s screen", { inputMode: "numeric", required: true, maxLength: 7, autocomplete: "off", placeholder: "123456" });
      return [
        say(`Look at the screen of ${radio.name.replace(/^MeshCore-/, "")}. It shows a number with six digits. A radio without a screen usually has 123456.`),
        sheetForm("Connect", [pin.row], async () => {
          await api("POST", "/radio/pair", { address: radio.address, pin: pin.input.value });
          await takeRadio("ble", radio.address, then);
        }, () => {}),
        quiet("Connecting can take up to a minute."),
        other("It doesn’t work", () => guideTo("windows", { radio, then })),
      ];
    },
  },
  windows: {
    part: "radio",
    title: "Pair it in Windows instead",
    draw: ({ then }) => [
      say("Do this on the computer that runs Meshy."),
      doing(other("Open Windows’ Bluetooth settings"), () => api("POST", "/radio/windows")),
      make("ol", { className: "steps" },
        make("li", { textContent: "Press Add device, then Bluetooth." }),
        make("li", { textContent: "Choose the name that starts with MeshCore." }),
        make("li", { textContent: "Type the number on the radio’s screen, and press Connect." })),
      big("Done. Find it again", () => guideTo("find", { then })),
    ],
  },
  // Another radio is only added. Which one is active is a separate choice.
  radioAdded: {
    part: "radio",
    title: "It’s in Meshy now",
    draw: ({ radio }) => (radio.now
      ? [say(`That is ${radio.name}, which is active already.`), big("Good", closeGuide)]
      : [make("div", { className: "worked" }, pigeon(), make("div", {}, make("b", { textContent: radio.name }), say("It is in your list, and not active yet."))),
        say(`${state.radio.name || "Your other radio"} stays active until you change it.`),
        activateButton(radio),
        other("Set it up first", () => visitRadio(radio)),
        other("Later", closeGuide)]),
  },
  connecting: {
    part: "radio",
    title: "Connecting",
    draw: () => [],
    live(data) {
      if (state.radio.status === "connected") return [make("div", { className: "worked" }, pigeon(), make("div", {}, make("b", { textContent: "It’s connected!" }), say(`Your radio is called ${state.radio.name}.`))), big("Continue", () => guideOn())];
      const parts = [make("p", { className: "looking", role: "status", textContent: "Talking to your radio. This can take a minute…" })];
      if (state.radio.status === "disconnected" && state.radio.detail) parts.push(quiet(`Last try: ${state.radio.detail}`), other("Help me fix it", () => guideTo("fix")), other("Choose another radio", () => guideTo("find", { then: data.then })));
      return parts;
    },
  },

  // Setting up, part by part

  name: {
    title: "What’s your name?",
    draw() {
      const name = field("Your first name is enough", { value: localStorage.getItem("my name") ?? "", required: true, maxLength: 30, autocapitalize: "words" });
      return [
        say("Everyone in your home shares one radio, so your messages for help should say who is writing."),
        sheetForm("That’s me", [name.row], async () => localStorage.setItem("my name", name.input.value.trim()), guideOn),
      ];
    },
  },

  people: {
    title: "Find your people",
    draw(data) {
      const button = data.called ? other("Call out again") : big("Call out");
      const link = field("Paste their link here", { placeholder: "meshcore://…", required: true });
      const mine = myCardLink();
      return [
        say("Everyone you want to reach needs a two-way radio of their own. Press this, and ask them to press Announce in Meshy, or Advert in the MeshCore app. Then you find each other here."),
        doing(button, async () => {
          await api("POST", "/advert");
          data.called = true;
          button.textContent = "Call out again";
          button.className = "secondary"; // what matters now is who answers
          refreshGuide();
        }),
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
      const added = (data.added ?? []).map((key) => state.people.contacts.find((p) => p.public_key === key)).filter(Boolean);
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
      const input = field("Their name", { value: person.name === person.radio_name ? "" : person.name, placeholder: person.radio_name, maxLength: 60, autocapitalize: "words" });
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
    title: () => (onlyChoose() ? STEPS.checkins.title : "Make a group"),
    draw(data) {
      if (onlyChoose()) return STEPS.checkins.draw(data);
      const name = field("What shall we call it?", { value: privateGroups().length ? "" : "Family", required: true, maxLength: 31, autocapitalize: "sentences" });
      const ticks = state.people.contacts.map((p) => {
        const input = make("input", { type: "checkbox" });
        return { p, input, row: make("label", { className: "switch" }, input, make("span", {}, make("b", { textContent: p.name }), make("small", { textContent: heardWords(p) }))) };
      });
      const first = !emergency.target?.can_send;
      return [
        say(`In a group, one message reaches everyone. Only people you invite can read it.${first ? " Your “I’m OK” and “I need help” will go to it." : ""}`),
        sheetForm("Make the group", [name.row, ...(ticks.length ? [make("b", { textContent: "Who belongs in it?" }), make("div", { className: "pick-people" }, ...ticks.map((t) => t.row)), quiet("Those you tick get a message that lets them in. You can invite more later.")] : [])],
          () => api("POST", "/channels", { kind: "private", name: name.input.value }), async (made) => {
            if (first) emergency = await api("PUT", "/emergency", { target: made.id }).catch(() => emergency);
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
        ...(guide.walk ? [other("Just one person hears from me", () => guideTo("checkins"))] : []),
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
      const c = state.conversations.find((other) => other.id === data.id);
      return [say(`Invite people to ${c.title}. They get a message with a link that lets them in.`), quiet(INVITE_WARNING)];
    },
    live(data) {
      const c = state.conversations.find((other) => other.id === data.id);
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
      const c = state.conversations.find((other) => other.id === id);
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
    title: "Who should hear from you?",
    draw(data) {
      const error = make("p", { className: "error", role: "alert" });
      const row = (id, name, about) => choice(name, about, async () => {
        try {
          emergency = await api("PUT", "/emergency", { target: id });
          drawPlain();
          guideOn();
        } catch (problem) {
          error.textContent = problem.message;
        }
      });
      const groups = privateGroups();
      const people = state.people.contacts;
      const open = state.conversations.filter((c) => c.active && c.kind === "channel" && c.channel_kind !== "private");
      const now = emergency?.target?.id;
      const mark = (id, about) => (id === now ? "Chosen now" : about);
      return [
        say("When you press “I’m OK” or “I need help”, who should get the message? A group is best, because everyone hears you at once."),
        error,
        ...(groups.length ? [make("div", {}, ...groups.map((c) => row(c.id, c.title, mark(c.id, "Everyone in the group"))))] : [other("Make a group first", () => guideTo("group", { then: "checkins", after: data.then }))]),
        ...(people.length ? [quiet("Or just one person:"), make("div", {}, ...people.map((p) => row(`dm-${p.public_key}`, p.name, mark(`dm-${p.public_key}`, ""))))] : []),
        ...(open.length ? [make("details", {}, make("summary", { textContent: "An open channel, which strangers can read" }), ...open.map((c) => row(c.id, c.title, mark(c.id, "Anyone can read it"))))] : []),
      ];
    },
  },

  practice: {
    title: "Try it out",
    draw() {
      const { target } = emergency;
      if (!target?.can_send) return [say("First we choose who hears from you."), big("Choose", () => guideTo("checkins", { then: "practice" }))];
      const signed = field("Your first name, to sign it with", { value: localStorage.getItem("my name") ?? "", required: true, maxLength: 30, autocapitalize: "words" });
      const button = big("Send a practice message");
      let clientId = uuid();
      return [
        say(target.kind === "dm" ? `Meshy sends ${target.title} a message marked TEST. It worked when their radio confirms it.` : `Meshy sends ${target.title} a message marked TEST. It worked when someone writes back. Tell them it’s coming, so that somebody answers.`),
        signed.row,
        doing(button, async () => {
          const name = signed.input.value.trim();
          if (!name) throw new Error("Write your name first.");
          localStorage.setItem("my name", name);
          await api("POST", "/emergency/check-in", { kind: "test", name, note: "Practice, please answer", client_id: clientId });
          clientId = uuid();
          emergency = await api("GET", "/emergency");
          button.textContent = "Send another";
          button.className = "secondary";
          document.activeElement?.blur();
          refreshGuide();
        }),
      ];
    },
    live() {
      const { last_try: last, last_success: success } = emergency.practice;
      const parts = [];
      if (last?.answer) parts.push(make("div", { className: "worked" }, pigeon(), make("div", {}, make("b", { textContent: "It worked!" }), say(outcomeWords(last).replace(" Open the chat to read it.", "")))));
      else if (last) parts.push(make("p", { className: "warning", textContent: `${outcomeWords(last)}${last.status === "waiting" ? " You can close this. Meshy keeps listening." : ""}` }));
      if (success && !last?.answer) parts.push(quiet(`It last worked ${daysAgo(success.at)}.`));
      if (last) parts.push(big("Continue", guideOn));
      return parts;
    },
  },

  phones: {
    title: "Use it on your phones",
    draw() {
      const box = make("div", { className: "guide" }, quiet("Loading…"));
      api("GET", "/card").then(({ phones, access_code }) => {
        const parts = phones.length
          ? [say("Connect the phone to the same Wi-Fi as this computer. Then point its camera at this code."), qrPicture(`${phones[0]}/#code=${encodeURIComponent(access_code)}`, "QR code that opens Meshy on a phone"), quiet(`Or type ${phones[0]} in its browser. The access code is ${access_code}.`)]
          : [say("Meshy is set to work only on this computer. In the file config.toml, change host to \"0.0.0.0\" and start Meshy again.")];
        box.replaceChildren(...parts);
      }, (error) => box.replaceChildren(make("p", { className: "error", textContent: error.message })));
      const go = () => {
        localStorage.setItem("guide phones", "done");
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
      say("Print one sheet that anyone at home can follow, even if they have never used this. It has your radio’s name, the address and the access code. You can add a photo of the radio."),
      big("Open the sheet", () => {
        localStorage.setItem("guide paper", "done");
        location.href = "/card";
      }),
      quiet("Keep it with the radio."),
    ],
  },
  ready: {
    title: "You’re ready",
    draw() {
      const left = setupLeft();
      return [
        make("div", { className: "worked" }, pigeon(), make("div", {}, make("b", { textContent: left.length ? "Good work!" : "All done!" }), say(left.length ? "You can come back for the parts you skipped." : "Practise now and then. Meshy reminds you."))),
        quiet("Two more things, if you like:"),
        make("div", {},
          choice("Use it on your phones", did("phones") ? "Done" : "At home, over Wi-Fi", () => guideTo("phones", { then: "ready" })),
          choice("Print the instructions", did("paper") ? "Done" : "One sheet that anyone at home can follow", () => guideTo("paper", { then: "ready" }))),
        big("Finish", () => {
          if (!left.length) localStorage.setItem("guide setup", "done");
          closeGuide();
          drawPlain();
        }),
        ...(left.length ? [other("I don’t need the rest", () => {
          localStorage.setItem("guide setup", "done");
          closeGuide();
          drawPlain();
        })] : []),
      ];
    },
  },

  // Reports

  report: {
    title: "What’s happening?",
    draw: () => [say("Tell others what you see, so that everyone knows more."), ...reportKinds((kind) => guideTo("reportOne", { kind }))],
  },
  reportOne: {
    title: ({ kind }) => REPORTS[kind].question,
    draw: (data) => reportForm(data, () => (services.length ? guideTo("reports") : closeGuide())),
  },
  reports: {
    title: "Bulletins",
    draw: () => [big("Report something", () => guideTo("report")), make("button", { type: "button", className: "plain", textContent: "How bulletins work", onclick: showAboutBulletins })],
    live() {
      const open = (before) => guideTo("reportOne", before);
      const rows = [...reportRows(open), ...removedPart((s) => reportRow(s, open))];
      return [...(services.length ? [] : [quiet("Nothing is reported now.")]), ...(rows.length ? [make("ul", { className: "services" }, ...rows)] : [])];
    },
  },

  // Later

  channel: {
    title: "Channels near you",
    draw() {
      setTimeout(refreshNearby); // once it is on the page
      const name = field("Its name", { placeholder: "#hiking", required: true });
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
          choice("Show me everything", "The advanced screen, with a map and radio figures. The robot pigeon brings you back.", set("level", "advanced"))),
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
    draw: () => [say("Close Meshy on the computer. On a phone, turn Bluetooth on and open the MeshCore app. Connect to your radio there: your people and groups are on it."), quiet("Restarting the computer also helps sometimes."), other("Pair the radio again", () => guideTo("find"))],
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
        make("li", { textContent: "Did it ever hear anyone? If not, its region setting may be wrong. You can change it in Settings, under your radio. It must be the same as your neighbours’." }),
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
        make("li", { textContent: "Send a check-in now, while everything still runs. Say when you will be on again." }),
        make("li", { textContent: "Keep the radio on. It needs very little: a power bank lasts it a long time." }),
        make("li", { textContent: "The computer needs far more. When its battery runs low, turn it off and use the radio with a phone." }),
        make("li", { textContent: "Your Wi-Fi box is probably off, so phones can’t open Meshy. The computer itself still can." }),
        ...(BULLETINS ? [make("li", { textContent: "Report the power cut, so that others know how far it reaches." })] : [])),
      ...(BULLETINS ? [big("Report it", () => guideTo("reportOne", { kind: "power", state: "out" }))] : []),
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
      other("Print the sheet now", () => guideTo("paper")),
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
        make("li", { textContent: "Both radios need the same region setting. It is in Settings, under your radio. If you hear nobody at all, check that first." }),
        make("li", { textContent: "In a group, “Sent” only means that it left your radio. To one person, “Delivered” means that it arrived." }),
        make("li", { textContent: "New to each other? Both of you need the other as a contact." })),
      big("Practise with someone", () => guideTo("practice")),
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
  if (!emergency?.target?.can_send) add("bad", "Check-ins", "Nobody gets them yet.", "checkins", "Choose");
  else add("good", "Check-ins", `They go to ${emergency.target.title}.`);
  const { practice } = emergency;
  if (practice.due || !practice.last_success) add("poor", "Practice", practice.last_success ? `It last worked ${daysAgo(practice.last_success.at)}.` : "You have never had an answer. Try it before you need it.", "practice", "Practise");
  else add("good", "Practice", `It last worked ${daysAgo(practice.last_success.at)}.`);

  if (health.power && !health.power.plugged) add(health.power.percent < 30 ? "bad" : "poor", "This computer’s power", `It runs on its battery, with ${health.power.percent}% left. Windows can put it to sleep, and then no alarm sounds.`, "powerOut", "What to do");
  else if (health.power) add("good", "This computer’s power", `Plugged in, with ${health.power.percent}% in the battery.`);
  if (state.awake.can && state.awake.plugged_in && !state.awake.holding) add("poor", "Staying awake", state.awake.wanted ? "Windows did not let Meshy keep this computer awake. Turn off sleep in its settings." : "This computer may go to sleep, and then no alarm sounds. Settings has a switch for that.");
  if (!health.open_to_phones) add("poor", "Phones at home", "Meshy is set to work only on this computer.", "phones");
  else if (!health.network) add("poor", "Phones at home", "The computer is on no network, so phones can’t open Meshy. Is the Wi-Fi box on?", "phoneHelp");
  else add("good", "Phones at home", "The computer is on your network.");
  if (health.free_mb < 500) add(health.free_mb < 50 ? "bad" : "poor", "Room on this computer", `Only ${health.free_mb} MB is free. Meshy can’t save messages when it is full.`);
  if (!did("paper")) add("poor", "The printed sheet", "You may need it when no screen works.", "paper", "Print it");
  return found;
}

/** Said on every page about fixing the radio, as soon as it is true. */
function radioNow() {
  if (state.radio.status === "connected") return [make("div", { className: "worked" }, pigeon(), make("div", {}, make("b", { textContent: "It’s connected!" }), say("You can close this now.")))];
  return [quiet(state.radio.status === "connecting" ? "Meshy is looking for it now…" : "Not connected yet. Meshy keeps trying by itself.")];
}
