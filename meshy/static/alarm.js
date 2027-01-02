"use strict";

// The alarm for an alert or a call for help, on every page that is open. The PC that runs Meshy sounds it
// by itself (alerts.py), so a page there stays silent. A phone can only do this while Meshy is
// on its screen: without the internet, no web page can wake a locked phone.
// Loaded before app.js, which provides the helpers used here.

// It holds silence until there is an alarm. So neither the first press nor the play button of a
// phone or headset can sound one.
const SILENCE = "/silence.wav";
const alarmSound = new Audio(); // nothing yet: without the computer, a phone would wait for it
let sounding = false;
let alarmShown = ""; // the calls that are on screen
let buzzing = 0;
let soundEnds = 0;
let soundReady = false;

const soundHere = () => localStorage.getItem("alarm") !== "off";
/** The PC does it itself, if it can and may. */
const pcSounds = () => state.on_pc && state.alert.can_sound && state.alert.sound;

// Browsers only let a page make a sound after a press. So the first press, whatever it is for,
// plays the silence. If an alarm is waiting for that press, it sounds now.
function readySound() {
  if (soundReady || offline || !state) return;
  if (!alarmSound.src) alarmSound.src = SILENCE;
  alarmSound.play().then(() => {
    soundReady = true;
    if (sounding) $("alarm-silent").hidden = true;
  }, () => {});
}
// Once every script is there: a finger can still be down from the page before (holdPigeon).
addEventListener("DOMContentLoaded", () => {
  addEventListener("pointerup", readySound);
  addEventListener("keydown", readySound);
});

function soundAlarm(on) {
  clearInterval(buzzing);
  clearTimeout(soundEnds);
  sounding = on;
  alarmSound.loop = on;
  if (!on) {
    alarmSound.pause();
    alarmSound.src = SILENCE;
    navigator.vibrate?.(0);
    return;
  }
  const buzz = () => navigator.vibrate?.([400, 150, 400, 150, 800]);
  buzz();
  buzzing = setInterval(buzz, 3000);
  soundEnds = setTimeout(soundAlarm, state.alert.minutes * 60000, false); // what it says stays on the screen
  $("alarm-silent").hidden = true;
  alarmSound.src = "/alarm.wav";
  alarmSound.play().then(() => (soundReady = true), () => sounding && ($("alarm-silent").hidden = false));
}

/** Draws the alert from what the PC says. */
function drawAlarm() {
  if (!state) return;
  const { calls } = state.alert;
  const box = $("alarm");
  if (!calls.length) {
    if (box.open) box.close();
    if (alarmShown) soundAlarm(false);
    alarmShown = "";
    return;
  }
  const now_ = calls.map((call) => call.id).join(" ");
  if (now_ === alarmShown) return;
  alarmShown = now_;
  $("alarm-title").textContent = calls.length === 1 ? calls[0].title : `${calls.length} alerts`;
  $("alarm-calls").replaceChildren(...calls.map((call) => make("li", {},
    ...(calls.length > 1 ? [make("b", { textContent: call.title })] : []),
    make("p", { textContent: call.text }),
    make("small", { textContent: `${call.from && call.from !== call.chat ? `${who(call.from)} in ` : ""}${call.chat} · ${ago(call.at)}` }),
    make("div", { className: "report-actions" },
      ...(call.kind === "alert" ? [make("button", { type: "button", className: "primary", textContent: "I got this", onclick: () => answerAlert(call) })] : []),
      make("button", { type: "button", className: call.kind === "alert" ? "secondary" : "primary", textContent: "Open the chat", onclick: () => openCall(call) })))));
  if (!box.open) box.showModal(); // above everything, also an open sheet
  $("alarm-stop").focus();
  if (soundHere() && !pcSounds()) soundAlarm(true);
  if (document.hidden && window.Notification?.permission === "granted") {
    const note = new Notification($("alarm-title").textContent, { body: calls[0].text, requireInteraction: true });
    note.onclick = () => focus();
  }
}

function openCall(call) {
  stopAlarm();
  if ($("sheet").open) $("sheet").close();
  openChat(call.conversation_id);
}

/** Tells the sender, and stops the alarm at home. */
function answerAlert(call) {
  api("POST", `/services/${call.id}/got`, { client_id: uuid() }).then(() => toast("They will see that you got it."), (error) => toastFailed(error));
  openCall(call);
}

/** For everyone at home: one person saw it. */
function stopAlarm() {
  soundAlarm(false);
  $("alarm").close();
  alarmShown = "";
  state.alert.calls = [];
  api("POST", "/alert/seen").catch((error) => toastFailed(error));
}

function settingSwitch(words, about, checked, change) {
  const box = make("input", { type: "checkbox", checked });
  box.onchange = () => change(box.checked);
  return make("label", { className: "switch" }, box, make("span", {}, make("b", { textContent: words }), make("small", { textContent: about })));
}

function alarmSettings() {
  const { alert, on_pc: here } = state;
  const minutes = make("select", { ariaLabel: "Minutes that a sound plays" }, ...[1, 2, 3, 4, 5].map((n) => make("option", { value: n, textContent: countWords(n, "minute", "minutes") })));
  minutes.value = alert.minutes;
  minutes.onchange = () => api("PUT", "/alert/minutes", { minutes: Number(minutes.value) }).catch((error) => {
    minutes.value = state.alert.minutes;
    toastFailed(error);
  });
  return [
    ...(alert.can_sound ? [settingSwitch("Sound on the computer", "When somebody in your circle plays one with a message. It is loud, also when no page is open. Turn the volume up", alert.sound, (on) => api("PUT", "/alert/sound", { marked: on }).catch((error) => toastFailed(error)))] : []),
    ...(here && alert.can_sound ? [] : [settingSwitch("Sound on this device", "When somebody in your circle plays one with a message. It is loud, and only while Meshy is open and the screen is on", soundHere(), (on) => localStorage.setItem("alarm", on ? "on" : "off"))]),
    ...(here && window.isSecureContext && window.Notification && Notification.permission === "default" ? [choice("Show a Windows notification too", "When Meshy is behind other windows", () => Notification.requestPermission().then(drawSettings))] : []),
    make("label", { className: "period" }, "Play it for ", minutes),
    choice("Try the sound", here && alert.can_sound ? "A few seconds, on this computer" : "A few seconds, on this device", tryAlarm),
  ];
}

function tryAlarm() {
  if (state.on_pc && state.alert.can_sound) return api("POST", "/alert/try").catch((error) => toastFailed(error));
  soundAlarm(true);
  setTimeout(() => $("alarm").open || soundAlarm(false), 4000);
}
