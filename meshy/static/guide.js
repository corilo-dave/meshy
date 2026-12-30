"use strict";

// The guide: one question or one job at a time, in plain words, instead of menus. It walks
// through setting up, and helps with everything else later. It takes the place of a chat, and
// is in the address as #guide, so the phone's back gesture closes it. Loaded before app.js.

let guide = null; // {step, data, walk, trail}

const SETUP = ["name", "people", "group", "checkins", "practice", "phones", "paper"];
const did = (step) => localStorage.getItem(`guide ${step}`) === "done";
const privateGroups = () => state.conversations.filter((c) => c.active && c.channel_kind === "private");
const isDone = {
  name: () => Boolean(localStorage.getItem("my name")),
  people: () => state.people.contacts.length > 0,
  group: () => privateGroups().length > 0,
  checkins: () => Boolean(emergency?.target?.can_send),
  practice: () => Boolean(emergency?.practice.last_success),
  phones: () => did("phones"),
  paper: () => did("paper"),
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
  if (location.hash === "#guide") {
    // Not history.back(): that takes a moment, and what comes next would be undone.
    history.replaceState(null, "", "/");
    followAddress();
  }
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
  const live = make("div", { className: "live" });
  box.append(...step.draw(guide.data), live);
  if (step.live) live.replaceChildren(...step.live(guide.data));
  const nav = make("div", { className: "guide-nav" });
  if (guide.trail.length) {
    nav.append(make("button", { type: "button", className: "plain", textContent: "Back", onclick: () => {
      Object.assign(guide, guide.trail.pop());
      drawGuide();
    } }));
  }
  if (guide.walk && part >= 0) nav.append(make("button", { type: "button", className: "plain skip", textContent: skipWords(part), onclick: () => {
    delete guide.data.then;
    guideOn();
  } }));
  if (nav.children.length) box.append(nav);
  $("guide-title").textContent = typeof step.title === "function" ? step.title(guide.data) : step.title;
  $("guide-body").replaceChildren(box);
  $("guide-body").scrollTop = 0;
  box.querySelector("input:not([type=checkbox])")?.focus();
}

const skipWords = (part) => (isDone[SETUP[part]]() ? "Next" : "Skip this");

/** News from the PC redraws only the part that shows it, and never what is being typed. */
function refreshGuide() {
  if (guide && !$("guide-body").children.length) return drawGuide(); // it waited for the PC
  const live = $("guide-body").querySelector(".live");
  const step = guide && STEPS[guide.step];
  if (live && step?.live && !live.contains(document.activeElement)) live.replaceChildren(...step.live(guide.data));
  const skip = live && $("guide-body").querySelector(".skip");
  if (skip) skip.textContent = skipWords(SETUP.indexOf(step.part ?? guide.step));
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

const myCardLink = () => `meshcore://contact/add?name=${encodeURIComponent(state.radio.name)}&public_key=${state.radio.public_key}&type=1`;
const inviteIds = {}; // so that pressing Invite twice sends one message

const STEPS = {
  // Where to begin

  start: {
    title: "How can I help?",
    draw() {
      const left = setupLeft();
      const parts = [];
      if (left.length) {
        parts.push(say(left.length === SETUP.length ? "Let’s get you ready, one small step at a time. It takes about ten minutes, and you can stop whenever you like." : "Let’s carry on getting you ready, one small step at a time."));
        parts.push(big(left.length === SETUP.length ? "Start" : "Carry on", () => showGuide(left[0], {}, true)));
        parts.push(quiet("Or tell me what you need:"));
      }
      parts.push(make("div", {},
        choice("I want to report what’s happening", "Power, water, roads, weather and more", () => guideTo("report")),
        choice("I want to reach someone", "Add a person, start a group, or find a local channel", () => guideTo("reach")),
        choice("I want to be ready for an emergency", "Practise, choose who hears from you, print the instructions", () => guideTo("prepare")),
        choice("I want to change or remove something", "Names, people, groups, and how Meshy looks", () => guideTo("change")),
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
      choice("My own name", localStorage.getItem("my name") || "Not set on this device", () => guideTo("name")),
      choice("How Meshy looks", "Dark colours, or more detail", () => guideTo("look")),
    )],
  },
  trouble: {
    title: "What isn’t working?",
    draw: () => [make("div", {},
      choice("It says the radio isn’t connected", "", () => guideTo("fix")),
      choice("Nobody answers me", "", () => guideTo("silence")),
      choice("A phone can’t open Meshy", "", () => guideTo("phoneHelp")),
    )],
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
    title: "Add your people",
    draw: () => [
      say(state.people.contacts.length ? "Who else do you want to reach? Each of them needs a two-way radio of their own." : "Who do you want to reach when the phones are down? Each of them needs a two-way radio of their own."),
      make("div", {},
        choice("They’re with me, or on the phone", "Your radios can find each other now", () => guideTo("together", { then: guide.data.then })),
        choice("They sent me a link", "It starts with meshcore://", () => guideTo("link", { then: guide.data.then })),
        choice("They aren’t here", "Send them your details first", () => guideTo("card", { first: true, then: guide.data.then })),
      ),
    ],
    live: () => (state.people.contacts.length ? [quiet(`You have: ${state.people.contacts.map((p) => p.name).slice(0, 12).join(", ")}${state.people.contacts.length > 12 ? " and more" : ""}.`)] : []),
  },
  together: {
    part: "people",
    title: "Find each other",
    draw(data) {
      const button = big("Call out from my radio");
      return [
        make("ol", { className: "steps" },
          make("li", { textContent: "Ask them to press Announce in Meshy, or Advert in the MeshCore app." }),
          make("li", { textContent: "Press this button yourself, so that they can find you too." })),
        doing(button, async () => {
          await api("POST", "/advert");
          data.called = true;
          refreshGuide();
        }),
      ];
    },
    live(data) {
      const found = state.people.found.filter((p) => p.type === 1).slice(0, 8);
      const rows = found.map((p) => make("li", { className: "found" }, make("div", {}, make("b", { textContent: p.name }), make("small", { textContent: `Heard ${ago(p.heard_at)}` })),
        doing(other("Add"), async () => {
          const { person } = await api("POST", "/contacts", { public_key: p.public_key });
          await reload();
          guideTo("added", { person, then: data.then });
        })));
      return [
        ...(data.called ? [quiet("Your radio called out. They should see you soon.")] : []),
        make("h3", { textContent: "Heard near you" }),
        ...(rows.length ? [make("ul", {}, ...rows)] : [quiet("Nobody new yet. They appear here by themselves. It can take a minute.")]),
      ];
    },
  },
  link: {
    part: "people",
    title: "Add them from their link",
    draw(data) {
      const link = field("Paste their link here", { placeholder: "meshcore://…", required: true });
      return [sheetForm("Add them", [link.row], () => api("POST", "/contacts", { link: link.input.value }), async (result) => {
        await reload();
        if (result.person) return guideTo("added", { person: result.person, then: data.then });
        openChat(result.channel.id);
      })];
    },
  },
  added: {
    part: "people",
    title: "Got them!",
    draw({ person, then }) {
      const input = field("What do you call them?", { value: person.name === person.radio_name ? "" : person.name, placeholder: person.radio_name, maxLength: 60, autocapitalize: "words" });
      return [
        say(`Their radio calls itself ${person.radio_name}. You can use a name you’ll recognise. Only you see it.`),
        sheetForm("Continue", [input.row], () => api("PUT", `/contacts/${person.public_key}/nickname`, { name: input.input.value }), async (named) => {
          await reload();
          guideTo("card", { person: named, then });
        }),
      ];
    },
  },
  card: {
    part: "people",
    title: "They need you, too",
    draw({ person, first }) {
      const link = myCardLink();
      return [
        say(first ? "Send them this link, or let them scan the code in the MeshCore app. Ask them to send you theirs." : `${person.name} can only read your messages once you are in their contacts. They can scan this in the MeshCore app, or you can send them the link. If they found you already, just continue.`),
        qrPicture(link, "QR code of your contact details"),
        ...linkRows(link),
        big(first ? "I’ve sent it" : "Continue", guideOn),
        ...(first ? [] : [other("Add someone else", () => guideTo("people"))]),
      ];
    },
  },

  group: {
    title: "Make a group",
    draw(data) {
      const name = field("What shall we call it?", { value: privateGroups().length ? "" : "Family", required: true, maxLength: 31, autocapitalize: "sentences" });
      return [
        say("In a group, one message reaches everyone. Only people you invite can read it."),
        sheetForm("Make the group", [name.row], () => api("POST", "/channels", { kind: "private", name: name.input.value }), async (made) => {
          await reload();
          guideTo("invite", { id: made.id, then: data.then });
        }),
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
    title: "Let’s practise",
    draw() {
      const { target } = emergency;
      if (!target?.can_send) return [say("First we choose who hears from you."), big("Choose", () => guideTo("checkins", { then: "practice" }))];
      const name = localStorage.getItem("my name");
      if (!name) return [say("First, what’s your name? Your message is signed with it."), big("Tell Meshy my name", () => guideTo("name", { then: "practice" }))];
      const button = big("Send a practice message");
      let clientId = uuid();
      return [
        say(target.kind === "dm" ? `Meshy sends ${target.title} a message marked TEST. It worked when their radio confirms it.` : `Meshy sends ${target.title} a message marked TEST. It worked when someone writes back. Tell them it’s coming, so that somebody answers.`),
        doing(button, async () => {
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
    title: "What people report",
    draw: () => [big("Report something", () => guideTo("report"))],
    live: () => (services.length ? [make("ul", { className: "services" }, ...services.map((s) => make("li", {}, reportCard(s, s.at, make("small", { textContent: `${s.mine ? "Yours" : `From ${s.from || "an unknown sender"}`}, ${ago(s.at)}` })), ...(s.mine ? [other("Update it", () => guideTo("reportOne", fromService(s)))] : []))))] : [quiet("Nothing has been reported lately.")]),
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
          choice("Show me everything", "The advanced screen, with a map and radio figures. You can come back in its Settings.", set("level", "advanced"))),
        quiet("Only this device changes."),
      ];
    },
  },

  // Fixing the radio: one question at a time. If it connects, that is said at once.

  fix: {
    title: "Let’s fix the radio",
    draw: () => (state.radio.status === "connected" ? [] : [
      say("Look at the two-way radio. Is its little screen lit?"),
      big("Yes, it’s lit", () => guideTo("fixPhones")),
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
    draw: () => [say("Bring the radio next to the computer. Press its small RST button once, and wait a minute."), big("Still not connected", () => guideTo("fixLast"))],
    live: () => radioNow(),
  },
  fixLast: {
    title: "Use a phone instead",
    draw: () => [say("Close Meshy on the computer. On a phone, turn Bluetooth on and open the MeshCore app. Connect to your radio there: your people and groups are on it."), quiet("Restarting the computer also helps sometimes.")],
    live: () => radioNow(),
  },
  silence: {
    title: "When nobody answers",
    draw: () => [
      make("ol", { className: "steps" },
        make("li", { textContent: "Their radio must be on, and near someone who looks at it. Agree on times to check." }),
        make("li", { textContent: "Put your radio higher up, by a window. This helps most." }),
        make("li", { textContent: "In a group, “Sent” only means that it left your radio. To one person, “Delivered” means that it arrived." }),
        make("li", { textContent: "New to each other? Both of you need the other as a contact." })),
      big("Practise with someone", () => guideTo("practice")),
      other("Send them my details", () => guideTo("card", { first: true })),
    ],
  },
};

/** Said on every page about fixing the radio, as soon as it is true. */
function radioNow() {
  if (state.radio.status === "connected") return [make("div", { className: "worked" }, pigeon(), make("div", {}, make("b", { textContent: "It’s connected!" }), say("You can close this now.")))];
  return [quiet(state.radio.status === "connecting" ? "Meshy is looking for it now…" : "Not connected yet. Meshy keeps trying by itself.")];
}
