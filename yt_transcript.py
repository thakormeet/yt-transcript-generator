#!/usr/bin/env python3
"""
YouTube Transcript Generator
----------------------------
Fetch the transcript (captions) of any YouTube video and save it as
plain text, timestamped text, Markdown, SRT, WebVTT or JSON.

Usage examples:
    python yt_transcript.py https://youtu.be/dQw4w9WgXcQ
    python yt_transcript.py <url> --format srt -o video.srt
    python yt_transcript.py <url> --lang hi en --timestamps
    python yt_transcript.py <url> --list-langs
    python yt_transcript.py <url> --translate en
"""

import argparse
import re
import sys
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from youtube_transcript_api import (
    NoTranscriptFound,
    TranscriptsDisabled,
    VideoUnavailable,
    YouTubeTranscriptApi,
    YouTubeTranscriptApiException,
)
from youtube_transcript_api.formatters import (
    JSONFormatter,
    SRTFormatter,
    WebVTTFormatter,
)

VIDEO_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
FORMATS = ["txt", "md", "srt", "vtt", "json"]


# ---------------------------------------------------------------- helpers
def extract_video_id(url_or_id: str) -> str:
    """Return the 11-character video ID from a URL or a bare ID.

    Supports youtube.com/watch?v=, youtu.be/, /shorts/, /embed/, /live/
    and music.youtube.com links.
    """
    s = url_or_id.strip()
    if VIDEO_ID_RE.match(s):
        return s

    if not s.startswith(("http://", "https://")):
        s = "https://" + s
    parsed = urlparse(s)
    host = (parsed.hostname or "").lower().removeprefix("www.").removeprefix("m.")

    if host == "youtu.be":
        candidate = parsed.path.lstrip("/").split("/")[0]
    elif host.endswith("youtube.com") or host.endswith("youtube-nocookie.com"):
        query = parse_qs(parsed.query)
        if "v" in query:
            candidate = query["v"][0]
        else:
            parts = [p for p in parsed.path.split("/") if p]
            candidate = (
                parts[1]
                if len(parts) >= 2 and parts[0] in {"shorts", "embed", "live", "v"}
                else ""
            )
    else:
        candidate = ""

    if VIDEO_ID_RE.match(candidate):
        return candidate
    raise ValueError(f"Could not find a YouTube video ID in: {url_or_id!r}")


def fmt_time(seconds: float) -> str:
    """Format seconds as H:MM:SS or M:SS."""
    total = int(seconds)
    h, rem = divmod(total, 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


def to_paragraphs(snippets, chunk_seconds: int = 60) -> list[tuple[float, str]]:
    """Group caption lines into ~chunk_seconds paragraphs for easy reading."""
    paras, buf, start = [], [], None
    for snip in snippets:
        if start is not None and snip.start - start >= chunk_seconds:
            paras.append((start, " ".join(buf)))
            buf, start = [], None
        if start is None:
            start = snip.start
        buf.append(snip.text.replace("\n", " ").strip())
    if buf:
        paras.append((start, " ".join(buf)))
    return paras


def render(transcript, fmt: str, timestamps: bool, video_id: str) -> str:
    """Turn a FetchedTranscript into the requested output format."""
    if fmt == "srt":
        return SRTFormatter().format_transcript(transcript)
    if fmt == "vtt":
        return WebVTTFormatter().format_transcript(transcript)
    if fmt == "json":
        return JSONFormatter().format_transcript(transcript, indent=2, ensure_ascii=False)

    paras = to_paragraphs(transcript.snippets)
    url = f"https://www.youtube.com/watch?v={video_id}"

    if fmt == "md":
        lines = [
            "# Transcript",
            "",
            f"**Video:** {url}  ",
            f"**Language:** {transcript.language} "
            f"({'auto-generated' if transcript.is_generated else 'manual'})",
            "",
        ]
        for start, text in paras:
            link = f"[{fmt_time(start)}]({url}&t={int(start)}s)"
            lines.append(f"{link} {text}\n" if timestamps else f"{text}\n")
        return "\n".join(lines)

    # plain text
    if timestamps:
        return "\n\n".join(f"[{fmt_time(st)}] {t}" for st, t in paras) + "\n"
    return "\n\n".join(t for _, t in paras) + "\n"


# -------------------------------------------------------------- commands
def list_languages(api: YouTubeTranscriptApi, video_id: str) -> None:
    tl = api.list(video_id)
    print(f"Transcripts available for {video_id}:\n")
    for t in tl:
        kind = "auto" if t.is_generated else "manual"
        print(f"  {t.language_code:<8} {t.language}  [{kind}]"
              + ("  (translatable)" if t.is_translatable else ""))


def fetch(api, video_id: str, langs: list[str], translate_to: str | None):
    if not translate_to:
        return api.fetch(video_id, languages=langs)
    tl = api.list(video_id)
    try:
        base = tl.find_transcript(langs)
    except NoTranscriptFound:
        base = next(iter(tl))  # fall back to whatever exists
    return base.translate(translate_to).fetch()


def main(argv=None) -> int:
    p = argparse.ArgumentParser(
        description="Download the transcript of a YouTube video.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__.split("Usage examples:")[1],
    )
    p.add_argument("video", help="YouTube URL or 11-character video ID")
    p.add_argument("-f", "--format", choices=FORMATS, default="txt",
                   help="output format (default: txt)")
    p.add_argument("-l", "--lang", nargs="+", default=["en"], metavar="CODE",
                   help="preferred language codes, in order (default: en)")
    p.add_argument("-t", "--timestamps", action="store_true",
                   help="add timestamps to txt/md output")
    p.add_argument("--translate", metavar="CODE",
                   help="translate the transcript into this language")
    p.add_argument("-o", "--output", metavar="FILE",
                   help="save to FILE instead of printing")
    p.add_argument("--list-langs", action="store_true",
                   help="list available transcript languages and exit")
    args = p.parse_args(argv)

    try:
        video_id = extract_video_id(args.video)
    except ValueError as e:
        print(f"Error: {e}", file=sys.stderr)
        return 2

    api = YouTubeTranscriptApi()
    try:
        if args.list_langs:
            list_languages(api, video_id)
            return 0
        transcript = fetch(api, video_id, args.lang, args.translate)
    except TranscriptsDisabled:
        print("Error: subtitles are turned off for this video.", file=sys.stderr)
        return 1
    except NoTranscriptFound:
        print(f"Error: no transcript in {args.lang}. "
              "Try --list-langs to see what's available.", file=sys.stderr)
        return 1
    except VideoUnavailable:
        print("Error: video is unavailable (private, deleted or wrong ID).",
              file=sys.stderr)
        return 1
    except YouTubeTranscriptApiException as e:
        print(f"Error: {e.__class__.__name__}: {e}", file=sys.stderr)
        return 1

    output = render(transcript, args.format, args.timestamps, video_id)

    if args.output:
        Path(args.output).write_text(output, encoding="utf-8")
        words = sum(len(s.text.split()) for s in transcript.snippets)
        print(f"Saved {words:,} words ({transcript.language}) to {args.output}")
    else:
        sys.stdout.write(output)
    return 0


if __name__ == "__main__":
    sys.exit(main())
