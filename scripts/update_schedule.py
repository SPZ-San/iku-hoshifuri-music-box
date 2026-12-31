import json
import os
import time
from datetime import timedelta
import urllib.parse
import urllib.request
import urllib.error
from datetime import datetime, timezone
from pathlib import Path

API_KEY = os.environ["YOUTUBE_API_KEY"]
BASE = "https://www.googleapis.com/youtube/v3/"
CONFIG_PATH = Path("data/talents.json")
OUTPUT_PATH = Path("data/schedule.json")
USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36"
SAMPLE_PREMIERE_ID = "AwsDGI6oNVQ"

# YouTube can surface members-only rooms in public channel tabs. Never publish
# these in the public schedule, regardless of which talent owns the channel.
MEMBERS_ONLY_MARKERS = (
    "members only", "members-only", "member only", "member-only",
    "channel members", "members exclusive", "members-only live",
    "khusus anggota", "khusus member", "anggota channel",
    "メンバー限定", "メンバーのみ", "会員限定", "仅限会员", "僅限會員",
)


def api_get(resource, params):
    query = dict(params)
    query["key"] = API_KEY
    url = BASE + resource + "?" + urllib.parse.urlencode(query)
    request = urllib.request.Request(url, headers={"Accept": "application/json"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            # YouTube Data API 429 usually indicates quota/rate exhaustion.
            # Retrying every talent multiplies the delay without restoring quota.
            if error.code == 429 or error.code not in (500, 502, 503, 504) or attempt == 3:
                raise
            retry_after = error.headers.get("Retry-After")
            try:
                delay = max(2, min(int(retry_after), 30)) if retry_after else 2 ** (attempt + 1)
            except ValueError:
                delay = 2 ** (attempt + 1)
            print("Temporary YouTube API HTTP " + str(error.code) + "; retrying in " + str(delay) + "s.")
            time.sleep(delay)
        except (urllib.error.URLError, TimeoutError) as error:
            if attempt == 3:
                raise
            delay = min(15, 2 ** (attempt + 1))
            print(f"Temporary YouTube API network error: {error}; retrying in {delay}s.")
            time.sleep(delay)


def fetch_channel_page(channel_id, handle, tab="videos"):
    # Fetch either public channel tab with retries for transient failures.
    if tab not in ("videos", "streams"):
        raise ValueError(f"Unsupported YouTube tab: {tab}")
    url = f"https://www.youtube.com/@{handle.lstrip('@')}/{tab}?hl=en"
    request = urllib.request.Request(url, headers={
        "Accept": "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.9",
        "User-Agent": USER_AGENT
    })
    for attempt in range(3):
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                page = response.read().decode("utf-8", errors="replace")
                print(f"YouTube {tab.title()} page HTTP {response.status}; final URL: {response.geturl()}; HTML bytes: {len(page)}")
                return page
        except urllib.error.HTTPError as error:
            if error.code not in (429, 500, 502, 503, 504) or attempt == 2:
                raise
            delay = min(20, 2 ** (attempt + 1))
            print(f"Temporary YouTube {tab} page HTTP {error.code}; retrying in {delay}s.")
            time.sleep(delay)
        except (urllib.error.URLError, TimeoutError) as error:
            if attempt == 2:
                raise
            delay = 2 ** (attempt + 1)
            print(f"Temporary YouTube {tab} page network error: {error}; retrying in {delay}s.")
            time.sleep(delay)


def extract_initial_data(page):
    marker_index = page.find("ytInitialData")
    if marker_index < 0:
        raise RuntimeError("YouTube channel page did not contain ytInitialData.")
    start = page.find("{", marker_index)
    if start < 0:
        raise RuntimeError("Could not locate YouTube initial-data JSON.")
    depth = 0
    in_string = False
    escaped = False
    for index in range(start, len(page)):
        char = page[index]
        if in_string:
            if escaped:
                escaped = False
            elif char == chr(92):
                escaped = True
            elif char == '"':
                in_string = False
            continue
        if char == '"':
            in_string = True
        elif char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                return json.loads(page[start:index + 1])
    raise RuntimeError("YouTube initial-data JSON was incomplete.")


def walk_video_renderers(value):
    if isinstance(value, dict):
        for key, child in value.items():
            if key in ("videoRenderer", "gridVideoRenderer") and isinstance(child, dict):
                yield child
            yield from walk_video_renderers(child)
    elif isinstance(value, list):
        for child in value:
            yield from walk_video_renderers(child)


def is_live_broadcast(live_details, is_live_badge=False):
    """Detect a live stream from API start time or a fresh Streams-tab LIVE badge.

    YouTube's actualEndTime remains authoritative and always prevents a stale
    LIVE badge from reviving a completed broadcast.
    """
    if live_details.get("actualEndTime"):
        return False
    return bool(live_details.get("actualStartTime")) or bool(is_live_badge)


def is_within_waiting_room_grace(start, now, grace=timedelta(hours=12)):
    """Keep late waiting rooms visible, but expire them after a bounded grace period."""
    return start > now or now - start <= grace


def should_preserve_after_api_failure(start, now):
    """Only preserve future waiting rooms when the authoritative API is unavailable."""
    return start > now


def is_schedule_announcement(title):
    """Reject schedule-announcement uploads that YouTube exposes as upcoming videos."""
    text = (title or "").casefold()
    if "[not a stream]" in text:
        return True
    schedule_markers = (
        "weekly schedule",
        "weekly updates",
        "this week's schedule",
        "schedule 11/",
        "schedule 12/",
        "all times in ",
    )
    has_schedule_marker = any(marker in text for marker in schedule_markers)
    has_live_intent = any(marker in text for marker in (
        "free chat", "free talk", "chat", "talk", "livestream", "live stream",
        "stream", "配信", "雑談"
    ))
    if has_schedule_marker and not has_live_intent:
        return True
    if ("スケジュール" in text or "今週の予定" in text) and not has_live_intent:
        return True
    return False


def renderer_text(value):
    if isinstance(value, dict):
        if isinstance(value.get("simpleText"), str):
            return value["simpleText"]
        runs = value.get("runs")
        if isinstance(runs, list):
            return "".join(run.get("text", "") for run in runs if isinstance(run, dict))
    return ""


def is_premiere_renderer(renderer):
    upcoming = renderer.get("upcomingEventData") or {}
    labels = [renderer_text(upcoming.get("upcomingEventText", {}))]
    for overlay in renderer.get("thumbnailOverlays", []) or []:
        status = overlay.get("thumbnailOverlayTimeStatusRenderer", {})
        labels.append(status.get("text", {}).get("simpleText", ""))
    for badge in renderer.get("badges", []) or []:
        labels.append(badge.get("metadataBadgeRenderer", {}).get("label", ""))
    return "premiere" in " ".join(labels).casefold()



def diagnose_sample_premiere(page, data):
    # Inspect the exact sample video through the public Data API and locate
    # its current card shape in ytInitialData without assuming legacy renderers.
    try:
        api_data = api_get("videos", {
            "part": "snippet,liveStreamingDetails,contentDetails",
            "id": SAMPLE_PREMIERE_ID
        })
        items = api_data.get("items", [])
        if items:
            video = items[0]
            snippet = video.get("snippet", {})
            details = video.get("liveStreamingDetails", {})
            print("SAMPLE DATA API: " + json.dumps({
                "id": video.get("id"),
                "title": snippet.get("title"),
                "channelId": snippet.get("channelId"),
                "publishedAt": snippet.get("publishedAt"),
                "liveBroadcastContent": snippet.get("liveBroadcastContent"),
                "scheduledStartTime": details.get("scheduledStartTime"),
                "actualStartTime": details.get("actualStartTime"),
                "actualEndTime": details.get("actualEndTime"),
                "duration": video.get("contentDetails", {}).get("duration")
            }, ensure_ascii=False))
        else:
            print("SAMPLE DATA API: video ID returned no public item.")
    except Exception as error:
        print(f"SAMPLE DATA API diagnostic failed: {error}")

    def locate(value, path="$"):
        if isinstance(value, dict):
            if SAMPLE_PREMIERE_ID in json.dumps(value, ensure_ascii=False):
                yield path, value
                return
            for key, child in value.items():
                yield from locate(child, path + "." + key)
        elif isinstance(value, list):
            for index, child in enumerate(value):
                yield from locate(child, f"{path}[{index}]")

    def walk_lockups(value):
        if isinstance(value, dict):
            model = value.get("lockupViewModel")
            if isinstance(model, dict):
                yield model
            for child in value.values():
                yield from walk_lockups(child)
        elif isinstance(value, list):
            for child in value:
                yield from walk_lockups(child)

    lockups = list(walk_lockups(data))
    print(f"LOCKUP VIEW MODELS: {len(lockups)}")
    for model in lockups:
        raw = json.dumps(model, ensure_ascii=False)
        if SAMPLE_PREMIERE_ID in raw:
            print("SAMPLE LOCKUP MODEL: " + raw[:14000])
            break
    position = page.find(SAMPLE_PREMIERE_ID)
    if position >= 0:
        print("SAMPLE HTML context: " + page[max(0, position - 900):position + 1800])

def walk_lockup_models(value):
    if isinstance(value, dict):
        model = value.get("lockupViewModel")
        if isinstance(model, dict):
            yield model
        for child in value.values():
            yield from walk_lockup_models(child)
    elif isinstance(value, list):
        for child in value:
            yield from walk_lockup_models(child)


def is_members_only_content(value):
    """Detect membership-restricted content from YouTube card metadata and labels."""
    serialized = json.dumps(value, ensure_ascii=False).casefold() if not isinstance(value, str) else value.casefold()
    normalized = serialized.replace("-", " ").replace("_", " ")
    return any(marker in normalized for marker in MEMBERS_ONLY_MARKERS)


def should_retain_previous_event(video_id, excluded_members_only_ids):
    """Do not resurrect a previously listed event after its card is identified as members-only."""
    return video_id not in excluded_members_only_ids


def resolve_event_status(is_live, event_type):
    """Keep an in-progress Premiere visible just like an in-progress livestream."""
    return "live" if is_live else "upcoming"


def is_broadcast_ended(live_details):
    """YouTube's actualEndTime is the authoritative end signal for any room."""
    return bool((live_details or {}).get("actualEndTime"))


def walk_badge_text(value):
    if isinstance(value, dict):
        badge = value.get("thumbnailBadgeViewModel")
        if isinstance(badge, dict) and isinstance(badge.get("text"), str):
            yield badge["text"]
        for child in value.values():
            yield from walk_badge_text(child)
    elif isinstance(value, list):
        for child in value:
            yield from walk_badge_text(child)


def lockup_thumbnail(model):
    sources = (
        model.get("contentImage", {})
        .get("thumbnailViewModel", {})
        .get("image", {})
        .get("sources", [])
    )
    return sources[-1].get("url", "") if sources else ""


def scan_channel_premieres(channel_id, talent, groups, now):
    page = fetch_channel_page(channel_id, talent["handle"])
    data = extract_initial_data(page)
    candidates = {}

    # YouTube migrated channel Videos tabs to lockupViewModel in May 2026.
    # A scheduled card on the Videos tab carries an Upcoming/Premiere thumbnail
    # badge; the Data API supplies its authoritative scheduledStartTime.
    lockup_count = 0
    for model in walk_lockup_models(data):
        if model.get("contentType") != "LOCKUP_CONTENT_TYPE_VIDEO":
            continue
        video_id = model.get("contentId", "")
        if not isinstance(video_id, str) or len(video_id) != 11:
            continue
        if is_members_only_content(model):
            continue
        lockup_count += 1
        badge_text = " ".join(walk_badge_text(model)).casefold()
        if "upcoming" not in badge_text and "premiere" not in badge_text:
            continue
        metadata = model.get("metadata", {}).get("lockupMetadataViewModel", {})
        title = metadata.get("title", {}).get("content", "")
        if is_schedule_announcement(title):
            continue
        candidates[video_id] = {
            "title": title,
            "thumbnail": lockup_thumbnail(model)
        }

    # Retain compatibility with legacy YouTube renderer cards.
    for renderer in walk_video_renderers(data):
        video_id = renderer.get("videoId")
        if not video_id or is_members_only_content(renderer) or not is_premiere_renderer(renderer):
            continue
        upcoming = renderer.get("upcomingEventData") or {}
        start_epoch = upcoming.get("startTime")
        try:
            start = datetime.fromtimestamp(int(start_epoch), tz=timezone.utc)
        except (TypeError, ValueError, OverflowError):
            continue
        if start > now:
            thumbnails = renderer.get("thumbnail", {}).get("thumbnails", [])
            title = renderer_text(renderer.get("title", {}))
            if is_schedule_announcement(title):
                continue
            candidates[video_id] = {
                "title": title,
                "thumbnail": thumbnails[-1].get("url", "") if thumbnails else "",
                "start": start
            }

    found = {}
    candidate_ids = list(candidates)
    for offset in range(0, len(candidate_ids), 50):
        batch = candidate_ids[offset:offset + 50]
        if not batch:
            continue
        details = api_get("videos", {
            "part": "snippet,liveStreamingDetails",
            "id": ",".join(batch)
        })
        for video in details.get("items", []):
            video_id = video.get("id")
            snippet = video.get("snippet", {})
            scheduled = video.get("liveStreamingDetails", {}).get("scheduledStartTime")
            if not scheduled or snippet.get("liveBroadcastContent") != "upcoming":
                continue
            try:
                start = datetime.fromisoformat(scheduled.replace("Z", "+00:00"))
            except (TypeError, ValueError):
                continue
            if start <= now:
                continue
            card = candidates.get(video_id, {})
            title = card.get("title") or snippet.get("title") or f'{talent["name"]} Premiere'
            thumbnail = card.get("thumbnail", "")
            if not thumbnail:
                thumbs = snippet.get("thumbnails", {})
                thumbnail = (thumbs.get("high") or thumbs.get("medium") or thumbs.get("default") or {}).get("url", "")
            found[video_id] = {
                "talentId": talent["id"],
                "talentName": talent["name"],
                "groupId": talent["groupId"],
                "groupName": groups.get(talent["groupId"], talent["groupId"]),
                "talentStatus": talent.get("status", "independent"),
                "title": title,
                "startAt": start.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
                "url": f"https://www.youtube.com/watch?v={video_id}",
                "thumbnail": thumbnail,
                "description": "",
                "eventType": "premiere",
                "isLiveRoom": False
            }

    print(
        f'Scanned {talent["name"]} Videos tab: {lockup_count} lockup cards, '
        f'{len(candidates)} upcoming-badge candidate(s), {len(found)} verified future Premiere(s).'
    )
    if SAMPLE_PREMIERE_ID in found:
        print("SAMPLE CHECK PASSED: " + json.dumps(found[SAMPLE_PREMIERE_ID], ensure_ascii=False))
    elif talent["id"] == "mako-sameshima":
        print(f"SAMPLE CHECK: {SAMPLE_PREMIERE_ID} not found among verified future Premiere cards.")
    return found


def resolve_channel_id(talent):
    if talent.get("channelId"):
        return talent["channelId"]
    handle = talent["handle"].lstrip("@")
    data = api_get("channels", {"part": "id", "forHandle": handle})
    items = data.get("items", [])
    if not items:
        raise RuntimeError(f'Channel not found for {talent["name"]} (@{handle})')
    return items[0]["id"]


def collect_page_candidates(page, talent, groups, now, source_kind, excluded_members_only_ids=None):
    data = extract_initial_data(page)
    candidates = {}
    excluded_members_only_ids = excluded_members_only_ids if excluded_members_only_ids is not None else set()

    for model in walk_lockup_models(data):
        if model.get("contentType") != "LOCKUP_CONTENT_TYPE_VIDEO":
            continue
        video_id = model.get("contentId", "")
        if not isinstance(video_id, str) or len(video_id) != 11:
            continue
        if is_members_only_content(model):
            excluded_members_only_ids.add(video_id)
            continue
        badge_text = " ".join(walk_badge_text(model)).casefold()
        is_live_badge = source_kind == "streams" and "live" in badge_text
        if "upcoming" not in badge_text and "premiere" not in badge_text and not is_live_badge:
            continue
        metadata = model.get("metadata", {}).get("lockupMetadataViewModel", {})
        title = metadata.get("title", {}).get("content", "")
        if is_schedule_announcement(title):
            continue
        candidates[video_id] = {
            "title": title,
            "thumbnail": lockup_thumbnail(model),
            "source": source_kind,
            "badge": badge_text,
            "isLiveBadge": is_live_badge
        }

    for renderer in walk_video_renderers(data):
        video_id = renderer.get("videoId")
        if not video_id:
            continue
        if is_members_only_content(renderer):
            excluded_members_only_ids.add(video_id)
            continue
        upcoming = renderer.get("upcomingEventData") or {}
        start_epoch = upcoming.get("startTime")
        label = " ".join([
            renderer_text(upcoming.get("upcomingEventText", {})),
            *[
                overlay.get("thumbnailOverlayTimeStatusRenderer", {}).get("text", {}).get("simpleText", "")
                for overlay in renderer.get("thumbnailOverlays", []) or []
            ]
        ]).casefold()
        is_live_badge = source_kind == "streams" and "live" in label
        if not start_epoch and "upcoming" not in label and not is_premiere_renderer(renderer) and not is_live_badge:
            continue
        try:
            start = datetime.fromtimestamp(int(start_epoch), tz=timezone.utc) if start_epoch else None
        except (TypeError, ValueError, OverflowError):
            start = None
        is_live_badge = source_kind == "streams" and "live" in label
        if start and start <= now and not is_live_badge:
            continue
        title = renderer_text(renderer.get("title", {}))
        if is_schedule_announcement(title):
            continue
        thumbnails = renderer.get("thumbnail", {}).get("thumbnails", [])
        candidates[video_id] = {
            "title": title,
            "thumbnail": thumbnails[-1].get("url", "") if thumbnails else "",
            "source": source_kind,
            "badge": label,
            "start": start
        }

    return candidates


def main():
    config = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    groups = {group["id"]: group["name"] for group in config["groups"]}
    talents = config["talents"]
    now = datetime.now(timezone.utc)
    candidates = {}
    failed_talent_ids = set()
    excluded_members_only_ids = set()
    previous_events = json.loads(OUTPUT_PATH.read_text(encoding="utf-8")) if OUTPUT_PATH.exists() else []

    # Avoid search.list entirely: it has a separate, small daily request bucket.
    # Read each channel's public Videos and Streams tabs, then verify all candidate
    # video IDs in batched videos.list requests (up to 50 IDs per request).
    for talent in talents:
        channel_candidates = {}
        page_failures = []
        for source_kind in ("videos", "streams"):
            try:
                page = fetch_channel_page("", talent["handle"], source_kind)
                found = collect_page_candidates(page, talent, groups, now, source_kind, excluded_members_only_ids)
                for video_id, card in found.items():
                    # Keep a Streams-tab LIVE signal when the same video also appears in Videos.
                    existing = channel_candidates.get(video_id)
                    if (
                        existing is None
                        or (card.get("isLiveBadge") and not existing.get("isLiveBadge"))
                        or (source_kind == "videos" and not existing.get("isLiveBadge"))
                    ):
                        channel_candidates[video_id] = {**card, "talent": talent}
                print(f"Scanned {talent['name']} {source_kind} tab: {len(found)} verified upcoming/live candidate(s).")
            except Exception as error:
                page_failures.append(f"{source_kind}: {error}")
                print(f"WARNING: Could not scan {talent['name']} {source_kind} tab: {error}")

        if page_failures:
            failed_talent_ids.add(talent["id"])
            print(f"WARNING: Partial channel scan for {talent['name']}: " + "; ".join(page_failures))
        candidates.update(channel_candidates)

    # Re-verify previously published rooms even when YouTube has moved them off its tabs.
    talent_by_id = {talent["id"]: talent for talent in talents}
    previous_by_video = {}
    for old_event in previous_events:
        if is_schedule_announcement(old_event.get("title", "")):
            print(f"Removed non-stream schedule announcement: {old_event.get('title', '')}")
            continue
        video_id = old_event.get("url", "").split("v=")[-1].split("&")[0]
        talent = talent_by_id.get(old_event.get("talentId"))
        if len(video_id) != 11 or not talent:
            continue
        if not should_retain_previous_event(video_id, excluded_members_only_ids):
            print(f"Removed members-only event from public schedule: {old_event.get('title', video_id)}")
            continue
        previous_by_video[video_id] = old_event
        if video_id not in candidates:
            previous_type = old_event.get("eventType", "livestream")
            candidates[video_id] = {
                "title": old_event.get("title", ""),
                "thumbnail": old_event.get("thumbnail", ""),
                "source": "videos" if previous_type == "premiere" else "streams",
                "badge": "premiere" if previous_type == "premiere" else "",
                "isLiveBadge": False,
                "talent": talent,
                "previous": old_event
            }
        else:
            candidates[video_id]["previous"] = old_event
            candidates[video_id]["title"] = candidates[video_id].get("title") or old_event.get("title", "")
            candidates[video_id]["thumbnail"] = candidates[video_id].get("thumbnail") or old_event.get("thumbnail", "")

    verified_events = {}
    candidate_ids = list(candidates)
    returned_video_ids = set()
    failed_video_ids = set()
    for offset in range(0, len(candidate_ids), 50):
        batch = candidate_ids[offset:offset + 50]
        if not batch:
            continue
        try:
            details = api_get("videos", {
                "part": "snippet,liveStreamingDetails",
                "id": ",".join(batch)
            })
        except Exception as error:
            print(f"WARNING: Could not verify candidate batch ({len(batch)} videos): {error}")
            for video_id in batch:
                failed_talent_ids.add(candidates[video_id]["talent"]["id"])
                failed_video_ids.add(video_id)
            continue

        for video in details.get("items", []):
            video_id = video.get("id")
            returned_video_ids.add(video_id)
            snippet = video.get("snippet", {})
            live_details = video.get("liveStreamingDetails", {})
            broadcast_state = snippet.get("liveBroadcastContent")
            scheduled = live_details.get("scheduledStartTime")
            actual_start = live_details.get("actualStartTime")
            actual_end = live_details.get("actualEndTime")
            card = candidates.get(video_id, {})

            # A stale LIVE badge can remain on a completed stream card.
            # YouTube's actualEndTime is authoritative: never keep a room
            # when the broadcast has an end timestamp, regardless of badge
            # text or liveBroadcastContent.
            if is_broadcast_ended(live_details):
                talent_name = card.get("talent", {}).get("name", "unknown talent")
                print(
                    f"Skipped ended stream for {talent_name}: "
                    f"{snippet.get('title', video_id)} (ended {actual_end})."
                )
                continue

            # The Streams tab LIVE badge can appear before YouTube populates
            # actualStartTime in liveStreamingDetails. Accept that early signal
            # for faster UI updates, while actualEndTime above remains the
            # authoritative guard against stale badges on completed streams.
            is_live = is_live_broadcast(live_details, card.get("isLiveBadge", False))
            if is_live:
                live_start = actual_start or scheduled
                try:
                    start = datetime.fromisoformat(live_start.replace("Z", "+00:00")) if live_start else card.get("start") or now
                except (TypeError, ValueError):
                    start = card.get("start") or now
            elif broadcast_state == "upcoming" and scheduled:
                try:
                    start = datetime.fromisoformat(scheduled.replace("Z", "+00:00"))
                except (TypeError, ValueError):
                    continue
                # A late-starting waiting room stays visible as UPCOMING for up to 12 hours.
                if not is_within_waiting_room_grace(start, now):
                    print(f"Expired stale waiting room: {snippet.get('title', video_id)}")
                    continue
            else:
                previous = candidates.get(video_id, {}).get("previous")
                if not previous:
                    continue
                try:
                    previous_start = datetime.fromisoformat(previous["startAt"].replace("Z", "+00:00"))
                except (KeyError, TypeError, ValueError):
                    continue
                if not is_within_waiting_room_grace(previous_start, now):
                    continue
                start = previous_start

            card = candidates.get(video_id, {})
            talent = card.get("talent")
            if not talent:
                continue
            previous = card.get("previous", {})
            is_premiere = "premiere" in card.get("badge", "").casefold() or previous.get("eventType") == "premiere"
            event_type = "premiere" if is_premiere else "livestream"
            # A Premiere is in progress once its scheduled start has passed,
            # provided YouTube has not reported actualEndTime (checked above).
            # YouTube may not expose Premiere playback through actualStartTime
            # or liveBroadcastContent, so do not rely on livestream signals.
            premiere_in_progress = is_premiere and start <= now
            event_status = resolve_event_status(is_live or premiere_in_progress, event_type)
            title = card.get("title") or snippet.get("title") or f'{talent["name"]} {event_type.title()}'
            thumbnail = card.get("thumbnail", "")
            if not thumbnail:
                thumbs = snippet.get("thumbnails", {})
                thumbnail = (thumbs.get("high") or thumbs.get("medium") or thumbs.get("default") or {}).get("url", "")
            verified_events[video_id] = {
                "talentId": talent["id"],
                "talentName": talent["name"],
                "groupId": talent["groupId"],
                "groupName": groups.get(talent["groupId"], talent["groupId"]),
                "talentStatus": talent.get("status", "independent"),
                "title": title,
                "startAt": start.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
                "url": f"https://www.youtube.com/watch?v={video_id}",
                "thumbnail": thumbnail,
                "description": "",
                "eventType": event_type,
                "eventStatus": event_status,
                "isLiveRoom": event_type == "livestream"
            }

    events = list(verified_events.values())
    known_urls = {event.get("url") for event in events}
    for old_event in previous_events:
        talent_id = old_event.get("talentId")
        old_video_id = old_event.get("url", "").split("v=")[-1].split("&")[0]
        # Only an API verification failure justifies temporary preservation.
        # A channel-page failure must not resurrect a video that the API has
        # positively identified as ended or unavailable.
        if old_video_id not in failed_video_ids or old_event.get("url") in known_urls:
            continue
        try:
            old_start = datetime.fromisoformat(old_event["startAt"].replace("Z", "+00:00"))
        except (KeyError, TypeError, ValueError):
            continue
        # Never preserve a possibly-live or overdue room during an API outage:
        # without a fresh actualEndTime check it could remain falsely LIVE.
        if not should_preserve_after_api_failure(old_start, now):
            print(f"Dropped unverified overdue event for {talent_id}: {old_event.get('title', '')}")
            continue
        talent = talent_by_id.get(talent_id)
        if not talent:
            continue
        event_type = old_event.get("eventType", "livestream")
        old_event.update({
            "talentName": talent["name"],
            "groupId": talent["groupId"],
            "groupName": groups.get(talent["groupId"], talent["groupId"]),
            "talentStatus": talent.get("status", "independent"),
            "eventType": event_type,
            "isLiveRoom": event_type == "livestream"
        })
        events.append(old_event)
        known_urls.add(old_event.get("url"))
        print(f"Preserved last-known future {event_type} for {talent['name']}: {old_event.get('title', '')}")

    sample = next((event for event in events if SAMPLE_PREMIERE_ID in event.get("url", "")), None)
    if sample:
        print("SAMPLE CHECK PASSED: AwsDGI6oNVQ detected as " + sample.get("eventType", "unknown") + " at " + sample["startAt"])
    else:
        print("SAMPLE CHECK: AwsDGI6oNVQ was not found among verified future events.")

    missing_previous = set(previous_by_video) - returned_video_ids - failed_video_ids
    if missing_previous:
        print(f"Removed {len(missing_previous)} previous event(s) no longer returned by YouTube Data API.")

    events.sort(key=lambda event: event["startAt"])
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(json.dumps(events, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    premiere_count = sum(event.get("eventType") == "premiere" for event in events)
    live_count = sum(event.get("eventType", "livestream") == "livestream" for event in events)
    checked_count = len(talents) - len(failed_talent_ids)
    print(f"Saved {len(events)} upcoming events: {live_count} livestream(s), {premiere_count} Premiere(s), across {checked_count}/{len(talents)} channels without page/API errors.")


if __name__ == "__main__":
    main()
