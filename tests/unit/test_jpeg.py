"""Photos with metadata, turned photos and files that are not a photo."""

from __future__ import annotations

import io
from typing import Any

import pytest
from PIL import Image, ImageOps

from scanner_kit import jpeg as f


def jpeg(width: int = 600, height: int = 900, mode: str = "RGB", **more: Any) -> bytes:
    out = io.BytesIO()
    Image.new(mode, (width, height), 120).save(out, "JPEG", **more)
    return out.getvalue()


def opened(data: bytes) -> Image.Image:
    return Image.open(io.BytesIO(data))


def with_segment(segment: bytes, at: int = 20, **more: Any) -> bytes:
    """A picture with 1 more segment after the first one."""
    data = jpeg(**more)
    return data[:at] + segment + data[at:]


def test_a_small_plain_photo_stays_as_it_is() -> None:
    data = jpeg(quality=90)
    assert f.checked(data, "cover") is data


@pytest.mark.parametrize("kind", [0xE0, 0xE1, 0xEB, 0xEF, 0xFE])
@pytest.mark.parametrize("size", [3, 15, 16, 17, 300])
@pytest.mark.parametrize("first", [True, False])
def test_each_segment_with_other_data_goes_away(
    kind: int, size: int, first: bool
) -> None:
    """Only the usual first segment of a JPEG file can stay. It has 16 bytes."""
    segment = bytes([0xFF, kind]) + size.to_bytes(2) + b"S" * (size - 2)
    data = with_segment(segment, 2 if first else 20, quality=90)
    made = f.checked(data, "cover")
    if kind == 0xE0 and size == 16:
        assert made is data
    else:
        assert made is not data
        assert b"SSS" not in made or size == 3


@pytest.mark.parametrize("kind", [0xDB, 0xDD, 0xF0, 0xDF])
def test_a_segment_of_the_picture_stays(kind: int) -> None:
    data = with_segment(bytes([0xFF, kind, 0, 4, 0, 0]), quality=90)
    plain = with_segment(b"", quality=90)
    assert f._plain(data)
    assert f._plain(plain)


@pytest.mark.parametrize("late", [0xE0, 0xEF, 0xFE])
def test_data_in_or_after_the_picture(late: int) -> None:
    data = jpeg()
    assert f._plain(data)
    assert not f._plain(data[:-2] + bytes([0xFF, late]) + data[-2:])
    assert not f._plain(data + b"S")
    assert not f._plain(data + data[-2:])
    assert not f._plain(data[:-2])
    assert not f._plain(data[:2])


def test_a_large_photo_gets_smaller() -> None:
    assert opened(f.checked(jpeg(3000, 4000), "cover")).size == (720, 960)
    assert opened(f.checked(jpeg(3000, 300), "spine")).size == (1280, 128)
    assert opened(f.checked(jpeg(mode="L"), "cover")).mode == "RGB"
    # The size of the file follows the quality of its side.
    for side in ("cover", "spine"):
        size = f.SIZES[side]
        out = io.BytesIO()
        opened(f.checked(jpeg(4000, 4000), side)).save(out, "JPEG", quality="keep")
        want = io.BytesIO()
        Image.new("RGB", (9, 9)).save(want, "JPEG", quality=size.quality)
        want.seek(0)
        assert opened(out.getvalue()).quantization == Image.open(want).quantization


def test_the_metadata_goes_away() -> None:
    exif = Image.Exif()
    exif[0x010E] = "my home"
    exif[0x0112] = 6  # The camera was turned.
    made = f.checked(jpeg(exif=exif.tobytes(), comment=b"my home"), "cover")
    assert b"my home" not in made
    assert opened(made).size == (900, 600)
    assert not opened(made).getexif()


@pytest.mark.parametrize(
    "data",
    [
        with_segment(b"\xff\xe1\x00\x09SECRET\x00"),
        with_segment(b"\xff\xeb\x00\x08SECRET"),
        with_segment(b"\xff\xfe\x00\x08SECRET"),
        jpeg() + b"SECRET",
        jpeg()[:-2] + b"\xff\xfe\x00\x08SECRET\xff\xd9",
    ],
)
def test_other_data_goes_away_too(data: bytes) -> None:
    made = f.checked(data, "cover")
    assert b"SECRET" not in made
    assert opened(made).size == (600, 900)


@pytest.mark.parametrize("turn", range(1, 9))
def test_each_way_to_turn_a_photo(turn: int) -> None:
    exif = Image.Exif()
    exif[0x0112] = turn
    image = Image.new("RGB", (300, 200))
    image.paste((255, 255, 255), (0, 0, 100, 100))
    out = io.BytesIO()
    image.save(out, "JPEG", exif=exif.tobytes())
    want = ImageOps.exif_transpose(opened(out.getvalue()))
    made = opened(f.checked(out.getvalue(), "cover"))
    assert made.size == want.size
    for x, y in ((9, 9), (-9, 9), (9, -9), (-9, -9)):
        at = (x % want.width, y % want.height)
        assert abs(made.convert("L").getpixel(at) - want.convert("L").getpixel(at)) < 20


def test_damaged_metadata() -> None:
    data = with_segment(
        b"\xff\xe1\x00\x14Exif\x00\x00II*\x00\x08\x00\x00\x00\xff\xff\x12\x01"
    )
    assert opened(f.checked(data, "cover")).size == (600, 900)


def test_a_picture_with_too_many_pixels(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(f, "MAX_PIXELS", 600 * 900 - 1)
    with pytest.raises(f.BadPhoto):
        f.checked(jpeg(), "cover")


def test_a_file_that_is_not_a_jpeg() -> None:
    png = io.BytesIO()
    Image.new("RGB", (9, 9)).save(png, "PNG")
    for data in (b"", b"<svg onload=alert(1)>", png.getvalue(), jpeg()[:-400]):
        with pytest.raises(f.BadPhoto):
            f.checked(data, "cover")
