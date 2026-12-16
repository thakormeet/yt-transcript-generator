import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from yt_transcript import extract_video_id, fmt_time, to_paragraphs  # noqa: E402

VID = "dQw4w9WgXcQ"


@pytest.mark.parametrize("url", [
    VID,
    f"https://www.youtube.com/watch?v={VID}",
    f"https://youtube.com/watch?v={VID}&t=42s&list=PL123",
    f"https://m.youtube.com/watch?v={VID}",
    f"https://youtu.be/{VID}",
    f"https://youtu.be/{VID}?si=abc",
    f"https://www.youtube.com/shorts/{VID}",
    f"https://www.youtube.com/embed/{VID}",
    f"https://www.youtube.com/live/{VID}",
    f"https://music.youtube.com/watch?v={VID}",
    f"youtube.com/watch?v={VID}",
])
def test_extract_video_id(url):
    assert extract_video_id(url) == VID


@pytest.mark.parametrize("bad", ["", "hello", "https://vimeo.com/12345",
                                 "https://youtube.com/watch?v=short"])
def test_extract_video_id_invalid(bad):
    with pytest.raises(ValueError):
        extract_video_id(bad)


def test_fmt_time():
    assert fmt_time(5) == "0:05"
    assert fmt_time(75) == "1:15"
    assert fmt_time(3725) == "1:02:05"


def test_to_paragraphs_groups_by_time():
    snips = [SimpleNamespace(start=float(s), text=f"line{s}") for s in range(0, 130, 10)]
    paras = to_paragraphs(snips, chunk_seconds=60)
    assert len(paras) == 3
    assert paras[0][0] == 0.0
    assert paras[0][1].startswith("line0")
