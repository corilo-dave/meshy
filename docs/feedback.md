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

## 31 December 2026: review on a phone

### Me page

1. Keep the pigeon picker.
    - **Status:** new
    - **Reply:**
2. Put the name field above the sample message. Remove the label in parentheses from the sample; it only shows how the name looks.
    - **Status:** new
    - **Reply:**
3. Make two clear sections: “In Meshy” (kept in Meshy) and “On the radio” (written to the radio). Make clear beside the radio name what can and can’t be changed.
    - **Status:** new
    - **Reply:**
4. In Meshy: three fields right on the page (my name, my neighbourhood, my city), not a separate form. One *Save* for all, enabled only when something has changed.
    - **Status:** new
    - **Reply:**
5. On the radio: also show the real fields with their current values.
    - **Status:** new
    - **Reply:**
6. Placeholder hints must never look like real values: very subtle, grey and italic, or none.
    - **Status:** new
    - **Reply:**
7. **Important to the owner:** the radio’s place needs a map, to view it and to change it.
    - **Status:** new
    - **Reply:**

### My circle

8. Keep the “eggs in the basket” setup progress.
    - **Status:** new
    - **Reply:**
9. “The flock is out since 22:27” was unclear and looked wrong; the owner expected a time that afternoon. Store UTC, show the viewer’s local time and the time since, in hours or days: “since 3:27 pm, 2 hours ago”.
    - Claude’s note from reading the code, not reproduced: this may not be a UTC bug. `drawTwo` in `flock.js` uses `clock()`, which already converts to the browser’s time zone. But it shows a flight for up to two days without naming the day, so 22:27 may have been the evening before. `clock()` is also always 24-hour (`hourCycle: "h23"` in `base.js`), while the owner’s example is “3:27 pm”. Check both, and the time zone the phone’s browser reports.
    - **Status:** new
    - **Reply:**
10. Order: practice and setup, then the circle, then the message area.
    - **Status:** new
    - **Reply:**
11. Save space by making the circle interactive: it shows whether a message is sent or pending. Tap it to see that message or write a new one.
    - Claude’s suggestion, not confirmed by the owner: keep “I need help” visible without an extra tap.
    - **Status:** new
    - **Reply:**
12. Message labels: remove “turns the alarm on” from “I need help”, but keep that behaviour. Use an even grid with equal widths and font size, and balance the white and black text so none looks bigger. Consider putting “I need help” first.
    - **Status:** new
    - **Reply:**

### First screen

13. Replace “Everything else” with two buttons: a cog for settings, and help, which includes what MeshCore and Meshy are.
    - Claude’s suggestion, not confirmed by the owner: a question mark for help, with setup under the cog.
    - **Status:** new
    - **Reply:**
14. Make the manage links quieter: an ellipsis beside Groups and Channels that opens the manage page, and a plus beside People that covers add and edit.
    - Claude’s suggestion, not confirmed by the owner: finger-sized tap areas and accessible labels.
    - **Status:** new
    - **Reply:**

### Advanced mode

15. Mostly good as it is. Carry over the changes above where they apply, including separate settings and help buttons.
    - **Status:** new
    - **Reply:**
16. My equipment: remove the “More figures” expander. Always show those figures, below the hop chart.
    - **Status:** new
    - **Reply:**
17. Remove “The active radio” and its name. The colour bar and the information below it are enough.
    - Claude’s suggestion, not confirmed by the owner: show just the name if there are several radios.
    - **Status:** new
    - **Reply:**
18. Give the “Repeaters, rooms and sensors” expander a light background colour.
    - **Status:** new
    - **Reply:**
19. Optional: explore one chart for live traffic and hops.
    - **Status:** new
    - **Reply:**
