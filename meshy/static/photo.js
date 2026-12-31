"use strict";

// Photos of one's radios and repeaters. Also loaded by the printed sheet (card.html), so it uses
// nothing of the other scripts. They go to the PC and stay there.

const PHOTO_TYPES = "image/jpeg,image/png,image/webp"; // for these, an iPhone turns its own kind into a JPEG

/** Smaller, and always a JPEG. Drawing it again leaves out the place a phone adds to photos. */
async function smallerPhoto(file) {
  const picture = await createImageBitmap(file);
  const scale = Math.min(1, 1200 / Math.max(picture.width, picture.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(picture.width * scale);
  canvas.height = Math.round(picture.height * scale);
  const c = canvas.getContext("2d");
  c.fillStyle = "#fff";
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.85));
}

/** Its address changes with the photo, so a list that is drawn again does not load it again. */
const photoAddress = (key, stamp) => `/api/photos/${key}?${stamp}`;

async function askPhoto(key, method, body) {
  const response = await fetch(`/api/photos/${key}`, { method, body }).catch(() => null);
  if (response?.ok) return;
  const problem = await response?.json().catch(() => null);
  throw new Error(problem?.error?.message ?? "The photo was not saved. Try again.");
}

const removePhoto = (key) => askPhoto(key, "DELETE");

async function savePhoto(key, file) {
  const small = await smallerPhoto(file).catch(() => null);
  if (!small) throw new Error("That picture can’t be opened here. Try a JPEG or PNG.");
  await askPhoto(key, "PUT", small);
}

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
