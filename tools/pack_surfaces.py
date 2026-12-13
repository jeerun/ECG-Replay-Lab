"""Lossless transport for the five largest static meshes in the hosted lab.

Store consecutive differences by coordinate, split into byte planes and then
gzip. Preserve all headers, metadata, ordering and original number spellings.
The original resources remain usable by the desktop, offline viewer and any
browser without the decompressor. No recording goes through this encoder.
"""
import base64
import gzip
import hashlib
import json
import re
import struct

SURFACES = ("body-atlas.bin", "lung-surfaces.bin", "brain-anatomy.json",
            "circulation-context.json", "heart-anatomy.json")
ARRAY = re.compile(rb'"(positions|faces|indices)":(?:\[([\d.,e+-]+)\]|"([A-Za-z0-9+/=]+)")')
NEGATIVE_ZERO = -(1 << 23)


class MeshStream:
    def __init__(self):
        self.blocks = []
        self.payload = bytearray()

    def literal(self, data):
        self.blocks.append(("bytes", len(data), 0))
        self.payload.extend(data)

    def series(self, kind, values, stride):
        # Interleaved x,y,z and normals predict from the previous vertex.
        # Face indices predict from the previous index within this part.
        width = 3 if kind == "decimal" else 2
        self.blocks.append((kind, len(values), stride))
        delta = [v - (values[i-stride] if i >= stride else 0) for i, v in enumerate(values)]
        for shift in range(0, width * 8, 8):
            self.payload.extend((n >> shift) & 255 for n in delta)

    def mesh(self, data):
        lungs = data.startswith(b"ELM1")
        if not lungs and not data.startswith(b"MAN1"):
            raise ValueError("Unsupported mesh header")
        cursor = 4 if lungs else 8
        self.literal(data[:cursor])
        for _ in range(9 if lungs else 8):
            size = 8 if lungs else 20
            self.literal(data[cursor:cursor + size])
            cursor += size
            vertices, faces = struct.unpack_from("<II", data, cursor - 8)
            fields = [(6 * vertices, 6), (faces, 1)] if lungs else [(3 * vertices, 3), (3 * faces, 1)]
            for count, stride in fields:
                self.series("words", struct.unpack_from(f"<{count}H", data, cursor), stride)
                cursor += count * 2
        if cursor != len(data):
            raise ValueError("Unexpected mesh size")

    def atlas(self, data):
        cursor = 0
        for match in ARRAY.finditer(data):
            group = 2 if match[2] is not None else 3
            self.literal(data[cursor:match.start(group)])
            cursor = match.end(group)
            xyz = match[1] == b"positions"
            if group == 3:
                raw = base64.b64decode(match[3], validate=True)
                self.series("base64", struct.unpack(f"<{len(raw)//2}H", raw), 3 if xyz else 1)
            elif not xyz:
                values = list(map(int, match[2].split(b",")))
                if min(values) < 0 or max(values) > 65535:
                    raise ValueError("Index outside 16-bit mesh")
                self.series("indices", values, 1)
            else:
                # Heart positions are stored to five decimal places. A future
                # model with different precision can always travel verbatim.
                tokens = match[2].split(b",")
                values = [NEGATIVE_ZERO if s == b"-0.0" else round(float(s) * 100000) for s in tokens]
                if all(s == b"-0.0" or (abs(n) < (1 << 23) and str(n / 100000).encode() == s)
                       for s, n in zip(tokens, values)):
                    self.series("decimal", values, 3)
                else:
                    self.literal(match[2])
        self.literal(data[cursor:])


def pack(name, data):
    if name not in SURFACES:
        raise ValueError("Expected an atlas surface")
    stream = MeshStream()
    if name.endswith(".bin"):
        stream.mesh(data)
    else:
        stream.atlas(data)
    header = json.dumps([len(data), stream.blocks], separators=(",", ":")).encode()
    return gzip.compress(header + b"\n" + stream.payload, compresslevel=6, mtime=0)


def packed_path(name):
    return "surfaces/" + name.split(".")[0] + ".bin"


def add_transport(files):
    manifest = {}
    for name in SURFACES:
        body = files[name]
        path = packed_path(name)
        packed = pack(name, body)
        files[path] = packed
        manifest[name] = [path, hashlib.sha256(packed).hexdigest(), hashlib.sha256(body).hexdigest()]
    key = b"const packedSurfaces={};"
    js = files["organ-assets.js"]
    if js.count(key) != 1:
        raise ValueError("Check the hosted surface registry")
    value = json.dumps(manifest, separators=(",", ":")).encode()
    files["organ-assets.js"] = js.replace(key, b"const packedSurfaces=" + value + b";")
