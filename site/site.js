"use strict";

// The film plays in the place of its cover. Without this script, the cover is a link to it.
const film = document.getElementById("film");
film.onclick = (event) => {
  if (event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  const video = Object.assign(document.createElement("video"), { src: film.href, controls: true, playsInline: true, ariaLabel: "Film: The night the lights went out" });
  film.replaceWith(video);
  video.play().catch(() => {}); // then its own button does it
  video.focus();
};
