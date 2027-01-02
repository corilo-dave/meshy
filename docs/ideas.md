# Ideas for later

What Meshy could become. Nothing here is promised or built. This file is public: no names, places,
radio names, codes or keys.

**How it is used**

- The owner can add an idea in any words, or tell the coding agent, who writes it down here.
- When one is chosen, it gets a short plan first, moves to [spec.md](spec.md) once it is decided, and is
  taken out here once it is built.
- “Agent” marks a suggestion that is not the owner’s.
- Two slides show some of these as *not in Meshy yet* (`meshy.html`). Keep them true.

## A family’s hub for being prepared

The owner’s vision: Meshy helps a family to be ready, and the moment something happens it activates
their network.

- **Checklists.** What to do before and during a storm, an earthquake or a long power cut.
- **Emergency kit.** What is in it, where it is, and a reminder when water, food, batteries or medicine
  need changing. Regular upkeep, as with a practice.
- **Have and need.** When something happens, people say what each home has and what it needs, and see it
  together. Today it is a message with *I can help* or *I need help*.
    - Agent: start here. It is closest to what is there, because bulletins already carry structured data.
    - Agent: what one owns is private. Keep the kit at home, and share only what one chooses to.

## Power

- **How long will the laptop last?** The laptop on its battery comes first (decided, see spec.md). Meshy
  could say how many hours are left, and help to agree on times to check in. Agent.
- **A mode that saves power:** a dark, still page, and the radio on for a few minutes each hour. Agent.

## Phones

- **Everything on one Raspberry Pi**, without a radio of its own: a LoRa board on the Pi, MeshCore on the Pi,
  and Meshy beside it (the owner, 2 January 2027).
    - Agent: openHop (github.com/openhop-dev, MIT, formerly pyMC) runs MeshCore on a Pi with an SX1262 board. It
      repeats, and it can also be a companion over the network, in the same protocol that Meshy speaks over USB.
      Read in its source, not tried: it knows the commands that Meshy uses, except taking over another key (a
      backup would not restore into it), and it reports no battery.
    - Agent: what Meshy needs is a third way to connect, over the network. The library has it. openHop can run
      without a radio, so it can be tried before anybody buys a board.
    - Agent: the board has to be SPI and for 915 MHz, with a stable clock (TCXO) for the narrow setting. The
      radio then has no battery, and no phone can use it when the Pi is off. So it does not replace a radio with
      a battery in an emergency.
- **An app for phones**, whose alarm works on a locked phone, and away from home. What is known is in
  spec.md, under “Later: an app for phones”.

## Smaller things

- **Telemetry in the message box** instead of a form of its own. Begun and set aside.
- **One chart for live traffic and hops** (feedback of 31 December, point 19).
- **Posting to a read-only room, and a sensor that reports by itself on request.** See spec.md.
