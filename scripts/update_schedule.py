import json
import os
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

API_KEY = os.environ["YOUTUBE_API_KEY"]
BASE = "https://www.googleapis.com/youtube/v3/"
CONFIG_PATH = Path("data/talents.json")
OUTPUT_PATH = Path("data/schedule.json")


def api_get(resource, params):
    query = dict(params)
    query["key"] = API_KEY
    url = BASE + resource + "?" + urllib.parse.urlencode(query)
    request = urllib.request.Request(url, headers={"Accept": "application/json"})
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


def resolve_channel_id(talent):
    if talent.get("channelId"):
        return talent["channelId"]
    handle = talent["handle"].lstrip("@")
    data = api_get("channels", {"part": "id", "forHandle": handle})
    items = data.get("items", [])
    if not items:
        raise RuntimeError(f'Channel not found for {talent["name"]} (@{handle})')
    return items[0]["id"]


def main():
    config = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    groups = {group["id"]: group["name"] for group in config["groups"]}
    talents = config["talents"]
    now = datetime.now(timezone.utc)
    video_owners = {}
    failures = []

    for talent in talents:
        try:
            channel_id = resolve_channel_id(talent)
            search_data = api_get("search", {
                "part": "snippet",
                "channelId": channel_id,
                "type": "video",
                "eventType": "upcoming",
                "maxResults": 50,
                "order": "date"
            })
            for item in search_data.get("items", []):
                video_id = item.get("id", {}).get("videoId")
                if video_id:
                    video_owners[video_id] = talent
            print(f'Checked {talent["name"]} ({talent.get("status", "independent")}): {len(search_data.get("items", []))} YouTube upcoming live result(s).')
        except Exception as error:
            failures.append(f'{talent["name"]}: {error}')
            print(f'WARNING: Could not check {talent["name"]}: {error}')

    events = []
    video_ids = list(video_owners)
    for offset in range(0, len(video_ids), 50):
        batch = video_ids[offset:offset + 50]
        detail_data = api_get("videos", {
            "part": "snippet,liveStreamingDetails",
            "id": ",".join(batch)
        })
        for video in detail_data.get("items", []):
            snippet = video.get("snippet", {})
            details = video.get("liveStreamingDetails", {})
            scheduled = details.get("scheduledStartTime")
            # Keep only videos that YouTube still identifies as upcoming live broadcasts.
            if snippet.get("liveBroadcastContent") != "upcoming" or not scheduled:
                continue
            title = snippet.get("title", "")
            if "[not a stream]" in title.lower():
                print(f'Skipped non-stream item: {title}')
                continue
            start = datetime.fromisoformat(scheduled.replace("Z", "+00:00"))
            if start <= now:
                continue
            talent = video_owners[video["id"]]
            thumbnails = snippet.get("thumbnails", {})
            thumbnail = (thumbnails.get("high") or thumbnails.get("medium") or thumbnails.get("default") or {}).get("url", "")
            events.append({
                "talentId": talent["id"],
                "talentName": talent["name"],
                "groupId": talent["groupId"],
                "groupName": groups.get(talent["groupId"], talent["groupId"]),
                "talentStatus": talent.get("status", "independent"),
                "title": title or f'{talent["name"]} Livestream',
                "startAt": start.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
                "url": f'https://www.youtube.com/watch?v={video["id"]}',
                "thumbnail": thumbnail,
                "description": "",
                "isLiveRoom": True
            })

    events.sort(key=lambda event: event["startAt"])
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(json.dumps(events, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Verified {len(events)} real upcoming YouTube live room(s) across {len(talents) - len(failures)}/{len(talents)} talent channels.")
    if failures:
        print("Channel warnings:")
        for failure in failures:
            print(" - " + failure)
        if len(failures) == len(talents):
            raise RuntimeError("No talent channels could be checked.")


if __name__ == "__main__":
    main()
