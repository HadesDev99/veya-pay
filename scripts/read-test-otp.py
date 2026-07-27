#!/usr/bin/env python3
"""Read the latest test OTP from IMAP without exposing message contents.

Credentials are loaded from the process environment first, then from the
gitignored `.env.test.local` file at the repository root.
"""

from __future__ import annotations

import argparse
import email
import email.message
import email.utils
import imaplib
import os
import re
import ssl
import time
from datetime import datetime, timedelta, timezone
from email.header import decode_header
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
ENV_FILE = ROOT / ".env.test.local"
OTP_PATTERN = re.compile(r"(?<!\d)(\d{6})(?!\d)")


def load_local_env() -> None:
    if not ENV_FILE.exists():
        return
    for raw_line in ENV_FILE.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {'"', "'"}:
            value = value[1:-1]
        os.environ.setdefault(key, value)


def decode(value: str | None) -> str:
    if not value:
        return ""
    chunks: list[str] = []
    for part, charset in decode_header(value):
        if isinstance(part, bytes):
            chunks.append(part.decode(charset or "utf-8", errors="replace"))
        else:
            chunks.append(part)
    return "".join(chunks)


def text_parts(message: email.message.Message) -> str:
    values = [decode(message.get("Subject"))]
    if message.is_multipart():
        parts = message.walk()
    else:
        parts = [message]
    for part in parts:
        if part.get_content_type() not in {"text/plain", "text/html"}:
            continue
        disposition = (part.get("Content-Disposition") or "").lower()
        if "attachment" in disposition:
            continue
        payload = part.get_payload(decode=True)
        if payload:
            values.append(payload.decode(part.get_content_charset() or "utf-8", errors="replace"))
    return "\n".join(values)


def latest_otp(client: imaplib.IMAP4_SSL, since: datetime, sender_filter: str) -> str | None:
    date_filter = since.strftime("%d-%b-%Y")
    criteria = ["SINCE", date_filter]
    if sender_filter:
        criteria.extend(["FROM", f'"{sender_filter}"'])
    status, data = client.uid("search", None, *criteria)
    if status != "OK" or not data or not data[0]:
        return None

    for uid in reversed(data[0].split()[-30:]):
        status, rows = client.uid("fetch", uid, "(RFC822 INTERNALDATE)")
        if status != "OK" or not rows:
            continue
        raw = next((row[1] for row in rows if isinstance(row, tuple)), None)
        if not raw:
            continue
        message = email.message_from_bytes(raw)
        message_date = email.utils.parsedate_to_datetime(message.get("Date")) if message.get("Date") else None
        if message_date and message_date.astimezone(timezone.utc) < since.astimezone(timezone.utc):
            continue
        match = OTP_PATTERN.search(text_parts(message))
        if match:
            return match.group(1)
    return None


def main() -> int:
    load_local_env()
    parser = argparse.ArgumentParser(description="Wait for and print the newest six-digit test OTP.")
    parser.add_argument("--timeout", type=int, default=120, help="Seconds to wait for a new OTP.")
    parser.add_argument("--poll", type=float, default=3, help="Polling interval in seconds.")
    parser.add_argument("--since-minutes", type=int, default=5, help="Only inspect recent messages.")
    parser.add_argument("--sender", default=os.getenv("IMAP_OTP_SENDER", ""), help="Optional sender filter.")
    args = parser.parse_args()

    host = os.environ.get("IMAP_HOST", "imap.gmail.com")
    port = int(os.environ.get("IMAP_PORT", "993"))
    user = os.environ.get("IMAP_USER")
    password = os.environ.get("IMAP_PASS")
    if not user or not password:
        raise SystemExit("Missing IMAP_USER or IMAP_PASS in environment/.env.test.local")

    deadline = time.monotonic() + max(1, args.timeout)
    since = datetime.now(timezone.utc) - timedelta(minutes=max(1, args.since_minutes))
    context = ssl.create_default_context()
    with imaplib.IMAP4_SSL(host, port, ssl_context=context) as client:
        client.login(user, password)
        client.select("INBOX", readonly=True)
        while True:
            otp = latest_otp(client, since, args.sender)
            if otp:
                print(otp)
                return 0
            if time.monotonic() >= deadline:
                raise SystemExit("No recent six-digit OTP found before timeout")
            time.sleep(max(0.5, args.poll))
            client.noop()


if __name__ == "__main__":
    raise SystemExit(main())
