"use strict";

// The Help page: something to look at first, and the words behind it for whoever wants more. The
// drawings are those of the slideshows (tools/help_pictures.py). What shows a part of Meshy is that
// part itself, with made-up people, so it always looks as it really does. The same page is shown
// without the computer. Loaded before app.js, which provides the helpers used here.

const HELP_PICTURES = ["cover-story", "cover-pigeons", "cover-circle", "radio", "screens", "way", "alarm", "street"];
const helpPicture = (name) => make("img", { src: `/static/help-${name}.svg?v=${PAGE_VERSION}`, alt: "", loading: "lazy" });

const slidesCover = (name, title, words, page) => make("button", { type: "button", className: `cover ${name}`, data: { focus: `cover ${name}` }, onclick: () => (typeof page === "function" ? page() : openSlides(page)) },
  make("span", { className: "cover-art" }, helpPicture(name), make("b", { textContent: title }), make("i", { ariaHidden: "true" }, lineIcon("M8 5.5v13l10.5-6.5z"))),
  make("small", { textContent: words }));

/** The shortest way to understand it: one family, one evening, seven pictures. */
const storyCover = () => slidesCover("cover-story", "The night the lights went out", "One storm, one family, and a two-way radio. Seven pictures", "/story");

/** The same story as a film. It comes from this computer, so it also plays without the internet, and is
 *  only fetched when somebody presses the cover. */
function storyFilm() {
  const box = make("div", { className: "film" });
  const cover = slidesCover("cover-story", "The night the lights went out", "One storm, one family, and a two-way radio. A film of a minute and a half, with sound", () => {
    const film = make("video", { src: `/static/story.mp4?v=${PAGE_VERSION}`, controls: true, playsInline: true, ariaLabel: "Film: The night the lights went out" });
    film.onerror = () => film.isConnected && film.replaceWith(storyCover()); // a browser that cannot play it
    cover.replaceWith(film);
    film.play().catch(() => {}); // then its own button does it
    film.focus();
  });
  box.append(cover, make("button", { type: "button", className: "plain", textContent: "Or look at it in pictures", data: { focus: "story pictures" }, onclick: () => openSlides("/story") }));
  return box;
}

/** Nobody can press it, and a screen reader hears what it shows instead. */
function sample(words, ...parts) {
  const inside = make("div", {}, ...parts);
  inside.inert = true;
  const box = make("div", { className: "sample", ariaLabel: words }, inside);
  box.setAttribute("role", "img");
  return box;
}

function sampleCircle() {
  const message = { status: "sent", at: now() };
  const person = (name, got, seen) => ({ name, public_key: null, in: true, got, seen });
  const group = (title, ...people) => ({ id: `sample ${title}`, title, message, people });
  const family = group("Family", person("Ann", true), person("Ben", true), person("Chloe", true), person("June", false));
  const street = group("Oak Street", person("Marco", false), person("Ines", false), person("Priya", false));
  const hiro = { id: "dm-sample", title: "Hiro", message, people: [person("Hiro", true, true)] };
  const point = (node, got) => ({ node, name: node.title, public_key: node === hiro ? "sample" : null, in: true, got });
  return circlePicture({ id: "", title: "My circle", unread: 0, mentioned_at: null, message, people: [point(family, true), point(street, false), point(hiro, true)] });
}

const sampleMessage = () => make("div", { className: "sample-chat" },
  make("div", { className: "bubble" }, signChip("ok"), " ", make("span", { className: "typed", textContent: "All three of us are at home. Power is out." })),
  make("span", { className: "got" }, tick(), "Got by Ann, Ben and Hiro"));

const sampleBulletins = () => make("div", { className: "sample-lines" },
  ...[["Power is out: Oak Street", "400 m north of you · until noon"], ["Safe drinking water: Community hall", "1.2 km east of you · until 8 pm"]].map(([title, words]) => plainLine(title, words, "", () => {})));

/** One thing that Meshy does: what it looks like, and what it is for. */
const feature = (image, title, words, more, onclick) => make("section", { className: "highlight" }, image, make("div", {},
  make("h3", { textContent: title }), say(words), ...(more ? [make("button", { type: "button", className: "plain", textContent: more, data: { focus: `more ${title}` }, onclick })] : [])));

function helpPage() {
  const now_ = offline
    ? [["Reach the computer", "unreachable"], ["The power is out", "powerOut"], ["Use the radio with a phone", "withoutPC"]]
    : [["Something isn’t working", "trouble"], ["The power is out", "powerOut"], ["How do I reach someone?", "reach"]];
  return [make("div", { className: "help-page" },
    reveal("Something wrong? Get help now", ...now_.map(([words, step]) => other(words, () => guideTo(step)))),

    // What it is worth, in ten seconds, for somebody who reads no further
    make("section", { className: "promise" },
      make("h2", { textContent: "When phones and the internet go down, you can still reach your people." }),
      make("ul", {}, ...["One message tells everyone you care about", "You see who answered, and who hasn’t yet", "Neighbours see who needs help, and who can give it"].map((words) => make("li", {}, lineIcon(TICK), make("span", { textContent: words })))),
      say("Each home needs a small two-way radio and Meshy. No phone network, no monthly bill.")),

    make("h2", { textContent: "See what it is for" }),
    offline ? storyCover() : storyFilm(),
    ...(offline || state.looking_around ? [] : [other("Try it with pretend people", () => guideTo("pretend"))]),

    make("h2", { textContent: "To know more" }),
    make("div", { className: "covers" },
      slidesCover("cover-pigeons", "When the pigeons fly", "How a message gets through when phones and the internet are down", "/slides"),
      slidesCover("cover-circle", "Meshy completes the circle", "What Meshy does for your family and your neighbours", "/meshy")),

    make("h2", { textContent: "What are MeshCore and Meshy?" }),
    make("div", { className: "two-things" },
      make("section", {}, helpPicture("radio"), make("h3", { textContent: "MeshCore is in the radio" }), say("Your two-way radio sends short messages through the air. It needs no phone network and no internet.")),
      make("section", {}, helpPicture("screens"), make("h3", { textContent: "Meshy is on your screen" }), say("It is where you read and write them. It runs on your computer, and phones at home can join in."))),
    make("figure", { className: "the-way" }, helpPicture("way"), make("figcaption", { textContent: "Radios on roofs and hills, called repeaters, pass a message on until it arrives." })),
    other("How it works, in more detail", () => guideTo("primer")),

    make("h2", { textContent: "What makes Meshy different" }),
    feature(sample("An example circle. Three of four in Family have answered, so its line is dotted. Hiro has answered, and that line is solid. Oak Street has not answered yet.", sampleCircle()), "Your circle",
      "Choose your people once: family, neighbours, a friend across town. From then on, one message tells them all.", "How circles work", showCircleHelp),
    feature(sample("A message: I’m OK. All three of us are at home. Power is out. Got by Ann, Ben and Hiro.", sampleMessage()), "You know who got it",
      "People press “Got it”, and you see their names. In your circle, a dotted line means that not everyone has answered yet, and a solid one that everyone has. So you know whom to look for."),
    feature(helpPicture("alarm"), "A sound, to help them notice",
      "You can play one in the homes that have you in their circle. They may not hear it, so don’t count on it as a warning. Only people in your own circle can play one in yours. It does not reach 911."),
    feature(sample("Two bulletins: the power is out on Oak Street, and there is safe drinking water at the community hall.", sampleBulletins()), "What is going on nearby",
      "A bulletin says what, where and until when. It stays in sight, and is gone when it is over.", "How bulletins work", showAboutBulletins),
    feature(helpPicture("street"), "Neighbours help each other",
      "One house has a generator, next door needs water. Labels such as “I can help” make that easy to see."),
    feature(make("div", { className: "sample flock" }, flockPicture("home")), "Ready, because you practised",
      "Meshy reminds you now and then. One press sends a test to your circle, and you see who answers."),

    make("h2", { textContent: "Who else should have this?" }),
    say("The more homes around you have a radio, the further everybody’s messages reach."),
    other("Share Meshy", showShareMeshy),

    ...(offline ? [] : [reveal("Where do I change this?", make("dl", { className: "where" }, ...[
      ["My name, and what others see of me", "Press Me."],
      ["What I call someone", "The plus beside People. Press their name there, and then the pencil."],
      ["Add or remove people", "The plus beside People."],
      ["Join or leave a group or channel", "The three dots beside Groups or Channels."],
      ["Who is in my circle", "My circle, at the end of Who gets it."],
      ["The radio: its name, region, photo, or another one", ADVANCED ? "Equipment." : "Settings, under Your radio."],
      ["Light or dark, Basic or Advanced", "The sun or moon at the top. For the other screen, hold the pigeon beside it."],
    ].flatMap(([what, where]) => [make("dt", { textContent: what }), make("dd", { textContent: where })])))]))];
}
