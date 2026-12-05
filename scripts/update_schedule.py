import json
import os
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

API_KEY = os.environ["YOUTUBE_API_KEY"]
HANDLE = "@IkuHoshifuri"
BASE = "https://www.googleapis.com/youtube/v3/"

def api_get(resource, params):
    params["key"] = API_KEY
    url = BASE + resource + "?" + urllib.parse.urlencode(params)
    request = urllib.request.Request(url, headers={"Accept": "application/json"})
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)

def main():
    channel_data = api_get("channels", {"part": "id", "forHandle": HANDLE})
    channels = channel_data.get("items", [])
    if not channels:
        raise RuntimeError(f"YouTube channel handle not found: {HANDLE}")
    channel_id = channels[0]["id"]

    search_data = api_get("search", {
        "part": "snippet",
        "channelId": channel_id,
        "type": "video",
        "eventType": "upcoming",
        "maxResults": 50,
        "order": "date"
    })
    ids = [item["id"]["videoId"] for item in search_data.get("items", [])]
    videos = []
    for offset in range(0, len(ids), 50):
        detail_data = api_get("videos", {
            "part": "snippet,liveStreamingDetails",
            "id": ",".join(ids[offset:offset + 50])
        })
        videos.extend(detail_data.get("items", []))

    events = []
    for video in videos:
        details = video.get("liveStreamingDetails", {})
        scheduled = details.get("scheduledStartTime")
        if not scheduled:
            continue
        start = datetime.fromisoformat(scheduled.replace("Z", "+00:00"))
        if start <= datetime.now(timezone.utc):
            continue
        snippet = video.get("snippet", {})
        video_id = video["id"]
        events.append({
            "title": snippet.get("title") or "Iku Hoshifuri Livestream",
            "startAt": start.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
            "url": f"https://www.youtube.com/watch?v={video_id}",
            "thumbnail": (snippet.get("thumbnails", {}).get("high") or snippet.get("thumbnails", {}).get("medium") or {}).get("url", ""),
            "description": ""
        })

    events.sort(key=lambda event: event["startAt"])
    output = Path("data/schedule.json")
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(events, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Updated schedule with {len(events)} upcoming livestream(s).")

if __name__ == "__main__":
    main()
