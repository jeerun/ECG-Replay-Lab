"""Bake nine Cycles material responses, visibility and the display-only aortic join.

From the repository root run Blender 4.5 LTS in background mode.
blender -b --factory-startup --python-exit-code 1 --python tools/bake_studio.py -- build/studio.bin

The atlas geometry never leaves the host. A build of the viewer only needs
the baked data. No Blender dependency is needed to build or run the app.
Mesh sources and CC BY 4.0 attribution are in web/HEART-CREDITS.txt and web/BRAIN-CREDITS.txt.
"""
from base64 import b64decode
from hashlib import sha256
import json
import math
from pathlib import Path
import struct
import sys
from tempfile import TemporaryDirectory

import bmesh
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
SIZE = 108
# Base color in sRGB, roughness, coat weight. The rows use display colors.
TISSUES = (
    ("Ventricle", "a4463d", .385, .28),
    ("Atrium", "973e46", .385, .24),
    ("Artery", "be5740", .355, .28),
    ("Vein", "605e78", .35, .30),
    ("Septum", "be6854", .44, .18),
    ("Lobe", "c47f78", .43, .19),
    ("Airway", "d7b58e", .41, .16),
    ("Cortex", "d19b86", .42, .19),
    ("Vessel bed", "dda269", .45, .17),
)
CHAMBERS = ("left cardiac atrium", "heart left ventricle", "right cardiac atrium", "heart right ventricle")


def contact():
    # Register the tint at rest, once per vertex. The shared wall deformation
    # then carries it along with the coronary attachment in the web renderer.
    raw = (ROOT / "web/heart-anatomy.json").read_bytes().replace(b"\r\n", b"\n")
    if sha256(raw).hexdigest() != "d0a13fcfb2898e7aa9d67881d96a173f3b3a8703ef39be85283ab79be09a5237":
        raise ValueError("Recheck the cardiac reference and its units before baking.")
    data = json.loads(raw)
    parts = {p["name"]: p for p in data["parts"]}

    def positions(piece):
        return np.asarray(piece["positions"]).reshape(-1, 3) * data["millimetersPerUnit"]

    xyz, faces = [], []
    for name, piece in parts.items():
        if piece["region"] != "vessel" or any(x in name.lower() for x in ("pulmon", "aort", "vena cava")):
            continue
        faces.extend((np.asarray(piece["indices"]).reshape(-1, 3) + len(xyz)).tolist())
        xyz.extend(positions(piece).tolist())
    vessels = BVHTree.FromPolygons(xyz, faces, all_triangles=True)
    output = bytearray()
    for name in CHAMBERS:
        vertices = positions(parts[name])
        output.extend(struct.pack("<I", len(vertices)))
        for point in vertices:
            distance = vessels.find_nearest(point, 8.0)[3]
            value = 0 if distance is None else (1.0 - distance / 8.0) ** 1.4
            output.append(round(255 * value))
    return bytes(output)


def atlas(name, expected):
    raw = (ROOT / "web" / name).read_bytes().replace(b"\r\n", b"\n")
    if sha256(raw).hexdigest() != expected:
        raise ValueError(f"Recheck the reference geometry and units of {name}.")
    return json.loads(raw)["parts"]


def points(part, scale):
    return np.frombuffer(b64decode(part["positions"]), "<i2").reshape(-1, 3) * scale


def faces(part):
    return np.frombuffer(b64decode(part["faces"]), "<u2").reshape(-1, 3).astype(np.int32)


def arch():
    # Two separately capped BodyParts3D segments leave a transverse dark line.
    # Bridge just the two rims facing each other on the ascending segment.
    # The posterior descending segment and valve landmark remain unchanged.
    parts = atlas("circulation-context.json", "7bc30f05366e33a4c25c1b663be79e419d374f8ffc6906cd283c639669970271")
    part = next(p for p in parts if p["kind"] == "aorta")
    mesh = bmesh.new()
    vertices = [mesh.verts.new(p) for p in points(part, .025)]
    for i, j, k in faces(part):
        mesh.faces.new((vertices[i], vertices[j], vertices[k]))
    low, high = -268.5, -262.7
    for y in (low, high):
        nearby = [f for f in mesh.faces if any(v.co.z > 20 and abs(v.co.y - y) < 10 for v in f.verts)]
        geom = list(dict.fromkeys(q for f in nearby for q in (*f.verts, *f.edges, f)))
        bmesh.ops.bisect_plane(mesh, geom=geom, plane_co=(0, y, 0), plane_no=(0, 1, 0), dist=1e-5)
    band = [f for f in mesh.faces if low < f.calc_center_median().y < high and f.calc_center_median().z > 19]
    bmesh.ops.delete(mesh, geom=band, context="FACES")
    edges = [e for e in mesh.edges if e.is_boundary and
             all(v.co.z > 19 and abs(v.co.y + 265.6) < 3.5 for v in e.verts)]
    if len(edges) != 100:
        raise ValueError("Aortic boundaries changed.")
    bmesh.ops.bridge_loops(mesh, edges=edges)
    if sum(e.is_boundary for e in mesh.edges) != 62 or any(
            not e.is_contiguous and not e.is_boundary for e in mesh.edges):
        raise ValueError("Incomplete arch join.")
    rim = [v for v in mesh.verts if v.co.z > 19 and abs(v.co.y + 265.6) < 4.]
    for _ in range(2):
        bmesh.ops.smooth_vert(mesh, verts=rim, factor=.38, use_axis_x=True, use_axis_y=True, use_axis_z=True)
    bmesh.ops.triangulate(mesh, faces=list(mesh.faces))
    mesh.verts.index_update()
    coords = np.rint(np.asarray([v.co[:] for v in mesh.verts]) * 40).astype("<i2")
    index = np.asarray([[v.index for v in f.verts] for f in mesh.faces], dtype="<u2")
    mesh.free()
    return struct.pack("<II", len(coords), len(index)) + coords.tobytes() + index.tobytes()


def cortex():
    # Sample a cosine-weighted hemisphere at each cortical vertex. The near
    # field preserves the shape of folds while the operator orbits the model.
    parts = atlas("brain-anatomy.json", "1ea368fbbb213b2bc31bc234579824dd1fd5e782e46dca959d287d639ec58def")
    tissue = [p for p in parts if p["kind"] != "artery"]
    xyz, indices = [], []
    for part in tissue:
        indices.extend((faces(part) + len(xyz)).tolist())
        xyz.extend(points(part, .01).tolist())
    tree = BVHTree.FromPolygons(xyz, indices, all_triangles=True)
    tri = np.array(indices)
    p = np.array(xyz)
    a, b, c = p[tri].transpose(1, 0, 2)
    cross = np.cross(b - a, c - a)
    normals = np.zeros_like(p)
    for i in tri.T:
        np.add.at(normals, i, cross)
    directions = []
    for i in range(112):
        height = 1 - 2 * (i + .5) / 112
        radius = math.sqrt(1 - height ** 2)
        phi = i * math.pi * (3 - math.sqrt(5))
        directions.append(Vector((radius * math.cos(phi), radius * math.sin(phi), height)))
    values = []
    for point, normal in zip(p, normals):
        n = Vector(normal).normalized()
        source = Vector(point) + .045 * n
        occlusion = total = 0.
        for direction in directions:
            weight = n.dot(direction)
            if weight > 0:
                total += weight
                hit = tree.ray_cast(source, direction, 18.)[3]
                if hit is not None:
                    occlusion += weight * (1 - hit / 18.)
        values.append(round(255 * (1 - occlusion / max(total, 1.e-5))))
    output = bytearray()
    pos = 0
    for part in tissue:
        count = part["vertices"]
        output.extend(struct.pack("<I", count))
        output.extend(values[pos:pos + count])
        pos += count
    return bytes(output)


def area(scene, name, position, color, watts, width, height=None):
    light = bpy.data.lights.new(name, "AREA")
    light.energy = watts
    light.color = color
    light.shape = "RECTANGLE" if height else "DISK"
    light.size = width
    if height:
        light.size_y = height
    obj = bpy.data.objects.new(name, light)
    scene.collection.objects.link(obj)
    obj.location = position
    obj.rotation_euler = (-Vector(position)).to_track_quat("-Z", "Y").to_euler()


def studio():
    # Use a new temporary scene. Leave the current file and preferences alone.
    scene = bpy.data.scenes.new("ECG material reference")
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 96
    scene.cycles.seed = 17
    scene.cycles.max_bounces = 3
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.use_denoising = False
    scene.render.resolution_x = scene.render.resolution_y = SIZE
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "TARGA_RAW"
    scene.render.image_settings.color_mode = "RGB"
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.world = bpy.data.worlds.new("Clinical fill")
    scene.world.use_nodes = True
    background = scene.world.node_tree.nodes.get("Background")
    background.inputs["Color"].default_value = (.44, .55, .68, 1)
    background.inputs["Strength"].default_value = .32
    camera = bpy.data.cameras.new("Response camera")
    camera.type = "ORTHO"
    camera.ortho_scale = 2
    eye = bpy.data.objects.new("Front view", camera)
    scene.collection.objects.link(eye)
    eye.location = (0, 0, 12)
    scene.camera = eye
    area(scene, "Warm softbox", (-20, 25, 27), (1, .892, .79), 10200, 21, 16)
    area(scene, "Window", (-11, 13, 19), (.96, .97, 1), 1680, 5, 11)
    area(scene, "Skylight", (12, 16, -12), (.66, .81, 1), 9300, 21, 12)
    area(scene, "Cool edge", (26, 0, 3), (.74, .88, 1), 4050, 7, 28)
    area(scene, "Low bounce", (-5, -18, 21), (1, .67, .55), 1600, 21, 15)
    area(scene, "Rear contour", (-26, -2, -9), (.67, .83, 1), 3100, 10, 24)
    sphere = bmesh.new()
    bmesh.ops.create_uvsphere(sphere, u_segments=192, v_segments=96, radius=1.0)
    geo = bpy.data.meshes.new("Calibration sphere")
    sphere.to_mesh(geo)
    sphere.free()
    geo.polygons.foreach_set("use_smooth", np.ones(len(geo.polygons), dtype=bool))
    scene.collection.objects.link(bpy.data.objects.new("Surface response", geo))
    material = bpy.data.materials.new("Tissue")
    material.use_nodes = True
    geo.materials.append(material)
    bsdf = material.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["IOR"].default_value = 1.40
    bsdf.inputs["Coat Roughness"].default_value = .215
    return scene, bsdf


def responses():
    scene, shader = studio()
    output = bytearray()
    with TemporaryDirectory(dir=ROOT / "build") as tmp:
        dest = Path(tmp) / "response.tga"
        scene.render.filepath = str(dest)
        for name, color, roughness, coat in TISSUES:
            rgb = tuple(((v / 255 + .055) / 1.055) ** 2.4 for v in bytes.fromhex(color))
            shader.inputs["Base Color"].default_value = (*rgb, 1)
            shader.inputs["Roughness"].default_value = roughness
            shader.inputs["Coat Weight"].default_value = coat
            bpy.ops.render.render(scene=scene.name, write_still=True)
            data = dest.read_bytes()
            if (data[2] != 2 or data[16] != 24 or struct.unpack_from("<HH", data, 12) != (SIZE, SIZE)):
                raise ValueError("Expected an uncompressed 24-bit lighting table.")
            bgr = np.frombuffer(data, np.uint8, SIZE * SIZE * 3, 18 + data[0]).reshape(SIZE, SIZE, 3)
            if data[17] & 32:
                bgr = bgr[::-1]
            output.extend(bgr[:, :, ::-1].tobytes())
            print("Baked", name, flush=True)
    return bytes(output)


def main():
    dest = Path(sys.argv[sys.argv.index("--") + 1])
    if dest.exists():
        raise ValueError("Choose a fresh output path.")
    (ROOT / "build").mkdir(exist_ok=True)
    proximity = contact()
    packed = struct.pack("<4sHH", b"ECL2", SIZE, len(TISSUES)) + responses() + proximity + cortex() + arch()
    with dest.open("xb") as output:
        output.write(packed)
    print(len(packed), sha256(packed).hexdigest())


if __name__ == "__main__":
    main()
