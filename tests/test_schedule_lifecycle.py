import os
import unittest
from datetime import datetime, timedelta, timezone

os.environ.setdefault("YOUTUBE_API_KEY", "unit-test-placeholder")

from scripts.update_schedule import is_live_broadcast, is_members_only_content, is_schedule_announcement, is_within_waiting_room_grace, resolve_event_status, is_broadcast_ended, should_preserve_after_api_failure, should_retain_previous_event


class LivestreamLifecycleTests(unittest.TestCase):
    def test_english_members_only_badge_is_excluded(self):
        self.assertTrue(is_members_only_content({"thumbnailBadgeViewModel": {"text": "Members only"}}))

    def test_member_only_marker_is_detected_in_accessibility_metadata(self):
        self.assertTrue(is_members_only_content({"accessibility": {"label": "Members-only live stream"}}))

    def test_japanese_members_only_badge_is_excluded(self):
        self.assertTrue(is_members_only_content({"badge": "メンバー限定"}))

    def test_public_stream_is_not_mistaken_for_members_only(self):
        self.assertFalse(is_members_only_content({"badge": "LIVE", "title": "Free chat with members"}))

    def test_previously_listed_members_only_event_is_not_resurrected(self):
        self.assertFalse(should_retain_previous_event("video1234567", {"video1234567"}))

    def test_previous_public_event_can_still_be_retained(self):
        self.assertTrue(should_retain_previous_event("public123456", {"members1234"}))

    def test_stream_is_live_after_actual_start(self):
        self.assertTrue(is_live_broadcast({"actualStartTime": "2026-12-06T10:00:00Z"}))

    def test_in_progress_premiere_gets_live_status(self):
        self.assertEqual(resolve_event_status(True, "premiere"), "live")

    def test_finished_premiere_is_removed_when_youtube_reports_actual_end(self):
        self.assertTrue(is_broadcast_ended({
            "actualEndTime": "2026-12-31T04:05:00Z"
        }))

    def test_premiere_without_actual_end_is_not_marked_finished(self):
        self.assertFalse(is_broadcast_ended({
            "scheduledStartTime": "2026-12-31T03:00:06Z"
        }))

    def test_future_premiere_remains_upcoming(self):
        self.assertEqual(resolve_event_status(False, "premiere"), "upcoming")

    def test_stream_is_not_live_before_actual_start(self):
        self.assertFalse(is_live_broadcast({}))

    def test_streams_tab_live_badge_can_mark_stream_live_early(self):
        self.assertTrue(is_live_broadcast({}, is_live_badge=True))

    def test_live_badge_does_not_override_actual_end(self):
        self.assertFalse(is_live_broadcast({
            "actualEndTime": "2026-12-06T11:00:00Z"
        }, is_live_badge=True))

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

    def test_explicit_not_a_stream_title_is_excluded(self):
        self.assertTrue(is_schedule_announcement("[NOT A STREAM] WEEKLY SCHEDULE"))

    def test_english_schedule_announcement_is_excluded(self):
        self.assertTrue(is_schedule_announcement("【Iku's Weekly Schedule】"))

    def test_japanese_schedule_announcement_is_excluded(self):
        self.assertTrue(is_schedule_announcement("【 スケジュール】今週の予定です！遊びに来てくださいね！"))

    def test_free_chat_with_schedule_words_is_retained(self):
        self.assertFalse(is_schedule_announcement("Free chat! Weekly Schedule"))

    def test_future_room_is_preserved_when_api_fails(self):
        now = datetime(2026, 12, 6, 12, tzinfo=timezone.utc)
        self.assertTrue(should_preserve_after_api_failure(now + timedelta(hours=1), now))

    def test_overdue_room_is_dropped_when_api_fails(self):
        now = datetime(2026, 12, 6, 12, tzinfo=timezone.utc)
        self.assertFalse(should_preserve_after_api_failure(now - timedelta(minutes=1), now))


if __name__ == "__main__":
    unittest.main()
