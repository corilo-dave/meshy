# Feedback and replies

The owner’s feedback reaches the coding agent here, and the agent answers here.

**For the coding agent**

- Look here at the start of a session, after pulling `staging`. Work on what is `new`.
- Set each point’s **Status** as you go: `new`, `in progress`, `done`, `question` or `not doing`.
- Write in **Reply**: what you did and the commit, your question, or why not. Push it with the work.
- Keep the numbers and the owner’s points as they are. Push back in a reply.
- Lines marked “Claude’s suggestion” or “Claude’s note” are not the owner’s words. Use your judgment.
- What is decided still goes in `spec.md`. This file is only the conversation about it.
- New feedback goes on top, as a new dated section. This file is public: no names, places,
  radio names, codes or keys.

## 31 December 2026: the Help page

1. Approachable, not a wall of text: covers for the two slideshows, then what MeshCore and Meshy are, then what makes Meshy different, with pictures or parts of the screen.
    - **Status:** done
    - **Reply:** In that order, with drawings from the slideshows and real parts of the screen with made-up people. Long explanations are behind a button, in bars that open.
2. Somebody who doesn’t know this, with little patience, must get what it is worth. Does it do that well?
    - **Status:** done
    - **Reply:** Not at first: it began with buttons for problems, and with the technology. Now it begins with the promise in one sentence and three short lines. Problems are one bar above it.
3. The slideshows might work better as a vertical scroller on phones.
    - **Status:** done
    - **Reply:** Yes: the small words on a slide were about 6 pixels high on a phone. Held upright, it is now a story to scroll, with a title, one line and a picture each, and *Tell me more* for the rest.
4. Build the short story of seven steps.
    - **Status:** done
    - **Reply:** *The night the lights went out*: the phones are dead, one two-way radio still works, Ana writes once, it flies from roof to roof, Grandma June got it, and it is your turn. First under *Help*, and the welcome for whoever sets Meshy up. The two slideshows are below it, *To know more*.
5. How does this fit in with setting up? Someone may want to be walked through it before setting anything up.
    - **Status:** done
    - **Reply:** The welcome now offers three things, one after the other or whichever one likes: see what it is for (the story), try it with pretend people, and set up your own. Trying it is new: a bar at the top leads through three short steps in the simulation, and nothing is sent.
6. “Two-way radio” need not be said every time, as long as it is clear most of the time.
    - **Status:** done
    - **Reply:** Changed in the rules for this project, and the test allows it. The story now says “One small radio still works”.

## 31 December 2026: Meshy without the computer

1. Meshy as an app on the phone that still shows the help, the circle, its history and the practices when the computer is off, with *Go offline* in the bar that says so. No sending.
    - **Status:** done
    - **Reply:** Built without the certificate that phones ask for: the browser keeps the page itself. Tried in a browser on the PC, also closed and opened again with Meshy switched off. Please try it on the phone: use Meshy once, close it, switch the computer’s Meshy off, and open it again.
    - **Tried on an iPhone:** it opens from its icon without the computer. But the help reacted slowly, and no slideshow opened. Each tap asked the computer for a silent sound file and waited for it, and the slideshows were not fully kept. Both are changed; to be tried again.
2. Could the map for the radio’s place be Meshy’s own?
    - **Status:** done
    - **Reply:** It is: the same Protomaps files on the computer. Their streets come from OpenStreetMap, which must be named. It now says “From this computer · © OpenStreetMap”.

## 31 December 2026: the keyboard on a phone

1. With the keyboard open, half of the page is gone and there is an empty space above the keyboard.
    - **Status:** done
    - **Reply:** A bug in Meshy. An iPhone shows a smaller part of the page then, and also moves that part down to the field. Meshy followed the first and not the second. Now the page fills exactly what can be seen, with the field in it. Tried with the same sizes in a browser on the PC, not on an iPhone.

## 31 December 2026: previews, and removing a radio

1. Be able to choose previews, with the same update, and a way back to releases.
    - **Status:** done
    - **Reply:** *Settings*, *New versions*, *Include previews*. You then get whichever is newer. Turn it off, and the next release takes the preview’s place; *Go back now instead* returns to the latest release at once, with a warning.
2. A radio cannot be removed on a phone. Every radio must be removable, back to a clean slate.
    - **Status:** done
    - **Reply:** A bug: while one holds the button, the finger moves a little, and the phone took that for scrolling and ended the press. It holds now, for everything that is removed this way. For a radio that is not active, *Remove this radio* now shows at once, and not only after Meshy tried to reach it. After the last one, Meshy begins again with setting up.

## 31 December 2026: groups, and the pages to manage them

1. Remove the *I need help* button. A message with the right label is enough.
    - **Status:** done
    - **Reply:** Gone. The label is still the first in the list, and still turns the alarm on.
2. Tell people from groups better in the circle: a person is a circle, a group perhaps a set of circles.
    - **Status:** done
    - **Reply:** A group is now three small circles with faces of people in it, everywhere: in the circle, in the lists and on the pages to manage them. Empty circles mean that fewer people were heard there.
3. “Which are in use near me?” should clearly be a toggle, perhaps called “Nearby radios”, with a sentence inside that explains it.
    - **Status:** done
    - **Reply:** A bar with an arrow that opens in place. What it lists are channels and not radios, so it is called *Nearby channels*. The radios that yours heard announce themselves are on the page for people, which now has that title and sentence.
4. For groups, the toggle is “Join with a key”, and opens the fields and a button.
    - **Status:** done
    - **Reply:** Done, in the same way.

## 31 December 2026: connecting a radio on a second computer

1. It was hard to get the radio connected, though the same one was seen without trouble the day before.
    - **Status:** question
    - **Reply:** Not reproduced: the radio was not in reach of the computer that I can test on. Two faults found and fixed that fit. The search left out a radio if Windows missed its name. And after a reset or new firmware, Windows kept an old pairing that no longer worked, and Meshy never offered to make a new one; now there is *Pair it again*. If no radio answers, the page also says that another computer or phone may hold it, and whether Bluetooth works at all. What did the screen say when it failed?

## 31 December 2026: an alarm without a message

1. The phone sometimes sounds the alarm, and not in response to a message.
    - **Status:** done
    - **Reply:** A bug. A phone only lets a page make sounds after a tap, so the first tap after each loading of the page started the alarm file and stopped it at once. If the phone was slow, some of it was heard. The tap now plays a silent file, and the alarm is only loaded when there is one.

## 31 December 2026: groups on the first page

1. Groups appear as circles too early. First me, my circle, then people and channels. Show a group as a regular row, like a person or a channel, and the circle with who received what only after clicking into it.
    - **Status:** done
    - **Reply:** The first page draws only your own circle. Groups are rows between people and channels, marked *My circle* if they are in it. Open a group and its circle is above the messages on a phone, and beside them on a wide screen, in both levels. It makes way while you type, and *Hide the picture* folds it to one line.

## 31 December 2026: review on a phone

### Me page

1. Keep the pigeon picker.
    - **Status:** done
    - **Reply:** Kept as it is.
2. Put the name field above the sample message. Remove the label in parentheses from the sample; it only shows how the name looks.
    - **Status:** done
    - **Reply:** The sample now reads “Oak Street (name): Home by six”, without a label, and follows while you type. It is below the name.
3. Make two clear sections: “In Meshy” (kept in Meshy) and “On the radio” (written to the radio). Make clear beside the radio name what can and can’t be changed.
    - **Status:** done
    - **Reply:** Two cards, *In Meshy* and *On the radio*. Beside the radio’s name it says that you can change it, and that others see it after an announcement. *Not changed here* lists the key, which never changes, and the region, with where to find it.
4. In Meshy: three fields right on the page (my name, my neighbourhood, my city), not a separate form. One *Save* for all, enabled only when something has changed.
    - **Status:** done
    - **Reply:** Three fields on the page with one *Save*, which is off until something changed.
5. On the radio: also show the real fields with their current values.
    - **Status:** done
    - **Reply:** Name, latitude, longitude and the switch to share the place, with their present values and a *Save to the radio* of their own. If the radio is not connected, they can be seen and not changed.
6. Placeholder hints must never look like real values: very subtle, grey and italic, or none.
    - **Status:** done
    - **Reply:** Examples are gone from the fields about yourself and from the first steps. Elsewhere they are smaller, grey and italic, and begin with “Such as:”.
7. **Important to the owner:** the radio’s place needs a map, to view it and to change it.
    - **Status:** done
    - **Reply:** A map on the page. It stands still, so that a thumb can scroll past it. *Change the place* lets you drag it below the pin, and the numbers follow. It shows streets if the street maps are on the PC, and the shoreline if not.

### My circle

8. Keep the “eggs in the basket” setup progress.
    - **Status:** done
    - **Reply:** Kept.
9. “The flock is out since 22:27” was unclear and looked wrong; the owner expected a time that afternoon. Store UTC, show the viewer’s local time and the time since, in hours or days: “since 3:27 pm, 2 hours ago”.
    - Claude’s note from reading the code, not reproduced: this may not be a UTC bug. `drawTwo` in `flock.js` uses `clock()`, which already converts to the browser’s time zone. But it shows a flight for up to two days without naming the day, so 22:27 may have been the evening before. `clock()` is also always 24-hour (`hourCycle: "h23"` in `base.js`), while the owner’s example is “3:27 pm”. Check both, and the time zone the phone’s browser reports.
    - **Status:** done
    - **Reply:** The time was in UTC: 22:27 UTC is 3:27 pm here. Meshy did convert it, to the time zone that the browser reported, so that browser must have said UTC, as some do for privacy or in a remote session. I tested this with a browser set to UTC, not on the phone itself. Such a browser now gets the PC’s time zone. Times follow the device’s own 12- or 24-hour style. The card now says “Sent at 3:27 p.m., 2 hours ago. Waiting for …”, with the day if it was not today.
10. Order: practice and setup, then the circle, then the message area.
    - **Status:** done
    - **Reply:** Practice and setup, then the circle, then the message, at both levels.
11. Save space by making the circle interactive: it shows whether a message is sent or pending. Tap it to see that message or write a new one.
    - Claude’s suggestion, not confirmed by the owner: keep “I need help” visible without an extra tap.
    - **Status:** done
    - **Reply:** On a phone only the circle shows, with the last message and who got it. Press its middle, or *Write a message*, and the form takes its place; after sending, the circle is back and lights up. I took up the suggestion: *I need help* is always below the circle, and opens the form with its label and the alarm on. On a wide screen there is room for both side by side.
12. Message labels: remove “turns the alarm on” from “I need help”, but keep that behaviour. Use an even grid with equal widths and font size, and balance the white and black text so none looks bigger. Consider putting “I need help” first.
    - **Status:** done
    - **Reply:** An even grid, *I need help* first. All words are in the same colour, size and weight, and the colour is on the picture beside them, so none looks bigger. On messages, white words are a little lighter in weight for the same reason. The label still turns the alarm on, and the red note says so.

### First screen

13. Replace “Everything else” with two buttons: a cog for settings, and help, which includes what MeshCore and Meshy are.
    - Claude’s suggestion, not confirmed by the owner: a question mark for help, with setup under the cog.
    - **Status:** done
    - **Reply:** *Settings* (cog) and *Help* (question mark). I followed the suggestion: setting up and changing things are at the top of *Settings*. *Help* has what MeshCore and Meshy are, how circles work, reaching someone, fixing something, and both slideshows.
14. Make the manage links quieter: an ellipsis beside Groups and Channels that opens the manage page, and a plus beside People that covers add and edit.
    - Claude’s suggestion, not confirmed by the owner: finger-sized tap areas and accessible labels.
    - **Status:** done
    - **Reply:** An ellipsis for groups and channels, a plus for people. They are grey, always there, and as large as a fingertip needs.

### Advanced mode

15. Mostly good as it is. Carry over the changes above where they apply, including separate settings and help buttons.
    - **Status:** done
    - **Reply:** The same Me page, order, labels, buttons and icons.
16. My equipment: remove the “More figures” expander. Always show those figures, below the hop chart.
    - **Status:** done
    - **Reply:** Always shown, below the charts.
17. Remove “The active radio” and its name. The colour bar and the information below it are enough.
    - Claude’s suggestion, not confirmed by the owner: show just the name if there are several radios.
    - **Status:** done
    - **Reply:** Gone. With several radios only the name is there, as suggested, because a colour alone does not work for everyone.
18. Give the “Repeaters, rooms and sensors” expander a light background colour.
    - **Status:** done
    - **Reply:** It has the light green of the card beside it.
19. Optional: explore one chart for live traffic and hops.
    - **Status:** question
    - **Reply:** Not built, because you called it optional. The bars of *Live traffic* already show hops, by their shade. My proposal: one chart with a row for each number of hops, a dot for each transmission, the newest at the right, and a larger dot for a stronger signal. It would show at a glance whether you hear neighbours directly or only through repeaters. Shall I make it? It is in `ideas.md` meanwhile.
