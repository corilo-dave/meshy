"""The SQLite database: schema and queries. Times are UTC Unix seconds."""

import hashlib
import json
import re
import secrets
import sqlite3
import time
from collections.abc import Iterable, Sequence
from pathlib import Path

from . import bulletins, receipts
from .radio import Contact

SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS contacts (
    public_key TEXT PRIMARY KEY, name TEXT NOT NULL, type INTEGER NOT NULL,
    last_advert INTEGER NOT NULL,
    hops INTEGER,
    lat REAL,
    lon REAL,
    path TEXT,
    heard_at INTEGER
);
CREATE TABLE IF NOT EXISTS heard_repeaters (
    public_key TEXT PRIMARY KEY, name TEXT NOT NULL, lat REAL, lon REAL
);
CREATE TABLE IF NOT EXISTS nicknames (public_key TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS name_changes (
    id INTEGER PRIMARY KEY, public_key TEXT NOT NULL,
    changed_by TEXT NOT NULL CHECK (changed_by IN ('you', 'radio')),
    old TEXT NOT NULL, new TEXT NOT NULL, at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS found_people (
    public_key TEXT PRIMARY KEY, name TEXT NOT NULL, last_advert INTEGER NOT NULL,
    lat REAL, lon REAL, heard_at INTEGER NOT NULL, type INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('dm', 'channel')),
    title TEXT NOT NULL,
    public_key TEXT,
    channel_slot INTEGER,
    channel_kind TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    last_read_id INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id TEXT NOT NULL REFERENCES conversations (id),
    direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
    sender_name TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL,
    sender_ts INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    status TEXT,
    client_id TEXT UNIQUE,
    error TEXT,
    snr REAL,
    hops INTEGER,
    path TEXT,
    delivered_at INTEGER,
    invite_to TEXT,
    invite TEXT,
    sent_at INTEGER,
    author TEXT
);
CREATE TABLE IF NOT EXISTS logins (
    public_key TEXT PRIMARY KEY, password TEXT NOT NULL, role INTEGER NOT NULL,
    at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS repeater_facts (
    public_key TEXT NOT NULL, what TEXT NOT NULL, facts TEXT NOT NULL, at INTEGER NOT NULL,
    PRIMARY KEY (public_key, what)
);
CREATE TABLE IF NOT EXISTS passed_on (
    message_id INTEGER NOT NULL, repeater TEXT NOT NULL, PRIMARY KEY (message_id, repeater)
);
CREATE TABLE IF NOT EXISTS echo_signals (
    message_id INTEGER NOT NULL, repeater TEXT NOT NULL, snr REAL NOT NULL,
    PRIMARY KEY (message_id, repeater)
);
CREATE TABLE IF NOT EXISTS readings (
    id INTEGER PRIMARY KEY, public_key TEXT NOT NULL, at INTEGER NOT NULL,
    channel INTEGER NOT NULL, type TEXT NOT NULL, value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS hidden_reports (message_id INTEGER PRIMARY KEY);
CREATE TABLE IF NOT EXISTS cleared_reports (message_id INTEGER PRIMARY KEY);
CREATE TABLE IF NOT EXISTS automatic (
    id INTEGER PRIMARY KEY AUTOINCREMENT, public_key TEXT NOT NULL,
    conversation_id TEXT NOT NULL, place TEXT NOT NULL, every INTEGER NOT NULL,
    position TEXT, tried_at INTEGER, problem TEXT
);
CREATE INDEX IF NOT EXISTS readings_of ON readings (public_key, id);
CREATE TABLE IF NOT EXISTS listen_names (name TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS nearby_channels (
    name TEXT PRIMARY KEY, messages INTEGER NOT NULL, first_at INTEGER NOT NULL,
    last_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS invite_keys (group_id TEXT PRIMARY KEY, key TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS group_people (
    conversation_id TEXT NOT NULL, public_key TEXT NOT NULL, name TEXT NOT NULL,
    how TEXT NOT NULL CHECK (how IN ('message', 'qr')),
    invited_at INTEGER NOT NULL, message_id INTEGER, marked_at INTEGER,
    PRIMARY KEY (conversation_id, public_key)
);
CREATE TABLE IF NOT EXISTS group_names (
    conversation_id TEXT NOT NULL, sender_name TEXT NOT NULL, public_key TEXT NOT NULL,
    PRIMARY KEY (conversation_id, sender_name)
);
CREATE UNIQUE INDEX IF NOT EXISTS one_copy ON messages
    (conversation_id, sender_name, sender_ts, text) WHERE direction = 'in';
CREATE INDEX IF NOT EXISTS by_conversation ON messages (conversation_id, id);
CREATE INDEX IF NOT EXISTS by_time ON messages (created_at);
CREATE TABLE IF NOT EXISTS ack_codes (
    code TEXT PRIMARY KEY, message_id INTEGER NOT NULL, created_at INTEGER NOT NULL
);
"""

# Columns added after the first version, for databases made before them
ADDED = (
    ("contacts", "hops", "INTEGER"),
    ("contacts", "lat", "REAL"),
    ("contacts", "lon", "REAL"),
    ("messages", "snr", "REAL"),
    ("messages", "hops", "INTEGER"),
    ("messages", "path", "TEXT"),
    ("messages", "delivered_at", "INTEGER"),
    ("contacts", "path", "TEXT"),
    ("messages", "invite_to", "TEXT"),
    ("messages", "invite", "TEXT"),
    ("messages", "sent_at", "INTEGER"),
    ("messages", "author", "TEXT"),
    ("found_people", "type", "INTEGER NOT NULL DEFAULT 1"),
    ("contacts", "heard_at", "INTEGER"),
)

SESSION_SECONDS = 365 * 24 * 3600


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()

# Settings that are about the radio, and not about the home
OF_RADIO = (
    *("radio_name", "radio_key", "radio_choice", "announced_at", "backup", "invites_declined"),
    *("emergency_target", "emergency_days", "emergency_asked", "circle_sent", "circle_declined"),
)


class Database:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.moves = 0  # how often messages went to another conversation, or away
        self.sql = sqlite3.connect(path, isolation_level=None)
        self.sql.row_factory = sqlite3.Row
        self.sql.execute("PRAGMA journal_mode = WAL")
        # Reading a message deletes it from the radio, so a commit must reach the disk.
        self.sql.execute("PRAGMA synchronous = FULL")
        self.sql.execute("PRAGMA foreign_keys = ON")
        self.sql.execute("PRAGMA secure_delete = ON")  # a deleted key must really go
        self.sql.executescript(SCHEMA)
        for table, column, kind in ADDED:
            if column not in [row["name"] for row in self._all(f"PRAGMA table_info({table})")]:
                self.sql.execute(f"ALTER TABLE {table} ADD COLUMN {column} {kind}")

    def close(self) -> None:
        self.sql.close()

    def _one(self, query: str, *values) -> dict | None:
        row = self.sql.execute(query, values).fetchone()
        return dict(row) if row else None

    def _all(self, query: str, *values) -> list[dict]:
        return [dict(row) for row in self.sql.execute(query, values)]

    # Settings and logins

    def get(self, key: str) -> str | None:
        row = self._one("SELECT value FROM meta WHERE key = ?", key)
        return row["value"] if row else None

    def set(self, key: str, value: str) -> None:
        self.sql.execute("INSERT OR REPLACE INTO meta VALUES (?, ?)", (key, value))

    def forget_radio(self) -> None:
        """All that is about one radio. In the first database the logins and the settings of
        the home stay (radios.py)."""
        tables = self._all("SELECT name FROM sqlite_master WHERE type = 'table'")
        names = {row["name"] for row in tables if not row["name"].startswith("sqlite_")}
        self.sql.execute("PRAGMA foreign_keys = OFF")
        try:
            with self._transaction():
                for name in names - {"meta", "sessions"}:
                    self.sql.execute(f"DELETE FROM {name}")
                self.sql.executemany("DELETE FROM meta WHERE key = ?", [(k,) for k in OF_RADIO])
                self.sql.execute("DELETE FROM meta WHERE key LIKE 'added %'")
        finally:
            self.sql.execute("PRAGMA foreign_keys = ON")
        # Until this, the messages could still be read in the file beside it.
        self.sql.execute("PRAGMA wal_checkpoint(TRUNCATE)")

    def new_session(self) -> str:
        token = secrets.token_urlsafe(32)
        now = int(time.time())
        self.sql.execute("DELETE FROM sessions WHERE created_at < ?", (now - SESSION_SECONDS,))
        self.sql.execute("INSERT INTO sessions VALUES (?, ?)", (_hash(token), now))
        return token

    def has_session(self, token: str) -> bool:
        oldest = int(time.time()) - SESSION_SECONDS
        query = "SELECT 1 FROM sessions WHERE token_hash = ? AND created_at >= ?"
        return self._one(query, _hash(token), oldest) is not None

    # People

    def save_contacts(self, contacts: list[Contact]) -> None:
        """Replace the list, and give messages from unknown senders to people now known."""
        before = {c["public_key"]: c for c in self._all("SELECT * FROM contacts")}
        now = int(time.time())

        def heard_at(c: Contact) -> int | None:
            """By this PC's clock, because those of radios are often wrong: a new time in the
            announcement means that a new one came in since the last look."""
            old = before.get(c.public_key)
            if not old:
                return None
            return old["heard_at"] if old["last_advert"] == c.last_advert else now

        with self._transaction():
            for c in contacts:
                old = before.get(c.public_key)
                if c.type == 1 and old and old["name"] != c.name:
                    self._log_name(c.public_key, "radio", old["name"], c.name)
            self.sql.execute("DELETE FROM contacts")
            self.sql.executemany(
                "INSERT OR REPLACE INTO contacts (public_key, name, type, last_advert, hops,"
                " lat, lon, path, heard_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                [
                    (c.public_key, c.name, c.type, c.last_advert, c.hops)
                    + (c.position or (None, None))
                    + (" ".join(c.path), heard_at(c))
                    for c in contacts
                ],
            )
            self.sql.execute(
                "UPDATE conversations SET title = (SELECT name FROM contacts c"
                " WHERE c.public_key = conversations.public_key)"
                " WHERE public_key IN (SELECT public_key FROM contacts)"
            )
            unknown = self._all("SELECT * FROM conversations WHERE kind = 'dm' AND public_key = ''")
            for old in unknown:
                contact = self.contact_by_prefix(old["id"].removeprefix("dm-"))
                if contact:
                    self.moves += 1
                    new = self.open_dm(contact)
                    self.sql.execute(
                        "UPDATE OR IGNORE messages SET conversation_id = ?"
                        " WHERE conversation_id = ?",
                        (new, old["id"]),
                    )
                    self.sql.execute(
                        "UPDATE conversations SET last_read_id = max(last_read_id, ?) WHERE id = ?",
                        (old["last_read_id"], new),
                    )
                    self.sql.execute("DELETE FROM messages WHERE conversation_id = ?", (old["id"],))
                    self.sql.execute("DELETE FROM conversations WHERE id = ?", (old["id"],))

    def _transaction(self):
        self.sql.execute("BEGIN")
        return self.sql  # commits, or rolls back on an exception

    def people(self) -> list[dict]:
        """`last_heard` is the latest sign of their radio: an announcement, a message from
        them, or a message to them that their radio confirmed. 0 means never."""
        now = int(time.time())
        rows = self._all(
            "SELECT c.*, (SELECT value FROM meta WHERE key = 'added ' || c.public_key)"
            " AS added_at, (SELECT max(created_at) FROM messages m WHERE m.direction = 'in'"
            " AND m.conversation_id = 'dm-' || c.public_key) AS last_message_at,"
            " (SELECT max(coalesce(delivered_at, created_at)) FROM messages m WHERE"
            " m.status = 'delivered' AND m.conversation_id = 'dm-' || c.public_key)"
            " AS last_delivered_at, (SELECT max(at) FROM readings r"
            " WHERE r.public_key = c.public_key) AS answered_at"
            " FROM contacts c WHERE type = 1 ORDER BY name"
        )
        for row in rows:
            # An announcement carries the time of their clock, which can be wrong.
            row["last_heard"] = max(
                row["heard_at"] or min(row["last_advert"], now),
                row["last_message_at"] or 0,
                row["last_delivered_at"] or 0,
                row["answered_at"] or 0,
            )
            row["added_at"] = int(row["added_at"]) if row["added_at"] else None
        return self._named(sorted(rows, key=lambda row: -row["last_heard"]))

    def nicknames(self) -> dict[str, str]:
        return {row["public_key"]: row["name"] for row in self._all("SELECT * FROM nicknames")}

    def has_messages(self) -> bool:
        return self._one("SELECT 1 FROM messages LIMIT 1") is not None

    def set_nickname(self, key: str, name: str) -> None:
        """The owner's own name for someone. The radio cannot keep it: each announcement
        from that person puts their radio's name back."""
        row = self._one("SELECT name FROM nicknames WHERE public_key = ?", key)
        old = row["name"] if row else ""
        if name == old:
            return
        with self._transaction():
            self.sql.execute("DELETE FROM nicknames WHERE public_key = ?", (key,))
            if name:
                self.sql.execute("INSERT INTO nicknames VALUES (?, ?)", (key, name))
            self._log_name(key, "you", old, name)

    def _log_name(self, key: str, by: str, old: str, new: str) -> None:
        """An empty name of yours means that their radio's name is used."""
        self.sql.execute(
            "INSERT INTO name_changes (public_key, changed_by, old, new, at)"
            " VALUES (?, ?, ?, ?, ?)",
            (key, by, old, new, int(time.time())),
        )

    def name_changes(self, key: str) -> list[dict]:
        """Latest first."""
        return self._all(
            "SELECT changed_by, old, new, at FROM name_changes WHERE public_key = ?"
            " ORDER BY id DESC LIMIT 50",
            key,
        )

    def _named(self, rows: list[dict], field: str = "name") -> list[dict]:
        """Put nicknames in place of the names that radios give themselves."""
        nicknames = self.nicknames()
        for row in rows:
            row["radio_name"] = row[field]
            row["nickname"] = nicknames.get(row["public_key"], "")
            row[field] = nicknames.get(row["public_key"], row[field])
        return rows

    def save_found(self, person: Contact) -> None:
        """Remember someone who announced themselves. The latest 200 are kept."""
        self.sql.execute(
            "INSERT OR REPLACE INTO found_people"
            " (public_key, name, last_advert, lat, lon, heard_at, type)"
            " VALUES (?, ?, ?, ?, ?, ?, ?)",
            (person.public_key, person.name, person.last_advert)
            + (person.position or (None, None))
            + (int(time.time()), person.type),
        )
        self.sql.execute(
            "DELETE FROM found_people WHERE public_key NOT IN"
            " (SELECT public_key FROM found_people ORDER BY heard_at DESC, rowid DESC LIMIT 200)"
        )

    def save_repeater(self, repeater: Contact) -> None:
        self.sql.execute(
            "INSERT OR REPLACE INTO heard_repeaters VALUES (?, ?, ?, ?)",
            (repeater.public_key, repeater.name, *(repeater.position or (None, None))),
        )

    def repeaters(self) -> list[dict]:
        """Everything that may have passed a message on. Paths name them by the start of
        their key, so that is all a page needs."""
        return self._all(
            "SELECT substr(public_key, 1, 8) AS key, name, lat, lon FROM contacts WHERE type != 1"
            " UNION ALL SELECT substr(public_key, 1, 8), name, lat, lon FROM heard_repeaters"
            " WHERE public_key NOT IN (SELECT public_key FROM contacts)"
        )

    def found(self) -> list[dict]:
        """People, rooms and sensors heard that are not contacts yet, latest first."""
        return self._named(
            self._all(
                "SELECT * FROM found_people WHERE public_key NOT IN"
                " (SELECT public_key FROM contacts) ORDER BY heard_at DESC, rowid DESC"
            )
        )

    # Rooms and sensors

    def devices(self) -> list[dict]:
        """Without their passwords, which never leave this PC's own database. Repeaters are
        only here once the owner logged in to them."""
        rows = self._all(
            "SELECT c.*, l.role, l.at AS logged_in_at FROM contacts c LEFT JOIN logins l"
            " ON l.public_key = c.public_key WHERE c.type IN (3, 4)"
            " OR (c.type = 2 AND l.at IS NOT NULL) ORDER BY c.type, c.name"
        )
        for row in rows:
            row["latest"] = self.latest_readings(row["public_key"])
            row["facts"] = self.repeater_facts(row["public_key"]) if row["type"] in (2, 3) else {}
            row["brought"] = self.brought_by(row["public_key"]) if row["type"] == 2 else []
        return rows

    def brought_by(self, key: str) -> list[dict]:
        """From whom a repeater passed on what we received in the last week, by the way that those
        messages took: proof of what it hears. Ways name a repeater by the start of its key, in
        one to three bytes. One byte fits too many to say that it was this one."""
        rows = self._all(
            "SELECT path, created_at FROM messages WHERE created_at > ? AND direction = 'in'"
            " AND path LIKE ? ORDER BY created_at DESC LIMIT 2000",
            int(time.time()) - 7 * 86400,
            f"%{key[:4]}%",
        )
        found: dict[str, dict] = {}
        for row in rows:
            way = row["path"].split()
            at = next((i for i, one in enumerate(way) if len(one) > 2 and key.startswith(one)), 0)
            if not at:
                continue  # not in it, or it heard the sender directly
            start = way[at - 1]
            same = next((k for k in found if k.startswith(start) or start.startswith(k)), start)
            one = found.pop(same, {"messages": 0, "at": row["created_at"]})
            one["messages"] += 1
            longest = max(same, start, key=len)
            found[longest] = one
        return [{"start": start, **one} for start, one in found.items()]

    def repeater_facts(self, key: str) -> dict:
        rows = self._all("SELECT * FROM repeater_facts WHERE public_key = ?", key)
        return {row["what"]: {**json.loads(row["facts"]), "at": row["at"]} for row in rows}

    def save_repeater_facts(self, key: str, what: str, facts: dict) -> None:
        self.sql.execute(
            "INSERT OR REPLACE INTO repeater_facts VALUES (?, ?, ?, ?)",
            (key, what, json.dumps(facts), int(time.time())),
        )

    def manageable(self) -> list[dict]:
        """The repeaters that this radio has the full key of."""
        return self._all(
            "SELECT public_key, name, lat, lon, hops, last_advert FROM contacts"
            " WHERE type = 2 ORDER BY name"
        )

    def login(self, key: str) -> dict | None:
        return self._one("SELECT * FROM logins WHERE public_key = ?", key)

    def save_login(self, key: str, password: str, role: int) -> None:
        values = (key, password, role, int(time.time()))
        self.sql.execute("INSERT OR REPLACE INTO logins VALUES (?, ?, ?, ?)", values)

    def forget_login(self, key: str) -> None:
        self.sql.execute("DELETE FROM logins WHERE public_key = ?", (key,))
        self.sql.execute("DELETE FROM repeater_facts WHERE public_key = ?", (key,))

    def save_readings(self, key: str, readings: Iterable[dict]) -> None:
        now = int(time.time())
        with self._transaction():
            self.sql.executemany(
                "INSERT INTO readings (public_key, at, channel, type, value)"
                " VALUES (?, ?, ?, ?, ?)",
                [(key, now, r["channel"], r["type"], json.dumps(r["value"])) for r in readings],
            )
            self.sql.execute(
                "DELETE FROM readings WHERE public_key = ? AND id NOT IN (SELECT id FROM readings"
                " WHERE public_key = ? ORDER BY id DESC LIMIT 2000)",
                (key, key),
            )

    def readings(self, key: str) -> list[dict]:
        """Oldest first."""
        rows = self._all(
            "SELECT at, channel, type, value FROM readings WHERE public_key = ? ORDER BY id", key
        )
        return [{**row, "value": json.loads(row["value"])} for row in rows]

    def automatic(self) -> list[dict]:
        """Sensors whose weather is shared by itself."""
        rows = self._all("SELECT * FROM automatic ORDER BY id")
        return [{**r, "position": json.loads(r["position"] or "null")} for r in rows]

    def save_automatic(
        self,
        key: str,
        conversation: str,
        place: str,
        every: int,
        position: tuple[float, float] | None,
    ) -> None:
        """One for each sensor and conversation. A new one replaces the old one."""
        with self._transaction():
            self.sql.execute(
                "DELETE FROM automatic WHERE public_key = ? AND conversation_id = ?",
                (key, conversation),
            )
            self.sql.execute(
                "INSERT INTO automatic (public_key, conversation_id, place, every, position)"
                " VALUES (?, ?, ?, ?, ?)",
                (key, conversation, place, every, json.dumps(position) if position else None),
            )

    def tried_automatic(self, id: int, at: int, problem: str | None) -> None:
        self.sql.execute(
            "UPDATE automatic SET tried_at = ?, problem = ? WHERE id = ?", (at, problem, id)
        )

    def delete_automatic(self, id: int) -> None:
        self.sql.execute("DELETE FROM automatic WHERE id = ?", (id,))

    def latest_of_all(self) -> dict[str, list[dict]]:
        """The latest readings of everything that ever gave some, at once: there can be hundreds
        of people, and asking for each took longest of all."""
        found: dict[str, list[dict]] = {}
        for row in self._all(
            "SELECT r.public_key, r.at, r.channel, r.type, r.value FROM readings r JOIN"
            " (SELECT public_key, max(at) AS at FROM readings GROUP BY public_key) latest"
            " ON latest.public_key = r.public_key AND latest.at = r.at ORDER BY r.id"
        ):
            key = row.pop("public_key")
            found.setdefault(key, []).append({**row, "value": json.loads(row["value"])})
        return found

    def latest_readings(self, key: str) -> list[dict]:
        rows = self._all(
            "SELECT at, channel, type, value FROM readings WHERE public_key = ? AND at ="
            " (SELECT max(at) FROM readings WHERE public_key = ?) ORDER BY id",
            key,
            key,
        )
        return [{**row, "value": json.loads(row["value"])} for row in rows]

    def _author(self, prefix: str) -> str:
        """The name of whoever wrote a room's post. A room only gives 8 characters of a key."""
        if (self.get("radio_key") or "").startswith(prefix):
            return self.get("radio_name") or prefix
        for table in ("contacts", "found_people"):
            found = self._all(f"SELECT * FROM {table} WHERE substr(public_key, 1, 8) = ?", prefix)
            if len(found) == 1:
                return self._named(found)[0]["name"]
        return prefix

    def signed_as(self, message: dict) -> str:
        """The name that the sender's own radio uses, not the one we gave them."""
        for table in ("contacts", "found_people") if message["author"] else ():
            where = f"SELECT name FROM {table} WHERE substr(public_key, 1, 8) = ?"
            found = self._all(where, message["author"])
            if len(found) == 1:
                return found[0]["name"]
        return message["sender_name"] or ""

    def places(self) -> list[dict]:
        """Every contact that shares its position, repeaters included."""
        return self._named(
            self._all("SELECT * FROM contacts WHERE lat IS NOT NULL ORDER BY name")
        )

    def other_contacts(self) -> dict:
        """How many contacts are not people. They only pass messages on."""
        row = self._one(
            "SELECT count(*) FILTER (WHERE type = 2) AS repeaters,"
            " count(*) FILTER (WHERE type = 3) AS rooms FROM contacts"
        )
        return row or {}

    def contact(self, key: str) -> dict | None:
        return self._one("SELECT * FROM contacts WHERE public_key = ?", key)

    def contact_by_prefix(self, prefix: str) -> dict | None:
        return self._one("SELECT * FROM contacts WHERE substr(public_key, 1, 12) = ?", prefix)

    # Conversations

    def open_dm(self, contact: dict) -> str:
        conversation = f"dm-{contact['public_key']}"
        self.sql.execute(
            "INSERT OR IGNORE INTO conversations (id, kind, title, public_key)"
            " VALUES (?, 'dm', ?, ?)",
            (conversation, contact["name"], contact["public_key"]),
        )
        return conversation

    def open_unknown_dm(self, prefix: str) -> str:
        self.sql.execute(
            "INSERT OR IGNORE INTO conversations (id, kind, title, public_key)"
            " VALUES (?, 'dm', ?, '')",
            (f"dm-{prefix}", f"Unknown {prefix}"),
        )
        return f"dm-{prefix}"

    def save_channel(self, id: str, title: str, slot: int, kind: str) -> None:
        self.sql.execute(
            "INSERT INTO conversations (id, kind, title, channel_slot, channel_kind)"
            " VALUES (?, 'channel', ?, ?, ?) ON CONFLICT (id) DO UPDATE SET"
            " title = excluded.title, channel_slot = excluded.channel_slot,"
            " channel_kind = excluded.channel_kind, active = 1",
            (id, title, slot, kind),
        )
        self.sql.execute("DELETE FROM invite_keys WHERE group_id = ?", (id,))

    def keep_key(self, group: str, key: str) -> None:
        """Keep the key of an invite until the owner joins. Then the radio has it."""
        self.sql.execute(
            "INSERT OR REPLACE INTO invite_keys SELECT ?, ? WHERE NOT EXISTS"
            " (SELECT 1 FROM conversations WHERE id = ? AND active = 1)",
            (group, key, group),
        )

    def kept_key(self, group: str) -> str | None:
        row = self._one("SELECT key FROM invite_keys WHERE group_id = ?", group)
        return row["key"] if row else None

    def leave_channel(self, id: str) -> None:
        self.sql.execute(
            "UPDATE conversations SET active = 0, channel_slot = NULL WHERE id = ?", (id,)
        )

    def delete_conversation(self, id: str) -> None:
        """All that is known about a channel that was left."""
        inside = "(SELECT id FROM messages WHERE conversation_id = ?)"
        self.moves += 1
        with self.sql:
            tables = ("ack_codes", "hidden_reports", "cleared_reports", "passed_on")
            for table in (*tables, "echo_signals"):
                self.sql.execute(f"DELETE FROM {table} WHERE message_id IN {inside}", (id,))
            for table in ("messages", "group_people", "group_names", "automatic"):
                self.sql.execute(f"DELETE FROM {table} WHERE conversation_id = ?", (id,))
            self.sql.execute("DELETE FROM conversations WHERE id = ?", (id,))

    def listen_names(self) -> list[str]:
        """Channel names the owner added to listen for."""
        return [row["name"] for row in self._all("SELECT name FROM listen_names")]

    def add_listen_name(self, name: str) -> None:
        self.sql.execute("INSERT OR IGNORE INTO listen_names VALUES (?)", (name,))

    def save_nearby(self, name: str, at: int) -> None:
        self.sql.execute(
            "INSERT INTO nearby_channels VALUES (?, 1, ?, ?) ON CONFLICT DO UPDATE SET"
            " messages = messages + 1, last_at = max(last_at, excluded.last_at)",
            (name, at, at),
        )

    def nearby(self, since: int) -> list[dict]:
        return self._all(
            "SELECT * FROM nearby_channels WHERE last_at >= ? ORDER BY last_at DESC", since
        )

    def active_channels(self) -> list[dict]:
        return self._all("SELECT * FROM conversations WHERE kind = 'channel' AND active = 1")

    def conversation(self, id: str) -> dict | None:
        found = self._conversations("WHERE c.id = ?", id)
        return found[0] if found else None

    def conversations(self) -> list[dict]:
        return self._conversations("ORDER BY coalesce(m.id, 0) DESC, c.title")

    def _conversations(self, end: str, *values) -> list[dict]:
        rows = self._all(
            "SELECT c.*, m.id AS message_id, (SELECT count(*) FROM messages u"
            " WHERE u.conversation_id = c.id AND u.direction = 'in' AND u.id > c.last_read_id"
            " AND u.text NOT GLOB 'GOT IT - *]')"  # it is shown with the message it is about
            " AS unread FROM conversations c LEFT JOIN messages m ON m.id ="
            " (SELECT max(id) FROM messages WHERE conversation_id = c.id) " + end,
            *values,
        )
        for row in rows:
            row["last_message"] = self.message(row.pop("message_id"))
        return self._named(rows, "title")

    def read_to(self, id: str) -> int:
        row = self._one("SELECT last_read_id FROM conversations WHERE id = ?", id)
        return row["last_read_id"] if row else 0

    def mark_read(self, id: str, message_id: int) -> None:
        self.sql.execute(
            "UPDATE conversations SET last_read_id = max(last_read_id, min(?,"
            " (SELECT coalesce(max(id), 0) FROM messages WHERE conversation_id = ?)))"
            " WHERE id = ?",
            (message_id, id, id),
        )

    # Messages

    def message(self, id: int | None) -> dict | None:
        found = self._messages("WHERE id = ?", id)
        return found[0] if found else None

    def message_by_client(self, client_id: str) -> dict | None:
        found = self._messages("WHERE client_id = ?", client_id)
        return found[0] if found else None

    def _messages(self, end: str, *values) -> list[dict]:
        rows = self._all("SELECT * FROM messages " + end, *values)
        for row in rows:
            row["invite"] = json.loads(row["invite"]) if row["invite"] else None
            row["service"] = bulletins.read(row["text"])
            row["receipt"] = receipts.read(row["text"])
            row["passed"] = self.passed_on(row["id"]) if row["direction"] == "out" else []
            row["passed_snr"] = self.echo_signals(row["id"]) if row["passed"] else {}
            if row["author"]:
                row["sender_name"] = self._author(row["author"])
        return rows

    def messages(self, conversation: str, before: int | None, limit: int) -> list[dict]:
        """One page, oldest first."""
        return self._messages(
            "WHERE conversation_id = ? AND id < ? ORDER BY id DESC LIMIT ?",
            conversation,
            before if before is not None else 2**62,
            limit,
        )[::-1]

    def passed_on(self, id: int) -> list[str]:
        """The repeaters that we heard passing on a message of ours, by the start of their
        key. It is empty for one that did not say who it is."""
        rows = self._all("SELECT repeater FROM passed_on WHERE message_id = ?", id)
        return [row["repeater"] for row in rows]

    def echo_signals(self, id: int) -> dict[str, float]:
        """How well we heard those of them that reached us themselves, at best."""
        rows = self._all("SELECT repeater, snr FROM echo_signals WHERE message_id = ?", id)
        return {row["repeater"]: row["snr"] for row in rows}

    def add_passed_on(self, id: int, repeaters: Sequence[str], snr: float | None = None) -> bool:
        """True if anything is new. The last one is the repeater that this radio heard."""
        before = self.sql.total_changes
        if snr is not None and repeaters:
            self.sql.execute(
                "INSERT INTO echo_signals VALUES (?, ?, ?) ON CONFLICT DO UPDATE"
                " SET snr = excluded.snr WHERE excluded.snr > snr",
                (id, repeaters[-1], snr),
            )
        for repeater in repeaters:
            self.sql.execute("INSERT OR IGNORE INTO passed_on VALUES (?, ?)", (id, repeater))
        return self.sql.total_changes > before

    def sent_to_channel(self, text: str, sender_ts: int) -> int | None:
        row = self._one(
            "SELECT id FROM messages WHERE direction = 'out' AND sender_ts = ? AND text = ?"
            " AND conversation_id NOT LIKE 'dm-%' ORDER BY id DESC",
            sender_ts,
            text,
        )
        return row["id"] if row else None

    def sent_lately_to(self, start: str, since: int) -> int | None:
        """Our latest private message to someone whose key starts like this."""
        row = self._one(
            "SELECT id FROM messages WHERE direction = 'out' AND conversation_id LIKE ?"
            " AND status != 'queued' AND max(created_at, coalesce(sent_at, 0)) >= ?"
            " ORDER BY id DESC",
            f"dm-{start}%",
            since,
        )
        return row["id"] if row else None

    def lately_in(self, conversation: str, seconds: int) -> list[dict]:
        """The latest thousand, the oldest first."""
        return self._messages(
            "WHERE conversation_id = ? AND created_at > ? ORDER BY id DESC LIMIT 1000",
            conversation,
            int(time.time()) - seconds,
        )[::-1]

    def latest_from(
        self, conversation: str, name: str, own: bool, before: int | None, limit: int
    ) -> list[dict]:
        """What somebody of this name wrote there, the latest first. In a channel a message has
        the name itself, and in a room the start of its author's key."""
        before = before if before is not None else 2**62
        start = "WHERE conversation_id = ? AND id < ? AND "
        if own:
            end = "direction = 'out' ORDER BY id DESC LIMIT ?"
            return self._messages(start + end, conversation, before, limit)
        keys = " UNION ".join(
            f"SELECT substr(public_key, 1, 8) FROM {table} WHERE name = ? COLLATE NOCASE"
            for table in ("contacts", "found_people")
        )
        return self._messages(
            f"{start}direction = 'in' AND CASE WHEN coalesce(author, '') = ''"
            f" THEN trim(sender_name) = ? COLLATE NOCASE ELSE author IN ({keys}) END"
            " ORDER BY id DESC LIMIT ?",
            *(conversation, before, name, name, name, limit),
        )

    def find_messages(self, conversation: str, words: str, limit: int) -> list[dict]:
        """The latest that contain every word, in the text or the sender's name, oldest first."""
        each = [re.sub(r"([%_^])", r"^\1", word) for word in words.split()]
        matches = "".join(
            " AND text || ' ' || coalesce(sender_name, '') LIKE ? ESCAPE '^'" for _ in each
        )
        return self._messages(
            f"WHERE conversation_id = ?{matches} ORDER BY id DESC LIMIT ?",
            conversation,
            *(f"%{word}%" for word in each),
            limit,
        )[::-1]

    def add_incoming(
        self,
        conversation: str,
        sender: str,
        text: str,
        sent: int,
        snr: float | None = None,
        hops: int | None = None,
        path: tuple[str, ...] = (),
        invite: dict | None = None,
        author: str = "",
    ) -> dict | None:
        """Save a received message. Returns None if it is a repeat of a saved one. A room's
        post has an `author`, and can be old: the room kept it, with the time it was written."""
        now = int(time.time())
        written = sent if author and now - 90 * 24 * 3600 < sent < now else now
        added = self.sql.execute(
            "INSERT OR IGNORE INTO messages"
            " (conversation_id, direction, sender_name, text, sender_ts, created_at, snr, hops,"
            " path, invite, author) VALUES (?, 'in', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (conversation, sender, text, sent, written, snr, hops, " ".join(path))
            + (json.dumps(invite) if invite else None, author or None),
        )
        return self.message(added.lastrowid) if added.rowcount else None

    def raw_links(self) -> list[dict]:
        """Received private messages with a channel link that was never looked at."""
        return self._messages(
            "WHERE direction = 'in' AND invite IS NULL AND conversation_id LIKE 'dm-%'"
            " AND text LIKE '%meshcore://channel/add%'"
        )

    def invites_received(self) -> list[dict]:
        """Those in private messages, the latest first. In a channel anyone could post one."""
        return self._messages(
            "WHERE direction = 'in' AND invite IS NOT NULL AND conversation_id LIKE 'dm-%'"
            " ORDER BY id DESC LIMIT 50"
        )

    def latest_id(self, conversation: str) -> int:
        where = "SELECT coalesce(max(id), 0) AS id FROM messages WHERE conversation_id = ?"
        return self._one(where, conversation)["id"]

    def replace_link(self, id: int, text: str, invite: dict | None, key: str) -> None:
        if not invite:
            return
        if key:
            self.keep_key(invite["group"], key)
        self.sql.execute(
            "UPDATE OR IGNORE messages SET text = ?, invite = ? WHERE id = ?",
            (text, json.dumps(invite), id),
        )

    def _next_timestamp(self, conversation: str) -> int:
        """Now, or later: no two sent messages in a conversation may share a time."""
        last = self._one(
            "SELECT max(sender_ts) AS ts FROM messages"
            " WHERE conversation_id = ? AND direction = 'out'",
            conversation,
        )
        return max(int(time.time()), (last["ts"] or 0) + 1)

    def add_outgoing(
        self, conversation: str, text: str, client_id: str, invite_to: str | None = None
    ) -> dict:
        """`invite_to` is the group that an invite is for. The key itself is never saved."""
        added = self.sql.execute(
            "INSERT INTO messages (conversation_id, direction, text, sender_ts, created_at,"
            " status, client_id, invite_to) VALUES (?, 'out', ?, ?, ?, 'queued', ?, ?)",
            (conversation, text, self._next_timestamp(conversation), int(time.time()))
            + (client_id, invite_to),
        )
        return self.message(added.lastrowid)

    def requeue(self, message: dict) -> None:
        self.sql.execute(
            "UPDATE messages SET status = 'queued', error = NULL, sender_ts = ? WHERE id = ?",
            (self._next_timestamp(message["conversation_id"]), message["id"]),
        )

    def set_status(self, id: int, status: str, error: str | None = None) -> None:
        self.sql.execute(
            "UPDATE messages SET status = ?, error = ? WHERE id = ?", (status, error, id)
        )
        if status in ("sent", "delivered"):
            now = int(time.time())
            self.sql.execute(f"UPDATE messages SET {status}_at = ? WHERE id = ?", (now, id))

    def starting_with(self, words: list[str], since: int) -> list[dict]:
        """Messages to or from anyone that start with one of these, the newest first."""
        either = " OR ".join("substr(text, 1, ?) = ?" for _ in words)
        values = [value for word in words for value in (len(word), word)]
        return self._messages(
            f"WHERE created_at > ? AND ({either}) ORDER BY id DESC LIMIT 500", since, *values
        )

    def sent_labelled(self, word: str) -> list[dict]:
        """Our own messages that may have this label, now or as before, the newest first."""
        return self._messages(
            "WHERE direction = 'out' AND (instr(text, ?) OR instr(text, ?) = 1) ORDER BY id DESC",
            f"[{word}]",
            f"{word} - ",
        )

    def sent_in(self, conversation: str, limit: int) -> list[dict]:
        return self._messages(
            "WHERE direction = 'out' AND conversation_id = ? ORDER BY id DESC LIMIT ?",
            conversation,
            limit,
        )

    def latest_incoming(self, conversation: str, limit: int) -> list[dict]:
        return self._messages(
            "WHERE direction = 'in' AND conversation_id = ? ORDER BY id DESC LIMIT ?",
            conversation,
            limit,
        )

    def maybe_counting(self, conversation: str) -> list[dict]:
        """What came in and may show that this chat is in its sender's circle, the newest first."""
        return self._messages(
            "WHERE direction = 'in' AND conversation_id = ? AND (instr(text, '[TEST]')"
            " OR instr(text, '!]') OR instr(text, '(you are in my circle) ['))"
            " ORDER BY id DESC LIMIT 200",
            conversation,
        )

    def replies(self, message: dict, latest: int) -> list[dict]:
        """What came in after a message really went out. It can have waited for the radio,
        so messages that arrived in between do not count."""
        return self._messages(
            "WHERE direction = 'in' AND conversation_id = ? AND created_at > ?"
            " AND created_at <= ? ORDER BY id LIMIT 100",
            message["conversation_id"],
            message["sent_at"],
            latest,
        )

    def hidden_reports(self) -> frozenset[int]:
        rows = self._all("SELECT message_id FROM hidden_reports")
        return frozenset(row["message_id"] for row in rows)

    def cleared_reports(self) -> frozenset[int]:
        rows = self._all("SELECT message_id FROM cleared_reports")
        return frozenset(row["message_id"] for row in rows)

    def clear_reports(self, ids: list[int], cleared: bool) -> None:
        how = "INSERT OR IGNORE INTO cleared_reports VALUES (?)"
        if not cleared:
            how = "DELETE FROM cleared_reports WHERE message_id = ?"
        with self.sql:
            self.sql.executemany(how, [(id,) for id in ids])

    def unhide_report(self, message_id: int) -> None:
        self.sql.execute("DELETE FROM hidden_reports WHERE message_id = ?", (message_id,))

    def hide_report(self, message_id: int) -> None:
        self.sql.execute("INSERT OR IGNORE INTO hidden_reports VALUES (?)", (message_id,))

    def count_sent(self, status: str, since: int) -> int:
        row = self._one(
            "SELECT count(*) AS n FROM messages WHERE direction = 'out' AND status = ?"
            " AND created_at > ?",
            status,
            since,
        )
        return row["n"]

    def last_delivery(self) -> dict | None:
        """The latest message of ours that someone's radio confirmed."""
        found = self._one(
            "SELECT conversation_id, coalesce(delivered_at, created_at) AS at FROM messages"
            " WHERE status = 'delivered' ORDER BY at DESC, id DESC LIMIT 1"
        )
        if found:
            found["name"] = self.conversation(found["conversation_id"])["title"]
        return found

    def delete_message(self, id: int) -> None:
        self.sql.execute("DELETE FROM messages WHERE id = ?", (id,))
        self.sql.execute("DELETE FROM group_people WHERE message_id = ?", (id,))

    def save_invited(
        self, group: str, person: dict, how: str, message_id: int | None = None
    ) -> None:
        """Remember who the owner invited, and how they did it last."""
        self.sql.execute(
            "INSERT INTO group_people"
            " (conversation_id, public_key, name, how, invited_at, message_id)"
            " VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET name = excluded.name,"
            " how = excluded.how, invited_at = excluded.invited_at,"
            " message_id = excluded.message_id",
            (group, person["public_key"], person["name"], how, int(time.time()), message_id),
        )

    def invited(self, group: str) -> list[dict]:
        return self._named(
            self._all(
                "SELECT * FROM group_people WHERE conversation_id = ? ORDER BY invited_at", group
            )
        )

    def mark_invited(self, group: str, key: str, marked: bool) -> None:
        self.sql.execute(
            "UPDATE group_people SET marked_at = ? WHERE conversation_id = ? AND public_key = ?",
            (int(time.time()) if marked else None, group, key),
        )

    def forget_invited(self, group: str, key: str) -> None:
        self.sql.execute(
            "DELETE FROM group_people WHERE conversation_id = ? AND public_key = ?", (group, key)
        )

    def names_heard(self, group: str) -> list[dict]:
        """Sender names in a group's received messages, the latest first."""
        return self._all(
            "SELECT g.name, g.messages, g.first_at, m.created_at AS last_at, m.hops, m.snr"
            " FROM (SELECT sender_name AS name, count(*) AS messages,"
            " min(created_at) AS first_at, max(id) AS latest FROM messages"
            " WHERE conversation_id = ? AND direction = 'in' AND sender_name != ''"
            " GROUP BY sender_name) g JOIN messages m ON m.id = g.latest ORDER BY m.id DESC",
            group,
        )

    def maybe_signed(self, after: int) -> list[dict]:
        """Received messages that may say who wrote them (writers.py), private and in groups."""
        return self._all(
            "SELECT m.id, m.conversation_id, m.sender_name, m.text, m.created_at, p.name AS radio"
            " FROM messages m JOIN conversations c ON c.id = m.conversation_id"
            " LEFT JOIN contacts p ON p.public_key = c.public_key"
            " WHERE m.id > ? AND m.direction = 'in' AND m.author IS NULL"
            " AND (c.kind = 'dm' OR c.channel_kind = 'private')"
            " AND (m.text LIKE '%(%) %' OR m.text LIKE '% - %') ORDER BY m.id",
            after,
        )

    def all_matches(self) -> dict[tuple[str, str], str]:
        rows = self._all("SELECT * FROM group_names")
        return {(row["conversation_id"], row["sender_name"]): row["public_key"] for row in rows}

    def matches(self, group: str) -> list[dict]:
        """Which contact the owner said each name is."""
        return self._named(
            self._all(
                "SELECT n.sender_name, n.public_key, coalesce(c.name, p.name, 'Someone removed')"
                " AS name FROM group_names n LEFT JOIN contacts c ON c.public_key = n.public_key"
                " LEFT JOIN group_people p ON p.public_key = n.public_key"
                " AND p.conversation_id = n.conversation_id WHERE n.conversation_id = ?",
                group,
            )
        )

    def set_match(self, group: str, name: str, key: str) -> None:
        self.sql.execute(
            "DELETE FROM group_names WHERE conversation_id = ? AND sender_name = ?", (group, name)
        )
        if key:
            self.sql.execute("INSERT INTO group_names VALUES (?, ?, ?)", (group, name, key))

    def next_queued(self, conversation: str) -> dict | None:
        return self._one(
            "SELECT * FROM messages WHERE conversation_id = ? AND status = 'queued'"
            " ORDER BY id LIMIT 1",
            conversation,
        )

    def queued_conversations(self) -> list[str]:
        rows = self._all("SELECT DISTINCT conversation_id FROM messages WHERE status = 'queued'")
        return [row["conversation_id"] for row in rows]

    def fail_unfinished(self) -> list[dict]:
        """Give up on messages that were in progress. They are never resent by themselves."""
        rows = self._all(
            "SELECT m.id FROM messages m JOIN conversations c ON c.id = m.conversation_id"
            " WHERE m.status = 'sending' OR (m.status = 'sent' AND c.kind = 'dm')"
        )
        for row in rows:
            self.set_status(row["id"], "failed", "Interrupted before it was confirmed.")
        return [self.message(row["id"]) for row in rows]

    def add_ack_code(self, code: str, message_id: int) -> None:
        now = int(time.time())
        self.sql.execute("DELETE FROM ack_codes WHERE created_at < ?", (now - 24 * 3600,))
        values = (code, message_id, now)
        self.sql.execute("INSERT OR REPLACE INTO ack_codes VALUES (?, ?, ?)", values)

    def message_for_ack(self, code: str) -> dict | None:
        return self._one(
            "SELECT m.* FROM messages m JOIN ack_codes a ON a.message_id = m.id WHERE a.code = ?",
            code,
        )
