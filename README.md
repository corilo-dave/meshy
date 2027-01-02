# Meshy

**New here? [See what it is for, in pictures and a short film](https://corilo-dave.github.io/meshy/).** That page is also the one to share.

An app for keeping in touch when phones and the internet are down. It uses a
[MeshCore](https://github.com/meshcore-dev/MeshCore) two-way radio (a transceiver), which
sends and receives short text messages with no network. Meshy runs on a PC beside the
radio, and phones at home open it in their browser over Wi-Fi. Once installed, it needs no
internet.

- **Let your circle know:** choose the groups and people you think of first. One message goes to all of them, with a label if you like, such as *I'm OK*,
  *I need help* or *On my way*.
- **Circles:** each group is a circle with everybody's face on it, and *My circle* holds your groups and people. Each part lights up as people press *Got it*: dotted while not everyone there has answered, and solid once everyone Meshy knows of there has.
- **Practise:** Meshy checks that it works, and reminds you to try again.
- **Bulletins:** put a name on a pin, for everyone to see on the map (*Advanced*). *Basic* has them in one line, which opens a list in words, with how far away they are.
- **A slideshow for newcomers:** *How MeshCore works*, *When the pigeons fly* explains it all with carrier pigeons, to watch alone or show to neighbours in full screen. Somebody who starts without a radio is offered it first. A second one, *Meshy completes the circle*, shows what Meshy adds for families and neighbours.
- **Two screens:** *Basic*, with a guide for everything, and *Advanced*, with radio figures.

**It does not reach 911 or any emergency service.** Messages can get lost, and depend on
other people's radios and repeaters having power. Practise before you need it.

**State:** in use with one real radio, over Bluetooth. Messages both ways with a second
radio, and the other tests by hand in [docs/spec.md](docs/spec.md), are still to do.

## Get it

**On Windows:** open the [download page](https://github.com/corilo-dave/meshy/releases/latest),
get *Meshy-Setup.exe* and open it. It has everything inside, and puts Meshy in
`%LOCALAPPDATA%\Meshy` with an icon. There is also a ZIP.
[The steps, and the warning Windows shows](docs/download.md).

**On Linux or a Raspberry Pi** (64-bit Debian, Ubuntu, Mint or Raspberry Pi OS): get the *Meshy-Linux* file for its
processor, extract it, and run `./install.sh`. Meshy then starts with the computer, as you and not as
root, and comes back after a crash or a power cut. [The steps](docs/download.md). It runs on a Raspberry Pi 3
with the radio on USB. *Update now* works there, too.

**Share it:** *Set up and share*, *Give a neighbour Meshy* (also *Share Meshy* in *Help*) shows [the page for newcomers](https://corilo-dave.github.io/meshy/) as a code to scan. Never give anyone
your own Meshy folder: it holds your messages and your access code.

**New versions.** GitHub builds the downloads from the files in the repository, runs all tests, and
tries it. A merge to `main` then puts it on the download page. A push to `staging` replaces the
[preview](https://github.com/corilo-dave/meshy/releases/tag/preview), which is for testing and
may be half finished. A download asks
GitHub once a day whether there is a newer release, tells it nothing about you, and says nothing if there is no
internet. *Settings*, *New versions* has *Check now*, says when it last looked, and turns it off with *Look by itself*. Nothing updates by itself: press *Update now*. Meshy
checks the download, copies your messages into `data/before-update`, replaces itself and starts again. If the new
version does not start, the old one comes back. On Linux, that also holds if the power goes in the middle. A copy of the repository uses `git pull` instead. By hand: open the
new installer, or extract the new file over the old folder. To move from a copy of the repository to the
download, close Meshy and copy `config.toml` and `data` into the new folder before its first start.
The bottom of *Settings* says which version you have.

**Without the computer.** A phone or browser that used Meshy before can still open it when the computer is off or out of reach: the help, the slideshows, your circle, your practices and
the latest messages with your circle. Press *Go offline* in the red bar, or just open Meshy. Nothing can be sent or received then, and nothing makes a sound. It goes back by itself when the computer
answers. What is shown is kept on that device. A phone can clear it after a while, so print the sheet too.

**Previews.** *Include previews*, in the same place, also offers what is still being tried out. You then get whichever is newer, the preview or the
release. Turn it off, and you keep the preview until the next release takes its place, which is the best way back. *Go back now instead* returns to the
latest release at once. That is an older version, so it may not understand everything that the preview saved; your messages are copied first.
A preview from before 1 January 2027 cannot update itself: download once more by hand.

## Run it from the repository

**On Windows, the short way:** install [Python](https://www.python.org/downloads/) 3.11 or
newer, get this repository, and double-click `start.bat`. The first time, it installs what
Meshy needs from the internet. After that it starts Meshy and opens the page, with no
internet needed. For an icon on the desktop, right-click `start.bat`, choose *Show more
options*, *Send to*, *Desktop (create shortcut)*, and name it Meshy.

**For the rest of the household,** open *Settings* (at the bottom of the list) and choose
*Print emergency instructions*. That is one sheet, filled in with your own radio, address
and access code, for someone who has never used it. It has the photo
of the active radio, and *Our repeaters*: photo, name and place of those that you look after. Write in the box where each
one is, if the distance is not enough.

**By hand:**

Needs [Git](https://git-scm.com) and Python 3.11 or newer. In PowerShell, once, while online:

    git clone https://github.com/corilo-dave/meshy.git
    cd meshy
    python -m venv .venv
    .venv\Scripts\pip install -r requirements.txt
    copy config.example.toml config.toml

Then, each time, with no internet needed:

    .venv\Scripts\python -m meshy

Open http://localhost:8080/ and enter the access code that it prints. Press Ctrl+C to
stop it. On Mac or Linux, use `.venv/bin/` in place of `.venv\Scripts\`.

**The first page of *Basic*** starts with two cards, *Me* and *My circle*. Below them are bulletins, your groups, people and channels, each with a small button to
add or remove some. At the bottom are *Settings*, which also has setup, and *Help*, which shows in pictures what Meshy is for and how it works. *The night the lights went out* tells it as a short film (it plays from your computer, without the internet) or as pictures, and two slideshows tell more. On a phone, they are stories to scroll through.

**Pigeons.** In *Basic*, everyone is a pigeon of their own, with other feathers, crest and eyes. Point at one with the mouse, and it nods. That is only for fun, only on your
device, and never sent. Press yours under *Me* for another one. Those you tried stay beside it until you close the page, so you can go back. *Settings* has *Pigeons* or *Initials*.

**My circle.** Your circle is your own list of the groups and people to tell first, in any mix. A group is shared by everyone in it; a circle is yours, and nobody is told whom you chose. Choose it once, and practise with it now and then: that is all it takes
to be ready. *My circle* opens its page: what you write there goes to every group and person in your circle, one after the other, and each is a point on the ring. A part of the ring is grey without any sign, dotted green once somebody got it, and solid green once everyone that Meshy knows of there pressed *Got it*. A person is dotted while only their radio confirmed the message. The middle counts the people: *5 of 13 have answered*. *Who gets it*, below the ring, lists everybody and who answered. With a single group, the ring shows its people. The question mark at the top right explains it all. At its
top, *Your nest* has three eggs: somebody to reach, your circle, and a practice that worked. With all three you are ready, and there is room for more. *Practise* is a flock that flies out with your practice and is home once somebody answered. Press *Choose my circle*, in *Who gets it*, to add or remove some. *Add to my circle* on the page of a group or person does it, too. Open channels cannot be in a circle, because any stranger could then play a sound in your home. *Advanced* has the same page, with the one next thing to do
on top and who got your message as a list, and a **chart** of your circle: each group or person is an arc around it, green once everybody there answered and dashed while some are missing. Inside are the people, green with a tick once they pressed *Got it*. The further out somebody is, the more repeaters are between you. Press one for their page.

**The rows of *Advanced*.** The side panel has a row for each thing: *My equipment*, *Me*, *My circle*, *Bulletins*, *People*, *Groups*, *Channels*, *Rooms* and *Sensors*. One is open at a time, and the last one comes back. Press a card to open what it is about, or its gear for the settings. A closed row says what is new in it, or what is wrong.

**Who has you in theirs.** Every home makes its own circle, so yours and theirs can differ. A practice and a sound only go to one's own circle, and *Got it* in a chat of your circle adds
`(you are in my circle)`. From that, Meshy shows *Has you in their circle* beside a name, and how long ago it was. If somebody has you in theirs and is not in yours, it says so, and you can add them or leave it. No sign does not mean no: they may have an older Meshy.

**Your groups** are in the list, like people and channels. Open one to see it as a circle, beside its messages. On a phone that is folded to one line, such as *2 of 8 got it*, which opens when you press it. The button with the number lists the people. After you send something, the ring shows who pressed *Got it*. Someone
whom you invited is faint until they were heard in the group, and nobody waits for them. People who use another MeshCore app have
no *Got it* button, so their part stays grey.

**Set up and share** is the one place for all that is done once, in *Settings*. Setting up asks only what is needed to begin: the
radio, its name, yours and your town, from which Meshy suggests the radio's region; your people; and *Who would you check on first?* Whoever you tick
is in your circle at once. With two or more, Meshy offers to make a private group for them. Once they have written there, it asks whether your
circle should use the group, so that nobody gets everything twice. Then comes a practice. Somebody to reach, your circle and a practice: that makes **three eggs in your nest**, and you are ready. More eggs are for
whoever wants to be better prepared: a backup, your phones and the printed sheet. Tick or untick each of these yourself, or press its name to be led through it. Below them, **bring others in**: invite someone, give a neighbour Meshy, help them choose a radio, find people nearby, and in
*Advanced* put up a repeater or make a room. *Settings* only has how Meshy behaves.

**Your radio.** You can start Meshy without one. *Try it with pretend people* leads you through three short steps and then lets you look around, with a simulated radio and pretend people, clearly marked, and sends nothing. It is also under *Help*.

**A simulated radio** can stay in your list, to learn and to try things with: choose it where you add a radio. It has five groups full of people who answer, open channels, repeaters, a room and a sensor, and keeps what you do there apart from your own people and messages. Without a radio of your own, it is all you need to look around. Beside one, press *Activate* on its card. **Meanwhile your own radio is not connected**, for everyone at home, so your own comes back after an hour, when you press *Leave*, or when Meshy restarts.

**Setting up your own.** Meshy leads you through all of it: what to look for, putting
MeshCore on a new radio, connecting it, its name and region, your people, a group and a first practice.
Later, press *Add a radio*. Only one part needs the internet: MeshCore's own
[flasher](https://flasher.meshcore.io) puts the *companion* firmware on the radio, over a USB cable, in Chrome or Edge.
Meshy tells you what to press there, and whether the cable and the internet work. It then finds the radio, and
pairs it with the number on its screen. If that fails, it opens the Bluetooth settings of
Windows. Everyone you want to reach needs the same region setting. Meshy
warns you if that of your radio can’t be right where you live. *Edit settings* on your
radio changes it, in *My equipment* (*Advanced*) or in *Settings* (*Basic*).
*New contacts* there says what your radio adds as a contact by itself: nobody, so that you choose, or people, repeaters, rooms
and sensors, and whether it replaces the oldest once its list is full. Close the MeshCore app, if you use it: a radio talks to one thing at a time.

**Back up your radio.** *Set up and share*, *A backup of the radio* saves one file with all that makes it yours: its
identity, name, region, groups and people, and the photos of it and of your repeaters. If it breaks, put the file on a new radio, which takes its place: for
everyone else it is the same radio, and your messages go on in Meshy. Or only add the groups, people and region, for a
second radio. What is on that radio already stays. *Check everything* tells you when a backup is missing, or older than your groups.
**Whoever has the file can write as you and read your groups**, so keep it on a USB stick with your papers. Messages are
not in it. The file has the shape that other projects describe for the MeshCore app's own, but that app itself was not tried.

**A photo of each radio and repeater** helps anyone at home to recognise it. Meshy offers it on the page of a radio, with the printed sheet, and when you log in
to a repeater. For a radio, it is at the top of its settings: press the gear on its card, or its name at the top of the first page. For a
repeater, press the round picture on its card. Move and zoom the photo until it fits the circle. On a phone you can take it right there. Photos are made smaller, and lose what a phone
hides in them, such as the place. They stay in `data` on your PC, and are never sent over the mesh. A new radio that takes
the place of a broken one keeps its own photo. The one photo from before now belongs to your first radio.

**More than one radio.** Press the plus beside *Your radio* in *My equipment* (*Advanced*), or *Add another radio* at the end of the radio's settings (*Basic*). For most homes, one is enough. One is in
active at a time, and is marked so: with two radios or more, a bar on top of every page has its name and its colour. Press it
to see your radios. Press the coloured edge of its card to change the colour. *Activate* changes over, and every open page follows. Each
radio keeps its own messages, people and groups, in a file of its own in `data`. For a radio that is
not active, new messages wait on the radio, as many as it can hold. *Set up* changes the name,
region and place of any of them: Meshy visits it for a moment, and the active one stays connected.

**Remove a radio** with *Set up*, *Remove this radio*, also if it is the only one, or broken and out of reach. The page lists what
happens first. The radio keeps its name, key, contacts, groups, settings and the messages that Meshy has not fetched yet. Meshy deletes that
radio's messages and bulletins, the names you gave people, the passwords of repeaters and rooms, and the photos. Your own name, your neighbourhood,
the access code and your settings stay. Save a backup first if you may want the names back.

Firmware for Bluetooth and for USB is not the same. With the Bluetooth one, a cable only
gives power. Meshy takes waiting messages off the radio, so they no longer reach the phone
app.

To look around without a radio, add `--fake-radio` to the command. It simulates one, with
pretend people and its own history.

`config.toml` can also name the radio, for special cases. What is chosen in Meshy comes first.

**Phones at home.** Anyone on your network with the access code can use Meshy in their
browser, several at once. Double-click `allow-phones.bat` once and choose *Yes*
(`start.bat` does this when it installs). Then open *Settings*, choose *Connect a phone*, and point the
phone's camera at the code: it opens Meshy and signs in. Everyone writes as the same radio,
so sign your messages. On the phone, *Settings* also shows how to put an icon on the home
screen.

**In a power cut, rely on the laptop, not on phones.** Without power there is usually no Wi-Fi. A laptop with a charged battery runs Meshy in its own browser and powers the radio over USB, with no Wi-Fi and no internet: that is enough to keep a family connected. Phones are nice to have.

An older `config.toml` may say `host = "127.0.0.1"`, which keeps Meshy to this PC. Change
it to `"0.0.0.0"`. While the PC is plugged in, Meshy keeps it
awake (*Settings*, *Keep the computer awake*). On battery Windows still puts it to sleep, and then no message comes in. If the router gives the PC
a new address, printed codes stop working, so reserve its address in the router if you
can. Never forward this port from the internet.

**Update it.** Stop Meshy, then:

    git pull
    .venv\Scripts\pip install -r requirements.txt

Your settings (`config.toml`) and history (`data`) stay on your PC and are never committed.

## Change it

    .venv\Scripts\activate
    pip install -r requirements-dev.txt
    ruff check .          code style
    python -m pytest      all tests

Work goes to the `staging` branch, and to `main` through a pull request. GitHub checks
both, but installs nothing: each person updates their own copy as above.

**Never connect a self-hosted GitHub Actions runner to this repository.** It is public,
so a stranger's pull request could then run code on that PC.

## Check the radio

This shows whether the PC can talk to the radio, without starting the chat. Run it
in a copy of this repository on the PC next to the radio, after the steps in
*Run it*. Disconnect the MeshCore phone app first.

    python tools\radio_check.py                  over Bluetooth
    python tools\radio_check.py --serial COM3    over USB

It lists the radio's name, firmware, contacts and channels. It then asks before
reading messages, because reading removes them from the radio. They are saved in
`data\radio-check-messages.jsonl`, which is never committed.

## Say hello to another radio

Both people announce their radio while the other one is on. After that, either
can send:

    python -m tools.hello --serial COM3 --announce
    python -m tools.hello --serial COM3 --to "Friend's radio name"

Leave out `--serial COM3` to use Bluetooth. It prints *Delivered* once the other
radio confirms the message.

## When something is wrong

All help works without the internet. In Meshy, *Check everything* (on *My equipment*, or under *Help*, *Something isn’t working*)
tests the radio, the PC and your setup, and *Get help*. If Meshy does not start, read
`help.txt`: `start.bat` opens it by itself after a problem. The printed sheet has the most
important parts.

## Finding people

MeshCore has no directory and no way to ask the mesh for a name. Meshy finds people in
two ways: it remembers everyone whose announcement the radio hears, and it reads the
`meshcore://` links that the MeshCore apps share. Both people need each other as a
contact before direct messages work. People's radios announce themselves only when asked to.

Click a person's name to give them your own. Undo appears for ten seconds, and the
history of names is under *About this person*. Your name is kept in Meshy, tied to their
key, because the radio replaces stored names with each announcement. Your name
is shown everywhere, with the radio's small beside it. In a channel, the sender's name is only text that
they chose: whoever writes under the name of a contact's radio is shown under your name for that contact,
so look at the small name too when it matters.

## Display

There are two separate choices, kept on each device: *Basic* or *Advanced*, and *Light* or
*Dark*. The sun or moon in the header changes the colours. Hold the pigeon beside it until it has its headset on, and you are in
*Advanced*. There it carries the word *Advanced*, and you hold it again to come back. Basic is one screen and a
guide. Advanced adds the map, signal strength, hops, routes, rooms, sensors and live radio
figures, in a compact layout.

## Finding channels

MeshCore has no list of channels. The key of a `#` channel is made from its name, so Meshy
tries likely names on the channel messages the radio overhears. Those that fit are listed
under *Join a channel* as *Active near you*. It only listens, and keeps the name, the time
and a count, never the text. The names are in `meshy/channel_names.txt`, and anyone can add
more in the app. Private groups have random keys, so they cannot be found.

## Alerts

**You can play a sound with a message,** so that people notice it. It is no warning system: they may be out, asleep, or
have their computer off, so look at who has answered. Press *Sound*, at the bottom of the box, for one message to your circle. Bulletins have the same.
No label plays one by itself. *I need help* turns the switch on, where you see it, and you can
turn it off again. Before you send, a short orange line says so, with *Hear it* to play it here for a few seconds. The button has a small loudspeaker. So has the message. In other apps it is an exclamation mark: `[HELP!]`, `[WARNING!]`
or just `[!]`.

A home plays it for anyone in its circle: a person it added, or anybody in a group it added, through a group or in private. If the same message comes in two ways, it plays once. Anyone else's message is shown, and stays silent.
Yours plays in the homes that have you in their circle, so agree on that with your people.
A home that has not chosen a circle yet hears its private groups and contacts. The computer that runs Meshy
plays it for three minutes, or from one to five as you choose in *Settings*, *Alerts*, and loudly, even with no page open, and every open page shows the message. It stops when
someone at home presses *I've seen it* or *I got this*, or when its sender takes it back or sends *OK* or *All clear*. A bulletin with a sound is
called an **alert**, and is orange unless you choose another colour.

**A phone only joins in while Meshy is open and its screen is on.** Without the internet, no web page
can wake a locked phone. So leave the computer on, with its volume up. Try it in *Settings*, *Alerts*.

## In a message

What can be pressed is underlined: a `#channel` opens, or offers to join; an `@[Name]`, or the name
above a message in a channel, shows which of your contacts uses that name, and lets you mention them;
two numbers such as `49.2827, -123.1207` show how far that is, and a pin on the map; and web
addresses, email addresses, phone numbers and MeshCore links do what they say. Web links need the
internet.

**What was really sent.** Meshy draws some messages in another way than they were sent (*Meshy Markup*, for what was typed as *Meshy Markdown*, such as `[OK] Home by six`): labels, hellos, invitations, how a message arrived, the name in front. Press *Aa* at the top of a chat to see the exact words of all its messages, as other apps show them. Press it again to go back. Each device remembers it for each chat.

**Is their radio on?** On the page of a person, *Check their radio* asks it. It answers by itself, with its battery, and with its place if its owner shares that (MeshCore calls it a telemetry request). Radios only answer whom their owner allows. So no answer can mean that it is off, out of reach, or not allowed to answer you: it says nothing about the person.
**Check all radios**, in *Who gets it* on the page of your circle, asks everyone in your circle, one after the other. Below each name it says when their radio answered, with its battery, or that it did not and when it last did.
Yours can answer your circle, too. Meshy tells you so when you first choose your circle, and the page of your circle says how it is. The switch is in *Settings*: **Allow my circle to check my radio**, which *Advanced* calls *Allow telemetry requests from my circle*. Leave it on if you can: in an emergency it shows them that your radio works. It tells your circle that the radio is on, and its battery, and never where you are. Somebody who leaves your circle can no longer ask.

**People in a group.** The button with a number above a group lists everyone you invited and every name
heard there. Press one for their messages in the group and what is known about them. MeshCore has no
member list, so someone who only reads is not on it.

The page about a person lists the groups you share, as far as Meshy can tell, with a link to each, and
*Invite to another group*.

**Me.** Above your people is your own card, and choosing it opens your page: your own name, kept on each device because a home shares one radio,
the radio's name, and your neighbourhood. *Share who I am* sends both to a group or a person as one message:

    I'm Dave: meshcore://contact/add?name=tcpiy&public_key=...&type=1

In Meshy it is a card with *Add to my people*. People in a group need that before they can write to you
alone. Someone who does not have you as a contact cannot read a private message, so show them your code.

**Names.** Several people can write through one radio. The radio puts its own name in front of what it sends to a group or
channel, and Meshy adds the name of who wrote it in parentheses: `Oak Street: (Dave) Home by six`. Meshy shows that as
**Oak Street (Dave)**. Your name is optional and kept on each device: *Me* shows what others read while you type it. Without one, everything only carries the radio's name. Meshy also leaves it out of an ordinary message that has no room
for it. Strangers can read it in an open channel.

Over time Meshy lists who writes from each radio. Press the name at the top of a chat to see them.

**Many contacts at once.** Under *People*, *Add several* and *Remove several* let you tick as many as you like. People
in your circle, and those you have a chat with, are left out of the list to remove.

**Your neighbourhood.** You can give your neighbourhood and city during setup, or later under *Me*. They are the same for
everyone at home. They go in a hello, and with a message if you choose them under *Place*, below the message box: `(Dave) [HELP!] Tree on the road (Kitsilano, Vancouver)`.
That choice stays. A long message drops the city first, then the neighbourhood. *Exact, from my radio* adds the radio's position, for one message only.

**Labels.** *Label*, below the words in the box where you write to your circle, opens the list: *I need help*, *I'm OK* and the others. Pressing one says something about this message and sends nothing; press it again to take it off. A label can go without any words. Beside it are your place, if you like, and the sound. Below the box you see how the message will look, and the small pigeon changes between that and the plain text. In the message it looks like this: `Oak Street: (Dave) [OK] Home by six`. Meshy shows it with its colour and picture. In *Advanced*, *Settings*, *Labels and bulletins*, you choose which labels and which pins for bulletins everyone at home
is offered: the *Emergency* set, the *Protest* set, or your own. *OK* and *HELP* are always there, and you always see every label that others send.
**A Meshy from before 2027 does not know this form:** it shows the message as plain text and plays no sound, so update everyone's.

**Coordinates.** In *Basic*, *Show on a map* below them opens a small map with a pin, inside the message. Pressing the numbers shows how far away that is and in which direction. On a phone, *Open in this phone's map app*
opens it there. *Advanced* can also show it on Meshy's map.

**Say hello.** At the end of setup Meshy recommends `#meshy`, an open channel for people who use Meshy. You can join and
introduce yourself, only join, or do neither:

    HELLO - Dave, Mount Pleasant, Vancouver: New on Meshy

Meshy shows that as a card, with *Say hello back* and, if your radio heard theirs, *Add to my people*. Anyone nearby can read
the channel, so never give your address there.

**Invitations.** Under a group's name you see who you invited and who has not shown up yet; the list has
*Invite again*. That is what your radio saw, not proof: whoever only reads stays there until they write.
When someone invites you, it is at the top of your chats until you join or say *Not now*. After joining,
a hello waits in the message box, because MeshCore does not tell them that you came in.

**Replies.** MeshCore only sends the name that a reply is for, not which message. Meshy shows the latest
message of that name before the reply above it; press it to go there. That is a guess: your radio may
have missed the one that was meant. Press any *@name* for their latest messages in the chat, and to
highlight them all.

On the page of your circle, what they wrote and you have not answered is at the top, with *Got it* and *Reply*. The middle of the
circle opens all of the last three days. The first time, *Got it* shows what it will send; after that it sends at once, unless you
untick *Don’t show this again*. *Settings*, *Tips* brings that explanation back.

**Got it** is below messages with a label, those that ask for it, and the newest one. For any other, press the message. It chooses that message. Choose several, or *Add all new*, and send one short answer
for all of them. You see the exact message first, and nothing goes out until you press *Send*. Its sender sees *Got by Bob*. Others read `GOT IT - 3 messages from Alice [k3f9a2bq07xw]`,
where every four characters stand for one message. Tick *Ask them to confirm* when it matters.
It is for private messages and groups. In an open channel everyone shares the airtime, so *Got it*,
*I got this* and *Ask them to confirm* are not offered there, unless you turn them on under All
settings; and then not after three answers. An alert can always be answered. Nothing is ever sent by itself.

**How it arrived** (*Advanced*). One line below a message has its time, the signal and the hops. Press those for the whole way: signal, route, distance, and the map. *Tell them how it arrived* there sends its sender hops, signal,
repeaters, distance, and your place if you choose so. In Meshy it is a card, a sign on the map with
the way drawn, and a line below the message that it is about. Others read:

    TELEMETRY - Stanley Park: heard @[Alice] at 15:26 (k3f9), 5 hops, SNR -5 dB, via 8e>a1>2c | 6h

**Passed on by a repeater.** The small mast below a message of yours lights up when your radio heard a repeater send it on, so it got
out, with a number if there were several. It is dim until then. Press it for which ones, how well you heard them and how far away they are. It costs nothing. It does not mean that anyone read it, and not hearing it proves nothing.

## Finding a message

At the *Advanced* level, the funnel above a chat looks for words or a name in its whole
history, and filters or sorts by distance. That is the distance to a bulletin's place, or to the
radio of the person you write with. In a channel nobody can be sure who is writing, so there it
is the first repeater known to have passed the message on. The filter stays on when you open
another chat. *Clear* empties it, and the cross closes it. Many messages have no known distance.

A channel you left disappears if it has no messages. Otherwise it is under *Left*, where its
menu can delete its history.

## Rooms and sensors

At the *Advanced* level, *My equipment* lists the repeaters, rooms and sensors that you use, each in a
part of their own. A room that you are logged in to is also among your chats.
Open one and log in with the password from its owner. A room then sends the posts you
missed; press *Log in* again later to catch up. A sensor answers when you press *Get
readings*. The plus beside *Rooms* or *Sensors*, on *My equipment*, lists those that your radio heard, takes a link, and
explains how to make one of your own on a second radio. *Remove this room* is at the bottom of its page: hold it for 3 seconds, until it is full of colour. The password is kept in the database on your PC. No answer can mean a wrong
password or too great a distance: the radio cannot tell which. A room keeps its latest 32
posts.

**A room you look after:** log in with its admin password. *My equipment* then shows its battery,
signal and posts. You can change its name, place, power and the password for everyone, let people read without one,
make it announce itself, set its clock and restart it. A new password does not send away those who are in already.
Meshy does not show who is in: the room only tells that about its admins. This has only been tried with the simulated radio.

## A repeater you look after

*Advanced* has the same list as *Basic*, in rows with more facts, with *New* first (people, your groups, and wherever you were mentioned; an open channel keeps its count in its own part), and a row for everything in the side panel. *My equipment* has a card for your radio and each repeater, and *Rooms* and *Sensors* have
rows of their own. Press a card to see its page there: figures and live traffic for the active radio, or how a repeater, room or sensor is. The next time, the same one is open. Each page also shows the settings that are stored on it. *Edit settings*, or the gear on its card, leads one step deeper to change them, and the arrow at the top back to the page. To add a repeater, press the plus beside *My equipment*, and log in
with its admin password. Its page begins with whether it **repeats**, and a switch for it. One that does not repeat is orange there and on its card, because it looks like any other and passes nothing on. Below are its battery
and traffic, and a card for each radio that it hears: what it says itself, and how many messages came to you that way. Then you can
make it announce itself, set its clock and restart it. Its name, place and transmit power are behind the gear on its card. It all goes over the air, so your radio must be able to reach it, and
each request can take a minute.

Meshy leaves out what could put it out of reach for good: its frequency, its password and
switching it off. Do those with a cable.

## Bulletins

A bulletin is a name on a pin: *Road closed*, *Free soup*, *Power is out*. Press *Add a bulletin* on the
map, or under the three dots beside *Bulletins* (*Advanced*), type the name, and send it. *Where is it?* opens a small map
to tap the place on. You can choose another pin; the page behind those three dots also says which there are. *Play a sound* is off until you turn it on. *More options* has a colour, how far it reaches, how
long it holds (a day, unless you change it), details and the place in words.

**In *Basic* they are to read**, in a short list on the first screen: *Road closed, 1.2 km north-east of you, until
18:00*. Alerts are at the top. Press one for the details, *I got this* or its chat. One with a place has *Show on a map*. *Basic* has
no form to add one: a message with the label *Heads up* tells your people. The distance is from your radio, if it has a position.

In the MeshCore app it is a normal sentence:

    NOTICE - Map pin: Road closed | 24h @49.281,-123.120
    ALERT - Main St: Flooding (warning), red, within 1 km, move uphill | 24h
    NOTICE - Map pin: Road half open, formerly Road closed | 3h @49.281,-123.120

**Bulletins are Meshy's own feature, not MeshCore's**, but each one is an ordinary message.
Someone with only the MeshCore app misses nothing that was said. They see that sentence, a new
sentence when it changes, `NOTICE - Map pin, Road closed: no longer applies | ended` when it is removed,
and `GOT IT - NOTICE - Map pin, Road closed: thanks, Ann` when someone confirms it. They do not get the
card, the map or the buttons, and earlier messages stay in their chat.

Anyone can also type one by hand. The shape is described in `meshy/bulletins.py`. Nothing
proves who sent a report, so Meshy always shows the name.

**The pins** come from the same list as the labels of messages. *Labels and bulletins* (*Advanced*, *Settings*) says which are offered: the *Emergency*
set, the *Protest* set, which also says how to stay safe, or your own. It holds for everyone at home.

In any chat, *Bulletin* (*Advanced*) beside the message box sends one there. **It is pinned at the top of that chat**, so it
does not scroll away, and always shows how things are now. Press it for the details, *I got this* or *Update*,
and *What changed*, which lists earlier versions. The chat itself gets a line for each change, such as *Ann changed
Road closed: moved 850 m, now reaches about 2 km*. Press that line to open the pinned bulletin. *Aa*
at the top of the chat shows the sentences that were sent. A bulletin leaves the top when it ends or is removed.

Each of your reports shows where it went and what became of it: *Delivered*, *Not confirmed*
(then press *Send again*), or who pressed *I got this*. In an open channel that button is off unless someone turns it on. A group or channel never confirms
by itself, so *Sent* only means that it left your radio. After a while Meshy asks you whether
an open-ended report is still true.

*How far does it reach?* is your own estimate. It is sent as words, such as "within 2 km",
and drawn as a see-through circle if the report has a place on the map.

*Remove it*, on your own report, tells everyone that it no longer applies. You can *Hide*
someone else's on your own screens, but only they can remove it for everyone. Below the bulletins, a small line such as *2 removed* unfolds them, and *Clear all* there takes them off the list for good, with *Undo*. What others may not have heard of yet stays. *Show removed*
lists both kinds for a day or so, and brings back what you hid.

Before 31 December 2026 there were kinds, such as `POWER - Lynn Valley: out | 12h`. Meshy still draws those
when they come in, and adds up what several people say about one place.

A sensor can share its temperature and humidity by itself. Log in to it, press *Share its
weather by itself*, and choose how often: once an hour at most, because everyone shares the
airtime. *Stop* is under *Bulletins*.

## The map

The map shows every radio that shares its position, and needs no internet. A simple map of the
whole world comes with Meshy: shores, borders, and the towns with more than 5,000 people. *Settings*,
*Your area and maps* asks for the nearest town, as setting up does, so that every map
begins there. That stays in Meshy, and is not the place of your radio.

**A map with streets.** The same page offers a ready-made one for everything within 80 km of a city,
mostly 30 to 90 MB, and 21 MB more the first time. Once it is here, it needs no internet. It goes in
`data/maps`. You can have several, and remove any. Is there none for your area? *Ask for a map of my
area* opens a filled-in request on GitHub, which needs a free account there and is public. GitHub
then makes the map, and it is on everybody's list.

The maps are on the release [maps](https://github.com/corilo-dave/meshy/releases/tag/maps). GitHub cuts
them out of the daily file that [Protomaps](https://protomaps.com) makes from OpenStreetMap data
(`tools/map_packs.py`, `tools/map_areas.json`), and makes them anew four times a year. Protomaps asks
others to pass on their own copies, and not to send people to its server. The page must keep the credit it
shows. For a place of your own choice, without GitHub, there is still
`python -m tools.get_maps --box west,south,east,north`.

The map is a panel beside whatever is open: the button next to *Find a name* opens and closes it.
A phone shows it in full. It follows the open chat. You see a line to that person
or room, and the chat's bulletins, and the rest is faint. Routes are only drawn when you ask for one. In
a group, it shows the people you matched or marked. In an open channel it never guesses who
is writing, because anyone can use any name. Press the signal or the hops below a message, and then *Show on the map*, or open
a pinned bulletin, to light it up on the map. One thing is lit at a time. A second click lets it go, and so
do *Clear* and Escape. The small map icon does the same, and opens the map if it is closed. The arrows make the map larger.

*Layers*, on the map, turns off what you don't need: each kind of radio, the bulletins of
each group, channel or person, and the circles. Everything is on again when you open the page.

The simple map is `meshy/static/world.json` and `cities.json`, made by `tools/make_world.py` from
[Natural Earth](https://www.naturalearthdata.com) (public domain) and [GeoNames](https://www.geonames.org)
(CC BY 4.0). The south coast of British Columbia has a finer shoreline, `land.json`
(`tools/make_map.py`): GSHHG 2.3.7 by Wessel and Smith (1996), under the GNU LGPL. None of them is
made for navigation, and they leave out small islands, inlets and rivers.

## Hops and distances

Channel messages carry the start of the key of every repeater they passed. Meshy looks
these up among the repeaters the radio knows or has heard announce, and measures between
the positions they share. The rest are drawn dashed. More can be matched over time,
because repeaters announce themselves every so often: by default every 12 to 47 hours,
depending on their firmware. Private messages do not carry
this list, so they show at most a count.

## Choices the spec left open

- Signal strength is shown in words by how far it is above the weakest signal the
  radio can read at its spreading factor: 4, 9 and 14 dB start fair, good and strong.
  For a message that came through repeaters, it is the last leg only.
- The access code and the logins are kept in the database, in two extra tables.
  Logins are stored as hashes. Keys of the groups you are in are not stored: they are
  read from the radio when needed. The key in an invite you receive is taken out of the
  message. It is kept until you join, because the radio no longer has the message, and
  is then deleted. To come back after leaving, you need a new invite. A link that
  someone types into a channel, or that you type yourself, stays as it was written.
- Meshy writes connection problems and skipped messages, with the time, to the window
  it runs in. It does not write message texts or keys.
- The simulated radio uses its own file: `meshy.db` becomes `meshy-fake.db`.
- The login cookie is named after `environment` in the config. To run two copies on
  one PC, give them different names there, because browsers share cookies between ports.
- Cancelling a queued message deletes it. Open pages are told with the status
  `cancelled`.
- A message cut off by a lost connection is marked as not confirmed, never resent
  by itself.

## Change a dependency

Edit `requirements.in` or `requirements-dev.in`, then:

    uv pip compile --universal --python-version 3.11 requirements.in -o requirements.txt
    uv pip compile --universal --python-version 3.11 -c requirements.txt requirements-dev.in -o requirements-dev.txt

## Licence

[MIT](LICENSE). The libraries in `meshy/static/vendor` and the ones that Python installs have their own
licences, and so does the shoreline in `land.json` (GNU LGPL). The towns are from GeoNames (CC BY 4.0). Map data is from OpenStreetMap.
