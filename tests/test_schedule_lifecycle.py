import os
import unittest
from datetime import datetime, timedelta, timezone

os.environ.setdefault("YOUTUBE_API_KEY", "unit-test-placeholder")

from scripts.update_schedule import is_live_broadcast, is_within_waiting_room_grace


class LivestreamLifecycleTests(unittest.TestCase):
    def test_stream_is_live_after_actual_start(self):
        self.assertTrue(is_live_broadcast({"actualStartTime": "2026-12-06T10:00:00Z"}))

    def test_stream_is_not_live_before_actual_start(self):
        self.assertFalse(is_live_broadcast({}))

    def test_actual_end_always_overrides_actual_start(self):
        self.assertFalse(is_live_broadcast({
            "actualStartTime": "2026-12-06T10:00:00Z",
            "actualEndTime": "2026-12-06T11:00:00Z",
        }))

    def test_future_waiting_room_is_retained(self):
        now = datetime(2026, 12, 6, 12, tzinfo=timezone.utc)
        self.assertTrue(is_within_waiting_room_grace(now + timedelta(hours=1), now))

    def test_late_waiting_room_is_retained_within_grace(self):
        now = datetime(2026, 12, 6, 12, tzinfo=timezone.utc)
        self.assertTrue(is_within_waiting_room_grace(now - timedelta(hours=11, minutes=59), now))

    def test_late_waiting_room_expires_after_twelve_hours(self):
        now = datetime(2026, 12, 6, 12, tzinfo=timezone.utc)
        self.assertFalse(is_within_waiting_room_grace(now - timedelta(hours=12, seconds=1), now))


if __name__ == "__main__":
    unittest.main()
