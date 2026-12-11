import io
import struct
import zlib

import pytest
from PIL import Image
from ink_pilot_raster_policy import decode_static_raster, validate_raster_geometry, checked_dimensions


def raster(fmt, size=(3, 2), **kwargs):
    stream = io.BytesIO()
    Image.new("RGB", size, "red").save(stream, format=fmt, **kwargs)
    return stream.getvalue()


@pytest.mark.parametrize("mime,fmt", [("image/png","PNG"),("image/jpeg","JPEG"),("image/webp","WEBP")])
def test_real_decode(mime, fmt):
    data = raster(fmt)
    assert decode_static_raster(data,mime)==6
    with pytest.raises(ValueError,match="pixel_capacity"):
        decode_static_raster(data,mime,remaining=5)
    with pytest.raises(ValueError,match="pilot_raster_decode"):
        decode_static_raster(data[:12],mime)


def test_crc_and_declared_format():
    data = bytearray(raster("PNG"))
    i = data.index(b"IDAT")
    data[i+4] ^= 1
    with pytest.raises(ValueError,match="pilot_raster_decode"):
        decode_static_raster(bytes(data),"image/png")
    with pytest.raises(ValueError,match="pilot_raster_decode"):
        decode_static_raster(raster("JPEG"),"image/png")


def test_oversized_header_before_decode():
    data = bytearray(raster("PNG"))
    struct.pack_into(">II",data,16,8193,1)
    struct.pack_into(">I",data,29,zlib.crc32(data[12:29]))
    with pytest.raises(ValueError,match="pixel_capacity"):
        decode_static_raster(bytes(data),"image/png")
    for size in [(True,1),(1,0),(8192,8192),(4000,4001)]:
        with pytest.raises(ValueError,match="pixel_capacity"):
            checked_dimensions(*size,32_000_000)
    assert checked_dimensions(4000,4000,16_000_000)==16_000_000


def test_animation_and_orientation():
    stream=io.BytesIO()
    Image.new("RGB",(3,2),"red").save(stream,format="PNG",save_all=True,
        append_images=[Image.new("RGB",(3,2),"blue")],duration=100,loop=0)
    with pytest.raises(ValueError,match="pilot_raster_animation"):
        decode_static_raster(stream.getvalue(),"image/png")
    exif=Image.Exif();exif[274]=6
    with pytest.raises(ValueError,match="pilot_raster_orientation"):
        decode_static_raster(raster("JPEG",exif=exif),"image/jpeg")


IMAGE={"kind":"image","id":"photo","x":10,"y":20,"width":200,"height":100,"rotation":90,"hidden":True}


@pytest.mark.parametrize("patch,reason", [
    ({"width":0},"geometry"),({"width":True},"geometry"),({"x":float("nan")},"geometry"),
    ({"x":10_000_000},"geometry"),({"rotation":36001},"geometry"),
    ({"imageCrop":[]},"crop"),({"imageCrop":{"x":0,"y":0,"width":1e-7,"height":1}},"crop"),
    ({"imageCrop":{"x":.7,"y":0,"width":.4,"height":1}},"crop"),
    ({"imageCrop":{"x":0,"y":0,"width":True,"height":1}},"crop"),
])
def test_hidden_geometry_refused(patch,reason):
    with pytest.raises(ValueError,match="pilot_raster_"+reason):
        validate_raster_geometry({"items":[dict(IMAGE,**patch)]})


def test_valid_crop_and_other_objects():
    validate_raster_geometry({"items":[dict(IMAGE,imageCrop={"x":.1,"y":.2,"width":.9,"height":.8}),{"kind":"text"}]})
