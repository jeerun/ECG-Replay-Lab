"""Project the pinned HRA v1.2 lung into aligned, independently deformable layers.

Usage: python tools/prepare_lung_atlas.py build/hra-lung.glb
Requires numpy and Pillow. Source URL and attribution are in web/LUNG-CREDITS.txt.
"""
import argparse
import hashlib
import json
from pathlib import Path
import struct

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
SHA256 = "a6a81718f4d0974bcbab47c6dc38efc941ad5c7f5f256bf7ff112c710a7fd932"
W, H = 640, 616
SCALE = 2200
LOBES = {
    1: [6, 7, 8, 9, 10], 2: [12, 13, 14, 15, 16],
    3: [21, 22, 23, 24, 25], 4: [28, 29], 5: [32, 33, 34],
}
LEFT_LUNG = LOBES[1] + LOBES[2]
RIGHT_LUNG = LOBES[3] + LOBES[4] + LOBES[5]
LEFT_AIRWAY = [51, 53, 54, *range(56, 66)]
RIGHT_AIRWAY = [67, 69, 70, 71, *range(73, 83)]


def read_glb(path):
    blob = path.read_bytes()
    if hashlib.sha256(blob).hexdigest() != SHA256:
        raise ValueError("Expected the pinned Human Reference Atlas v1.2 lung GLB")
    size = struct.unpack_from("<I", blob, 12)[0]
    gltf = json.loads(blob[20:20+size])
    buf = memoryview(blob)[28+size:]

    def values(index):
        a = gltf["accessors"][index]
        v = gltf["bufferViews"][a["bufferView"]]
        dtype = {5123: "<u2", 5125: "<u4", 5126: "<f4"}[a["componentType"]]
        cols = {"SCALAR": 1, "VEC3": 3}[a["type"]]
        assert v.get("byteStride", cols*np.dtype(dtype).itemsize) == cols*np.dtype(dtype).itemsize
        return np.frombuffer(buf, dtype=dtype, count=cols*a["count"],
                             offset=a.get("byteOffset", 0)+v.get("byteOffset", 0)).reshape(-1, cols)
    meshes = {}
    for i in set(LEFT_LUNG + RIGHT_LUNG + LEFT_AIRWAY + RIGHT_AIRWAY + [44, 46, 47, 83, 84]):
        node = gltf["nodes"][i]
        assert not set(node).intersection(["matrix", "translation", "rotation", "scale"])
        p, = gltf["meshes"][node["mesh"]]["primitives"]
        meshes[i] = (values(p["attributes"]["POSITION"]), values(p["attributes"]["NORMAL"]),
                     values(p["indices"]).reshape(-1, 3))
    return meshes


def project(vertices):
    return np.stack([W/2 + (vertices[:, 0]+0.005)*SCALE,
                     (0.635-vertices[:, 1])*SCALE, vertices[:, 2]*1000], axis=1)


def rasterize(meshes, parts):
    ids = np.zeros((H, W), dtype="uint8")
    depth = np.full((H, W), -1000, dtype="float32")
    normals = np.zeros((H, W, 3), dtype="float32")
    left_airway = 51 in parts
    for part in parts:
        pos, norm, indices = meshes[part]
        if part == 83:
            centers = pos[indices, 0].mean(axis=1)
            indices = indices[centers > -0.007] if left_airway else indices[centers <= -0.007]
        pv = project(pos)
        tris = pv[indices]
        a, b, c = tris[:, 0], tris[:, 1], tris[:, 2]
        area = (b[:, 0]-a[:, 0])*(c[:, 1]-a[:, 1]) - (b[:, 1]-a[:, 1])*(c[:, 0]-a[:, 0])
        for t in np.flatnonzero(area < -0.02):
            x1, y1, z1 = a[t]
            x2, y2, z2 = b[t]
            x3, y3, z3 = c[t]
            xmin, ymin = np.maximum(np.floor(tris[t, :, :2].min(axis=0)).astype(int), [0, 0])
            xmax, ymax = np.minimum(np.ceil(tris[t, :, :2].max(axis=0)).astype(int), [W-1, H-1])
            if xmax < xmin or ymax < ymin:
                continue
            box = np.s_[ymin:ymax+1, xmin:xmax+1]
            yy, xx = np.ogrid[ymin:ymax+1, xmin:xmax+1]
            xx = xx+0.5-x1
            yy = yy+0.5-y1
            w2 = (xx*(y3-y1)-yy*(x3-x1))/area[t]
            w3 = ((x2-x1)*yy-(y2-y1)*xx)/area[t]
            z = z1 + (z2-z1)*w2 + (z3-z1)*w3
            update = (w2 >= 0) & (w3 >= 0) & (w2+w3 <= 1) & (z > depth[box])
            if not update.any():
                continue
            n1, n2, n3 = norm[indices[t]]
            normals[box][update] = n1 + (n2-n1)*w2[update,None] + (n3-n1)*w3[update,None]
            depth[box][update] = z[update]
            ids[box][update] = part
    return ids, depth, normals


def shade(meshes, parts, tissue, cutaway=False):
    ids, depth, normals = rasterize(meshes, parts)
    inside = ids > 0
    normals /= np.maximum(0.001, np.linalg.norm(normals, axis=-1, keepdims=True))
    nx, ny, nz = np.moveaxis(normals, -1, 0)
    key = np.clip(-0.55*nx + 0.63*ny + 0.58*nz, 0, 1)
    fill = np.clip(0.73*nx + 0.35*ny + 0.45*nz, 0, 1)
    rim = (1-np.clip(nz,0,1))**3
    spec = np.clip(-0.35*nx + 0.41*ny + 0.84*nz,0,1)**18
    d = np.clip((depth+160)/160, 0, 1)
    if tissue:
        # Segment surfaces build one continuous lobe. Highlight only the genuine
        # interlobar fissures visible to this anterior viewing direction.
        lobes = np.zeros_like(ids)
        for group, members in LOBES.items():
            lobes[np.isin(ids, members)] = group
        groove = np.zeros_like(inside)
        for axis in [0, 1]:
            adj = np.roll(lobes, 1, axis=axis)
            groove |= (lobes != adj) & (lobes > 0) & (adj > 0)
        grooves = np.asarray(Image.fromarray(np.uint8(groove)*255).filter(ImageFilter.GaussianBlur(1.15)))/255
        rng = np.random.default_rng(11473)
        noise = rng.normal(0, 1, (H,W))
        def field(step):
            lattice = rng.integers(0, 256, (H//step+2,W//step+2), dtype="uint8")
            return np.asarray(Image.fromarray(lattice).resize((W,H),Image.Resampling.BICUBIC))/255-0.5
        texture = 0.020*noise + 0.11*field(3) + 0.13*field(12) + 0.15*field(48)
        parenchyma = (0.08 + 0.48*key + 0.18*fill + 0.17*d + 0.21*rim + texture - 0.82*grooves)
        # Copper-gray pleura and cool backlighting, with the anterior surface
        # rendered translucent in the browser to expose the dark bronchial tree.
        rgb = (np.array([125,152,166])[None,None,:]*parenchyma[:,:,None] +
               rim[:,:,None]*[30,51,58] + spec[:,:,None]*[26,28,30])
    else:
        cartilage = np.isin(ids, [46, 47, 83])
        illum = 0.23 + 0.63*key + 0.21*fill + 0.07*d
        rgb = illum[:,:,None]*[169,189,187] + spec[:,:,None]*[34,39,43] + rim[:,:,None]*[15,19,23]
        rgb += cartilage[:,:,None]*[18,13,6]
    rgba = np.zeros((H,W,4), dtype="uint8")
    rgba[inside,:3] = np.uint8(np.clip(rgb[inside],0,255))
    if cutaway:
        body = np.uint8(inside)*255
        edge = np.asarray(Image.fromarray(body).filter(ImageFilter.MinFilter(5)))
        contour = (body.astype(float)-edge)/255
        alpha = 16 + 18*d + 48*rim + 116*contour + 140*grooves
        rgba[inside,3] = np.uint8(np.clip(alpha[inside],0,230))
        rgba[inside,:3] = np.uint8(np.clip(rgb[inside]+[37,47,55],0,255))
    else:
        rgba[inside,3] = 255
    return Image.fromarray(rgba)


def centerline(vertices, root):
    # Average cross-sections perpendicular to each bronchus' principal axis.
    center = vertices.mean(axis=0)
    axis = np.linalg.svd(vertices-center, full_matrices=False)[2][0]
    depth = (vertices-center)@axis
    order = vertices[np.argsort(depth)]
    pts = np.array([section.mean(axis=0) for section in np.array_split(order, 10)])
    if np.linalg.norm(pts[0]-root) > np.linalg.norm(pts[-1]-root):
        pts = pts[::-1]
    return project(pts)[:,:2]


def terminal_tree(membrane, paths):
    # Fine peripheral branches beyond the tertiary atlas surfaces are illustrative.
    strokes = Image.new("RGBA", (W,H))
    draw = ImageDraw.Draw(strokes)
    rng = np.random.default_rng(81022)
    def fork(start, direction, length, level):
        normal = np.array([-direction[1],direction[0]])
        end = start+length*direction
        mid = (start+end)/2 + normal*rng.uniform(-0.10,0.10)*length
        line = [tuple(start),tuple(mid),tuple(end)]
        draw.line(line, (14,35,41,155), width=max(1,level))
        draw.line([(x,y-0.5) for x,y in line], (154,179,182,95), width=1)
        if level > 1:
            for sign in [-1,1]:
                turn = rng.uniform(0.28,0.67)*sign
                toward = np.cos(turn)*direction + np.sin(turn)*normal
                fork(end, toward, length*rng.uniform(0.67,0.86), level-1)
    for pts in paths:
        delta = pts[-1]-pts[-4]
        vec = delta / max(0.01,np.linalg.norm(delta))
        fork(pts[-2], vec, rng.uniform(20,35), 4)
    mask = np.asarray(membrane.getchannel("A"))>0
    arr = np.array(strokes)
    arr[:,:,3] = arr[:,:,3]*mask
    membrane.alpha_composite(Image.fromarray(arr))


def prepare(path):
    meshes = read_glb(path)
    layers = [shade(meshes, RIGHT_LUNG, True), shade(meshes, LEFT_LUNG, True),
              shade(meshes, RIGHT_AIRWAY+[83], False), shade(meshes, LEFT_AIRWAY+[83], False),
              shade(meshes, [84,44,46,47], False),
              shade(meshes, RIGHT_LUNG, True, cutaway=True),
              shade(meshes, LEFT_LUNG, True, cutaway=True)]
    paths = []
    for side, parts, root in [(0,RIGHT_AIRWAY,[-0.044,0.494,-0.09]),
                               (1,LEFT_AIRWAY,[0.045,0.5,-0.093])]:
        curves = []
        for i in parts:
            reference = [-0.008, 0.535, -0.075] if i in (51,67) else root
            pts = centerline(meshes[i][0],np.array(reference))
            curves.append(pts)
        tertiary = curves[4 if side == 0 else 3:]
        terminal_tree(layers[side], tertiary)
        terminal_tree(layers[side+5], tertiary)
        paths.append([np.round(c,1).tolist() for c in curves])
    lines = "// Generated by tools/prepare_lung_atlas.py from the HRA v1.2 lung.\n"
    lines += "export const airways = "+json.dumps(paths,separators=(",",":"))+";\n"
    (ROOT/"web/lung-paths.js").write_text(lines, encoding="utf8", newline="\n")
    atlas = Image.new("RGBA", (W*len(layers),H))
    for i, image in enumerate(layers):
        atlas.paste(image,(W*i,0))
    atlas.save(ROOT/"web/lung-atlas.webp", lossless=True, method=6)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("glb", type=Path)
    prepare(parser.parse_args().glb)
