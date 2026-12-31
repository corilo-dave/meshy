"use strict";

// Photos of one's radios and repeaters. Also loaded by the printed sheet (card.html), so it uses
// nothing of the other scripts. They go to the PC and stay there.

const PHOTO_TYPES = "image/jpeg,image/png,image/webp"; // for these, an iPhone turns its own kind into a JPEG

/** Its address changes with the photo, so a list that is drawn again does not load it again. */
const photoAddress = (key, stamp) => `/api/photos/${key}?${stamp}`;

async function askPhoto(key, method, body) {
  const response = await fetch(`/api/photos/${key}`, { method, body }).catch(() => null);
  if (response?.ok) return;
  const problem = await response?.json().catch(() => null);
  throw new Error(problem?.error?.message ?? "The photo was not saved. Try again.");
}

const removePhoto = (key) => askPhoto(key, "DELETE");

/** Lets somebody choose one, or take it: a phone offers its camera. Resolves without a file if
 *  they change their mind. */
function choosePhoto() {
  return new Promise((done) => {
    const input = Object.assign(document.createElement("input"), { type: "file", accept: PHOTO_TYPES, hidden: true });
    const end = (file) => {
      input.remove();
      done(file);
    };
    input.onchange = () => end(input.files[0]);
    input.oncancel = () => end();
    document.body.append(input); // Safari forgets one that is nowhere
    input.click();
  });
}
