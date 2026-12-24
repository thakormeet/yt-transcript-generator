# 🎬 YouTube Transcript Generator

A small command-line tool that downloads the transcript of any YouTube video and saves it as plain text, Markdown, SRT, WebVTT or JSON. Handy for taking notes from lectures, studying from tutorials, or quoting a talk without rewatching it.

## Features

- Accepts any YouTube link format (`watch?v=`, `youtu.be`, Shorts, embed, live) or a bare video ID
- Six output formats: `txt`, `md` (with clickable timestamp links), `srt`, `vtt`, `json`
- Readable output: captions are grouped into ~1-minute paragraphs instead of one line per caption
- Language preference (`--lang hi en` tries Hindi first, then English)
- Translation of a transcript into another language (`--translate en`)
- Lists every available transcript language (`--list-langs`)
- Clear error messages for disabled subtitles, private videos and missing languages

## 🧩 Chrome extension (no terminal needed)

Prefer clicking to typing commands? The [`extension/`](extension/) folder is a Chrome extension. It adds a **📝 Transcript** button to every YouTube video, where you can search the transcript, click a line to jump to it, copy it, or download it as TXT, Markdown or SRT. See [extension/README.md](extension/README.md) for the 2-minute install.

## Command-line setup

```bash
git clone https://github.com/thakormeet/yt-transcript-generator.git
cd yt-transcript-generator
pip install -r requirements.txt
```

## Usage

```bash
# Print transcript to the terminal
python yt_transcript.py https://youtu.be/VIDEO_ID

# Save as Markdown notes with timestamps
python yt_transcript.py https://youtu.be/VIDEO_ID -f md -t -o notes.md

# Subtitle file
python yt_transcript.py https://youtu.be/VIDEO_ID -f srt -o video.srt

# Hindi transcript translated to English
python yt_transcript.py https://youtu.be/VIDEO_ID --lang hi --translate en

# See which languages exist
python yt_transcript.py https://youtu.be/VIDEO_ID --list-langs
```

## How it works

1. `extract_video_id()` parses the URL with `urllib.parse` and validates the 11-character ID with a regex.
2. [`youtube-transcript-api`](https://github.com/jdepoix/youtube-transcript-api) fetches the caption track YouTube already serves to its own player (no API key needed).
3. `to_paragraphs()` merges short caption lines into ~60-second blocks; `render()` converts them to the chosen format.

## Tests

```bash
pip install pytest
pytest -q
```

## Notes

- Works only for videos that have captions (manual or auto-generated).
- YouTube may block requests from cloud servers / VPS IPs; running it on your own machine works best.

## License

MIT
