"use strict";

// Filtering a chat, at the advanced level. The words are looked for in its whole history.

let filter = null; // {found}, or null. `found` is null until the PC has answered
let filterTimer = 0;
const FILTER_LIMIT = 500;

/** How far away a message is about, or came from, in km. null if that is not known. A name in
 *  a channel proves nothing, so there it is the place of a bulletin, or of the first repeater
 *  that is known to have passed the message on. */
function messageDistance(m) {
  const home = me();
  if (!home || m.direction === "out") return null;
  const at = m.service?.position;
  if (at) return { km: distance(home, { lat: at[0], lon: at[1] }), words: "about a place" };
  if (m.hops === null) return null;
  const [sender, ...others] = stopsOf(m);
  if (sender.lat !== null) return { km: distance(home, sender), words: "from their radio" };
  if (m.hops === 0) return { km: 0, words: "heard directly" };
  const first = others.slice(0, -1).find((stop) => stop.lat !== null);
  return first ? { km: distance(home, first), words: `from ${first.name}` } : null;
}

function openFilter() {
  filter = { found: [...shown.values()] };
  $("filter").hidden = false;
  $("open-filter").ariaPressed = "true";
  const none = !me(); // without a place of our own, nothing has a distance
  $("filter-far").disabled = none;
  for (const option of $("filter-sort").options) option.disabled = none && option.value !== "new";
  $("filter-text").focus();
  findMessages();
}

/** Shows everything again, and leaves the filter open. */
function clearFilter() {
  $("filter").reset();
  $("filter-text").focus();
  findMessages();
}

function closeFilter() {
  if (!filter) return;
  filter = null;
  clearTimeout(filterTimer);
  $("filter").hidden = true;
  $("filter").reset();
  $("open-filter").ariaPressed = "false";
  drawMessages();
  toBottom();
  markRead();
  $("open-filter").focus();
}

function findMessages(wait = 0) {
  clearTimeout(filterTimer);
  filterTimer = setTimeout(async () => {
    const [id, words] = [current, $("filter-text").value.trim()];
    if (!filter || !id) return;
    if (conversation()?.unsaved) { // nothing was written there yet
      filter.found = [];
      return drawFiltered();
    }
    try {
      const { messages } = await api("GET", `/conversations/${encodeURIComponent(id)}/messages?limit=${FILTER_LIMIT}&find=${encodeURIComponent(words)}`);
      if (!filter || id !== current || words !== $("filter-text").value.trim()) return;
      filter.found = messages;
      drawFiltered();
    } catch (error) {
      $("filter-note").textContent = error.message;
    }
  }, wait);
}

function drawFiltered() {
  $("clear-filter").disabled = !$("filter-text").value && !$("filter-far").value && $("filter-sort").value === "new";
  if (!filter.found) return;
  const [most, order] = [Number($("filter-far").value), $("filter-sort").value];
  const all = filter.found.filter((m) => !isQuietReceipt(m)).map((m) => ({ m, far: messageDistance(m) }));
  const unknown = all.filter(({ far }) => !far).length;
  let rows = most ? all.filter(({ far }) => far && far.km <= most) : all;
  const byDistance = order !== "new";
  // Those without a distance come last, whichever way it is sorted.
  if (byDistance) rows.sort((a, b) => !a.far - !b.far || (a.far && (order === "near" ? a.far.km - b.far.km : b.far.km - a.far.km)) || b.m.id - a.m.id);
  const c = conversation();
  let day = "";
  $("messages").replaceChildren(...rows.flatMap(({ m, far }) => {
    const row = drawMessage(m, c?.kind === "channel", c?.device === "room");
    if (far) row.querySelector(".meta").append(make("span", { className: "far", textContent: far.km ? `${kilometres(far.km)}, ${far.words}` : capital(far.words) }));
    const name = dayName(m.created_at);
    if (byDistance) row.querySelector(".meta time").textContent = when(m.created_at);
    if (byDistance || name === day) return [row];
    day = name;
    return [make("li", { className: "day", textContent: name }), row];
  }));
  $("older").hidden = true;
  $("new-below").hidden = true;
  $("no-messages").hidden = rows.length > 0;
  $("no-messages").textContent = "Nothing matches.";
  const parts = [`${rows.length} ${rows.length === 1 ? "message" : "messages"}`];
  if (filter.found.length === FILTER_LIMIT) parts.push(`from the latest ${FILTER_LIMIT} that match`);
  if (!me()) parts.push("your radio has no position, so distances are not known");
  else if ((most || byDistance) && unknown) parts.push(`${unknown} without a known distance ${most ? "left out" : "come last"}`);
  $("filter-note").textContent = parts.join(" · ");
  $("scroll").scrollTop = byDistance ? 0 : $("scroll").scrollHeight;
  markShown();
}
$("filter-far").append(...[["", "Any distance"], ...[1, 5, 10, 25, 50, 100].map((km) => [km, `Within ${km} km`])].map(([value, textContent]) => make("option", { value, textContent })));
$("filter-sort").append(...[["new", "By time"], ["near", "Nearest first"], ["far", "Furthest first"]].map(([value, textContent]) => make("option", { value, textContent })));
$("open-filter").onclick = () => (filter ? closeFilter() : openFilter());
$("close-filter").onclick = closeFilter;
$("clear-filter").onclick = clearFilter;
$("filter-text").oninput = () => findMessages(250);
$("filter-far").onchange = $("filter-sort").onchange = drawFiltered;
$("filter").onsubmit = (event) => event.preventDefault();
$("filter").onkeydown = (event) => {
  if (event.key !== "Escape") return;
  event.stopPropagation();
  closeFilter();
};
