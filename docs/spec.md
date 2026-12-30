# Meshy: build spec

Dec 29, 2026 · @Dave.

## Goal

Build a simple chat app for a MeshCore radio. A small server runs on a PC next to the radio, and an iPhone uses it from Safari over local Wi-Fi. Once installed, nothing may need the internet.

```text
iPhone (Safari)  --local Wi-Fi, HTTP + WebSocket-->  PC server (Python)  --Bluetooth or USB-->  MeshCore radio  --LoRa-->  mesh
```

This spec is written for a coding agent. **Must** marks a requirement. Where the spec is silent, choose the simplest option that passes the acceptance tests, and record the choice in the README.

### In scope for version 1

- A conversation list holding direct messages and channels, with unread counts.
- Reading and sending text messages, with a clear delivery status on each sent message.
- Starting a direct message with any person the radio already knows.
- Finding people by name, and adding those the radio has heard or who shared a MeshCore link. Showing the owner’s own contact card as a link and QR code. (Added December 2026.)
- Joining a hashtag channel, and creating, joining or leaving a private channel.
- An “Announce me” button, so other people’s radios can discover this one.
- Message history kept on the PC, and automatic recovery when the radio or phone drops off.

### Out of scope

- Native apps, app stores, cloud services and user accounts.
- Telemetry from other nodes, bots, repeater or room-server administration, and saved packet logs. The page does show this radio’s own statistics, the signal and hops of recent transmissions, and an offline street map of radios that share their position.
- Radio setup such as firmware, region, frequency and node name. Do that once with the official MeshCore tools.
- Push notifications. See the limits below.

### Limits the owner should expect

- The phone works only while it can reach the PC over Wi-Fi. The radio stays with the PC.
- The phone gets no alert while it is locked or the page is closed. Background push needs a service worker, which [needs HTTPS](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API), and this app uses plain local HTTP.
- The PC must stay awake. While it is off, the radio holds a limited queue of messages and drops the oldest channel messages first when the queue fills.

## Assumptions

| Topic | Assumed | If it is wrong |
| --- | --- | --- |
| PC | Windows 11, 64-bit | The Python code stays the same. The firewall and start-up steps change. |
| Radio | Any board running MeshCore *companion* firmware | Repeater or room-server firmware will not work. Flash companion firmware first. |
| Radio link | Bluetooth, with USB as a configuration option | Change one setting. USB and Bluetooth are usually separate firmware builds for the same board. |
| Network | A Wi-Fi router with no internet, or a hotspot run by the PC | Only the address the phone opens changes. |
| Users | One owner, perhaps with several phones or browsers | All browsers share one identity: the radio’s. |

Prefer a small router over the PC hotspot. Users [report mixed results](https://learn.microsoft.com/en-us/answers/questions/675210/turn-on-mobile-hotspot-without-any-internet-to-sta) starting Windows Mobile Hotspot with no internet connection. Test this on the actual PC before relying on it.

## Technical design

### Stack

- Python 3.11 or later, with FastAPI and Uvicorn, running as **one process with one worker**. The radio accepts one owner.
- The [`meshcore`](https://github.com/meshcore-dev/meshcore_py) library, pinned to `2.3.25`. Pin every other dependency too.
- SQLite through the standard library, in WAL mode.
- Plain HTML, CSS and JavaScript served by the same process. No Node, no build step, no CDN, no web fonts.
- Disable FastAPI’s `/docs` and `/redoc` pages, because they load files from a CDN.

### Files

```text
meshy/
  __main__.py      start-up, config, prints the phone URL
  config.py        reads config.toml
  db.py            schema and queries
  radio.py         Radio interface, MeshCoreRadio, connection supervisor
  fake_radio.py    FakeRadio for development and tests
  service.py       chat rules: queue, retries, dedupe, unread
  web.py           HTTP routes, WebSocket, access code
  static/          index.html, app.css, app.js, icon.png
tests/
config.example.toml
requirements.txt
README.md
```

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

These were checked on 29 December 2026 against `meshcore` 2.3.25 from PyPI and the current [MeshCore firmware source](https://github.com/meshcore-dev/MeshCore). They have not been tried on the owner’s radio. The library’s GitHub branch already differs from 2.3.25, so read the installed package, not GitHub.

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
7. **Channel senders are only text.** Received channel text looks like `Alice: hello`. Split on the first `": "`. The name is not verified, so never link it to a contact.
8. **Direct messages identify the sender by a 6-byte key prefix** (`pubkey_prefix`, 12 hex characters). Match it to a contact’s `public_key`.
9. **The clock only moves forward.** `set_time` returns `ERROR` if the radio is already ahead of the PC. Log it and carry on.
10. **On Windows, pair the radio in Windows Settings first.** The firmware requires PIN-authenticated pairing, but the Bluetooth library’s Windows pairing only confirms and cannot supply a PIN. Leave out the `pin` argument. The FAQ gives `123456` as the default PIN; a radio with a screen may show its own.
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
- Leaving a channel writes an empty name and 16 zero bytes to its slot. Keep the history, marked read-only.
- Never put channel keys in logs or in general API responses.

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
- Tie the database to the radio’s public key. If a different radio connects, stop and explain rather than mixing histories. The fake radio must use its own database file.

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
| `GET /api/channels/{id}/key` | Show a private channel’s key, to share it |
| `POST /api/advert` | Announce this radio |
| `WS /ws` | Live updates |

- WebSocket events are `radio`, `message`, `message_status`, `conversation` and `contacts`. Each carries the full changed object.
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

**Conversations.** The top bar shows the radio’s name and a status: Connected, Connecting or Radio offline. Each row shows a name, the last message, a time and an unread badge, newest first. A `+` button offers *Message a person*, *Join a channel* and *Create a private channel*. A menu holds *Announce me* and *About*.

**Chat.** Received messages sit on the left and sent ones on the right. Channel messages show the sender’s name. Status appears in words under each sent message. The text box stays above the keyboard and grows to four lines. A counter appears when 30 bytes or fewer remain, and Send is disabled over the limit.

**People.** A searchable list, most recently heard first. If it is empty, explain that people appear after their radio announces itself. If `manual_add_contacts` is on, say that new people must be approved in the official app.

Interface rules:

- Reopening Safari must restore the live connection by itself. When the page becomes visible, reconnect the WebSocket, then reload the state and the open chat.
- If the PC cannot be reached, show “Can’t reach the PC. Check your Wi-Fi.” and keep the draft text.
- Follow new messages only when the reader is already at the bottom. Otherwise show a “New messages” button.
- Use 16-pixel or larger text in inputs so iOS does not zoom, tap targets of at least 44 pixels, safe-area padding, and one dark, military-style theme (the owner’s choice, December 2026).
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

- Install Python and the pinned packages once, while online. Include the steps for installing from a folder of downloaded wheels.
- Pair the radio in Windows Settings, or find its COM port in Device Manager.
- Allow the phone through the firewall, from an administrator PowerShell window:

```powershell
New-NetFirewallRule -DisplayName "Meshy" -Direction Inbound -Protocol TCP -LocalPort 8000 -RemoteAddress LocalSubnet -Action Allow
```

- Turn off sleep while the server runs, and start `start.bat` at sign-in.
- On start-up, print the access code and one `http://<address>:8000` line for each local network address.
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

## Questions for the owner

None of these block steps 2 and 3.

1. Which radio is it, and does it run the Bluetooth or the USB companion firmware?
2. Will the phone and PC share a router, or will the PC run a hotspot?
3. Is there a second MeshCore radio in range for the hardware tests?
