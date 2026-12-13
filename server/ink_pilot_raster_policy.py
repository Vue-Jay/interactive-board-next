"""Conservative static raster admission preflight for the disposable pilot.

This does not open the visual gate or authorize an asset download.
"""
import io
import math
import warnings

MAX_DIMENSION = 8192
MAX_IMAGE_PIXELS = 16_000_000
MAX_BOARD_PIXELS = 32_000_000
# Cumulative source audit work, not simultaneously resident pixels.
MAX_RASTER_SOURCE_PIXELS = 256_000_000
MAX_WORLD = 10_000_000
MIN_CROP = 1e-6
RASTER_FORMATS = {"image/png": "PNG", "image/jpeg": "JPEG", "image/webp": "WEBP"}


def checked_dimensions(width, height, remaining):
    if (type(width) is not int or type(height) is not int
            or not 1 <= width <= MAX_DIMENSION or not 1 <= height <= MAX_DIMENSION
            or width * height > MAX_IMAGE_PIXELS or width * height > remaining):
        raise ValueError("pilot_raster_pixel_capacity")
    return width * height


def decode_static_raster(data, mime, *, remaining=MAX_BOARD_PIXELS):
    """Check header and budget BEFORE decoding pixels; verify then fully load."""
    from PIL import Image, ImageFile
    expected = RASTER_FORMATS.get(mime)
    if expected is None:
        raise ValueError("pilot_raster_unsupported_mime")
    # Never accept a process-wide permissive truncated-image setting.
    if ImageFile.LOAD_TRUNCATED_IMAGES:
        raise ValueError("pilot_raster_decoder_policy")
    def inspect(image):
        if image.format != expected:
            raise ValueError("pilot_raster_format")
        pixels = checked_dimensions(*image.size, remaining)
        if getattr(image, "is_animated", False) or getattr(image, "n_frames", 1) != 1:
            raise ValueError("pilot_raster_animation")
        return pixels
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data), formats=[expected]) as image:
                pixels = inspect(image)
                image.verify()
            with Image.open(io.BytesIO(data), formats=[expected]) as image:
                if inspect(image) != pixels:
                    raise ValueError("pilot_raster_format")
                image.load()
                # Avoid implicit rotation and a second interpretation of dimensions.
                if image.getexif().get(274, 1) != 1:
                    raise ValueError("pilot_raster_orientation")
                return pixels
    except (Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise ValueError("pilot_raster_pixel_capacity") from exc
    except (OSError, SyntaxError, EOFError, OverflowError) as exc:
        raise ValueError("pilot_raster_decode") from exc


def validate_raster_geometry(document):
    """Validate original (not normalized/clamped) visible AND hidden boxes."""
    def finite(value):
        return type(value) in (int, float) and abs(value) <= MAX_WORLD and math.isfinite(value)
    for item in document["items"]:
        if item.get("kind") != "image":
            continue
        x, y, w, h = (item.get(key) for key in ("x", "y", "width", "height"))
        angle = item.get("rotation", 0)
        if (not all(finite(v) for v in (x, y, w, h, angle))
                or min(w, h) <= 0 or abs(angle) > 36000):
            raise ValueError("pilot_raster_geometry")
        c, s = math.cos(math.radians(angle)), math.sin(math.radians(angle))
        cx, cy = x+w/2, y+h/2
        for dx in (-w/2, w/2):
            for dy in (-h/2, h/2):
                if max(abs(cx+dx*c-dy*s), abs(cy+dx*s+dy*c)) > MAX_WORLD:
                    raise ValueError("pilot_raster_geometry")
        crop = item.get("imageCrop")
        if crop is not None:
            if not isinstance(crop, dict):
                raise ValueError("pilot_raster_crop")
            a, b, cw, ch = (crop.get(key) for key in ("x", "y", "width", "height"))
            if (not all(finite(v) for v in (a, b, cw, ch)) or min(a,b)<0
                    or min(cw,ch)<MIN_CROP or a+cw>1.000000001 or b+ch>1.000000001):
                raise ValueError("pilot_raster_crop")
