"""Builds the weekly activity digest emails."""
from __future__ import annotations

import logging
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Iterable

log = logging.getLogger(__name__)

WINDOW = timedelta(days=7)


@dataclass(frozen=True)
class Event:
    user_id: str
    kind: str
    at: datetime


@dataclass
class Digest:
    user_id: str
    counts: dict[str, int] = field(default_factory=dict)

    @property
    def total(self) -> int:
        return sum(self.counts.values())

    def render(self) -> str:
        lines = [f"You had {self.total} events this week."]
        for kind, count in sorted(self.counts.items(), key=lambda item: -item[1]):
            lines.append(f"  - {kind}: {count}")
        return "\n".join(lines)


class DigestBuilder:
    def __init__(self, now: datetime | None = None, minimum: int = 1) -> None:
        self.now = now or datetime.utcnow()
        self.minimum = minimum

    def recent(self, events: Iterable[Event]) -> list[Event]:
        cutoff = self.now - WINDOW
        kept = []
        for event in events:
            if event.at < cutoff or event.at > self.now:
                continue
            kept.append(event)
        return kept

    def build(self, events: Iterable[Event]) -> list[Digest]:
        grouped: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
        for event in self.recent(events):
            grouped[event.user_id][event.kind] += 1
        digests = [Digest(user_id, dict(counts)) for user_id, counts in grouped.items()]
        result = [d for d in digests if d.total >= self.minimum]
        log.info("built %d digests from %d users", len(result), len(digests))
        return sorted(result, key=lambda d: d.user_id)


async def send_all(digests: list[Digest], mailer, *, dry_run: bool = False) -> int:
    sent = 0
    for digest in digests:
        body = digest.render()
        if dry_run:
            log.info("would send to %s: %s", digest.user_id, body)
            continue
        try:
            await mailer.send(digest.user_id, "Your week", body)
            sent += 1
        except ConnectionError:
            log.exception("could not send digest to %s", digest.user_id)
    return sent
