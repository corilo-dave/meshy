"use strict";

// From no radio at all to one that works, and a radio in a file: steps of the guide (guide.js).
// Meshy does everything but one: MeshCore's own page puts its software on a new radio, because
// a browser may do that, and it always has the latest version. Loaded before guide.js.

let restoring = null; // how far a backup is, from the PC (radios.py)

/** What a step passes on until the radio is connected: what comes after, whether it is a new
 *  radio, and whether a backup should go on it. */
const trip = ({ then, fresh, restore }) => ({ then, fresh, restore });

/** The first radio is used at once. Any other is only added to the list. */
async function takeRadio(transport, where, data, found) {
  if (!ownRadios().some((r) => r.key)) {
    await api("PUT", "/radio", { transport, where });
    state.radio.chosen = true;
    return guideTo("connecting", { ...trip(data), radio: found });
  }
  toast("Connecting to it. This can take a minute.");
  const { radio } = await api("POST", "/radios", { transport, where });
  guideTo("radioAdded", { ...trip(data), radio });
}

/** Asks the PC again and again while the step is open, and shows what it says. */
function keepAsking(data, path, seconds) {
  if (data.asking) return;
  data.asking = true;
  const ask = async () => {
    if (guide?.data !== data) return void (data.asking = false);
    const news = await api("GET", path).catch(() => null);
    if (guide?.data !== data) return void (data.asking = false);
    if (JSON.stringify(news) !== JSON.stringify(data.news)) {
      data.news = news;
      refreshGuide();
    }
    setTimeout(ask, seconds * 1000);
  };
  setTimeout(ask); // once this step is the one that is open
}

const steps = (...lines) => make("ol", { className: "steps" }, ...lines.map((line) => make("li", {}, ...[line].flat())));
const bold = (textContent) => make("b", { textContent });
const looking = (textContent) => make("p", { className: "looking", role: "status", textContent });
const good = (title, words) => make("div", { className: "worked" }, pigeon(), make("div", {}, bold(title), say(words)));

/** Puts a file in the browser's folder for downloads. */
function saveFile(name, text) {
  const link = make("a", { href: URL.createObjectURL(new Blob([text], { type: "application/json" })), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

/** How any radio that works by itself is made, on MeshCore's page. */
const ownDevice = (role, more) => steps(
  ["Open ", outsideLink(FLASHER), " in Chrome or Edge, with that radio on a USB cable. This needs the internet, once."],
  ["Choose the radio, then ", bold(role), ". Tick ", bold("Erase device"), " if it is there, and press ", bold("Flash!")],
  ["When it is complete, press ", bold("Configure via USB"), "."],
  ["Give it a name, and ", bold("the same region numbers as your own radio"), `: ${state.radio.frequency ? `${state.radio.frequency} MHz, ${state.radio.bandwidth} kHz, SF${state.radio.spreading}, CR${state.radio.coding}` : "see its settings"}.`],
  ...more,
  "Let it announce itself. Then it appears in Meshy.");

const countWords = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** The slideshow is a page of its own (slides.html). Afterwards the guide opens at this step. */
function watchSlides(step, page = "/slides") {
  sessionStorage.setItem("open guide", step);
  openSlides(page);
}
// If the browser kept this page as it was, it is still at the right place.
addEventListener("pageshow", (event) => event.persisted && sessionStorage.removeItem("open guide"));

/** Setting up from the beginning. Somebody new first hears what all this is, once. */
const beginSetup = () => showGuide(localStorage.getItem("welcomed") ? "radio" : "welcome", {}, true);
const welcomed = () => localStorage.setItem("welcomed", "yes");

/** The part of the guide about the radio itself. */
const RADIO_STEPS = {
  welcome: {
    title: "Welcome to Meshy",
    draw: () => [
      helpPicture("cover-story"),
      say("New to this? See what it is for, try it, and then set up your own. Or begin where you like."),
      big("Show me what it’s for, in one minute", () => {
        welcomed();
        watchSlides("radio", "/story");
      }),
      other("Let me try it with pretend people", () => {
        welcomed();
        guideTo("pretend");
      }),
      other("Set up my two-way radio", () => {
        welcomed();
        guideTo("radio");
      }),
      quiet("You find all of this again under Help."),
    ],
  },
  radio: {
    title: () => (noRadio() ? "Let’s set up your two-way radio" : "Let’s set up a two-way radio"),
    draw: (data) => [
      say("A two-way radio (a transceiver) sends and receives your messages, without any phone network or internet. MeshCore is the software inside it."),
      make("h3", { textContent: "Which is true for you?" }),
      make("div", {},
        choice("My two-way radio has MeshCore on it", "It worked before, was sold with it, or you just put it on", () => guideTo("plugged", trip(data))),
        choice("My two-way radio is new, or ran something else", "Meshy leads you through it. This part needs the internet", () => guideTo("flash", { ...trip(data), fresh: true })),
        choice("I have no two-way radio yet", "What to look for", () => guideTo("buy", trip(data))),
        ...(data.restore ? [] : [choice("My radio broke, or is lost", "A new one can take its place", () => guideTo("broken", trip(data)))]),
        ...(state.looking_around || state.radios.some((r) => r.simulated) ? [] : [choice("A simulated radio", "Pretend people, to learn and try things with. Nothing is sent", () => guideTo("simulated"))])),
    ],
  },
  /** One that stays in the list (the owner's wish), beside a real one or without any. */
  simulated: {
    part: "radio",
    title: "A simulated radio",
    draw: () => {
      const own = ownRadios().some((r) => r.key);
      return [
        say("It has a whole pretend neighbourhood: groups, channels, bulletins, repeaters, and people who answer. Nothing is really sent."),
        say(own ? "It gets a card beside your own radio. Activate it there when you want to try something. One radio is active at a time." : "It is for learning. To reach real people, you need a two-way radio later."),
        doing(big(own ? "Add it" : "Add it and start"), async () => {
          const { radio } = await api("POST", "/radios/simulated");
          if (!own) return lookAround(true);
          await reload();
          closeGuide();
          showSimulated(radio);
        }),
        quiet("What you do there is kept, apart from your own people and messages. You can remove it at any time."),
      ];
    },
  },
  /** With a real radio it takes that one's place for a while, for everyone. So it asks first. */
  pretend: {
    part: "radio",
    title: "Try it with pretend people",
    draw: () => [
      say("A bar at the top leads you through three short steps: tell your circle that you are all right, see who got it, and answer somebody."),
      say("Nothing is really sent. Afterwards you can look around: there are groups, channels and bulletins, and everybody answers."),
      ...(noRadio() ? [] : [make("p", { className: "warning", textContent: `Meanwhile ${state.radio.name || "your own radio"} is not connected, for everyone at home. Its new messages wait on the radio, and nothing makes a sound, not even a call for help.` })]),
      doing(big("Start"), () => lookAround(true)),
      quiet(`Press Leave at the top to go back. It also ends by itself after an hour, or when Meshy restarts. ${state.radios.some((r) => r.simulated) ? "What you do there stays on your simulated radio." : "Nothing of it is kept."}`),
    ],
  },
  buy: {
    part: "radio",
    title: "What you need",
    draw: (data) => [
      steps(
        [bold("A two-way radio that MeshCore supports, with Bluetooth."), " MeshCore’s own page lists them all: ", outsideLink(FLASHER), ". Meshy was made with a Heltec V3, which is small and has a screen."],
        [bold("The kind for where you live."), " Shops call it 868 MHz in Europe, and 915 MHz in the Americas, Australia and New Zealand. The wrong kind reaches almost nobody."],
        [bold("An antenna for the same frequency."), " Most radios come with one."],
        [bold("A USB cable that also carries data."), " Many only charge."],
        [bold("A laptop with a good battery,"), " to run Meshy when the power is out. The two-way radio can get its power from the laptop."]),
      quiet("Everyone you want to reach needs a two-way radio of their own. So get two, and give one to somebody."),
      big("I have it here", () => guideTo("flash", { ...trip(data), fresh: true })),
      other("How does this work?", showPrimer),
    ],
  },
  plugged: {
    part: "radio",
    title: "Get it ready",
    draw: (data) => [
      steps(
        "Screw the antenna on first. Sending without it can break the radio.",
        "Give it power, close to the computer that runs Meshy. If it has a little screen, it lights up.",
        "Close the MeshCore app on every phone nearby. The radio talks to one thing at a time."),
      big("Find my radio", () => guideTo("find", trip(data))),
      other("It doesn’t turn on", () => guideTo("darkScreen", trip(data))),
    ],
  },
  darkScreen: {
    part: "radio",
    title: "Give it power",
    draw: (data) => [say("Try another USB cable or charger. If it has a battery, let it charge for a few minutes, then press its small RST button once."), big("It’s lit now", () => guideTo("find", trip(data)))],
  },

  // Putting MeshCore on it

  flash: {
    part: "radio",
    title: "Put MeshCore on it: what you need",
    draw(data) {
      if (!data.asked) {
        data.asked = true;
        api("GET", "/radio/online").then(({ online }) => (data.online = online), () => (data.online = null)).then(refreshGuide);
      }
      return [
        steps(
          [bold("A computer with Chrome or Edge."), " A phone can’t do this."],
          [bold("The internet,"), " only for this. MeshCore’s own page does it, for free and without an account."],
          [bold("A USB cable that also carries data.")],
          [bold("The antenna, screwed on.")]),
        make("div", { className: "live" }),
        ...(state.radio.status === "connected" ? [quiet(`Is it ${state.radio.name}, which is connected now? Then save a backup first: this can erase who it is.`), other("Save a backup first", () => guideTo("backup"))] : []),
        big("I have all that", () => guideTo("flashCable", trip(data))),
      ];
    },
    live(data) {
      if (data.online === undefined) return [looking("Checking the internet…")];
      if (data.online) return [make("p", { className: "all-good", textContent: "The internet works, and MeshCore’s page answers." })];
      return [make("p", { className: "warning", textContent: "This computer can’t reach MeshCore’s page now. Is the internet working? Everything else in Meshy works without it." }), other("Check again", () => {
        data.asked = false;
        delete data.online;
        drawGuide();
      })];
    },
  },
  flashCable: {
    part: "radio",
    title: "Plug it in",
    draw(data) {
      keepAsking(data, "/radio/ports", 2);
      return [
        say("Connect the radio to the computer with the USB cable."),
        make("div", { className: "live" }),
        big("Next", () => guideTo("flashPage", trip(data))),
        quiet("Is it on another computer? Then Meshy can’t see it. Just go on."),
      ];
    },
    live({ news }) {
      const found = news?.ports.filter((p) => p.likely) ?? [];
      if (found.length) return [make("p", { className: "all-good", role: "status", textContent: `Meshy sees it: ${found.map((p) => p.name).join(", ")}. The cable is fine.` }), other("MeshCore is on it already", () => guideTo("find", trip(guide.data)))];
      return [looking("Waiting for it…"), quiet("Nothing happens? Try another cable first: many only charge. Then try another USB socket.")];
    },
  },
  flashPage: {
    part: "radio",
    title: "Put MeshCore on it",
    draw: (data) => [
      steps(
        ["Open ", outsideLink(FLASHER), " in Chrome or Edge, and keep this page open too."],
        ["Choose your radio in its list. The name is often on the radio or its box."],
        ["Choose ", bold("Companion Bluetooth"), ". Not “Repeater” or “Room Server”: those work by themselves, and Meshy can’t use them. For a computer without a screen, such as a Raspberry Pi, choose ", bold("Companion USB"), " and leave it on the cable."],
        ["Is it new, or did it run something else? Then tick ", bold("Erase device"), ". Some radios have two buttons instead: press ", bold("Enter DFU mode"), ", then ", bold("Erase Flash"), "."],
        ["Press ", bold("Flash!"), " The browser asks which device to use. Choose the one with “USB” or “CP210” in its name."],
        ["Wait for ", bold("Flashing complete!"), " Leave the cable in until then."]),
      big("It says it’s complete", () => guideTo("flashed", trip(data))),
      other("It doesn’t work", () => guideTo("flashHelp", trip(data))),
    ],
  },
  flashHelp: {
    part: "radio",
    title: "When it doesn’t work",
    draw: (data) => [
      steps(
        [bold("The browser’s list is empty."), " It is nearly always the cable. Try another, and another USB socket."],
        [bold("There is no list at all."), " Use Chrome or Edge. Firefox, Safari and phones can’t do this."],
        [bold("It can’t connect, or stops."), " Hold the radio’s button marked BOOT, PRG or 0, press RST once, let go of both, and press Flash! again."],
        [bold("It says that the device is busy."), " Close every other program that uses the radio. If Meshy uses it over the cable, close Meshy too."],
        [bold("It is complete, but the screen stays dark."), " You may have chosen another radio in the list. Do it again with the right one: that does no harm."]),
      big("Try again", () => guideTo("flashPage", trip(data))),
      other("It’s complete now", () => guideTo("flashed", trip(data))),
    ],
  },
  flashed: {
    part: "radio",
    title: "Well done! That was the hard part",
    draw: (data) => [
      say("Press the radio’s RST button once, or unplug it and plug it in again. If it has a screen, it now shows MeshCore."),
      say("From here on, you don’t need the internet, and no other app."),
      big("Find my radio", () => guideTo("find", trip(data))),
      other("It doesn’t show that", () => guideTo("flashHelp", trip(data))),
    ],
  },

  // Connecting

  find: {
    part: "radio",
    title: "Which one is yours?",
    draw(data) {
      const box = make("div", { className: "guide" });
      const use = (transport, where) => () => takeRadio(transport, where, data);
      const look = async () => {
        again.disabled = true;
        box.replaceChildren(looking("Looking for radios nearby…"));
        const found = await api("POST", "/radio/find").catch((error) => ({ radios: [], ports: [], problem: error.message }));
        again.disabled = false;
        if (!box.isConnected) return;
        const row = (name, about, button, action) => make("li", { className: "found" }, make("div", {}, bold(name), make("small", { textContent: about })), doing(other(button), action));
        const near = (signal) => (signal > -60 ? "Very close" : signal > -80 ? "Nearby" : "Further away");
        const pair = (r) => async () => guideTo("pin", { ...trip(data), radio: r });
        const radios = found.radios.map((r) => row(r.name.replace(/^MeshCore-/, ""), `${near(r.signal)} · ${r.paired ? "paired before" : "over Bluetooth"}`, "This one", r.paired ? () => takeRadio("ble", r.address, data, r) : pair(r)));
        const paired = found.radios.filter((r) => r.paired);
        const ports = found.ports.filter((p) => p.likely).map((p) => row("On a USB cable", p.name, data.fresh ? "Try it" : "This one", use("serial", p.port)));
        const rest = found.ports.filter((p) => !p.likely).map((p) => row(p.port, p.name, "Try it", use("serial", p.port)));
        box.replaceChildren(
          ...(found.problem ? [make("p", { className: "warning", textContent: found.problem })] : []),
          ...(radios.length || ports.length ? [make("ul", {}, ...radios, ...ports)] : [say("No radio answered. Is its screen lit? Bring it closer and look again."),
            quiet("A radio talks to one device at a time, and hides from all others meanwhile. So turn off Bluetooth on phones that used it, and close Meshy on any other computer that did."),
            ...(found.others ? [quiet(`Bluetooth on this computer works: it found ${countWords(found.others, "other device", "other devices")}.`)] : found.problem ? [] : [quiet("This computer found no Bluetooth device at all. Turn its Bluetooth off and on again.")])]),
          ...(paired.length ? [make("details", {}, make("summary", { textContent: "It was paired before, but doesn’t connect" }), quiet("After a reset or new firmware, a radio forgets this computer. Then pair it again, with the number on its screen."), ...paired.map((r) => doing(other(`Pair ${r.name.replace(/^MeshCore-/, "")} again`), pair(r))))] : []),
          // The one on the cable is the same radio, which with this firmware only takes power there.
          ...(data.fresh && ports.length ? [quiet("With “Companion Bluetooth”, choose it by its name and not the USB cable, which then only gives it power.")] : []),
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
    draw({ radio, ...data }) {
      const pin = field("The six digits on the radio’s screen", { inputMode: "numeric", required: true, maxLength: 7, autocomplete: "off" });
      return [
        say(`Look at the screen of ${radio.name.replace(/^MeshCore-/, "")}. It shows a number with six digits. A radio without a screen usually has 123456.`),
        sheetForm("Connect", [pin.row], async () => {
          await api("POST", "/radio/pair", { address: radio.address, pin: pin.input.value });
          await takeRadio("ble", radio.address, data, radio);
        }, () => {}),
        quiet("Connecting can take up to a minute."),
        other("It doesn’t work", () => guideTo("windows", trip(data))),
      ];
    },
  },
  windows: {
    part: "radio",
    title: () => (state.windows ? "Pair it in Windows instead" : "Pair it in the computer’s settings"),
    draw: (data) => !state.windows ? [
      say("Do this on the computer that runs Meshy."),
      steps("Open its Bluetooth settings.", "Choose the name that starts with MeshCore.", "Type the number on the radio’s screen."),
      quiet("A computer without a screen, such as a Raspberry Pi? Put MeshCore’s “Companion USB” on the radio, and connect it with a USB cable. That needs no pairing."),
      big("Done. Find it again", () => guideTo("find", trip(data))),
    ] : [
      say("Do this on the computer that runs Meshy."),
      doing(other("Open Windows’ Bluetooth settings"), () => api("POST", "/radio/windows")),
      steps("Press Add device, then Bluetooth.", "Choose the name that starts with MeshCore.", "Type the number on the radio’s screen, and press Connect."),
      big("Done. Find it again", () => guideTo("find", trip(data))),
    ],
  },
  connecting: {
    part: "radio",
    title: "Connecting",
    draw: () => [],
    live(data) {
      if (state.radio.status === "connected") {
        const done = good("It’s connected!", `Your radio is called ${state.radio.name}.`);
        if (data.restore) return [done, big("Restore my backup to it", () => guideTo("restore", trip(data)))];
        return [done, big("Continue", () => guideTo("names", trip(data))),
          choice("Restore a backup instead", "Did you save an earlier radio to a file? This one then takes its place, with the same name, groups and people. If you don’t know, you have none", () => guideTo("restore", trip(data)))];
      }
      const parts = [looking("Talking to your radio. This can take a minute…")];
      if (state.radio.status === "disconnected" && state.radio.detail) parts.push(quiet(`Last try: ${state.radio.detail}`), ...(data.radio ? [other("Pair it again", () => guideTo("pin", { ...trip(data), radio: data.radio }))] : []), other("Help me fix it", () => guideTo("fix")), other("Choose another radio", () => guideTo("find", trip(data))));
      return parts;
    },
  },
  // Another radio is only added. Which one is active is a separate choice.
  radioAdded: {
    part: "radio",
    title: "It’s in Meshy now",
    draw({ radio, ...data }) {
      if (radio.now) return [say(`That is ${radio.name}, which is active already.`), big("Good", closeGuide)];
      const restore = () => guideTo("restore", { ...trip(data), radio });
      return [
        good(radio.name, "It is in your list, and not active yet."),
        say(`${state.radio.name || "Your other radio"} stays active until you change it.`),
        ...(data.restore ? [big("Restore my backup to it", restore)] : data.fresh ? [big("Name it, and set its region", () => guideTo("names", { ...trip(data), radio }))] : [activateButton(radio), other("Set it up first", () => visitRadio(radio))]),
        ...(data.restore || data.fresh ? [activateButton(radio, "secondary")] : []),
        ...(data.restore ? [] : [other("Restore a backup to it", restore)]),
        make("div", { className: "live" }),
        other("Later", closeGuide),
      ];
    },
    live: ({ radio }) => (radio.now ? [] : photoPart(radio.key, radio.name)),
  },
  /** Who is on the air: the radio, and the person who uses it. Only what is needed to begin (the
   *  owner's feedback): two names and the town, from which the region follows. A new radio is set for
   *  Europe, so somebody elsewhere would hear nobody and not know why. */
  names: {
    title: "Who is on the air?",
    draw({ radio, ...data }) {
      const box = make("div", { className: "guide" });
      const form = async () => {
        const [now_] = await Promise.all([radio ? api("GET", `/radios/${radio.id}/settings`) : activeRadio(), loadRegions(), loadWorld().catch(() => {})]);
        if (!box.isConnected) return;
        // Its first name is a part of its key. So it is new, also if somebody put MeshCore on it themselves.
        const unnamed = /^[0-9A-F]{8}$/i.test(now_.name);
        const fresh = data.fresh || unnamed;
        const name = field("Your radio’s name", { value: unnamed ? "" : now_.name, required: true, maxLength: 31, autocomplete: "off", autocapitalize: "words", placeholder: "Oak Street 12" });
        const person = field("Your first name (optional)", { value: myName(), maxLength: 30, autocapitalize: "words" });
        const region = regionPart(now_, fresh);
        const town = townPart((found) => {
          region.suggest(found);
          button.textContent = region.button();
        });
        if (state.area && towns && !state.looking_around) region.suggest({ ...townNear(state.area), name: state.area.name }); // said before
        const adds = !choosesPeople(now_) && !state.looking_around && !state.radio.adding_kept;
        const mine = make("input", { type: "checkbox", checked: true }); // one sees it, and can say no
        const seen = make("div", { className: "read-by" });
        const example = () => {
          seen.replaceChildren(readBy(name.input.value.trim() || "Oak Street 12", person.input.value.trim()));
          button.textContent = region.button();
        };
        const all = sheetForm("Continue", [name.row, person.row, make("div", {}, quiet("In a group, others read:"), seen),
          ...(state.looking_around ? [] : [town.box]), region.box, ...(adds ? [make("label", { className: "switch" }, mine, make("span", {}, bold("I choose whom to add"), make("small", { textContent: "Now this radio adds every stranger it hears" })))] : [])], async () => {
          if (name.input.value.trim() !== now_.name) await api("PUT", `/radios/${now_.id}/name`, { name: name.input.value });
          const chosen_ = region.chosen();
          if (chosen_ && !inRegion(now_)(chosen_)) await api("PUT", `/radios/${now_.id}/region`, { name: chosen_.title });
          if (adds && mine.checked) await api("PUT", `/radios/${now_.id}/adding`, { manual: true });
          else if (adds && isActive(now_)) await api("POST", "/radio/adding/keep");
          if (region.kept() && isActive(now_)) await api("POST", "/radio/region/keep");
          localStorage.setItem("my name", person.input.value.trim());
          await town.save();
        }, () => {
          if (!radio) return guideOn();
          toast(`${name.input.value} is ready.`);
          guideTo("radioAdded", { radio: { ...radio, name: name.input.value.trim() } });
        });
        const button = all.querySelector(".primary");
        all.addEventListener("input", example);
        example();
        box.replaceChildren(say("Messages go from radio to radio. So your radio has a name, and you have yours."), all,
          reveal("Tell me more",
            say("On this network there are radios, not people, and a radio doesn’t know who is holding it. The whole home shares its name. Strangers see it too: some use a street, others a nickname."),
            say("Several people can write through one radio. With your name, others know which of you it is. Meshy adds it to what you write on this device."),
            say("The town stays in Meshy. Maps begin there, and it is never sent by itself."),
            say("Radios only hear each other with the same region setting. The law sets which frequencies are allowed where you are.")));
      };
      box.append(looking("Asking the radio…"));
      setTimeout(() => form().catch((error) => box.replaceChildren(make("p", { className: "warning", textContent: error.message }), other("Try again", drawGuide))));
      return [box];
    },
  },

  /** While there is internet, which there is when one sets it up (the owner's wish). */
  maps: {
    title: "A map for your area",
    draw: () => (!state.area ? [say("Say about where you live, and Meshy looks for a map with streets."), areaChooser(drawGuide)] : [
      make("div", { className: "area-row" }, make("div", {}, make("small", { textContent: "Your area" }), bold(state.area.name)), other("Change", () => guideTo("area"))),
      say("Download it now, while there is internet. From then on it works without."),
      mapsPart(),
    ]),
    underWay: () => Boolean(state.maps.doing),
    live: () => (state.area && (state.maps.doing || isDone.maps()) ? [big("Continue", guideOn)] : []),
  },
  area: {
    part: "maps",
    title: "About where do you live?",
    draw: () => [areaChooser(guideBack)],
  },
  place: {
    title: "Where is your radio?",
    draw(data) {
      const { area, radio } = state;
      const chooser = placeChooser(data.pin ?? radio.position, () => {
        data.pin = chooser.place();
        save.firstChild.disabled = !data.pin;
      }, { tap: true, near: area, size: !area ? 0 : hasStreets() ? 700000 : 200000 });
      const save = doing(big("Save and continue", () => {}), async () => {
        const [lat, lon] = chooser.place();
        await api("PUT", `/radios/${activeRadio().id}/position`, { lat, lon, share: Boolean(radio.shares_position) });
        await reload().catch(() => {});
        guideOn();
      });
      save.firstChild.disabled = !chooser.place();
      return [
        say("Tap the place on the map. Then Meshy can say how far away others are."),
        make("div", { className: "live" }), ...chooser.parts, save,
        quiet(radio.shares_position ? "Your radio tells others its place when it announces itself. You can turn that off under Me." : "Others don’t see it. You can share it later, under Me."),
      ];
    },
    live: () => (state.maps.doing ? [quiet(`The map with streets is still coming: ${Math.floor((state.maps.doing.done / state.maps.doing.total) * 100)}%. It appears here by itself.`)] : []),
  },

  /** Not a part of setting up: the printed sheet offers it. */
  photo: {
    title: "Take a photo of it",
    draw: () => [say("In a hurry, not everyone at home knows what the radio looks like. A photo helps them find it, here and on the printed sheet.")],
    live() {
      const radio = state.radios.find((one) => one.now);
      if (photoOf(radio.key)) return [...photoPart(radio.key, radioName(radio)), big("Continue", guideOn)];
      return [avatar(radio.key, radioName(radio), "large"), big("Take or choose a photo", () => addPhoto(radio.key, radioName(radio))),
        quiet("It stays on your computer. It is never sent over the radio, and what a phone hides in a photo, such as the place, is taken out."),
        other("Not now", guideOn)];
    },
  },

  // Repeaters and room servers are other radios, which are only set up over their cable: with that
  // software, one no longer talks to Meshy over Bluetooth.
  ownRoom: {
    title: "Make a room",
    draw: () => [
      say("A room keeps the latest 32 messages for everyone who logs in. So nobody misses what was said while their radio was off. It needs a radio of its own, which stays on: yours can’t be both."),
      ownDevice("Room Server", ["Change both passwords. Everyone knows the ones it comes with, “password” for its admin and “hello” for guests."]),
      big("Show me the rooms", () => {
        closeGuide();
        chooseDevice("room");
      }),
      quiet("Log in with its admin password. From then on you manage it here, over the air."),
    ],
  },
  ownRepeater: {
    title: "Put up a repeater",
    draw: () => [
      say("A repeater passes on everyone’s messages by itself. One on a high place often does more for a neighbourhood than ten radios indoors. It needs a radio of its own: yours can’t be both."),
      ownDevice("Repeater", ["Change its admin password. Everyone knows the one that it comes with, “password”.", "Put it as high as you can, outside if possible: a roof, a balcony, a hill. It has to be weatherproof, and needs power when the grid is out: a battery, or a small solar panel."]),
      quiet("Ask before you put it on someone else’s building. If your area has many repeaters already, talk to their owners first: too many get in each other’s way."),
      big("Show me the repeaters", () => {
        closeGuide();
        chooseRepeater();
      }),
      quiet("Log in with its admin password. From then on you manage it here, over the air."),
    ],
  },

  // A radio in a file

  broken: {
    part: "radio",
    title: "When a radio breaks or is lost",
    draw: (data) => [
      say("Get a new radio that MeshCore supports. It need not be the same kind. Your messages are still on this computer."),
      make("p", {}, bold("With a backup,"), " the new one takes the place of the old one. Nobody else has to do anything."),
      make("p", {}, bold("Without one,"), " you start as somebody new. Your people have to add you again, and someone in each group has to invite you."),
      make("p", { className: "warning", textContent: "Was it stolen? Whoever has it can read your groups and write as you. Then start again without the backup, and make new groups." }),
      big("I have a backup", () => guideTo("radio", { ...trip(data), restore: true })),
      other("I have none", () => guideTo("radio", trip(data))),
      other("What to look for in a new one", () => guideTo("buy", trip(data))),
    ],
  },
  backup: {
    title: "Back up your radio",
    draw(data) {
      if (noRadio()) return [say("Connect your radio first."), big("Set up a radio", () => guideTo("radio")), other("I want to restore a backup", () => guideTo("radio", { restore: true }))];
      const which = select("Which radio?", ownRadios().map((r) => [r.id, radioName(r)]), data.radio?.id ?? activeRadio().id);
      which.row.hidden = ownRadios().length < 2;
      const save = doing(big("Save it to a file", () => {}), async () => {
        data.saved = null;
        result.replaceChildren(looking("Reading it from the radio…"));
        try {
          const file = await api("POST", `/radios/${which.input.value}/backup`);
          const day = new Date().toLocaleDateString("sv"); // as 2026-12-31
          saveFile(`meshy-radio-${file.name.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "backup"}-${day}.json`, JSON.stringify(file, null, 2));
          markPlan("unsaved", false); // this one counts
          result.replaceChildren(...(file.private_key
            ? [good("Saved", `It has ${countWords(file.channels.length, "group or channel", "groups and channels")}, ${countWords(file.contacts.length, "contact", "contacts")} and ${countWords(Object.keys(file.meshy.photos).length, "photo", "photos")}. It’s in the Downloads folder of this device.`)]
            : [make("p", { className: "warning", textContent: "Saved, but without who the radio is: it did not give that away. From this file, another radio gets your groups and people, but can’t take its place. Try once more." })]),
          big("Done", guideOn));
        } catch (error) {
          result.replaceChildren();
          throw error;
        }
      });
      const result = make("div", { className: "guide" });
      return [
        say("One file with all that makes the radio yours: who it is, its name and region, your groups, your people, and the photos of it and of your repeaters. If it ever breaks, a new one takes its place, and nobody notices."),
        make("p", { className: "warning", textContent: "Whoever has this file can write as you and read your groups. Move it to a USB stick, and keep that where you keep your papers. Don’t send it to anyone." }),
        which.row, save, result,
        quiet("Your messages are not in it: they stay on this computer. Save a new file when you have joined a group."),
        other("Restore a backup", () => guideTo("restore", { radio: data.radio })),
      ];
    },
  },
  restore: {
    part: "radio",
    title: "Restore a backup",
    draw(data) {
      if (noRadio()) return [say("Connect the radio first. Then choose the file."), big("Set up the radio", () => guideTo("radio", { ...trip(data), restore: true }))];
      const input = make("input", { type: "file", accept: ".json,application/json" });
      const problem = make("p", { className: "error", role: "alert" });
      input.onchange = async () => {
        problem.textContent = "";
        const [file] = input.files;
        if (!file) return;
        try {
          if (file.size > 30e6) throw new Error("That file is far too large for a backup.");
          await loadRegions();
          const text = await file.text();
          Object.assign(data, { about: await api("POST", "/backup/read", { text }), text });
          drawGuide();
        } catch (error) {
          problem.textContent = error.message;
        }
      };
      const choose = make("label", {}, data.about ? "Another file" : "The file", input);
      if (!data.about) return [say("A backup makes a new radio take the place of an old one that broke or got lost. Your people and groups are back at once, with the photos of your repeaters, and to everyone else you are the same as before. It can also fill a second radio with your groups and people."), say("Choose the file that you saved. It is called meshy-radio, with a name and a date. A backup from the MeshCore app may work too."), choose, problem, quiet("Nothing is changed yet: you first see what is in it.")];
      return [backupCard(data.about), restoreForm(data), choose, problem];
    },
  },
  restoring: {
    part: "radio",
    title: "Restoring the backup",
    draw() {
      api("GET", "/restore").then((news) => {
        restoring = news.restore;
        refreshGuide();
      }, () => {});
      return [];
    },
    live(data) {
      if (!restoring) return [looking("Asking the computer…")];
      const { running, done, total, error, added } = restoring;
      if (running) return [looking(`${Math.round((done / Math.max(total, 1)) * 100)}% done. Keep the radio close, and on.`), quiet("With many contacts this takes a minute or two.")];
      if (error) return [make("p", { className: "warning", textContent: `It stopped half-way. ${error}` }), quiet("Do it once more with the same file: what is there already stays, and the rest is added."), big("Try again", () => guideTo("restore", { ...trip(data), radio: data.radio, text: data.text, about: data.about }))];
      const words = [added.groups && countWords(added.groups, "group or channel", "groups and channels"), added.contacts && countWords(added.contacts, "contact", "contacts")].filter(Boolean);
      return [
        good("It’s done!", words.length ? `Added: ${words.join(" and ")}.` : "The groups and people were on it already."),
        ...(added.left_out ? [make("p", { className: "warning", textContent: `${added.left_out} did not fit on this radio.` })] : []),
        quiet("Leave the radio on for a minute, so that it can save everything."),
        ...photoNow(data),
        big("Continue", guideOn),
      ];
    },
  },
};

/** Another radio looks different, also if it took the place of the old one. */
function photoNow({ radio, about }) {
  const now_ = state.radios.find((r) => r.key === about?.public_key) ?? state.radios.find((r) => r.id === radio?.id) ?? state.radios.find((r) => r.now);
  if (!now_?.key) return [];
  return [...(photoOf(now_.key) ? [say("Is this still what it looks like?")] : []), ...photoPart(now_.key, radioName(now_))];
}

/** What is in the file, before anything is changed. */
function backupCard({ name, made_at, region, groups, contacts, photos }) {
  const facts = [
    region ? regionWords(region) : "",
    groups.length ? `${countWords(groups.length, "group or channel", "groups and channels")}: ${listed.format(groups.length > 5 ? [...groups.slice(0, 4), `${groups.length - 4} more`] : groups)}` : "No groups",
    countWords(contacts, "contact", "contacts"),
    photos ? countWords(photos, "photo", "photos") : "",
  ];
  return make("div", { className: "backup-card" }, bold(name || "A radio without a name"), ...(made_at ? [make("small", { textContent: `Saved ${daysAgo(made_at)}` })] : []), ...facts.filter(Boolean).map(say));
}

function restoreForm(data) {
  const { about, text } = data;
  const known = state.radios.find((r) => r.id === about.known);
  const which = select("On which radio?", ownRadios().filter((r) => r.key).map((r) => [r.id, r.now ? `${radioName(r)}, the active one` : radioName(r)]), data.radio?.id ?? activeRadio().id);
  which.row.hidden = which.input.options.length < 2;
  const old = about.name || "the old one";
  const way = (value, title, words) => make("label", { className: "way" }, make("input", { type: "radio", name: "way", value, checked: value === (about.has_identity ? "whole" : "part") }), make("span", {}, bold(title), make("small", { textContent: words })));
  const warning = make("p", { className: "warning" });
  const form = sheetForm("Restore it", [
    which.row,
    ...(about.has_identity ? [
      way("whole", `It takes the place of ${old}`, "The same name, groups and people. To everyone else it is the same radio"),
      way("part", "Only add the groups, people and region", "It stays who it is. For a second radio of yours")] : [quiet("This file does not say who the radio is. So it can only add groups, people and the region.")]),
    warning,
  ], () => api("POST", `/radios/${which.input.value}/restore`, { text, whole: form.elements.way?.value === "whole" }), (news) => {
    restoring = news;
    guideTo("restoring", { ...trip(data), radio: data.radio, text, about });
  });
  const draw_ = () => {
    const target = state.radios.find((r) => String(r.id) === which.input.value);
    const whole = form.elements.way?.value === "whole";
    const same = known && target?.id === known.id;
    warning.hidden = !whole || same;
    warning.textContent = `${radioName(target)} stops being who it is now, and only a backup of its own could bring that back. Never use ${old} again next to it: two radios that say they are the same lose messages.`;
  };
  form.addEventListener("change", draw_);
  draw_();
  return form;
}
