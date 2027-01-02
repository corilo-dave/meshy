# Meshy: build spec

Dec 29, 2026 · @Dave.

## Goal

Keep people in touch when phones and the internet are down, with a MeshCore two-way radio (a transceiver). A small server runs on a PC next to the radio, and phones use it from their browser over local Wi-Fi. Once installed, nothing may need the internet.

```text
phone (browser)  --local Wi-Fi, HTTP + WebSocket-->  PC server (Python)  --Bluetooth or USB-->  MeshCore radio  --LoRa-->  mesh
```

This began as the spec for version 1, a simple chat app, and has grown with the owner’s decisions, which are dated. Where an older part disagrees with a dated one, the dated one is right. It is written for a coding agent. **Must** marks a requirement. Where the spec is silent, choose the simplest option that passes the acceptance tests, and record the choice in the README.

### In scope for version 1

- A conversation list holding direct messages and channels, with unread counts.
- Reading and sending text messages, with a clear delivery status on each sent message.
- Starting a direct message with any person the radio already knows.
- Finding people by name, and adding those the radio has heard or who shared a MeshCore link. Showing the owner’s own contact card as a link and QR code. (Added December 2026.)
- Joining a hashtag channel, and creating, joining or leaving a private channel.
- “Active near you”: open `#` channels found by trying likely names on overheard messages (`nearby.py`). It never transmits, and never keeps the text. (Added 30 December 2026.)
- Inviting people to a private group, and seeing who was invited and who has been heard in it. See [Private groups](#private-groups). (Added December 2026.)
- “How MeshCore works”, a primer on MeshCore’s words, opened from *Settings*. Use its words on screen, and change it when a screen or feature it describes changes. (Added December 2026.) It also says what LoRa is, and compares MeshCore with Meshtastic in a closed part “for geeks” (the owner’s wish, 1 January 2027). Keep that fair, keep the date in it, and check both projects’ pages before changing it. Its links outside are the only ones in the help, and only followed when pressed. At its top is “When the pigeons fly”, a slideshow for people who are new to all this (`/slides`; `slides.html`, `slides.css`, `slides.js`; the owner’s wish, 31 December 2026). It explains a route with carrier pigeons, with the words to say below each slide, or only the slides in full screen. It works offline and without the access code, because it holds nothing of the household. Its drawings are not screenshots, but keep its words true too. It is also the first page of setting up, once on each device and never in the way (`welcome` in `setup.js`); Meshy then goes on where one left it (`watchSlides`). It leads to a second one, “Meshy completes the circle” (`/meshy`, `meshy.html`; the owner’s wish and title, 31 December 2026), which explains what Meshy adds: an easy start, circles, *Got it*, alarms, bulletins, helping each other, and practice. Checklists, an emergency kit to look after, and a board of what each home has and needs are **ideas for later**, on one slide that says so. Move one to the others only when it is built. Both always say “two-way radio” (a test checks it).
- An “Announce my radio” button, so other people’s radios can discover this one.
- Message history kept on the PC, and automatic recovery when the radio or phone drops off.

### Out of scope

- Native apps, app stores, cloud services and user accounts.
- Bots, sensor administration, and saved packet logs. (Repeater administration was added on 30 December 2026 and that of rooms a day later, at the owner’s request.) The page does show this radio’s own statistics, the signal and hops of recent transmissions, and an offline street map of radios that share their position.
- Writing the firmware itself. MeshCore’s own page does that, since a browser may use USB there and it always has the latest version. Meshy leads to it, step by step. (Name, region and the rest are set in Meshy; the owner’s wish, 31 December 2026: one app from an empty table to the first message.)
- Push notifications. See the limits below.

### Who it is for

Emergency preparedness. Most people will open it rarely, and only when other communications are down. Each household has its own radio and usually one operator, but anyone at home may have to connect it and use it. So the simplest path comes first: am I connected, who can I reach, tell them. `start.bat` starts it with a double-click, and `/card` prints one sheet of instructions with the household’s own details. Keep that sheet right when a screen or word it mentions changes. (Added 30 December 2026.)

**The emergency page** (since split: Basic opens with it, and Advanced has its form under *People*) (`emergency.py`, `home.js`). It shows whether the radio is ready, two buttons that send a signed check-in to one chosen group or person, the latest from each person with calls for help first, and practice. A check-in is an ordinary message that starts with `OK - `, `NEED HELP - ` or `TEST - `, then the writer’s name, so other MeshCore apps can read and write it. A practice succeeds when the person’s radio confirms it, or when someone writes back in the group within a day of it really being sent. Another practice, a call for help, or a message with this radio’s own name is not an answer. A real check-in is only answered by an ordinary message, because someone else’s check-in may be their own call for help. The owner chooses after how long to be reminded (one month at first). Reminders step aside for two days after a real check-in. Nothing is ever sent without someone pressing Send, except the weather from a sensor, once someone has turned that on. (Added 30 December 2026.)

**Each thing has one home** (the owner’s wish, 31 December 2026: “super streamlined” for *Basic*, “cleanly and logically” for *Advanced*; rooms were in three places and *Share Meshy* in four). Keep to this when adding something:

- **Every page has a way back.** A page that opens from another keeps it below (`stackSheet`), and the arrow and the phone’s back gesture lead there; the cross closes them all. After a form, one is back where it began, and not in the form. A guide that begins on such a page leads back to it (`from`).
- **Cards of one’s equipment** all have one shape: the round photo, the name and how it is, and one button. A radio’s colour is changed by pressing its coloured edge. What is about the active radio, such as *Announce my radio*, is with its figures.
- **No boxes on top of the page** (the owner’s wish, 31 December 2026). `openSheet` shows a page in the place of a chat, with the lists still beside it, and the phone’s back gesture closes it. Only the alarm is a box, because it has to interrupt.
- *Set up and share* (`plan` in `guide.js`): what is done once. The nest with its eggs (`NEST`, `MORE_EGGS`; see below), then bringing others in: neighbours, repeaters, rooms. What is done shows by itself (`isDone`); only phones and paper are marked by a press, and kept on the PC for all devices (`/api/plan`). The first four parts are walked through in one go.
- *Settings*: only how Meshy behaves. Nothing that is done once, and no way to a list.
- *Set up* on a radio: all about that radio, also its backup.
- *My equipment*: radios. One’s own, how the active one is doing (five figures and the charts; the five for experts below the charts), and one list of all repeaters, rooms and sensors with one button to add any of them.
- *Chats* adds groups and channels, *People* adds people.
- *Basic*’s first screen (the owner’s design, 31 December 2026): what is urgent; two cards, *Me* and *My circle* (`drawTopCards`); bulletins; people; groups; channels, all as plain rows. A person is one circle, and a group three small ones with people of it (`groupFace`; the owner’s wish), also on the ring. It is the same list on a phone and beside the page of a wide screen, with *Settings* and *Help* always at its foot (the owner’s wish; before, there was one button for everything else). *Settings* has what is set up or changed, and *Help* explains and fixes. Each heading has a small tool that leads to a short page (`manage.js`; the owner’s wish: “a very, very simple way”, no wizard): how to add one, and the list, where each can be removed by holding. On a computer the tool shows under the mouse, on a phone always.
- **Pigeons** (`pigeons.js`, the owner’s idea). At the basic level each person is a pigeon’s head, made up from a hash of their key: plumage, crest, marks and eyes (hats with letters were tried, and cluttered them). The first twelve each have a colour of their own, and after that no two have the same feathers and crest. Under a mouse it nods, unless the device asks for less movement (the owner’s wish, 1 January 2027; before, a pane of glass showed the initial). Pressing the large one under *Me*, or on the page of a person, brings another one, and up to eight that were tried wait beside it while the page is open, the first one always (`pigeonCard`; the owner’s wish, 1 January 2027: an icon, and no words). Kept in the browser, never sent; *Settings* has *Pigeons* or *Initials*. The advanced level has none. *Settings* and *Help* is one short menu, whose entries do not repeat each other.
- **In the lists a group is a row like a person or a channel. Only one’s own circle is drawn on the first page** (the owner’s decision, 31 December 2026; before, every group was a small circle there, which showed too much too early). An open group shows its circle and who got the last message (`drawChatCircle`): beside the messages where there is room. On a phone it is folded to its one line, and opens when pressed (the owner’s feedback, 1 January 2027); each device remembers. It only shows who got the last message, and nothing in it can be pressed: the message box and the button with the number of people are right there.
- **My circle** (the owner’s words, 31 December 2026: “set it and forget it … create a circle and practise with that circle occasionally. That’s all that’s needed to be ready”). **It holds any mix of private groups and people** (`circle.py`, at most ten; the owner’s idea, 31 December 2026: “each person or group is a node in the circle”). Each home makes its own, and nothing is synchronized: an alarm that reaches a home shows by itself that this home is in the sender’s circle. The setting is still called `emergency_target`, now with several ids. No open channel can be in it, because strangers could set off the alarm. The form always writes to all of it, groups first (`/api/emergency/messages`). Each group and person is a point on the ring. The points can’t be pressed: *Who gets it*, a panel below that opens and closes, lists everybody in one line each (`recipients`; the owner’s wish, 1 January 2027). **The ring says honestly who answered** (the owner’s feedback, 1 January 2027): grey is no sign, dotted green is somebody, solid green is everyone that Meshy knows of there. A person is dotted while only their radio confirmed (*Arrived*), and solid after “Got it”. The middle counts people, each once (`answeredOf`): “5 of 13 have answered”. No legend below the ring (the owner’s wish, 1 January 2027: less text): each part says itself how far it is, “3 of 8 got it” or “Arrived”, and *How circles work* explains the lines. Never say “reached them all”, and no orange, which is a warning elsewhere. A practice counts for each part by itself, and all parts must have answered. A circle of one group shows its people. The words that explain it are behind the question mark at the top right (`showCircleHelp`) and in `circleChoice` (the owner’s wish: membership must not be a mystery). Anybody else is written to in their chat. Its page (`#circle`, `showCircle`; on a wide screen the main area) has on top the practice, a flock that waits on a wire, flies, or is home, and *Your nest*, seen from above (`flock.js`; see below); then the ring, with the form beside it if there is room. On a narrow page the form is folded away: the middle of the ring or *Write a message* puts it in the place of the ring (`startWriting`). There is no button of its own for a call for help: the label is enough (the owner’s decision, 31 December 2026). Neither card is there beside a call for help. It is also in the list, first among the groups; the group and each person who belongs to it have a small ring on their picture, which leads to the circle (`circleMark`, `inMyCircle`). **Ready** (`isReady`) means: the radio is connected, there is a circle, and a practice with *this* circle worked and is not due again. The rest of the plan is extra, and is called that. **Who counts on us** (`Groups._counting`): somebody practised or sounded an alarm in a chat, or their “Got it” ended in `(you are in my circle)`, which is only added in a chat of one’s own circle. It is a hint with a date. Never say or send that somebody is *not* in a circle. If they are not in ours, Meshy says that their alarm stays silent here and offers to add them (`asks`), once; it never adds anybody by itself.
- **Both levels have one layout** (the owner’s decision, 31 December 2026; before, *Advanced* had tabs for chats, people and bulletins, which mixed an order with a kind). In *Basic*, the cards *Me* and *My circle* are on top, and below them the list, by kind. In *Advanced*, everything is a row of the side panel (below). At the foot, *Settings* and *Help*. Both open on *My circle*. Groups are rows with a **light for each person**, lit once they got the latest message (`lights`); the circle itself is a table (`circleTable`).
- **The advanced level is powerful and calm** (the owner’s principle, 1 January 2027: “decluttered, very focused user experience”): as calm as *Basic*, with more behind each thing. The details open when one presses what they belong to. *My equipment* is the exception: one goes there for figures. At the top left it says “Radio connected”, because “Ready” is about the household. *New* has one’s own people: private chats, groups, and wherever this radio is mentioned (`mentioned` in `describe`). An open channel keeps its count in its own part.
- The page of the circle at the advanced level (`overview.js`) opens with **the one next thing to do** and its button, and with a few quiet words once there is none (`nextStep`). A check-in that failed comes first. What is optional is only in the nest. Then the form beside the table, and the latest from each person.
- **Labels and pins come from one core list** (`signs.py`, `signs.js`; the owner’s idea, 31 December 2026). Each entry has a word, a colour and a picture. A message is `(Dave) [OK] Home by six`: the name is where it is without a label, and nothing else is added. OK, HELP, HEADS UP and TEST have consequences (`KINDS` in `emergency.py`); the others only say what a message is about. A home chooses what its own forms offer (`/api/signs`, for all its devices): the *Emergency* set, the *Protest* set, or its own, on one page with both lists as they look (`showSigns`, at the advanced level). **An alarm is rare and serious, and only for one’s circle** (the owner’s decision, 31 December 2026). It is a switch for one message or bulletin to the circle, whatever its label or kind, and is never kept for the next. An exclamation mark carries it: `[HELP!]`, `[WARNING!]`, `[!]`; for a bulletin it is still `ALERT`. *I need help* turns the switch on in sight, because somebody in trouble may forget it. The receiving home decides by its own circle (`in_my_circle` in `groups.py`): whoever is in it, in person or by a group, through a private group or in private. The same words from the same radio within 15 minutes, by two ways, are one alarm. Without a circle, its private groups and contacts; never strangers. **It looks like a sound, and not like a danger** (the owner’s feedback, 1 January 2027: people can turn it off, so nothing about it should be severe or red). Whoever is about to play one sees the same small orange line everywhere, also when it is typed by hand, with *Hear it* to play it here for a few seconds (the owner’s wish, 1 January 2027), and a loudspeaker on the button, whose colour stays (`warnOfAlarm`, `soundMark`). In a message it is only that sign, first, then the label, then the words. **OK and HELP cannot be switched off**, and every Meshy shows all of them, whoever sends them. The words before (`NEED HELP - Dave: …`) are still read, but a Meshy from before does not read the new ones, and sounds no alarm for them. That Meshy does not reach 911 is said with *Heads up*, *Warning* and *I need help* only.
- **Circles** (`circle.js`, `Groups.circles`; the owner’s idea). Everybody in a group is a point on a ring, in a fixed order, oneself at the bottom. The middle writes to all. After our latest message of the last three days, each part lights up when its person says “Got it”, and the ring closes when everybody has (dotted and solid: see *My circle*). MeshCore has no member list, so “everybody” are those who were heard there or whom the owner marked; who was only invited is faint, and nobody waits for them. Never count an ordinary answer as “Got it”. The words in the middle say the same as the colours: a mention first, then what is new, then how many got it.

**From no radio to a working one** (`setup.js`, the first part of the guide; the owner’s wish, 31 December 2026). It asks what someone has: a radio with MeshCore, a new one, none, or a broken one. For a new one it says what is needed, checks that MeshCore’s page answers (`/api/radio/online`, only when somebody gets there), watches the USB sockets of the PC (`/api/radio/ports`), because a cable without data is the usual trouble, and names what to press on that page. **Those words are the flasher’s own** (“Companion Bluetooth”, “Companion USB”, “Erase device”, “Enter DFU mode”, “Flash!”, “Flashing complete!”, checked on 31 December 2026): look again when it changes. New firmware is set for Europe, so a new radio must be given a region before going on (`names`).

**Photos** (`photos.py`, `photo.js`; the owner’s wish, 31 December 2026). One for each of one’s radios and for each repeater that one logged in to, in `data/…-photos`, named by the public key: so it stays with the radio under another name, on another PC and after a restore. It is shown round (the owner’s wish), and the person moves and zooms it into the circle first (`fitPhoto` in `avatar.js`). That draws it again, and small; the PC takes out all notes once more (`clean`), because a photo can also come out of a backup. **Never send one over the mesh.** Removing a radio removes its photo; no longer managing a repeater does not. When a new radio takes the place of an old one, its own photo goes along, because it shows the box and not who it is. Backups have those of the radio and of its repeaters, under `meshy`; restoring never replaces one that is there. The sheet prints the active radio’s, and *Our repeaters* only has those the owner is an admin of. **It must stay one sheet of paper**, both sides: it does with up to four repeaters on Letter and six on A4 (check with a PDF).

**Before anything is set up**, somebody can *see* it (the story, `/story`), *try* it, and then set it up (the owner’s wish, 31 December 2026). *Welcome to Meshy* offers all three, and the story ends with the other two. Trying it is the simulation with a bar at the top (`tour.js`): tell your circle that you are all right, watch it light up, and press *Got it* for somebody. Each step goes on by itself once it is done. The bar is only on the device that started it. The last one leads to setting up, or back to one’s own radio.

**Try it with pretend people**, at first *Just look around* (the owner’s wish, 31 December 2026; `look_around` in `radios.py`) puts a simulated radio, number 0, in the place of the active one. At first it was only for a home without a radio. The owner then wanted a well-filled one to try things with (`fake_town.py`: five groups, eighteen people who answer and confirm, open channels). Rules: everyone at home sees it and a real radio is not connected meanwhile, so a page says that first (`pretend` in `setup.js`) and it ends by itself after an hour (`LOOK_SECONDS`); not saved unless it was added as a radio (below), and a restart ends it; no alarm on the PC; nothing about radios, backups or the plan can be done in it. **Nobody may take it for the real thing**: a striped bar on top of every page, which is used for nothing else, the word in the status panel, and beside every Send. The radio part of setting up cannot be skipped any more: without a radio, *Basic* shows only how to get one, or this.

**Going back** is one thing everywhere: the arrow at the top left, and the phone’s gesture, lead one step back in the guide, and from a page on top of it back into it (`goneBack`, `openSheet`). Explanations asked for in the guide are steps of it, never boxes.

**The circle** (“your circle”; the owner’s choice over “core”, 31 December 2026: keep it friendly and easy) is the groups and people that hear the check-ins, and whose alarms sound here (`circle.py`). Say what it is for before asking who it is (`circleWords`). A *check-in* says OK or asks for help; a *practice* is a check-in only to try it. Use these three words and no others.

**Me** (`me.js`, `placemap.js`; the owner’s feedback, 31 December 2026 and 1 January 2027): one’s name beside the pigeon, the neighbourhood and the city, without a heading or explanations. These are kept in Meshy and saved by themselves when one leaves the field; a green “Saved” with a tick then comes in the title bar. All other short messages (`toast`) come right below it, always in the same place (the owner’s wish, 1 January 2027). They have a voice for each level (the owner’s wish): in *Basic* a calm card with a sign, which is a tick, the pigeon or an orange mark; in *Advanced* a readout with the time, a pulse that runs through it once, and a line that shows how long it stays. What failed (`toastFailed`) is orange and stays twice as long. A screen reader only gets the words, and with reduced motion nothing moves. Only *On the radio* (its name, its place on a small map that one drags below a pin, and *Share location when announcing*; `placePart`, the same on the radio’s own page) has a button, *Save to the radio*, because every app and everybody at home sees it. The coordinates are a small label that one can press to type them. The warning about sharing only shows, in orange, when somebody turns it on. Key and region are behind *More*. Times are kept in UTC and shown in the time zone of the device; a browser that says it is in UTC gets the PC’s (`setZone`).

**Your area and maps** (`area.js`, `world.js`, `maps.py`; the owner’s wish, 1 January 2027). Three things, each of which works without the next: (1) an outline of the whole world with its towns, which comes with Meshy; (2) the area, which is a town near the home. It is kept in Meshy and is **not** the place of the radio, which others can see; (3) a map with streets, downloaded once. Nothing in an emergency waits for any of it, and the town can be left out when setting up. A map with streets is offered right after the names (`maps` in `setup.js`), because there is usually internet while setting up, and then the place of the radio on it (`place`). The owner’s wish, 1 January 2027, after the first setup on a Raspberry Pi. Both can be skipped, and *Carry on* never leads back to them. *Find where I am* only shows where the browser allows it: on the computer that runs Meshy, and not on a phone or for a Raspberry Pi, because Meshy’s page is not a secure one there.

The maps with streets are **ready made and on our own GitHub release `maps`**, one for each area (`tools/map_packs.py`). Protomaps allows copies and asks apps not to use its server, so Meshy never does. **The list begins small and grows when somebody asks** (the owner’s idea, 1 January 2027): a button opens a filled-in issue, GitHub makes the map, and the next one who lives there finds it. Meshy can’t start that by itself, because it would need a key, and a key in a public app is no secret. Anybody can write an issue, so only two numbers of it are used, never its words, and there are at most 300 areas. Requests and the renewal four times a year only run once `maps.yml` is on `main`. The whole list comes to Meshy and the page chooses from it, so nobody is told where a home is, except by such a request, which says so. That release is always a prerelease: the updater asks for the *latest* one.

**Agreed with the owner, and not built yet** (1 January 2027; the details are in [feedback.md](feedback.md)). The help, the README and the slideshows only describe what is there, because anybody can download a preview. Move each of these into the text when it is built, and change the help with it.

- An invitation to Meshy that also says who sent it, and adds them on both sides after a question.
- A pigeon that coos when a message arrives. It is off until somebody turns it on.
- A ready-made card for a Raspberry Pi.

**Just enough up front, and the complexity later** (the owner’s principle, 1 January 2027). One thing on each page, with one sentence on why. What setting up can finish without waits until later. Anything longer is behind *Tell me more* on the same page. There is no bar with the steps.

**The nest** (`NEST` and `MORE_EGGS` in `guide.js`; the owner’s idea and words) is the one list for getting ready. Three eggs are necessary: somebody to reach (a person or a group), the circle, and a practice that worked. With them it is complete. Until 1 January 2027 there were two; the owner then set up a new radio, and could not choose a circle because there was nobody yet. Each needs the one before, so an egg that is not there yet leads to the first one that is missing, and one large button names that step. Only then it shows room for the others: backup, phones and printed sheet, with “Put more eggs in your nest”. Each of those has a box that one ticks and unticks by hand, without going through it (`markEgg`; the owner’s wish, 1 January 2027). The three that count show by themselves, because they say whether a message really got through. Never “2 of 7”, and never “bonus eggs”. The radio has no egg, because nothing works without it.

**The circle when setting up** (`checkins` in `guide.js`) asks “Who would you check on first?” and shows people to tick. Whoever is ticked is in the circle **at once** (the owner’s decision, 1 January 2027), because a group only works after the others accepted it. With two or more, a group is offered afterwards. Once at least two of them were heard in a group, or one in a group of the circle, a card offers to use the group instead (`groupCards`). Meshy never changes it by itself.

**A simulated radio can stay in the list** (`add_simulated`, `showSimulated`; the owner’s wish, 2 January 2027), beside a real one or without any. It is still number 0 and there is only one, with a database of its own (`…-radio0.db`), which also keeps its name, people and channels, as a real one does in itself (`TownRadio._remember`). One is active at a time, so all the rules above hold: the page says what that means before it is activated, the real one comes back after an hour and after a restart, and never does the simulated one take the place of a real one that was removed. Without a real one, it goes on after a restart. It has no colour, no photo and no backup.

**The region of the radio** is suggested from the town (`REGIONS_OF` in `area.js`), and never set without somebody seeing which: the button names it. Where people use several, or Meshy knows none, nothing is chosen. **A region that looks wrong is said out loud** (`doubt` in `regions.py`, `regionDoubt` in `radio.js`; the owner’s second radio heard nobody, 2 January 2027, and only “Its own: … MHz” told why). When setting up, a radio whose numbers are in no list needs a choice, and one may keep them. Later it is a line on the first page, a mark on the radio’s card, and in *Check everything*, until somebody changes it or says *It is right as it is* (`region_kept`, for those numbers only). **Only where it is certain**, because a wrong warning is worse than none: a European frequency where 915 MHz is used or the other way round, or numbers in no list while the radio has heard nobody. Another region of the same kind, 433 MHz, no town, or a country Meshy knows nothing of give no warning. The country is that of the town nearest to `area`.

**Who is on the air** (`names` in `setup.js`; the owner’s wish, 31 December 2026). The network knows radios, not people. So one page asks for both names, the radio’s and that of the person who uses it, with what others read as a live example, and for the town. The neighbourhood is asked for with a first hello or under *Me*, and the photo of the radio with the printed sheet. The person’s name is optional (the owner’s wish, 31 December 2026). With one, `signed` in `me.js` adds it to every written message in parentheses, so that it stands beside the name that the radio puts in front: `Oak Street: (Dave) Home by six` (the owner’s choice; before, it was signed at the end). Meshy shows `Oak Street (Dave)` above the message (`writerOf`). In a reply it comes after the `@[Name]`, which MeshCore apps expect at the start. *Me* keeps apart what is kept in Meshy and what is written to the radio. It is left out if there is no room, if it is the radio’s own name, and for sensors. Messages with a form of their own (labels, hellos, invitations, bulletins) are not signed twice. Without a name, labels and hellos carry the radio’s. Do not ask for either again later in the walk. The practice shows the exact message before it goes.

**A radio in a file** (`backup.py`, `Radios.back_up` and `restore`). The firmware gives and takes the private key, so another radio can become the same one. The file has the shape of the MeshCore app’s own, as other projects describe it, plus `meshy`. It is made by the page and never kept on the PC; only its date and the groups’ IDs are, for *Check everything*. Restoring: (1) **the key goes first**: the radio then reads its contacts from its memory again, and it saves new ones only after some seconds, so any added before would be lost; (2) nothing on the radio is removed, so a restore that stopped can simply be done again; (3) if Meshy knows the radio of the file, that entry gets the new address and goes on with its history, and the entry that was only made for the new radio goes; otherwise the present entry goes on under the new key (`_rebind`, `_settle`). It runs on the PC, and the page only watches, because a phone may fall asleep. Two radios with one key at the same time lose messages, so the page warns.

### Limits the owner should expect

- The phone works only while it can reach the PC over Wi-Fi. The radio stays with the PC.
- The phone gets no alert while it is locked or the page is closed. Background push needs a service worker, which [needs HTTPS](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API), and this app uses plain local HTTP.
- The PC must stay awake. While it is off, the radio holds a limited queue of messages (256 on a Heltec V3, and as few as 16 on others) and drops the oldest channel messages first when the queue fills.

## Assumptions

| Topic | Assumed | If it is wrong |
| --- | --- | --- |
| PC | Windows 11, 64-bit | The Python code stays the same. The firewall and start-up steps change. |
| Radio | Any board running MeshCore *companion* firmware | Repeater or room-server firmware will not work. Flash companion firmware first. |
| Radio link | Bluetooth or USB, chosen on the page | Choose again with *Add a radio*. USB and Bluetooth are usually separate firmware builds for the same board. |
| Network | A Wi-Fi router with no internet, or a hotspot run by the PC | Only the address the phone opens changes. |
| Users | One owner, perhaps with several phones or browsers | All browsers share one identity: the radio’s. |

Prefer a small router over the PC hotspot. Users [report mixed results](https://learn.microsoft.com/en-us/answers/questions/675210/turn-on-mobile-hotspot-without-any-internet-to-sta) starting Windows Mobile Hotspot with no internet connection. Test this on the actual PC before relying on it.

## Technical design

### Stack

- Python 3.11 or later, with FastAPI and Uvicorn, running as **one process with one worker**. The radio accepts one owner.
- The [`meshcore`](https://github.com/meshcore-dev/meshcore_py) library, pinned to `2.3.25`. Pin every other dependency too.
- SQLite through the standard library, in WAL mode.
- Plain HTML, CSS and JavaScript served by the same process. No Node, no build step, no CDN. The one typeface, Gabarito, is served from the PC.
- Disable FastAPI’s `/docs` and `/redoc` pages, because they load files from a CDN.

### Files

```text
meshy/
  __main__.py      start-up, config, prints the phone URL
  config.py        reads config.toml
  db.py            schema and queries
  radio.py         Radio interface, MeshCoreRadio, connection supervisor
  fake_radio.py    FakeRadio for development and tests
  fake_town.py     the simulated radio of “Look around”, with groups full of people
  service.py       chat rules: queue, retries, dedupe, unread
  web.py           HTTP routes, WebSocket, access code
  static/          index.html and its scripts, which share one set of names (tests/test_app.py)
    theme.js, base.js    first: the look, and what all the others use (elements, times)
    nav.js               where one is, and how one gets somewhere: pages, sheets, the map beside them
    chat.js, filter.js, pinned.js, receipts.js, replies.js, telemetry.js, links.js    a chat
    people.js, adding.js, groups.js, me.js, tell.js                                   people
    world.js, area.js, placemap.js                 the map of the world, and the maps to download
    services.js, bulletin.js, map.js, signal.js, radio.js, devices.js                 what is heard
    simple.js, home.js, overview.js, circle.js, manage.js, pigeons.js, side.js, signs.js, setup.js, guide.js, settings.js, alarm.js, qr.js                        pages
    app.js               last: the state, the live connection, the lists, and the start
tests/
config.example.toml
requirements.txt
README.md
```

**News goes to the page whole** (2 January 2027). What is sent over the WebSocket has all that the page needs to show it, so it never asks for the whole state again because of it. News about people comes in bursts on a busy mesh, so the service waits a moment and says it once (`people_changed`). A list must not ask the database once for each person (a test counts that).

**The pages are tested by clicking through them** (`tests/test_pages.py`): the program runs with the simulated radio, in Edge or Chrome. **One file knows where one is** (`nav.js`, 2 January 2027): `where` is the page, from the address, and the styles show it by one attribute (`data-at`), so never two at once. On top of it are sheets, and beside it the map. `openPage`, `openSheet`, `showGuide` and `openChat` go somewhere; `leavePage` is for a button that leads back, `goHome` and `closeSheet` for code that opens something else next. No other file touches the browser’s history (a test sees to it). Every entry there knows how deep it is, so that leaving really goes back: before, each of five pages did it in its own way, and after its button the phone’s back gesture opened it again. Next in tidying up, each on its own and with these tests green: the styles, one area at a time, because rules in three files override each other; and the large files only when something in them changes anyway. No framework and no build step.

Only `radio.py` may import `meshcore`. `service.py` talks to the `Radio` interface, so `FakeRadio` can replace the hardware.

### Configuration

```toml
[radio]
transport = "ble"          # "ble", "serial" or "fake"
ble_address = ""           # empty = first device whose name starts with "MeshCore"
serial_port = "COM3"
serial_baud = 115200

[web]
host = "0.0.0.0"
port = 8000
access_code = ""           # empty = generate six digits on first run and save them

[data]
path = "data/meshy.db"
```

## Radio facts to build on

These were checked on 29 December 2026 against `meshcore` 2.3.25 from PyPI and the current [MeshCore firmware source](https://github.com/meshcore-dev/MeshCore). Since then, connecting, reading, contacts, channels and statistics have been used on the owner’s Heltec V3 with firmware 1.14. Delivery to a second radio, rooms, sensors and pairing by Meshy have not. The library’s GitHub branch already differs from 2.3.25, so read the installed package, not GitHub.

### Library calls

| Need | Call | Result |
| --- | --- | --- |
| Connect by Bluetooth | `MeshCore.create_ble(address=...)` | Instance, `None`, or an exception |
| Connect by USB | `MeshCore.create_serial(port, baudrate)` | Instance, `None`, or an exception |
| Own name and key | `mc.self_info` | `name`, `public_key`, `manual_add_contacts` |
| Channel slot count | `commands.send_device_query()` | `DEVICE_INFO` with `max_channels`, `model`, `ver` |
| Set the clock | `commands.set_time(unix_seconds)` | `OK` or `ERROR` |
| People | `commands.get_contacts(lastmod=0)` | Dict keyed by public key: `adv_name`, `type`, `last_advert` |
| Read a channel | `commands.get_channel(i)` | `channel_name`, `channel_secret` (16 bytes) |
| Write a channel | `commands.set_channel(i, name, secret)` | `OK` or `ERROR` |
| Next message | `commands.get_msg()` | One message event, `NO_MORE_MSGS` or `ERROR` |
| Send a direct message | `commands.send_msg(key, text, timestamp, attempt)` | `MSG_SENT` with `expected_ack` (bytes), `suggested_timeout` (ms), `type` (1 = flood) |
| Send to a channel | `commands.send_chan_msg(i, text, timestamp)` | `OK` or `ERROR`; there is no delivery receipt |
| Forget a route | `commands.reset_path(key)` | `OK` or `ERROR`; needs the full 32-byte key |
| Announce | `commands.send_advert(flood=True)` | `OK` or `ERROR` |
| Battery | `commands.get_bat()` | `BATTERY` |

Push events to subscribe to: `MESSAGES_WAITING`, `ACK`, `ADVERTISEMENT`, `NEW_CONTACT`, `PATH_UPDATE` and `DISCONNECTED`.

### Traps

1. **Send one command at a time.** Replies carry no request ID, so overlapping commands can receive each other’s answers. Every library command must go through one `asyncio.Lock`. Release it as soon as the command replies; never hold it while waiting for an ACK.
2. **Do not use `start_auto_message_fetching()`.** In 2.3.25 it stops on the first error and does not resume after a reconnect. Write the message pump described below.
3. **Do not use `send_msg_with_retry()`.** It runs its commands outside our lock. Write the retry loop described below.
4. **Reading a message deletes it from the radio.** Commit each message to SQLite before asking for the next one.
5. **Retries arrive as duplicates.** The firmware passes up each attempt with the same sender timestamp and text. The server must remove duplicates.
6. **Text limits are in UTF-8 bytes.** A direct message holds 160 bytes. A channel message holds 160 bytes *including* the `"<node name>: "` prefix the firmware adds, and longer text is cut without an error. This library version does not check either limit, so the server must.
7. **Channel senders are only text.** Received channel text looks like `Alice: hello`. Split on the first `": "`. The name is not verified, so never link it to a contact. The one exception is a match the owner makes by hand in [Private groups](#private-groups). **Only on screen** does the owner’s own name stand in for a radio’s name that exactly one contact has (`who` in `replies.js`, the owner’s choice, 30 December 2026), and at the head of a message the radio’s name stays beside it, because it is all that is known. Nothing else follows from it: no key, no place on the map, no *last heard*.
8. **Direct messages identify the sender by a 6-byte key prefix** (`pubkey_prefix`, 12 hex characters). Match it to a contact’s `public_key`.
9. **The clock only moves forward.** `set_time` returns `ERROR` if the radio is already ahead of the PC. Log it and carry on.
10. **On Windows, the radio must be paired before connecting.** The firmware requires PIN-authenticated pairing, but the Bluetooth library’s Windows pairing only confirms and cannot supply a PIN. So `radio_setup.py` asks Windows itself, and the Windows settings are the fallback. Leave out the `pin` argument. The FAQ gives `123456` as the default PIN; a radio with a screen may show its own. Windows can keep a pairing that the radio forgot, after a reset or with new firmware, and then connecting always fails: so typing the number first removes an old pairing. The search also takes a radio by the Bluetooth service it offers, because Windows can miss its name.
11. **Plan for one Bluetooth client.** Tell the owner to disconnect the official phone app before starting the server.

### Similar projects

Two MIT-licensed projects are useful for comparison: [RemoteTerm](https://github.com/jkingsman/Remote-Terminal-for-MeshCore) (FastAPI and React, for power users) and [mc-webui](https://github.com/MarekWo/mc-webui) (Flask, mobile-first, aimed at Linux with Docker). Consult them for radio behavior. Keep this app far smaller, and keep the licence notice with any code you copy.

## Server behavior

### Connecting

One supervisor task owns the connection. Create the library object with `auto_reconnect=False`, because the supervisor handles every reconnect. The web server must start and show history even when no radio is present.

After each successful connection, in this order:

1. Subscribe to push events.
2. Query the device, then set its clock from the PC.
3. Load all contacts.
4. Read every channel slot from 0 to `max_channels - 1`.
5. Run the message pump until the radio is empty.
6. Report `connected` and start sending queued messages.

On a disconnect or a failed step, close the library object, report `disconnected`, and try again after 1, 2, 4, 8, 16 and then every 30 seconds. While connected, call `get_bat()` every 60 seconds. Two failures in a row count as a disconnect.

### Receiving

- Run the pump after connecting, on every `MESSAGES_WAITING`, and every 30 seconds as a safety net. Only one pump may run at a time.
- The pump calls `get_msg()` until it returns `NO_MORE_MSGS`. After an `ERROR`, wait 0.5 seconds and try again, up to five times.
- Use the event that `get_msg()` returns. Do not also subscribe to message events, or each message will be handled twice.
- Save plain text messages (`txt_type` 0). Log the type of anything else and skip it.
- A message is a duplicate if the conversation, sender, sender timestamp and text all match a saved one.
- Sort by the time the PC received the message. Other radios’ clocks can be wrong.
- Save a message from an unknown key prefix under a placeholder named after the prefix. Merge it when the contact appears.
- On `ADVERTISEMENT`, `NEW_CONTACT` or `PATH_UPDATE`, refresh contacts at most once every 10 seconds.

### Sending

Save the message first, answer the phone, then send in the background. Send in order within a conversation. A slow direct message must not hold up other conversations.

| Status | Meaning | Shown as |
| --- | --- | --- |
| `queued` | Saved, waiting for the radio | Waiting |
| `sending` | Handed to the radio, no answer yet | Sending |
| `sent` | The radio accepted it | Sent |
| `delivered` | The recipient’s radio confirmed it (direct messages only) | Delivered |
| `failed` | The radio refused it, or no confirmation came | Not confirmed · Retry |

**Channel messages** end at `sent`. The app must never show them as delivered.

**Direct messages** use up to three attempts:

1. Fix one Unix timestamp for the message and reuse it for every attempt. No two outgoing messages in a conversation may share a timestamp.
2. Send with `attempt=0` and set the status to `sent`. Wait `suggested_timeout / 1000 × 1.2` seconds for an `ACK` whose `code` equals `expected_ack.hex()`.
3. With no ACK, send `attempt=1`.
4. With still no ACK, call `reset_path` and send `attempt=2`, which floods the mesh. If the earlier attempts already flooded (`type` is 1), stop after two.
5. An ACK for *any* attempt means `delivered`. Otherwise the status is `failed`.

An ACK can arrive before `send_msg` returns. Keep one ACK subscription open for the whole connection and remember unmatched codes for 60 seconds. If an ACK arrives after a message was marked `failed`, change it to `delivered`.

Other rules:

- Retry by hand uses a new timestamp. The recipient may then see the message twice.
- A `queued` message can be cancelled.
- On start-up, change any message left in `sending` to `failed`, and any unconfirmed direct message left in `sent` to `failed`. Do not resend them automatically.

### Channels

- Identify a channel by a hash of its secret, not its slot number, because slots get reused.
- A slot with an empty name is free. If none is free, say so and change nothing.
- For a hashtag channel, the secret is the first 16 bytes of `sha256("#name")`. The interface must say that anyone who knows the name can read it.
- For a private channel, generate 16 random bytes with `secrets.token_bytes(16)`, or accept a 32-character hex key. Refuse private names that start with “#”, because the library would replace the key with one derived from the name. Limit names to 31 UTF-8 bytes.
- Leaving a channel writes an empty name and 16 zero bytes to its slot. Keep the history, marked read-only, under *Left*. One without messages is not listed. Its history can be deleted, which cannot be undone.
- Never put channel keys in logs or in general API responses.

## Private groups

Added 30 December 2026, at the owner’s request: easier invites, and a view of who is in a group. A group is a private channel. On screen, call it a “group”; the code can keep “channel”. Hashtag and public channels have no invites or people list.

### What the radio network can tell us

Checked in the MeshCore firmware source and documents, not on real radios.

- **There is no member list.** A group is only a name and a 16-byte key. Anyone with the key can read and write, and nothing reports who holds it. Someone who only reads leaves no trace.
- **Names in a group prove nothing.** The firmware’s own document says any key holder can choose any sender name.
- **Direct messages are different.** They are tied to a contact’s key, so *Delivered* on an invite means that contact’s radio received it. It does not mean that they joined.
- **Nobody can be removed.** The closest thing is a new group with a new key, given to everyone except that person.
- **Anyone invited can pass the invite on**, and we would not know.

So Meshy must never show “members”, a member count, “joined” or “online”. It shows what the owner did, what was heard, and which of the two each fact is.

### Inviting

Replace the page behind *Invite someone*. The owner first picks who it is for, then how to send it.

**Send in a direct message**, for a contact:

1. The message is the link alone: `meshcore://channel/add?name=<name>&secret=<32 hex characters>`, with the name URL-encoded. This is the format in [MeshCore’s QR document](https://github.com/meshcore-dev/MeshCore/blob/main/docs/qr_codes.md), which `cards.py` already reads.
2. It uses the normal direct-message queue, retries and statuses.
3. The link has 68 fixed bytes, which leaves 92 for the encoded name. Only a full 31-byte name in which every byte needs encoding goes over, at 161. Then offer only the QR code and say why.
4. Do not store the key. Save the message with the text `Invitation to <name>` and the group’s ID in a new `invite_to` column. Read the key from the radio when sending and build the link then. A retry does the same. If the owner has left the group by then, fail with a clear message.

**Show the QR code**, for someone nearby. Keep the current code, link and key. If the owner picked a contact, record that the code was shown to them. Also offer *Someone not in my contacts*, which records nothing.

Before either one, say: “Anyone with this invite can read and write in the group, and can pass it on.”

**Receiving.** (Built: the server gives such a message an `invite`, with the group’s ID and name, so the page can say *Open* when the owner is already in it. It takes a private group’s key out of the text and keeps it in `invite_keys` until the owner joins.) When a direct message contains a channel link, show a card with the group’s name and a *Join* button instead of the raw link. Never join by itself. `POST /api/messages/{id}/join` joins. If the link has a `region_scope`, join, but say that Meshy does not use regions and some repeaters may not pass its messages on.

### People in this group

Open it with the button above the chat, which counts the people, at both levels; also from the group’s menu and its title. It is one short list, the latest to write first: you, whoever you invited, and every name heard, with matched names under their contact. Pressing one opens a popup with what they wrote there first, and then all that is below (the owner’s wish, 30 December 2026). This line is always visible under the list: “MeshCore has no member list. These are the people you invited and the names your radio heard. Others may have the key.”

| Kind | Who that is | Shown for each |
| --- | --- | --- |
| **You** | The owner’s radio | Name |
| **Invited by you** | Contacts the owner invited | Your name for them and their radio’s name; how and when invited; for a direct message, its status; whether you marked them as in the group; when their radio was last heard; last known hops; whether they share a position, with a link to the map |
| **Names heard here** | Sender names in this group’s received messages | The name; number of messages; first and last heard; hops and signal of the latest; “Name not verified” |

- Tapping a contact opens the existing *About them* page. It shows the first 8 and last 4 characters of their key, so two people with the same name can be told apart.
- **Mark as in the group** is a switch the owner sets, for example after seeing them join. Show it as “You marked them as in the group”.
- **Match a name.** The owner can say that a heard name is a certain contact. Show it on both rows as “Matched by you”. When the name equals the radio name of exactly one contact, offer “Is this Ann?”, but never match by itself.
- A match is only a label in this view. It must not change *last heard*, contacts, or who a message is stored as coming from.
- If a heard name equals the owner’s own radio name, show “Someone else is using your name”.
- Someone can be taken off the list, with the words “This only removes your note. They can still read the group.”
- For a group the owner joined through someone else’s invite, the list starts with only *You* and the names heard.

### Groups on the page about a person

Added 30 December 2026, at the owner’s request (`Groups.of_person`). Only for a contact, and only the owner’s own private groups: *In the group* if the owner marked or matched them, *Probably in it* if a name there equals the radio name of exactly that contact, *Invited, not seen there yet*, or nothing. The others are offered for an invitation.

The same groups are a line under the name in a private chat, at both levels (`drawChatGroups`), with *About them* for the rest.

### Me, and sharing it

Added 30 December 2026, at the owner’s request (`me.js`). *Me* is a card of its own above the people at both levels, because it opens a page and not a chat. It is lit while that page is open, and then no chat is (`markMe`; 31 December 2026). It holds one’s own name (`my name`, on the device), the radio’s and the neighbourhood. *Share who I am* sends `I'm Dave: meshcore://contact/add?…`, an ordinary message that has to fit in one: without the name if need be, and not at all if even the link is too long. A message that is just such a link is drawn as a card, with who it is, the radio and the start of the key. **It proves nothing:** anyone can send any name and key, so adding is always by hand, and a name that the owner gave stays. Someone added from a card still needs the owner as a contact, and the next step says so.

### Hello, and where one lives

Added 31 December 2026, the owner’s idea (`hello.js`).

- **`#meshy`** is recommended at the end of setup, and stays under *Bring others in*. It is not joined silently: strangers read it. The name is in small letters, because the name makes the key. Saying hello also announces the radio, so that others can add it.
- **A hello** is an ordinary message, `HELLO - Name, Neighbourhood, City: note`, drawn as a card. As with any name in a channel, it proves nothing, and nobody is added by it.
- **The neighbourhood and city** belong to the home (`PUT /api/place`, `{hood, city}`; `place` in the state). Commas, colons and brackets are taken out, because they part the words of a message. They go with hellos, and with a message when that is chosen, which then stays: there is room for about 150 characters, and it is nobody’s business in a chat. The city is dropped first if there is no room.
- **The exact place** is the radio’s position, chosen for one message at a time. A phone cannot tell Meshy where it is, because browsers only allow that over HTTPS.
- **Coordinates in a message** open as a small map with a pin inside the message at the basic level (`spotMap`; the owner’s wish, 1 January 2027), one at a time, also in a bulletin. Pressing the numbers tells the distance and direction in words, with a link to the phone’s own map app (`geo:` or `maps:`). The advanced level also has the map.

### Invitations that wait

Added 30 December 2026, at the owner’s request.

- **Sent:** someone invited counts as seen (`Groups._seen`) once they are marked, matched, or a name heard there equals the radio name of exactly that one contact. Everyone else is under *Invited, not seen here yet*, with *Invite again*, which is always by hand. Never say that they did not join: they may be reading along.
- **Received:** `open_invites` lists those from private messages, one for each group, until the owner joins or says *Not now*, which tells nobody. A newer one shows again. Never those from a channel, where anyone can post one.
- **After joining,** a hello is put in the message box and never sent by itself. It is the only way for the other side to learn of it.

### Removing someone

Offer *Start again with a new key* in the group’s menu. Explain first that people keep the messages they already have, and that everyone else needs a new invite.

1. The owner picks who to bring along from *Invited by you*. All are ticked except the person being removed.
2. Create a new group with the same name and a new random key. This needs a free channel slot. If there is none, change nothing.
3. Send the invites by direct message. A contact whose link is too long, or whose invite fails, stays listed as “Still needs an invite”.
4. Keep the old group, shown as “<name> (old key)” in Meshy only, until the owner leaves it. Work this out from `replaced_by`, because the saved title is replaced by the radio’s each time it connects. Never send the new link or key into the old group, because the removed person would read it.

### Data and API

| Table or column | Contents |
| --- | --- |
| `messages.invite_to` | ID of the group that an invite is for |
| `conversations.replaced_by` | ID of the group that took over after a new key |
| `group_people` | `conversation_id` and `public_key` (together the primary key), `name` when invited, `how` (`message` or `qr`), `invited_at`, `message_id`, `marked_at` |
| `group_names` | `conversation_id` and `sender_name` (together the primary key), `public_key` the owner matched it to |

Work out heard names from `messages`, not from a second copy. Add the two columns through the existing `ADDED` list, so databases already in use keep working. Keep a person’s row if they are removed from contacts.

| Method and path | Purpose |
| --- | --- |
| `GET /api/channels/{id}/people` | The three sections above |
| `POST /api/channels/{id}/invites` | `{public_key, how, client_id?}`: send the message, or record that the code was shown. Returns `message` and `conversation`, both empty for a code |
| `PUT /api/channels/{id}/people/{key}` | `{marked}` |
| `DELETE /api/channels/{id}/people/{key}` | Remove the owner’s note |
| `PUT /api/channels/{id}/names` | `{name, public_key}`; an empty key removes the match |
| `POST /api/channels/{id}/new-key` | `{invite: [keys], client_id}`; returns the new group. The same `client_id` twice must not make two groups. |

All of them refuse anything but a private channel. Send a `group` WebSocket event with the group’s ID when its people change; an open page then loads the list again.

### Build order for groups

Put each step on staging before the next.

1. Invites by direct message, and the *Join* card. (Built. Invites are already noted in `group_people`, ready for step 2.)
2. The people view, with marking and matching. (Built, in `groups.py` and `groups.js`.)
3. *Start again with a new key*.

### Tests for groups

Automated, using the fake radio:

- [ ] A sent invite is exactly the documented link, and sending it puts the key in no database row, log line or WebSocket event.
- [ ] Retrying an invite sends the same link. After leaving the group, it fails and sends nothing.
- [ ] A 31-byte name with one plain letter and the rest encoded makes a 159-byte link and can be sent. One with every byte encoded makes 161 and offers only the QR code.
- [ ] A received channel link joins nothing until *Join* is pressed.
- [ ] A delivered invite shows *Delivered*, and the page never says that the person joined.
- [ ] A group message using a contact’s exact name does not change that contact’s *last heard*, and is not matched by itself.
- [ ] A heard name equal to the owner’s own shows the warning.
- [ ] Starting again makes a different key, sends invites only to those ticked, and sends nothing to the old group. With no free slot, nothing changes.
- [ ] Invites and people lists are refused for public and hashtag channels.

By hand, with the second radio and the official MeshCore app:

- [ ] Scanning Meshy’s group QR code joins the group, and messages go both ways.
- [ ] An invite sent as a direct message arrives. Note whether the app lets the person tap it. If it does not, tell the owner in the invite page that they must copy the link.
- [ ] A group shared from the official app can be joined in Meshy.

### Repeaters

Added 30 December 2026 (`devices.py`, `devices.js`), for a repeater that the owner looks after. Only repeaters with a saved login are listed.

- Login, status and neighbours are the same kind of requests as for rooms and sensors. Everything else is a text command (`send_command`), which only an admin’s radio may send. The answer is a message of type 1 from the repeater.
- **The own radio** (`radio.js`, `configure` in `service.py`): name, region, place, whether announcements share it, and power. Behind *Set up* in *My equipment*, and in *Settings* at the simple level, because a new household needs the region first. Regions come from the list that the MeshCore app offers, copied into `regions.py`. Never let anyone type a frequency. The list’s “path hash size” is not set.
- **On screen it is *Play a sound*, and it promises little** (the owner’s choice, 1 January 2027: “I don’t want anyone to think that this is a warning system”). Once it is on, one line says that it is loud in their homes, and that they may not hear it. Help, setting up and the slideshows never offer it as a reason to have Meshy. At the home that receives it, say that it is loud. The code, this file and what is sent still call it an alarm.
- **The alarm** (`alerts.py`, `alarm.js`, 30 December 2026) sounds for what its sender marked as an alarm, and only from one’s own circle (see the core list above). The PC sounds it itself, for three minutes unless the home chose another time from one to five (the owner’s wish, 1 January 2027; a page that is open does the same), and pages show it above everything. “I’ve seen it” stops it for the whole home and tells nobody. Say plainly that a phone only joins in while Meshy is on its screen: waking a locked one needs a push service, so the internet. A simulated radio and the tests never use the speaker. The sound is three slow, rising calls that swell, each a little louder (`tools/make_alarm.py`): the first one, of hard beeps, was jarring.
- **My equipment** is a page with a list of its own in the side panel (`#home`; on a phone, one page; the owner’s wish, 30 December 2026: the overview and the equipment panel showed the same things twice). From the top: a card for each radio, with its photo and colour; five figures of the active radio, with three more below (frequency and power are among its settings); its live traffic and hops; and repeaters, rooms and sensors, **each in a part of its own with a plus beside the heading** (the owner’s wish, 1 January 2027; before, one list with *Add or manage one*). A card gives the name all the room there is: the side panel is narrow. A gear sets something up, and a small arrow in a circle checks on it. No explanations there. All that is about the active radio is in one frame with its name and colour, apart from the list of radios above it, and has *Check everything*. Each fact is there once: keep it so. An alert, or a bulletin of yours that did not get out, has a line above it all. Each repeater shows its battery, last signal, time on and share of time sending there, as of the last check. A room that one is logged in to is among the chats as well.
- Every command starts with two characters and `|`, which the repeater repeats, so that an answer is matched to its question. It ignores a command whose time is not later than the last, so `_next_stamp` always counts up.
- `change()` in `devices.py` is the whole list of what can be changed. Never pass on free text. Left out on purpose: frequency, password, switching off, updates and erasing. A mistake there means a trip to the repeater.
- `reboot` gets no answer. Send it once.
- Each change is asked once more, with what it means for the people around.
- [ ] By hand, with the owner’s repeater: log in, status, neighbours, announce, clock, and one harmless change.

### Services

Added 30 December 2026, at the owner’s request (`bulletins.py`, `services.js`). A service is a report in a fixed shape, sent as an ordinary message to a group, channel or room. Meshy draws it, and anyone else can still read it:

```text
WEATHER - Deep Cove: 8C, rain, wind SW 20, river rising | 6h, every 3h @49.328,-122.953
POWER - Lynn Valley: out, since noon | 12h
```

**A bulletin is a name on a pin** (`bulletin.js`; the owner’s decision, 30 December 2026: “we went overboard”). It has a page of its own: type the name, tap the place on a small map under *Where is it?* (folded, because a bulletin needs no place; the numbers are a quiet label, as on *Me*), send. The large map is only to look at: the place of a repeater is chosen on the same small map (`placeChooser` in `placemap.js`). The pin can be changed (those that the home chose, `signs.py`), and *Play a sound in their homes* is a choice that starts off, because it means urgency. The rest waits under *More options*, with values that will do: no colour, just this spot, one day, no details, no place in words. **Do not bring categories back into the form.** It writes a `NOTICE`, or an `ALERT` for an alarm. The other kinds are read and drawn as before, for older copies of Meshy and for sensors, which send `WEATHER`; changing one of them turns it into a pin.

The first word says what it is. Then come the place, the values, how long it holds, when to expect the next one, and where it is about.

- **It must read as a sentence** in the official app. Do not send anything only Meshy can read.
- **The type decides the drawing.** Do not send drawing instructions: a message holds about 150 bytes.
- **Never change what an existing shape means.** Other households may run an older Meshy. Add a new word instead. Unknown words stay ordinary messages.
- How long it holds can be unknown, which is what the form starts with: `| for now`. It counts as old news after a day without an update.
- A report leaves the map when it ends. It is *late* once the next one is half as long again overdue. The latest of each sender, place and chat counts, and earlier ones make its small chart.
- **Taking one back.** A message cannot be unsent, so the sender’s Meshy sends `POWER - Lynn Valley: no longer applies | ended`, and every Meshy that hears it drops the report. It counts only from the same sender, in the same conversation, about the same place. A private message and a room prove the sender; in a group or channel it is only a name. On the sender’s own screens the report moves under the small line “1 removed” at once. If the message is waiting or was not confirmed, it says so there, with *Try again*, and the switch says how many. Anyone can hide a report in their own home, which sends nothing.
- **The topic** became the two sets of the core list (above). While *Protest* is chosen, a card on the page says how to stay safe (`protestCare`; the owner’s wish, 1 January 2027: no question when one changes, but a clean message on the page). It offers to stop sharing the place of the radio. An alert has no layer or button of its own, and is orange unless another colour is chosen; any other pin has the colour of what it shows. Red is for a person who needs help.
- **Checking a radio** (`checks.py`, `drawCheck` in `people.js`; the owner’s wish, 1 January 2027) is MeshCore’s telemetry request to a person’s radio, which answers by itself. Only the radio’s own voltage and place are kept, as readings; the temperature is that of its chip. An answer counts as hearing from them. A radio that may not answer is silent, like one that is off, so **never let no answer look like bad news about a person**. The other way round it is one choice, *Allow my circle to check my radio*. Where one first chooses the circle, *Basic* says that they will be able to, and *Advanced* has a box, ticked already (`offerCheck`; the owner’s wish). It is never turned on without somebody seeing it: a circle from before stays as it is. The switch is in the settings. On the page of the circle, *Basic* has no box (the owner’s wish, 2 January 2027): a line says that they can, and links to the settings, or says that they can’t, with *Allow it*. *Advanced* calls it *Allow telemetry requests from my circle*. The firmware’s mode becomes “only whoever is marked” (`set_answers`), and Meshy marks everybody in the circle whom the radio knows, by the flag 2 of a contact (`mark_contact`, which reads the contact first, because writing one writes its route, too). It remembers whom it marked, and only takes those marks back. It never lets anybody ask for the place: if everyone could, that ends when one turns this on.
- **How a message arrived**, in the code and on the air *telemetry* (the owner’s idea, 30 December 2026; `telemetry.js`), is a reply about one message. On screen it is not called telemetry any more, because MeshCore uses that word for the above (the owner’s feedback, 1 January 2027), and it is only offered inside *How it arrived*. It starts from that message, at the advanced level, and never by itself. The person ticks what to share, and their position is only ticked if the radio shares it anyway. The code is the one of “Got it”, so it is shown below the message too. It holds six hours, and has a map layer of its own. It is a blip and not a bulletin to keep up (the owner’s words): it is in no list and no count, and nobody updates, answers or removes it.
- **An alert** is an `ALERT`: like a notice, in the sender’s own words, but urgent (the owner’s choice, 30 December 2026: an alert is not only a call for help). It is the only bulletin that sounds the alarm, comes first in every list, is a filled red sign, and has a map layer of its own. An update of one that somebody here saw stays silent. There is no *Same here*, which would sound it everywhere again.
- A `NOTICE` or `ALERT` has a title of up to 24 letters, one of the `SYMBOLS` if it is not a plain pin, and one of the `COLOURS` as a word of its own, which an older Meshy shows as a note. Without a place in words it says `Map pin`, or `Somewhere` if it has no position either; neither is shown on screen. The title is part of its name, so a second one with the same name gets a number.
- **One bulletin through all its changes** (the owner’s wish, 30 December 2026). A new name is sent as `formerly Road closed` in the same message, and turning the alarm on or off keeps the bulletin too, so nothing extra is sent. Only the same sender in the same conversation can change one. Copies of Meshy from before this do not know `formerly`, and show the new name as a second pin until the old one ends. Only a bulletin of an older kind that becomes a pin is still ended with a second message. The last 20 versions are kept as its history.
- Nothing proves who sent a report. Always show the sender.
- **On screen they are “Bulletins”**, and one of them is a “report”. **The simple level only reads them** (the owner’s choice, 31 December 2026; before, a setting on each device turned them on, which made a third version of the app). `bulletinsNow` in `simple.js` shows them as **one line** on the main screen, because one’s own people come first there (the owner’s feedback, 1 January 2027). It says if one of our own needs attention. It opens the list, each in words: what, how far and in which direction from the own radio (`farWords`), until when, and from whom. Alerts stand above, with the calls for help. Nothing is shown when nothing is reported. One opens in a sheet, with *I got this* and its chat. No map, no form, no *Update*: *Heads up* is how one tells others there. Somebody’s own, sent from the advanced level, can still be sent again, confirmed or removed. **Do not add a switch or a form there.** The advanced one has a tab beside Chats and People, with where each went or came from. Choosing one opens it in the place of a chat (`#bulletin-ID`), and moves the map to it if the map is open.
- **As it was sent:** *Aa* at the top of the chat shows the sentences themselves, as for every other message there.
- **In a chat, at both levels, bulletins are pinned** above the messages (`pinned.js`; the owner’s words, 30 December 2026: “that’s the real value of them, pinned in the view so they don’t scroll away”). Each is one line that opens to show how things are now, its outcome, *I got this* or *Update*, and *What changed*. More than four are shortened to three and a button. The chat keeps one line for each message, which says what it changed (`changeWords`) and opens the pinned one. One that ended or was removed is no longer pinned. Telemetry is never pinned: it stays a card in the chat. *Bulletin* beside the message box (advanced) starts one for that chat, so it does not ask who should know.
- **Never drop our own report.** One that is waiting, or was not confirmed, stays listed and says so, with *Send again*. It is left out of the sums. Say what is known and no more: a channel never confirms, so “Sent” is all Meshy can say there.
- **“I got this”** first shows, then sends `GOT IT - POWER - Lynn Valley: thanks, Alice`. (Both this and “Got it” show the exact message, who can read it and what it looks like in Meshy: the owner did not dare to press a button without knowing. Only the alarm’s own button answers at once.) The name is the one the sender’s radio uses, and is left out in a private message. It counts for the latest version of the report only. It is offered once, never for a report that repeats by itself, and not in an open channel that already has three answers: everyone shares the airtime.
- **Is it still true?** Meshy asks this about our own reports that ended, or that have no end and are six hours old. It never sends them again by itself.
- **How far it reaches** is the sender’s estimate: `within 2 km`, or `within 500 m`, as one part of the sentence. An older Meshy shows it as a note. The map draws it as a dashed, see-through circle. Never guess one that nobody gave.
- **The small line “2 removed”** unfolds a list of what a sender took back and what is hidden here, while it would still have been listed. What is hidden here can be shown again. *Clear* takes them all off the list for good (`cleared_reports`; the owner’s wish, 1 January 2027), with *Undo* for some seconds. A removal of ours that others may not know of stays. The words stay in the chat, and a new message about the same thing shows again.
- **The map is the only side panel** at the advanced level (`showPanel`), beside the page on a wide screen and over it on a small one. *My equipment* and the settings are pages in the place of a chat. It follows the open chat (`relateMap` in `map.js`): a line to the person or room, and that chat’s bulletins; everything else is faint, never gone. **It draws no route by itself** (the owner’s wish, 30 December 2026; before, it drew that of the latest message in every chat): only one that was clicked, so that *Clear* leaves none behind. For a group it uses only the owner’s own matches and marks. People are round badges with their initials, as in the lists; whoever the open chat is with, and whoever is chosen, is a large pin with the name on a tag, drawn over everything (the owner’s wish, 30 December 2026). **Never place someone by a name heard in a channel.** Repeaters, rooms and sensors get fainter the longer they are silent (`freshness`; the owner’s idea, 30 December 2026): from two days, to the faintest after two months. An announcement carries the time of its sender’s clock, and of 40 repeaters near the owner 5 were in the future, so `contacts.heard_at` notes when this PC saw a new one. Until then their own time counts, unless it is in the future: then nothing is known, and it is not faint.
- Someone without Meshy must lose nothing that was said. *How bulletins work* in the app (`about-bulletins` in `index.html`) shows what they see. Keep its examples true.
- **One thing is lit on the map at a time, and only by a click** (`selectOnMap`; the owner’s choice, 30 December 2026). Click a message’s hops, open a pinned bulletin or choose a radio, and it takes the place of what was lit. A second click, *Clear*, Escape or opening another chat lets go. A small map icon marks what has a place, and opens the map if it is closed. The map only moves if the thing is not in view. Pointing used to light things too, and several could stay lit; that moved the map unasked and left routes behind. Do not bring it back.
- **Map layers.** Each kind of radio, and each chat that has a report with a place, can be turned off. Only what is on the map is listed. Everything is on when the page opens, so that a forgotten switch hides no emergency.
- Reporting, cards and the list are at both levels. The map is at the advanced level.
- Warn before a report goes where strangers can read it: a place can give away a home.

- **Several reports about one place** are added up, such as “2 say out, 1 say on”. Each sender counts once, with their latest. Places match by name, whatever the capitals and punctuation, and the form offers names already in use. *Same here* fills in the form from someone else’s report, without their note.
- **A sensor can share the weather by itself** (`automatic.py`), only after the owner turns it on, at most once an hour. If it does not answer, wait for the next turn. A sensor’s channel 1 is the radio’s own chip, so its temperature is never reported as the weather.

Build order: (1) reports by hand (built); (2) summaries, and weather from a sensor (built); (3) a weather station that is not on the mesh, once the owner has chosen one; (4) more kinds, when people ask for them.

### Rooms and sensors

**Hold to remove** (`holdChoice` in `base.js`; the owner’s idea, 31 December 2026). Removing a room, a sensor or a contact on its page has no second page that asks. It is a round button that says “Press and hold to remove Ann”, with what that means below it (the owner’s wish, 2 January 2027; before, it looked like a row of a list). It fills with colour while it is held for 3 seconds, and then it is done. A short press says how it works. The space bar and Enter can be held too. After a room or sensor, one is back in the list of them.

Added 30 December 2026, for the advanced level only (`devices.py`, `devices.js`). Never show them at the simple level, or count them there.

- A room or sensor only talks to radios that logged in. A wrong password gets no answer, so say that it may be the password or the distance. Requests run in the background: the radio must stay free for messages while an answer is on its way.
- Never log in or ask for readings without the owner pressing a button. Each request can cross many repeaters. The last password is kept in the database, and never sent to a page.
- A room’s post names its author by 8 characters of their key, and can be up to 32 posts old. Show it with the time it was written. A post holds 150 bytes. *Posted* means that the room confirmed it.
- A sensor’s alerts are plain messages and appear in its chat, which is read-only. Readings are kept, the latest 2,000 for each, and drawn as small charts.
- **In the list of the chats, the headings lead** (the owner’s feedback, 2 January 2027: too much text, and no order to see). Each part has a heading on a band of its own, which stays in sight while one scrolls it, and its rows have no lines between them. No explanations there.
- **The side panel of *Advanced* has one row for each thing, and one is open** (`side.js`; the owner’s design, 2 January 2027; before, three cards on top each swapped the panel). In this order: *My equipment*, *Me*, *My circle*, *Bulletins*, *People*, *Groups*, *Channels*, *Rooms*, *Sensors*, and *Left* if there is any. The first time *My equipment* is open, and then the one that somebody opened last on that device (`openRow`, `savedRow`). An empty row looks and opens like the others, with “none yet” in place of its number, and then one line that leads to where one adds something (`countFold` in `people.js`). For a day it was a faint line that did not open, which looked out of place among the others (the owner’s feedback). A closed row says what matters: a warning, how many are new, or how things are (`signRow`). Above the rows are invitations and at most three chats with something new.
    - **One design for all cards** (`sideCard`, and `radioCard` for a radio; the owner chose that of the equipment): a picture, a name, one line, and a gear. **Pressing a card opens what it is about, and its gear the settings.** *Me* opens the page of me, and its gear *Settings*; *My circle* opens its page, and its gear who is in it. The gear of a row without cards opens the page to add and manage.
    - *My equipment* has a card for each radio and each repeater that one looks after. **Rooms and sensors are no equipment** (the owner’s decision): to people a room is a place to talk, so its card opens what is said there once one is logged in, and before that its page. Its messages are not under *Channels* any more.
    - A card of the equipment chooses the page beside it (`chooseEquipment`, `drawChosen` in `devices.js`), and the last choice comes back. That page is the same for a radio, a repeater, a room and a sensor, and on a phone it has an arrow back to the list (the owner found a cross on some, 2 January 2027). **Each page shows the settings, and *Edit settings* or the gear leads one step deeper to change them**, where an arrow leads back to the page (`settingsToRead`, `settings-of` in `sheetButtons`). So the gear first chooses its card. A radio that is not active has no figures, and its page says so.
    - The chart of one’s circle is on the page of the circle. The header is no button, except during a call for help. My code is a tab of *Me*, and *Share Meshy* is in *Help* and under *Set up and share*.
- **Checking the whole circle** (`Checks.ask_circle`, `checkAll` in `circle.js`; the owner’s wish, 2 January 2027). *Check all radios* in *Who gets it* asks everybody in the circle whom the radio knows, each once and **one after the other**, and can be stopped. Only whoever answered before gets a second try, because that forgets the route to them, and many may simply not be allowed to answer. The list shows who is being asked, and then “Radio answered …” with the battery, or “No answer …” and when it last answered; both are kept over a start. In that list, what is known of a radio is below the name, and whether the person got the message is at the right, as “Got it” or “Not yet”: **never mix the two**, and “no answer” is only about radios.
- **A new message has a thin band inside its left edge** (`.fresh`), with the same corner above and below it, so that it is even.
- **First read and answer, then write** (`wrote` from `Groups.circles`, `wroteCard` in `circle.js`; the owner’s wish, 2 January 2027). The page of one’s circle has on top what its people wrote and nobody here answered, calls for help first: one on a phone, two where there is room. *Got it* and *Reply* are on it. The middle of the ring opens all of the last three days, and only writes when there is nothing. An ordinary message is done once it was read, or once one wrote there again. One with a label stays until it is answered, and a call for help until “Got it”, because a later message of ours may have been about something else.
- **“Got it” explains itself once** (`onceOnly` in `receipts.js`): it shows what goes out, with *Don’t show this again* ticked. From then on it sends at once, and *Got all 3* answers several that are new. `TIPS` in `base.js` has what one can close like that, and *Settings* brings them back.
- **How full a battery is, is a picture** (`batteryIcon` in `base.js`): on the answer of somebody’s radio, beside their name in the circle for two days after it, on a repeater and on one’s own radio. No percentage.
- **The chart of one’s circle** (`circleChart`; the owner’s wish) shows three things and no more: who belongs where (arcs), who answered (colour, and a line from the middle), and how many repeaters are between (how far out). A radio that confirmed has an outline and no tick: it is not yet a person who read it. Never draw a route that is not known as if it were: such a person is on the outermost ring, and the words say so.
- **The page of a repeater** (`repeaterParts` in `devices.js`; the owner’s wish, 1 January 2027) goes in the order in which one asks: does it repeat, how is it, whom does it hear, and then upkeep. What is stored on it is behind the gear of its card (`showDeviceSettings`), in rows as for a radio; it is read once, by itself, when that is first opened. Whether it repeats is asked when logging in and with every check (`_repeats`), because one that does not looks like any other. The switch acts at once, both ways: either can be taken back, and the orange panel says what is not happening. Its card has a small *Not repeating* there, and the heading of a folded part has the same one, never both at once (the owner’s wish). *Whom does it hear?* joins two things: what the repeater lists, which it forgets when it restarts (so Meshy keeps earlier answers for a week), and from whom it passed on the messages that came to us (`brought_by` in `db.py`, never by one byte alone for the repeater itself). The list alone said “nobody” for a repeater that brought every message.
- **Looking after a room** (the owner’s wish, 31 December 2026) uses the same commands as a repeater (`manage` in `devices.py`), plus `guest.password` and `allow.read.only`, and needs the admin password. Its statistics have two counts of posts where a repeater has its listening time, and the library does not know that. It cannot list its guests, only its admins, so Meshy shows no members. Its admin password and frequency are left out, as for a repeater. A room of one’s own is made on the flasher page and set up over USB there (`ownRoom` in `setup.js`).
- Not built: posting to a read-only room, subscriptions to a sensor, and automatic polling.

### Later, if a real member list matters

A MeshCore *room server* is a separate radio that keeps a list of who has logged in, stores history, and attaches the author’s key to each post. Meshy can use a room, and manage one.

## Data model

| Table | Columns |
| --- | --- |
| `contacts` | `public_key` primary key, `name`, `type`, `last_advert` |
| `conversations` | `id` primary key, `kind` (`dm` or `channel`), `title`, `public_key`, `channel_slot`, `channel_kind`, `active`, `last_read_id` |
| `messages` | `id` integer primary key, `conversation_id`, `direction` (`in` or `out`), `sender_name`, `text`, `sender_ts`, `created_at`, `status`, `client_id` unique, `error` |
| `ack_codes` | `code` primary key, `message_id`, `created_at` |

- IDs are `dm-<public key>` and `ch-<first 16 hex characters of sha256(secret)>`.
- Add a unique index on incoming messages over `conversation_id`, `sender_name`, `sender_ts` and `text`. Use an empty string, not `NULL`, for a missing sender name.
- Store times as UTC Unix seconds. The browser converts them to local time.
- Unread means incoming messages with an ID above `last_read_id`.
- Tie the database to the radio’s public key, and never mix histories. Each radio of the owner has its own database (`radios.py`): the first is `meshy.db`, which also holds the logins, the access code and the list of radios; others are `meshy-radio2.db` and so on. One radio is active at a time (the owner’s choice, 30 December 2026). Each has a colour, kept with the list (`Radios.paint`), and the bar on top of every page shows the active one’s colour and name, because the owner mixed them up. Each gets one by itself, the first a pale pink like the theme (the owner’s wish). There are twelve: seven bright ones with dark words on them, which several radios get by themselves, and five deep ones with white words (the owner missed those), each one shade for light and dark. Never red, and never the colour without the name. With a single radio neither the bar nor a colour is shown (the owner’s wish, 31 December 2026). **Any radio can be removed** (`Radios.forget`; the owner’s wish, the same day), without being in reach. If it is the active one, the next in the list takes over; if it is the only one, Meshy starts again without a radio. The first database is then emptied and not deleted (`forget_radio` in `db.py`), and `radio_choice` becomes `none`, which also holds against `config.toml`. The page says what stays on the radio and what is deleted. A new setting or table that is about one radio has to be covered there: `OF_RADIO` lists the settings. Another can be added and set up without making it active: Meshy opens a second connection for a minute, only for its settings (`_visit`), and never fetches its messages, because reading takes them off the radio. A radio that is found is known for certain by its key once it connects: a new one gets a new database, and one that Meshy knows, reached another way, goes to its own. The fake radio must use its own database file.

## Web API

| Method and path | Purpose |
| --- | --- |
| `POST /api/login` | Exchange the access code for a cookie |
| `GET /api/state` | Radio status, own name, conversations with last message and unread count |
| `GET /api/contacts` | People the radio knows (`type` 1 only) |
| `GET /api/conversations/{id}/messages?before=&limit=50` | One page of history |
| `POST /api/conversations/{id}/messages` | Send `{client_id, text}`; returns 202 and the saved message |
| `POST /api/conversations/{id}/read` | Mark read up to `{message_id}` |
| `POST /api/messages/{id}/retry` | Retry a failed message |
| `DELETE /api/messages/{id}` | Cancel a queued message |
| `POST /api/channels` | Join or create: `{kind, name, key?}` |
| `DELETE /api/channels/{id}` | Leave a channel |
| `DELETE /api/conversations/{id}` | Delete the history of a channel that was left |
| `GET /api/conversations/{id}/messages?find=` | The latest messages in a chat that contain every word |
| `GET /api/channels/{id}/key` | Show a private channel’s key, to share it |
| `POST /api/advert` | Announce this radio |
| `WS /ws` | Live updates |

- WebSocket events are `radio`, `message`, `message_status`, `conversation`, `people` and others (`app.js` lists them). Each carries the full changed object.
- `client_id` is a UUID made by the browser. Sending the same one twice must return the first message and transmit nothing new.
- `POST` to `dm-<public key>` creates the conversation if the contact exists.
- Errors look like `{"error": {"code": "too_long", "message": "..."}}`, with a message a person can read.
- `GET /api/state` includes the byte limit for each conversation, so the page does not work it out itself.

### Access

- Every route except the login page and its static files needs the access code. After login, use a random session token in an `HttpOnly`, `SameSite=Lax` cookie that lasts one year.
- After five wrong codes, refuse further tries from that address for one minute.
- Reject `POST`, `DELETE` and WebSocket requests whose `Origin` does not match the `Host` header.
- Plain HTTP is acceptable only on a password-protected private network. The README must say not to expose the port to the internet.
- Show messages and names with `textContent`, never `innerHTML`. Anyone on the mesh can send any text.

## Screens

It should feel like a basic messaging app. Design for a 375-pixel-wide iPhone first; on a wide screen, show the list and the chat side by side.

**Conversations.** The top bar shows the radio’s name and a status: Connected, Connecting or Radio offline. Each row shows a name, the last message, a time and an unread badge, newest first. A `+` button offers *Message a person*, *Join a channel* and *Create a private channel*. A menu holds *Announce my radio* and *About*.

**Chat.** Received messages sit on the left and sent ones on the right. Channel messages show the sender’s name. Status appears in words under each sent message. The text box stays above the keyboard and grows to four lines. A counter appears when 30 bytes or fewer remain, and Send is disabled over the limit.

**People.** A searchable list, most recently heard first. If it is empty, explain that people appear after their radio announces itself. **Who becomes a contact is for the owner to choose** (the owner’s wish, 2 January 2027). MeshCore can add everyone it hears, and the list fills with strangers. *New contacts* in the settings of a radio has both ways, and the exceptions: which kinds it still adds, from how far, and whether it replaces the oldest once the list is full. *Advanced* also shows both settings as they are stored on the radio (`addingParts` in `radio.js`; the owner asked for that transparency). Meshy suggests choosing: ticked when setting up, and once as a line on the first page, until somebody decides (`adding_kept`). Those who were heard wait under *People*. Newer firmware has exceptions for each kind of contact (`autoadd_config`), which also add people while one chooses: `set_manual_add` takes them away unless it is told which to keep, and `choosesPeople` only holds if no people are added.

Interface rules:

- Reopening Safari must restore the live connection by itself. When the page becomes visible, reconnect the WebSocket, then reload the state and the open chat.
- If the PC cannot be reached, show “Can’t reach the PC. Check your Wi-Fi.” and keep the draft text.
- The page of the circle at the advanced level ends with the last check-in and the latest from each person below it. On a phone it is above the list of people. When someone needs help, the panel at the top says so and leads there. On a phone, the advanced level starts with the lists. The cards have no gaps: two sit side by side, and one goes across. The layout follows the room there is (a container query), because the side panels change it.
- The check-in buttons are large but quiet: a swatch and coloured words, round and green for OK, square and red for help. The owner found solid colour too heavy.
- The home page says at both levels that this does not reach 911 or emergency responders, is a community messaging platform, and that a message must be acknowledged. With *Heads up*, *Warning* and *I need help*, the form only says that it does not reach them (the owner’s feedback, 1 January 2027: no advice to call, which people may not need). The advice is on the printed sheet and in `help.txt`.
- **Meshy Markdown is how something is typed and sent, and Meshy Markup how Meshy draws it** (the owner’s names, 2 January 2027). `[OK] Home by six` is the first. Markdown itself has no standard for a tag or a label; square brackets in front are a common habit, and stay readable in every other app, so they stay. Drawn, a label is the heading of its message: its picture on a round of its colour, its word, and a breath of that colour in the box (`drawLabelled` in `signs.js`). In one line of a list it stays a small chip.
- **A whole chat can be seen as it was sent** (`asText` in `chat.js`; the owner’s wish, 2 January 2027; before, each message had a small pigeon of its own). *Aa* at the top of a chat changes all its messages, at both levels, and each device remembers it for that chat. Then every message is its exact words in a dashed box, also each “Got it”, which otherwise has no line of its own. Of an invitation, the key is never shown. The pigeon stays below what one is writing to one’s circle. Each kind of card has a picture of its own (`cardKind`).
- **Replies** (`replies.py`, `replies.js`, 30 December 2026). A channel message or room post that *starts* with `@[Bob]` shows above it the latest that Bob wrote there before it, up to three days old. It is a guess, because MeshCore sends no reference, so say “probably”. Confirmations and telemetry are passed over, and a private message has none. The name is all there is to go by, and it proves nothing.
- **“Got it”** (`receipts.py`, `receipts.js`, 30 December 2026). A person confirms up to 20 messages with one: `GOT IT - 3 messages from Alice [k3f9a2bq07xw]`. Each code is 20 bits of a hash of the sender’s time and the text (only the text in a room, which gives posts its own time), so both sides can make it. It is plain enough to read elsewhere. By hand only, and once for each message unless ours failed. For private messages, groups and rooms: in an open channel neither it, “I got this” nor “Ask them to confirm” is offered unless this device’s setting says so (the owner’s choice, 30 December 2026), and then not after three. An alert is the exception, because its sender may be waiting. What others confirmed is always shown. It is shown with the messages it is about and does not count as unread. “Please confirm” is only words, so any app can ask. **It is only in sight where it helps** (`isGotInSight`; the owner’s feedback, 1 January 2027): below a message with a label, one that asks, and the newest, from where *Add all new* takes the others along. Pressing any other message shows it. A keyboard and a screen reader always find it.
- **“Passed on by a repeater”** (`Echo` in `radio.py`). The radio reports every packet it hears. A channel message of ours is known by its name, time and text; a private one only by the first byte of both keys, within three minutes. A mast below the message (`passedMark`; the owner’s wish, 1 January 2027) is dim until then, and opens what is known: which repeaters, and how well the last one of each path was heard (`echo_signals`). Never call it delivered. [ ] By hand: see it with the owner’s radio.
- **Who writes from a radio** (`writers.py`, `writersPart` in `me.js`; the owner’s wish, 2 January 2027). Several people can share one, and their messages carry a name in parentheses. So Meshy lists them out of the messages it keeps, and stores nothing more. The page of a person has them all, the top of the chat names them, and in a private chat each message has the initials and the name of its writer. Private groups count too, where the sender is matched to that contact, or where only one contact has that name; open channels never do. It is what people typed, and no proof. Capitals make no difference. In the simulation, *Oak Street 14* is a radio with three people, who take turns to answer.
- **Several contacts at once** (`pickSeveral` in `manage.js`, `add_several` and `remove_several`; the owner’s wish, 2 January 2027). Under *People*, one ticks those to add or to remove. Nobody of one’s circle, and nobody with a chat, is on the list to remove. If the radio stops halfway, or is full, Meshy says how many were done.
- **Links in messages** (`links.js`). Others wrote them: put them in as text, do nothing without a press, and never take a name for a certain person. `@[Name]` is how MeshCore apps write a mention.
- Below a received message is **one quiet line**: the time, the signal and the hops in words, and “Got it” (the owner’s feedback, 1 January 2027; before, it also had a drawing of the hops, the distance and a button for the map). Pressing the signal opens *How it arrived* (`showArrived`): all of that, *Show on the map*, and *Tell them how it arrived*, which is telemetry. Who got it and who heard it stay in sight below, because they are answers.
- Filtering a chat (`drawFiltered`, advanced) searches its whole history on the PC. It stays on from chat to chat until it is closed. Distance is that of a bulletin’s place, of a contact’s own radio, or of the first known repeater. Say how many messages have none; never guess from a name.
- What was new when a chat was opened stays marked, below a “New” line, until the chat is left or answered. The count goes after ten seconds of looking, or on leaving.
- Follow new messages only when the reader is already at the bottom. Otherwise show a “New messages” button.
- Use 16-pixel or larger text in inputs so iOS does not zoom, tap targets of at least 44 pixels, safe-area padding, and one light theme (the owner’s choice, 30 December 2026; it replaced a dark military one). Sage green is for what can be pressed, pink is for warmth, and red is only for “help” and problems. Charts use blue and rose, because sage and pink look alike to people who are red-green colour-blind. The homing pigeon is the one whimsical touch (the owner’s family chose it over a carrier emu, 31 December 2026). It carries a letter in a satchel across its body (the owner’s idea; in the beak or on a leg it never looked right). It sleeps when the radio is not connected, and then the satchel is shut. On the advanced screen it only gets a headset, and the topic changes nothing about it. It is the same pigeon everywhere and never appears beside a call for help. There are two separate choices, kept on each device. **Light or dark** only changes colours; dark is graphite with pink for highlights and what can be pressed, blue for charts, and amber only for caution and for routes on the map (the owner’s choice, December 2026). **Simple or advanced** changes what is shown. Simple is the first choice. Advanced is compact and square, and shows all of them, plus live figures on the emergency page. Never hide a problem, a warning or the check-in buttons at either level. **Help must work with no outside help.** The typical user is alone with a problem, with no internet and nobody to call. So: (1) *Check everything* (`checkup` in `guide.js`, `health.py`) tests what it can and names the next step for each problem; (2) the guide has a page for each likely problem, and they still work on a phone that lost the PC; (3) if Meshy cannot start, it says why in plain words, `start.bat` opens `help.txt`, and the printed sheet covers the rest. Never send people to a website for help (MeshCore’s flasher is the one exception, and not help but a tool). Keep all of these true together.

**The settings begin with the radio** (the owner’s wish, 2 January 2027): the same card as under *Equipment*, whose gear leads to its settings. *Add a radio* is beside it in *Advanced* only: one is enough for most homes, so in *Basic* it is a quiet line at the end of the radio’s settings (the owner’s wish). **The settings of a radio begin with how it is** (`radioFacts`): its photo, which is changed there and not on its card, its battery, how it is connected, when it last heard somebody, its model and firmware. Its name in the header leads there, too. On a card, only the green dot says which one is active.

**The simple level is one screen** (`simple.js`). On screen it is called *Basic* (the owner’s choice, 30 December 2026); the code and the saved setting still say `simple`. On a phone, everything is on it. On a wide screen, the list is on the left, and the main area holds the home page with the buttons, a chat or the guide; “Ready” leads home, and calls for help stay in the list. It has: the status, the people, groups and channels, and the home page. **The home page has two jobs** (`tell.js`, the owner’s design, 30 December 2026): *Find your people*, one box for a name, a radio or a link, which keeps listening for a name it does not know; and *Let your circle know* (since 31 December 2026 on the page of the circle, and always to it), a message with a label from a list if wanted (the owner’s wish, 31 December 2026; before, three large buttons that nobody recognised as labels). **The label is a part of the message box** (the owner’s feedback, 1 January 2027: it is for communication, and not an SOS system). *I’m OK*, *I need help* and *More* are along its top edge, the place and the sound along its bottom edge. Below it is how the message will look; the small pigeon below it changes to what other apps show, as in a chat. Keep this page simple: one colour for whatever is chosen, and no boxes with warnings (the owner’s feedback, 1 January 2027). A label sends nothing, can go without words, and is never kept for the next message. With *I need help*, or without words, the button names it, so that nobody sends it by mistake. Labels are: *I’m OK*, *Heads up* (`HEADS UP - `, a warning: no alarm, and it does not settle an earlier call for help) or *I need help*. Below it, *Practice*, when it is time, says how long ago the last one was, with *Practise now* and *Remind me in…*, which counts from the moment it is chosen. It moved here from the advanced level, which has the same form to let people know under *People* (one form that is moved, `placeButtons`, so that the two never differ). One more button, *Settings* and *Help*, leads to the guide. Its header has no home and no cog (the owner’s choice, 30 December 2026): only the state, a sun or moon that changes the colours, drawn flat (a glow was tried and taken out), and the pigeon under it: pressing it leads to the advanced level, without a frame or a label (the owner’s choice). Under a mouse, the pigeon of the other level is shown in its place, but not right after a change, until the mouse has left it (`switchedAt`): it flickered; a phone has no such hint, so the guide also offers the change. There is no Home button: “Ready” leads home, and so does the arrow in every chat. No dots either: nobody knew what they meant. On a phone, home and the list are one page, and a line on top says who wrote, on a laptop too. Settings are in the guide. The advanced level keeps this panel, with the same pigeon in a headset and the word *Advanced* on it. To change over one **holds** the pigeon for a second and a half, in both directions: a disc grows behind it and it puts the headset on, or the disc shrinks and the headset comes off (`holdPigeon`). A short press only says so, and nothing changes under the mouse. The first time, a card above the list says where one is, with *Back to Basic* (`drawLevelNote`). All of this is the owner’s wish, 1 January 2027. **The panel is the same on both** (one function, sizes in pixels, one column width in `--list`), so that nothing jumps and the pigeon stays under the mouse (the owner’s wish, 30 December 2026). *Settings* is a button at the top of the overview, which shows whenever nothing else is open; the only tool beside *Find a name* is the map (the owner’s wish, 30 December 2026). The last button opens **the guide** (`guide.js`) in the place of a chat, which asks one question at a time instead of showing menus. It walks through setting up (`SETUP`): the radio, the names, *Find your people* (announce, add whoever is heard, or swap links), the circle and a practice, which shows the exact message, and then what has happened and what comes next. It ends at the plan, which has the rest.  It also helps with problems later. What can be changed is changed where one sees it, and Help has a short list, *Where do I change this?* Add new jobs as steps of the guide, not as buttons on the screen. There is no third level: a middle one would have to be explained. In the advanced level, anything set once belongs in *Settings*. There is no Home tab and no help button: the home icon leads home, with a dot when someone needs help or it is time to practise, and the same dot on the section that it is about, and all help is in *Settings*. Say “two-way radio” where someone new first meets it, then “the radio”.

**The People list folds** at the advanced level: Contacts start open, and the rest (not heard for over a month, rooms, sensors, heard but not added) start closed and show how many they hold. Each device remembers what is open, and *Find a name* searches people in closed lists too.

**Settings** is one page at both levels, kept short (the owner’s wish, 30 December 2026). The advanced level shows no radio there, because *My equipment* has it; the simple level has one row for it, which opens the cards of the radios. Don’t add a group for a single setting. Everything is grouped on cards, and whatever still has to be chosen stands out.
- **Help** (`help.js`; the owner’s wish, 31 December 2026: for somebody who knows nothing of this and will not read much) opens with what Meshy is worth, in one sentence and three short lines. Then *The night the lights went out*, one family’s evening: a film of 90 seconds (`story.mp4`; it is part of Meshy, because Help has to work without the internet, and it is only fetched when somebody plays it), with the same story in seven pictures (`story.html`) beside it, which is also the welcome before setting up, and stands in for the film without the computer; then the two slideshows with their covers, for whoever wants to know more, what MeshCore and Meshy are in three pictures, and what makes Meshy different, each with a picture and a sentence or two. The details are one press further. What is wrong right now has a bar of its own at the top. The drawings are cut out of the slideshows (`tools/help_pictures.py`), and examples of the screen are the real parts with made-up people. Keep it short: add a picture or take something out before adding words.
- **A page on the web** (`site/`, made by `python -m tools.make_site` into `dist/site`; the owner’s idea, 1 January 2027) is Help for somebody who has neither Meshy nor a radio: a link to share. It is at https://corilo-dave.github.io/meshy/, and `site.yml` puts it there with each push to `main`. The film, the drawings and the slideshows are Meshy’s own, and a test compares its words with Help, so both say the same. In the place of what needs Meshy, it has *What you need* and *Get Meshy*, with links that always lead to the latest release. It asks no other host for anything and tracks nobody. That it does not reach 911 stays near the top.
- **The slideshows scroll on a phone** held upright (`tellStory` in `slides.js`; the owner’s idea). Each slide is a title, one line, the part of the drawing that matters (`data-phone`: x, y, width and height on the slide) and *Tell me more*. A new slide needs a `data-phone`. On a wide screen they are slides to show to others.
- **Offline** (`offline.js`; the owner’s wish, 31 December 2026: help without the computer, in the same app). Without the PC the page shows the help, both slideshows, one’s circle with its practices and who got the last message, and the latest 50 messages of each chat in it. Everything that needs the PC is gone, `api()` refuses, and it says that no alarm sounds. *Go offline* is in the red bar; a page that is opened without the PC goes there by itself, and back as soon as the PC answers. Service workers need HTTPS, so instead the browser may keep the page for 30 days (`Pages` in `web.py`), each file under an address with the version, and `theme.js` asks `/page` first of all whether there is a newer one. What is shown is a copy in `localStorage`, on a device that is signed in, and deleted when its access ends. A simulation is never saved. Loading the page again by hand, or a browser that cleans up, loses it until the PC is back: the printed sheet stays the real reserve. On an iPhone it opened from its icon with the PC’s Meshy stopped (31 December 2026). There, a request to a PC that is off is not refused but hangs, so nothing may ask for anything while `offline` is true.
- Do not use browser features that need HTTPS, including service workers, `crypto.randomUUID()` and the async clipboard API. Build the UUID from `crypto.getRandomValues()`.

## Build order

Finish and test each step before starting the next.

1. **Radio check.** Write `tools/radio_check.py`. It connects, prints the radio’s name, model, firmware version, contacts and channel names, and then prints incoming messages. Because reading removes messages from the radio, it must warn first and append them to a file. The owner runs it on the real PC, which settles the Bluetooth question early.
2. **Core with a fake radio.** Build the database, `FakeRadio` and `service.py`, with tests.
3. **Web app.** Build the API and screens. The whole app must run with `transport = "fake"`.
4. **Real radio.** Build `MeshCoreRadio` and the supervisor.
5. **Setup.** Write the README and `start.bat`, then run the hardware tests with the owner.

`FakeRadio` must be able to deliver messages, send duplicates, delay an ACK, send an ACK before `send_msg` returns, never ACK, return errors, and disconnect at any point.

### Windows setup to document

- **Updating** (`updates.py`, `swap.py`; the owner’s wish, 30 December 2026). Only a download can, never a copy of the repository, and only when somebody presses *Update now*. It looks a minute after the start and then daily, and fails without a word. The SHA-256 that GitHub states must match, the new Python must be able to load the new Meshy, and the databases are copied first. The swap runs from the new copy, waits for the old process to end, never touches `config.toml` or `data`, and puts the old version back if the new one does not answer. Tried with two real packages on 30 December 2026, also with a broken one. **Whoever can publish a release on GitHub can now reach every home that presses the button: protect that account.**
- **Previews** (the owner’s wish, 31 December 2026) are for whoever turns on *Include previews*; a home that began with a downloaded preview has it on until somebody chooses. Releases and previews are numbered in one sequence, the run number of `package.yml`, so the newer of the two is offered, and one moves from a preview to the release after it without doing anything special. Never rename `package.yml`, which would start the numbers again. Without previews, a home waits for the next release; going back at once is possible, with a warning, and never offered as an update. So the database may only gain tables and columns, which an older version ignores. Whoever can push to `staging` now reaches the homes that want previews.
- **Linux** (the owner’s wish, 1 January 2027; PCs as well as the Raspberry Pi, because a laptop has a battery). One `.tar.gz` for each processor, built on that processor, with a relocatable Python. `install.sh` makes a systemd service that runs as the person and not as root. The service starts `launcher.py`, whose child Meshy is, because a helper started by Meshy would end with the service. `updates.py` leaves a note and stops, and the launcher renames the files, starts the new version and waits for its page, or puts the old ones back. Each stage is on disk before it begins, so a power cut at any step ends in one whole version (`test_launcher.py` tries every step). `start.sh` and `launcher.py` must never be missing for a moment, and a launcher may only use the standard library, imported at its start. `tools/try_linux.py` does all of it for real in each build, and nothing is published unless it works. On a real Raspberry Pi 3 with the radio on USB, installing and *Update now* worked on 1 January 2027. **Not yet:** a broken update and going back on a real Pi, pairing over Bluetooth from Meshy, the alarm sound of the computer, and keeping it awake.
- **The Windows installer** (`tools/setup.iss`, Inno Setup; the owner’s wish, 1 January 2027) puts the same folder in place for one person, without an administrator. It spares people *Unblock* and *Extract All*. It is not signed, so Windows still warns once: signing would need a paid certificate with somebody’s name on it. The ZIP stays, because every copy updates itself from it.
- **The download** is one ZIP with its own Python (`tools/package.py`, `package.yml`), so nobody has to install anything. Its name (the date and build number of a release, or the same with “Preview” in front) is at the bottom of the settings; a copy of the repository shows its branch and commit there (`version.py`). Only files in the repository go in. It is not signed, so Windows warns about it once. Extracting a newer one over the same folder keeps `data` and `config.toml`. `main` publishes the latest release. *Share Meshy* links to the page on the web, and that to this release. `staging` publishes one pre-release with the tag `preview`, which neither leads to.
- Install Python and the pinned packages once, while online. Include the steps for installing from a folder of downloaded wheels.
- Meshy finds and pairs the radio.
- Allow the phone through the firewall, from an administrator PowerShell window:

```powershell
New-NetFirewallRule -DisplayName "Meshy phones" -Direction Inbound -Protocol TCP -LocalPort 8080 -RemoteAddress LocalSubnet -Action Allow
```

- The PC stays awake while the server runs and it is plugged in (`awake.py`, the owner’s wish, 30 December 2026, after a sleeping laptop missed ten minutes). On battery, Windows ends such a request about five minutes after the sleep time, so say so and promise nothing. Never for a simulated radio or a test.
- On start-up, print the access code and one `http://<address>:8080` line for each local network address.
- In Safari, use *Share*, then *Add to Home Screen* for an icon. The access code may be needed again there.

## Acceptance tests

### Automated, using the fake radio

- [ ] A received message is in SQLite before the next `get_msg()` call.
- [ ] The same incoming message delivered three times appears once.
- [ ] A direct message becomes `delivered` when the ACK comes after the first attempt, after the second, before `send_msg` returns, and after `failed`.
- [ ] With no ACK, the attempts are 0, 1, a path reset, then 2, all with the same timestamp, ending in `failed`.
- [ ] A channel message ends at `sent` and never becomes `delivered`.
- [ ] Two radio commands never overlap, even with several chats sending while messages arrive.
- [ ] A 160-byte direct message is accepted and a 161-byte one is refused. Repeat with emoji, and with a channel, counting the node-name prefix.
- [ ] Posting the same `client_id` twice transmits once.
- [ ] A disconnect during receiving or sending recovers without a restart, and queued messages then go out.
- [ ] Restarting the server keeps history and unread counts, and resends nothing that was in progress.
- [ ] Text containing `<script>` appears as plain text.
- [ ] API and WebSocket requests without a valid cookie are refused.
- [ ] The page makes no request to any other host.

### By hand, with the real radio, PC and iPhone

- [ ] With the internet unplugged and the PC restarted, the phone can open the app, send and receive.
- [ ] A direct message goes both ways with a second MeshCore radio, and shows *Delivered*.
- [ ] A channel message goes both ways.
- [ ] Switching the radio off for two minutes and on again needs no action on the PC.
- [ ] Locking the phone for ten minutes and reopening Safari shows everything that arrived.
- [ ] The iPhone stays on the no-internet Wi-Fi for 30 minutes, tested with mobile data on and off. iPhones can [leave such networks](https://developer.apple.com/forums/thread/848895) for a saved one. If this one does, turn off Auto-Join for the other saved networks nearby.

Version 1 is done when every test passes and the owner can set up the app from the README alone.

## Answers from the owner

- The radio is a Heltec V3 with the Bluetooth companion firmware.
- Phones and the PC share the home router. **In a power cut, the laptop is what counts** (the owner’s decision, 31 December 2026). The Wi-Fi router is a point of failure, so nobody may have to rely on phones. Meshy in the browser of a laptop with a charged battery, with the radio on its USB port, is enough to keep a family connected, and comes first in every design and text. Phones at home are a useful extra. No backup power for the router is planned.
- A friend nearby has a second radio. The tests with it are still to do.

Ideas that are not decided are in [ideas.md](ideas.md).

## Later: an app for phones

Discussed on 30 December 2026. The owner put it off. If it is built:

- It is for **both Android and iPhone**, and **complements this server**: the computer stays the home station.
- What it adds is an alert on a locked phone without the internet, because the radio reaches the phone over Bluetooth, and use away from home. A page in a browser can do neither.
- A radio talks to one thing at a time, so the app needs a radio of its own, or the household’s while the computer lets go of it. How the messages of both come together is not decided. One way: at home the app shows the computer’s pages over Wi-Fi, and away it talks to a radio itself.
- Most of the pages could be reused in a shell such as Capacitor. The server’s rules would be written again in JavaScript, with MeshCore’s own `meshcore.js` (MIT). `meshcore-open` (MIT, Flutter) is an app that could be built on instead.
- **Prove the risky part first:** receiving and sounding an alarm while the phone is locked. Phones pause web code in the background, so this has to be native on each.
- Both platforms want a registered developer: Apple for any distribution, Google also outside its store. The owner would rather not have their name shown.
