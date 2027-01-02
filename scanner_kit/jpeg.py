"""Checks a photo, and takes out all that is not the picture. Pure functions."""

from __future__ import annotations

import io
import re

from PIL import Image

from .photos import SIZES, fit

MAX_PIXELS = 50_000_000
#: A segment of a JPEG file that can have metadata, in the part with the picture.
LATE = re.compile(rb"\xff[\xe0-\xef\xfe]")
#: How to turn a picture, for each value of the EXIF field "orientation".
ORIENTATION = 0x0112
TURNS = {
    2: Image.Transpose.FLIP_LEFT_RIGHT,
    3: Image.Transpose.ROTATE_180,
    4: Image.Transpose.FLIP_TOP_BOTTOM,
    5: Image.Transpose.TRANSPOSE,
    6: Image.Transpose.ROTATE_270,
    7: Image.Transpose.TRANSVERSE,
    8: Image.Transpose.ROTATE_90,
}


class BadPhoto(ValueError):
    """The data is not a JPEG picture that the scanner accepts."""


def _plain(data: bytes) -> bool:
    """True if the JPEG file has nothing but the picture and its usual first segment."""
    at = 2
    while data[at : at + 1] == b"\xff":
        kind, size = data[at + 1], int.from_bytes(data[at + 2 : at + 4])
        if kind == 0xDA:
            return data.find(b"\xff\xd9", at) == len(data) - 2 and not LATE.search(
                data, at
            )
        # APP0 with no small picture in it has 16 bytes.
        if kind == 0xFE or (0xE0 <= kind <= 0xEF and (kind, size) != (0xE0, 16)):
            return False
        at += 2 + size
    return False


def _orientation(image: Image.Image) -> int:
    try:
        return int(image.getexif().get(ORIENTATION, 1))
    except Exception:  # Damaged metadata gives many kinds of errors.
        return 1


def checked(data: bytes, side: str) -> bytes:
    """The JPEG picture to store, with no metadata and not larger than necessary.

    This blocks, so run it in the executor.
    """
    try:
        with Image.open(io.BytesIO(data), formats=("JPEG",)) as image:
            if image.width * image.height > MAX_PIXELS:
                raise BadPhoto
            turn = TURNS.get(_orientation(image))
            on_side = turn is not None and turn in tuple(TURNS.values())[3:]
            width, height = image.size
            size = fit(height, width, side) if on_side else fit(width, height, side)
            before = (size[1], size[0]) if on_side else size
            if image.mode == "RGB" and before == image.size and _plain(data):
                # This reads all of the picture, so a damaged one fails here.
                image.load()
                return data
            # A large picture is read in a smaller size, which needs less memory.
            image.draft("RGB", before)
            small = image.convert("RGB").resize(before)
            if turn is not None:
                small = small.transpose(turn)
            # A new picture has no metadata, such as the place of the photo.
            clean = Image.new("RGB", size)
            clean.paste(small)
            out = io.BytesIO()
            clean.save(out, "JPEG", quality=SIZES[side].quality)
            return out.getvalue()
    except (Image.DecompressionBombError, OSError, SyntaxError, ValueError) as err:
        raise BadPhoto from err
