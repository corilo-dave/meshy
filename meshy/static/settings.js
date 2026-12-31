"use strict";

// The settings page, at both levels. Keep it short: one row for each thing.

/** The theme and level are read before anything is drawn, so the page starts again, where it
 *  was. Drafts are saved. */
function changeView(key, value) {
  localStorage.setItem(key, value);
  // These pages are only there at one level.
  if (key === "level" && ["#home", "#people", "#map"].includes(location.hash)) history.replaceState(null, "", "/");
  location.reload();
}

/** Everything that is set once, for everyone at home. */
function drawSettings() {
  if (!$("app").classList.contains("setting") || !state || !emergency) return;
  if ($("settings-body").contains(document.activeElement) && document.activeElement.tagName === "SELECT") return;
  const { target } = emergency;
  const { radio } = state;
  const none = noRadio();
  const card = (title, ...rows) => make("section", {}, make("h3", { textContent: title }), make("div", { className: "settings-card" }, ...rows));
  const gets = choice("Who gets them", target ? target.title : "Nobody chosen yet", showTargets);
  gets.classList.toggle("undone", !target);
  const radioWords = none ? "None yet" : `${radio.name || "Not reached yet"} · ${RADIO[radio.status].toLowerCase()}`;
  $("settings-body").replaceChildren(make("div", {},
    // The advanced level has My equipment for this.
    ...(ADVANCED ? [] : [card("Your radio", none
      ? choice("Connect your radio", radioWords, () => showGuide("radio"))
      : choice(radioWords, "Its name, region, place and colour, or add another", showRadios))]),
    card("Check-ins", gets, practicePeriod()),
    card("Phones, paper and neighbours",
      ...(canInstall ? [choice("Add Meshy to this phone", "Puts an icon on its home screen", showInstall)] : []),
      choice("Connect a phone", "Shows a code for its camera", showConnectPhone),
      choice("Print emergency instructions", "One sheet, for anyone in the house", () => (location.href = "/card")),
      choice("Share Meshy", "A link to download it, for a neighbour’s computer", showShareMeshy),
    ),
    card("Alerts", ...alarmSettings(),
      ...(state.awake.can ? [settingSwitch("Keep the computer awake", awakeWords(), state.awake.wanted, (on) => api("PUT", "/awake", { marked: on }).catch((error) => toast(error.message)))] : [])),
    card("On this device",
      ADVANCED ? choice(`Topic: ${TOPICS[topic()]}`, "Decides which pins are offered, on both screens", showTopic)
        : settingSwitch("Use bulletins on this screen", "Report what is happening around you. Advanced always has them, with a map", BULLETINS, (on) => changeView("basic bulletins", on ? "on" : "off")),
      settingSwitch("“Got it” in open channels too", "Every answer there takes airtime from everyone nearby", localStorage.getItem("got in channels") === "on", (on) => {
        localStorage.setItem("got in channels", on ? "on" : "off");
        refreshServices(0);
      })),
    card("When something is wrong",
      choice("Check everything", "Tests the radio, this computer and your setup", () => showGuide("checkup")),
      choice("Get help", "Works without internet", () => showGuide("trouble")),
      choice("How MeshCore works", "Two-way radios and messages, in plain words", showPrimer),
    ),
    quiet(ADVANCED ? "The sun or moon changes the colours, and the pigeon with the headset leads back to the basic screen. Both only on this device." : "The sun or moon changes the colours, and the pigeon leads to the advanced screen. Both only on this device."),
    make("p", { className: "version", textContent: /^\d/.test(state.version) ? `Meshy ${state.version}` : `Meshy · ${state.version}` }),
  ));
}

/** Say only what is so: on battery, Windows does as it likes. */
function awakeWords() {
  const { wanted, plugged_in: plugged, holding } = state.awake;
  if (!plugged) return "It is on battery now, so Windows can put it to sleep, and then no alarm sounds. Plug it in";
  if (!wanted) return "When it sleeps, no message comes in and no alarm sounds";
  return holding ? "It stays awake while it is plugged in and Meshy runs. The screen can still turn off" : "Windows did not agree. Turn off sleep in the settings of Windows";
}

const DOWNLOAD = "https://github.com/corilo-dave/meshy/releases/latest";

function showShareMeshy() {
  openSheet("Share Meshy",
    make("p", { textContent: "Meshy is free. Each household needs its own computer with Windows and its own two-way radio. This page has the download, and the steps:" }),
    qrPicture(DOWNLOAD, "QR code of the download page"),
    ...linkRows(DOWNLOAD),
    make("p", {}, make("b", { textContent: "Before extracting the ZIP: " }), "right-click it, choose Properties, tick Unblock and press OK. Otherwise Windows can refuse to start Meshy."),
    quiet("Do it while there is internet. For later, keep the downloaded ZIP file on a USB stick: it works without internet."),
    make("p", { className: "warning", textContent: "Don’t give anyone your own Meshy folder. It holds your messages and your access code." }));
}

async function showConnectPhone() {
  const box = make("div", {}, quiet("Loading…"));
  openSheet("Connect a phone", box);
  try {
    const { phones, access_code } = await api("GET", "/card");
    if (!phones.length) return box.replaceChildren(quiet("Meshy is set to work only on this computer. In config.toml, change host to \"0.0.0.0\", then start Meshy again."));
    box.replaceWith(
      make("p", { textContent: "Connect the phone to the same Wi-Fi as the computer, then point its camera at this code." }),
      qrPicture(`${phones[0]}/#code=${encodeURIComponent(access_code)}`, "QR code that opens Meshy on a phone"),
      quiet("Or type this address in the phone’s browser:"),
      ...phones.map((address) => make("p", { className: "key", textContent: address })),
      quiet(`The access code is ${access_code}. Anyone with it can read your messages and write as your radio.`),
      quiet("Doesn’t open? On the computer, double-click allow-phones in the Meshy folder. If the phone says the Wi-Fi has no internet, choose to stay connected."),
    );
  } catch (error) {
    box.replaceChildren(make("p", { className: "error", textContent: error.message }));
  }
}
