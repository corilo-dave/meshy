"use strict";

// The settings page, at both levels: only how Meshy behaves. Keep it short: one row for each thing.

/** The theme and level are read before anything is drawn, so the page starts again, where it
 *  was. Drafts are saved. */
function changeView(key, value) {
  localStorage.setItem(key, value);
  // This page is only there at one level.
  if (key === "level" && isAt("home")) changeEntry({}, "/");
  location.reload();
}

/** Everything that is set once, for everyone at home. */
function drawSettings() {
  if (!isAt("settings") || !state || !emergency) return;
  if ($("settings-body").contains(document.activeElement) && document.activeElement.tagName === "SELECT") return;
  const none = noRadio();
  const card = (title, ...rows) => make("section", {}, make("h3", { textContent: title }), make("div", { className: "settings-card" }, ...rows));
  const gets = choice("Your circle", myCircle().length ? circleNames() : "Nobody chosen yet", showTargets);
  gets.classList.toggle("undone", !myCircle().length);
  const gotIt = settingSwitch("“Got it” in open channels too", "Every answer there takes airtime from everyone nearby", localStorage.getItem("got in channels") === "on", (on) => {
    localStorage.setItem("got in channels", on ? "on" : "off");
    refreshServices(0);
  });
  const back = { from: () => openPage("settings") };
  $("settings-body").replaceChildren(make("div", {},
    // First, and the same cards as elsewhere: the gear leads to what is stored on it (the owner's wish)
    make("section", {}, make("h3", { textContent: state.radios.length > 1 ? "Your radios" : "Your radio" }),
      none ? big("Connect your radio", () => showGuide("radio", back)) : make("div", { className: "radio-cards" }, ...radioCards()),
      ...(none || !ADVANCED || state.looking_around ? [] : [other("Add a radio", () => showGuide("radio", back))])),
    // What is done once is under "Set up and share" (the plan, in guide.js), and only there.
    card("Set up", choice("Set up and share", "Your nest, and bringing others in", () => showGuide("plan", back))),
    card("Check-ins", gets, ...(none || !myCircle().length ? [] : [letCheckSwitch()]), practicePeriod(), ...(ADVANCED ? [choice("Labels and bulletins", `The ${SET_TITLES[state.signs.set].toLowerCase()} set: ${countWords(state.signs.labels.length, "label", "labels")}, ${countWords(state.signs.pins.length, "pin", "pins")}`, showSigns)] : [])),
    ...(ADVANCED ? [] : [card("People", avatarChoice())]),
    card("Alerts", ...alarmSettings(), ...(ADVANCED ? [gotIt] : [])),
    card("At home",
      ...(state.looking_around ? [] : [choice("Your area and maps", areaWords(), () => showArea())]),
      ...(canInstall ? [choice("Install as an app", "An icon on this phone’s home screen, which also opens without the computer", showInstall)] : []),
      choice("Connect a phone", "Shows a code for its camera", showConnectPhone),
      ...(state.awake.can ? [settingSwitch("Keep the computer awake", awakeWords(), state.awake.wanted, (on) => api("PUT", "/awake", { marked: on }).catch((error) => toastFailed(error)))] : [])),
    ...(TIPS.some(knows) ? [card("Tips", choice("Show the tips again", "What you closed on this device, such as the one for “Got it”", () => {
      for (const tip of TIPS) localStorage.removeItem(`knows ${tip}`);
      drawSettings();
      drawLevelNote();
      toast("The tips are back.");
    }))] : []),
    quiet(ADVANCED ? "The sun or moon changes the colours, and holding the pigeon leads back to the basic screen. Both only on this device." : "The sun or moon changes the colours, and holding the pigeon leads to the advanced screen. Both only on this device."),
    ...(state.update.can ? [card("New versions",
      ...(state.update.new ? [choice("A new version is ready", `${state.update.new}. Press to install it`, showUpdate)] : []),
      checkRow(),
      settingSwitch("Look by itself", "Asks GitHub once a day, when there is internet. Nothing is installed by itself", state.update.wanted, (on) => api("PUT", "/update", { marked: on }).catch((error) => toastFailed(error))),
      settingSwitch("Include previews", "New things sooner, to try them out. They can be half finished, so not for a home that counts on Meshy", state.update.previews, (on) => api("PUT", "/update/previews", { marked: on }).catch((error) => toastFailed(error))),
      ...(state.update.on_preview && !state.update.previews && !state.update.new ? [quiet("You still have a preview. The next release takes its place, and that is the best way back."),
        ...(state.update.back ? [choice("Go back now instead", `To ${state.update.back}, the latest release`, () => showUpdate(true))] : [])] : []))] : []),
    make("p", { className: "version", textContent: /^\d/.test(state.version) ? `Meshy ${state.version}` : `Meshy · ${state.version}` }),
  ));
}

/** How people look on the basic screen, on this device. */
function avatarChoice() {
  const list = make("select", {}, make("option", { value: "on", textContent: "Pigeons" }), make("option", { value: "off", textContent: "Initials" }));
  list.value = pigeonsOn() ? "on" : "off";
  list.onchange = () => {
    localStorage.setItem("pigeons", list.value);
    drawPlain();
  };
  return make("label", { className: "period" }, "Show people as ", list);
}

// A new version. Nothing is installed unless somebody presses the button (updates.py).

/** Looks now, and says what the last look found. */
function checkRow() {
  const { new: version, looking: busy, looked_at: at, answered, wanted } = state.update;
  const words = busy ? "Asking GitHub…"
    : !at ? (wanted ? "Not checked yet. Meshy looks soon after it starts" : "Not checked yet")
    : !answered ? `Could not reach GitHub ${ago(at)}. Is there internet?`
    : `${version ? "Found a new one" : state.update.on_preview && !state.update.previews ? "No newer release yet" : "You have the latest"}. Checked ${ago(at)}`;
  const row = choice("Check now", words, () => api("POST", "/update/look").catch((error) => toastFailed(error)));
  row.disabled = busy;
  row.querySelector("small").setAttribute("role", "status");
  return row;
}

/** A line about it where one starts, but never while someone needs help. */
function updateNews() {
  const { update } = state;
  const wanted = update.new && !emergency?.people.some((p) => p.help);
  return wanted ? [plainLine("A new Meshy is ready", update.doing ? UPDATE_WORDS[update.doing] : "See what it takes to install it", "next-step", showUpdate)] : [];
}

const UPDATE_WORDS = { downloading: "Downloading it…", checking: "Checking it, and copying your messages…", restarting: "Meshy starts again. This page comes back by itself, in a minute or two…" };

function showUpdate(back = false) {
  openSheet(back === true ? "Back to the latest release" : "Update Meshy", make("div", { className: "update-now", data: { back: back === true ? "yes" : "" } }));
  drawUpdate();
}

function drawUpdate() {
  const box = $("sheet").open && $("sheet-body").querySelector(".update-now");
  if (!box) return;
  const { new: newer, back: older, doing: now_, problem } = state.update;
  const back = Boolean(box.dataset.back);
  const version = back ? older : newer;
  if (now_) return box.replaceChildren(make("p", { className: "looking", role: "status", textContent: UPDATE_WORDS[now_] }), quiet("Leave the computer on."));
  if (!version) return box.replaceChildren(quiet(back ? "There is nothing to go back to now." : "This is the latest version."));
  box.replaceChildren(
    make("p", {}, "Version ", make("b", { textContent: version }), ` ${back ? "is older than yours" : "is ready"}. You have ${state.version}.`),
    ...(back ? [make("p", { className: "warning", textContent: "It is better to wait for the next release, if nothing is wrong. An older version may not understand everything that the preview saved." }), quiet("Your messages are copied first, into the folder data, before-update.")]
      : /^Preview/.test(version) ? [quiet("This is a preview: it can be half finished.")] : []),
    quiet(`It downloads ${state.update.bytes ? megabytes(state.update.bytes) : "some 20 to 50 MB"}, so do it while there is internet. Meshy is away for a minute or two. Messages wait on the radio meanwhile. Your messages and settings stay, and if the new version does not start, the old one comes back.`),
    ...(problem ? [make("p", { className: "warning", textContent: problem })] : []),
    doing(make("button", { type: "button", className: "primary", textContent: back ? "Go back to it" : "Update now" }), () => api("POST", back ? "/update/back" : "/update")),
  );
}

/** Say only what is so: on battery, Windows does as it likes. */
function awakeWords() {
  const { wanted, plugged_in: plugged, holding } = state.awake;
  if (!plugged) return "It is on battery now, so Windows can put it to sleep, and then no message comes in. Plug it in";
  if (!wanted) return "When it sleeps, no message comes in";
  return holding ? "It stays awake while it is plugged in and Meshy runs. The screen can still turn off" : "Windows did not agree. Turn off sleep in the settings of Windows";
}

// The only places outside. They are links to press: the page itself loads nothing from them.
const WEB_PAGE = "https://corilo-dave.github.io/meshy/"; // site/index.html, which leads to the download
const REPOSITORY = "https://github.com/corilo-dave/meshy";
const FLASHER = "https://flasher.meshcore.io";
const outsideLink = (href) => make("a", { href, target: "_blank", rel: "noopener noreferrer", textContent: href.replace("https://", "") });

const showShareMeshy = () => openSheet("Share Meshy", ...shareMeshyParts());

function shareMeshyParts() {
  return [
    make("p", { textContent: "Send them this page. It shows what Meshy is for, with a short film, what they need, and how to get it. It is free." }),
    qrPicture(WEB_PAGE, "QR code of the page about Meshy"),
    ...linkRows(WEB_PAGE),
    quiet("The page needs the internet. For later, keep the downloaded file on a USB stick: it works without internet."),
    make("p", { className: "warning", textContent: "Don’t give anyone your own Meshy folder. It holds your messages and your access code." }),
  ];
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
