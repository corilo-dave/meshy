# Meshy

A simple chat app for a [MeshCore](https://github.com/meshcore-dev/MeshCore)
radio. A small server runs on the Windows PC next to the radio, and a phone uses
it in the browser over the local network. Once installed, it needs no internet.

**State:** the chat works with the real radio over Bluetooth or USB, and with a
simulated one whose pretend people answer you. The setup guide and the tests by
hand in [docs/spec.md](docs/spec.md) are still to do.

## Run it for development

Needs Python 3.11 or newer.

    python -m venv .venv
    .venv\Scripts\activate          (on Mac or Linux: source .venv/bin/activate)
    pip install -r requirements-dev.txt
    copy config.example.toml config.toml
    python -m meshy

Then open http://localhost:8080/ and enter the access code that the server
prints. The radio is simulated, so no hardware is needed.

For the real radio, set `transport` in `config.toml` to `"ble"` or `"serial"`.
Pair it in Windows Settings first, and disconnect the MeshCore phone app. Meshy
takes waiting messages off the radio, so they no longer reach the phone app.

    ruff check .          code style
    python -m pytest      all tests, including real deployments to a temporary folder

## How changes go live

| Branch | Goes to | Radio | Address |
| --- | --- | --- | --- |
| `staging` | staging | simulated | `http://<PC address>:8001` |
| `main` | production | the real one | `http://<PC address>:8000` |

1. Push to `staging`, or merge a pull request into it. The checks run, then it
   deploys. Try it on the phone.
2. Open a pull request from `staging` to `main`. It is checked, not deployed.
3. Merge it. The checks run again, then production is updated.

Each deployment is installed beside the running copy and started once on a spare
port. Only then does the PC switch to it. If the new copy does not come up, the
old one is put back and the workflow fails. Settings and message history are
never touched.

The PC needs internet during a deployment and at no other time. If the PC is
off, the deployment waits up to 24 hours. After that, use *Re-run failed jobs*, or
*Run workflow* on the Actions page.

## Set up the PC

Once, on the PC that sits next to the radio. Get a copy of this repository there,
open PowerShell with *Run as administrator* in its folder, and run:

    powershell -ExecutionPolicy Bypass -File deploy\setup-pc.ps1

It opens a GitHub page and asks for the token shown there. It then:

- installs Python for all users, if it is missing;
- creates `C:\ProgramData\Meshy`, with one folder each for staging and production;
- starts both copies whenever you sign in to Windows;
- lets devices on the same network reach ports 8000 and 8001;
- installs a GitHub Actions runner, a service that waits for deployments.

Run it again after a change to `deploy/host.py` or `deploy/setup-pc.ps1`. Those
two are not updated by a deployment.

Then turn off sleep in Windows, and pair the radio in Windows Settings. If it is
on USB, set `transport = "serial"` and the port in
`C:\ProgramData\Meshy\production\config.toml`.

**Anyone who can push to this repository can run code on the PC.** Keep the
repository private, and never forward these ports from the internet.

## Check the radio

This shows whether the PC can talk to the radio, without starting the chat. Run it
in a copy of this repository on the PC next to the radio, after the steps in
*Run it for development*. Disconnect the MeshCore phone app first.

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

## Look after the PC

    set M=C:\ProgramData\Meshy\host.py
    py %M% status
    py %M% rollback production      go back to the release before this one
    py %M% pause production         stop it and free the radio
    py %M% resume production

These are for a Command Prompt. The radio accepts one owner at a time. To try the
real radio on staging, pause production, change `transport` in
`C:\ProgramData\Meshy\staging\config.toml`, then pause and resume staging.
Undo all three afterwards.

Each copy writes to `server.log` in its folder.

## Finding people

MeshCore has no directory and no way to ask the mesh for a name. Meshy finds people in
two ways: it remembers everyone whose announcement the radio hears, and it reads the
`meshcore://` links that the MeshCore apps share. Both people need each other as a
contact before direct messages work.

Click a person's name to give them your own. Undo appears for ten seconds, and the
history of names is under *About this person*. Your name is kept in Meshy, tied to their
key, because the radio replaces stored names with each announcement. In channels,
the sender's name is only text that they chose, so your names are not used there.

## The map

The map shows every radio that shares its position, and needs no internet. Download the
maps once, while online:

    python -m tools.get_maps

This puts about 500 MB in `data/maps`: the whole world in little detail, and every
street from Tacoma to Whistler. Add `--box west,south,east,north` for another region.
The files are not committed. For staging or production, copy the `maps` folder into that
copy's `data` folder, such as `C:\ProgramData\Meshy\production\data`. The maps are made by
[Protomaps](https://protomaps.com) from OpenStreetMap data, and the page must keep the
credit it shows.

Without those files, the map falls back to a simple shoreline of the south coast of
British Columbia, `meshy/static/land.json`. `tools/make_map.py` makes it for other areas.

That shoreline is GSHHG 2.3.7 by Wessel and Smith (1996), under the GNU LGPL. It is
not made for navigation, and it leaves out some narrow inlets and rivers.

## Hops and distances

Channel messages carry the start of the key of every repeater they passed. Meshy looks
these up among the repeaters the radio knows or has heard announce, and measures between
the positions they share. The rest are drawn dashed. More can be matched over time,
because repeaters announce themselves about twice a day. Private messages do not carry
this list, so they show at most a count.

## Choices the spec left open

- Signal strength is shown in words by how far it is above the weakest signal the
  radio can read at its spreading factor: 4, 9 and 14 dB start fair, good and strong.
  For a message that came through repeaters, it is the last leg only.
- The access code and the logins are kept in the database, in two extra tables.
  Logins are stored as hashes. Channel keys are never stored: they are read from
  the radio when someone asks to see one.
- The simulated radio uses its own file: `meshy.db` becomes `meshy-fake.db`.
- The login cookie is named after the environment, because browsers share cookies
  between staging and production on the same PC.
- Cancelling a queued message deletes it. Open pages are told with the status
  `cancelled`.
- A message cut off by a lost connection is marked as not confirmed, never resent
  by itself.

## Change a dependency

Edit `requirements.in` or `requirements-dev.in`, then:

    uv pip compile --universal --python-version 3.11 requirements.in -o requirements.txt
    uv pip compile --universal --python-version 3.11 -c requirements.txt requirements-dev.in -o requirements-dev.txt
