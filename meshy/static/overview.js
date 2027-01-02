"use strict";

// What the page of the circle opens with at the advanced level: the one next thing to do, and nothing
// once there is none (the owner's feedback: no list of chores). The basic level tells it with a nest
// and a flock (flock.js). Loaded before app.js, which provides the helpers used here.

/** [what, why, the button, what it does], the most urgent only. */
function nextStep() {
  const { practice, mine } = emergency;
  const { last_try: last, last_success: success, due } = practice;
  if (mine?.status === "failed") return ["Your last check-in may not have arrived", mine.text, "Open it", () => openTarget(mine.parts.find((one) => one.status === "failed").conversation_id)];
  if (!isDone.people()) return [NEXT_WORDS.people, "Somebody else with a two-way radio", "Add", () => showGuide("people", { then: "checkins" })];
  if (!isDone.checkins()) return ["Choose your circle", "The people you’d check on first", "Choose", () => showGuide("checkins")];
  if (last && !last.answer && now() - last.created_at < 2 * DAY) return last.status === "failed" ? ["Your practice was not sent", "", "Try again", () => showGuide("practice")] : null;
  if (due) return ["Practise with your circle", success ? `The last one worked ${daysAgo(success.at)}` : "A test message, to see that it finds them", "Practise", () => showGuide("practice")];
  return null;
}

function drawOverview() {
  const box = $("overview-state");
  box.hidden = !state || !emergency || noRadio();
  if (box.hidden) return;
  const focused = focusedIn(box);
  const step = nextStep();
  const { last_try: last, last_success: success } = emergency.practice;
  const words = last && !last.answer ? `Practice sent ${ago(last.created_at)}. No answer yet` : success ? `The last practice worked ${daysAgo(success.at)}` : "";
  const quietly = (textContent, step_) => make("button", { type: "button", className: "plain", textContent, data: { focus: textContent }, onclick: () => showGuide(step_) });
  box.replaceChildren(step
    ? make("div", { className: "next" }, make("div", {}, bold(step[0]), make("small", { textContent: step[1] })), make("button", { type: "button", className: "primary", textContent: step[2], data: { focus: "next step" }, onclick: step[3] }))
    : make("p", { className: "calm" }, ...(words ? [make("span", { textContent: `${words}.` })] : []), quietly("Practise", "practice"), ...(state.looking_around ? [] : [quietly("Your nest", "plan")])));
  refocus(box, focused);
}
