"use strict";

// Trying Meshy before setting anything up (the owner's wish): in the simulation, a bar at the top says
// what to do next, and goes on by itself once it is done. Four short steps, on this device only.
// Loaded before app.js, which provides the helpers used here.

let tourDrawn = "";
const tourAt = () => (state?.looking_around && !offline ? Number(sessionStorage.getItem("tour") ?? -1) : -1);
const tourTo = (step) => {
  if (step === null) sessionStorage.removeItem("tour");
  else sessionStorage.setItem("tour", step);
  drawTour();
};

/** Called by lookAround: whoever starts the simulation is led through it. */
function startTour() {
  sessionStorage.setItem("tour", 0);
  sessionStorage.setItem("tour began", Math.floor(now()));
}

const inChat = () => Boolean(current);
const seesCircle = () => $("plain-home").offsetParent !== null;
/** Each with what to do, and whether that is done. */
const TOUR = [
  {
    words: () => !seesCircle() ? "These people are pretend. Press My circle to see who counts on you."
      : $("tell-box").offsetParent ? "Tell them that you are all right: write a few words, and press Send." : "Tell them that you are all right. Press Write a message.",
    done: () => myNodes.some((node) => node.message && node.message.at >= Number(sessionStorage.getItem("tour began"))),
  },
  {
    words: () => {
      const got = myNodes.filter((node) => gotCount(node)).length;
      return got ? `It lights up as they get it: ${got} of ${myNodes.length} so far. So you know whom your message reached.` : "Now watch your circle. Each part lights up once somebody has got it.";
    },
    next: () => myNodes.some((node) => gotCount(node)),
  },
  {
    words: () => inChat() ? "Press Got it below a message, and then Send. Now they know that you have read it." : roomForHome.matches ? "They wrote to you, too. Open one of the people in the list." : "They wrote to you, too. Go back to the list, and open one of the people.",
    done: () => state.conversations.some((c) => c.last_message?.receipt && c.last_message.direction === "out"),
  },
  { words: () => "That is all there is to it. Look around as long as you like.", last: true },
];

function drawTour() {
  const at = tourAt();
  const step = TOUR[at];
  const box = $("tour");
  if (step?.done?.()) return tourTo(at + 1);
  const words = step?.words() ?? "";
  const ready = Boolean(step?.next?.());
  const key = `${at} ${words} ${ready}`;
  if (key === tourDrawn) return;
  tourDrawn = key;
  box.hidden = !step;
  $("app").classList.toggle("touring", at === 0 || at === 1); // only what it is about
  if (!step) return box.replaceChildren();
  const own = state.radios.some((r) => r.key && !r.now); // the one in use is the simulated one
  box.replaceChildren(
    make("small", { textContent: step.last ? "Done" : `Step ${at + 1} of ${TOUR.length - 1}` }),
    make("p", { role: "status", textContent: words }),
    make("div", {},
      ...(ready ? [make("button", { type: "button", className: "primary", textContent: "Next", onclick: () => tourTo(at + 1) })] : []),
      ...(step.last ? [make("button", { type: "button", className: "primary", textContent: own ? "Back to my own radio" : "Set up my two-way radio", onclick: () => lookAround(false).catch((error) => toast(error.message)) })] : []),
      make("button", { type: "button", className: "plain", textContent: step.last ? "Keep looking" : "Skip", onclick: () => tourTo(null) })));
}
setInterval(() => document.hidden || drawTour(), 700);
