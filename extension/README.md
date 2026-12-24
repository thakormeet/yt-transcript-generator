# 📝 YouTube Transcript Generator — Chrome extension

Adds a **Transcript** button to every YouTube video. One click shows the full transcript next to the video, where you can:

- **Search** inside the transcript
- **Click any line** to jump to that moment in the video
- See the **line being spoken highlighted** as the video plays
- **Copy** it, or download it as **.txt**, **.md** (notes with clickable timestamps) or **.srt** (subtitles)
- Turn timestamps on or off

Shortcut: **Alt + T** opens and closes the panel.

## Install (2 minutes)

The extension isn't on the Chrome Web Store, so you load it yourself:

1. Download this repo (**Code → Download ZIP**) and unzip it, or `git clone` it.
2. Open Chrome and go to `chrome://extensions`.
3. Switch on **Developer mode** (top-right).
4. Click **Load unpacked** and choose the **`extension`** folder.
5. Open any YouTube video. A red **📝 Transcript** button appears in the bottom-right corner.

Works the same in Edge (`edge://extensions`), Brave and other Chromium browsers.

## How it works

YouTube's caption endpoints now reject requests that don't carry a security token, and only YouTube's own page can create that token. So the extension doesn't call the API itself. It lets YouTube do the work:

1. `content.js` runs inside the YouTube page (Manifest V3 `"world": "MAIN"`), so it can watch YouTube's own network responses (`/youtubei/v1/get_panel` and `get_transcript`). When transcript data passes by, it's parsed and cached per video.
2. When you press **Transcript**, the extension opens YouTube's built-in transcript panel, just as if you'd clicked **Show transcript** under the description. Then it waits for the data, reads it, and closes YouTube's panel again.
3. If the network data can't be read, it falls back to reading the lines YouTube drew on the page.
4. Its own panel is built with `createElement` / `textContent`. YouTube enforces **Trusted Types**, so `innerHTML` would be blocked.

YouTube is a single-page app (no full reload between videos), so the script listens for YouTube's `yt-navigate-start` / `yt-navigate-finish` events and makes sure a new video never shows the previous video's transcript.

## Files

| File | Purpose |
|---|---|
| `manifest.json` | Manifest V3 config: runs only on `youtube.com`, no extra permissions |
| `content.js` | Network hook, transcript parsing, panel UI, TXT/MD/SRT export |
| `styles.css` | Panel styles, with light and dark themes that follow YouTube's |
| `icons/` | Toolbar and extensions-page icons |

## Privacy

There are no permissions beyond running on youtube.com, no servers and no tracking. Everything happens in your browser.

## Limitations

- Only works for videos that have captions (uploaded or auto-generated), same as YouTube's own "Show transcript".
- If YouTube changes its page layout, the parser may need an update.
