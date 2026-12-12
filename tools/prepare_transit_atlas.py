"""Build the pulmonary-to-cerebral teaching plates from the project's registered surfaces.

Run python tools/prepare_transit_atlas.py at the checkout root (NumPy + Pillow).
The scene composites the separate HuBMAP lung plate at runtime.
"""
import base64
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"
W, H = 660, 1160
OUT = Image.new("RGBA", (W * 5, H))


def read_meshes(name, scale):
    atlas = json.loads((WEB / name).read_text())
    parts = {}
    for p in atlas["parts"]:
        v = np.frombuffer(base64.b64decode(p["positions"]), "<i2").reshape(-1, 3) * scale
        f = np.frombuffer(base64.b64decode(p["faces"]), "<u2").reshape(-1, 3)
        shade = (np.frombuffer(base64.b64decode(p["shade"]), "u1") / 255 if "shade" in p
                 else np.ones(len(v)))
        parts[p["kind"]] = (v, f, shade)
    return atlas, parts


def normalized(a):
    return a / np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-8)


def project(meshes, width, height, pixels_per_mm, origin, direction=(0, 0, 1), up=(0, 1, 0)):
    eye = normalized(np.array(direction, dtype=float))
    right = normalized(np.cross(up, eye))
    rotation = np.stack([right, normalized(np.cross(eye, right)), eye])
    zbuffer = np.full((height, width), -1e6, np.float32)
    light = np.zeros_like(zbuffer)
    rim = np.zeros_like(zbuffer)
    for v, f, shade in meshes:
        v = (v - origin) @ rotation.T
        normals = np.zeros_like(v)
        tri = v[f]
        face_normal = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
        for corner in range(3):
            np.add.at(normals, f[:, corner], face_normal)
        normals = normalized(normals)
        # Consistent two-sided shading for open source meshes and inferior plates.
        normals[normals[:, 2] < 0] *= -1
        diffuse = np.maximum(0, normals @ normalized(np.array([-.55,.68,.56])))
        contour = (1 - np.abs(normals[:, 2])) ** 1.1
        bright = np.clip((.30 + .71 * diffuse + .12 * contour) * shade, 0, 1.15)
        v[:, 0] = width / 2 + v[:, 0] * pixels_per_mm
        v[:, 1] = height / 2 - v[:, 1] * pixels_per_mm
        tri = v[f]
        lo = np.maximum(0, np.floor(tri[:, :, :2].min(axis=1)).astype(int))
        hi = np.minimum([width-1,height-1], np.ceil(tri[:, :, :2].max(axis=1)).astype(int))
        shape = hi - lo + 1
        visible = np.flatnonzero((shape > 0).all(axis=1))
        # Group triangles into equal-size tiles, then z-test every covered pixel.
        tiles = np.ceil(np.log2(shape[visible])).astype(int)
        for size in np.unique(tiles, axis=0):
            indices = visible[(tiles == size).all(axis=1)]
            dx, dy = 2 ** size
            yy, xx = np.mgrid[:dy,:dx]
            chunk = max(1, 200000 // (dx*dy))
            for start in range(0,len(indices),chunk):
                ix = indices[start:start+chunk]
                x = lo[ix,0,None,None] + xx
                y = lo[ix,1,None,None] + yy
                a,b,c = (tri[ix,i,:,None,None] for i in range(3))
                px,py = x+.5-a[:,0], y+.5-a[:,1]
                ux,uy = b[:,0]-a[:,0], b[:,1]-a[:,1]
                vx,vy = c[:,0]-a[:,0], c[:,1]-a[:,1]
                det = ux*vy-uy*vx
                inv = np.divide(1,det,out=np.zeros_like(det),where=np.abs(det)>1e-9)
                vb,vc = (px*vy-py*vx)*inv, (ux*py-uy*px)*inv
                va = 1-vb-vc
                hit = (va>=0)&(vb>=0)&(vc>=0)&(inv!=0)&(x<width)&(y<height)
                t,j,k = np.nonzero(hit)
                if not len(t):
                    continue
                weights = np.stack([va[t,j,k],vb[t,j,k],vc[t,j,k]],axis=1)
                yi,xi = y[t,j,k],x[t,j,k]
                ids = ix[t]
                z = (weights*tri[ids,:,2]).sum(axis=1).astype(np.float32)
                np.maximum.at(zbuffer,(yi,xi),z)
                front = z == zbuffer[yi,xi]
                yi,xi,weights,verts = yi[front],xi[front],weights[front],f[ids[front]]
                light[yi,xi] = (weights*bright[verts]).sum(axis=1)
                rim[yi,xi] = (weights*contour[verts]).sum(axis=1)
    return zbuffer,light,rim


def surface(buffers, color, alpha=1, ghost=False):
    z,light,rim = buffers
    mask = z > -1e5
    if not mask.any():
        raise ValueError("Empty anatomical surface")
    lo,hi = np.percentile(z[mask], [2,98])
    depth = np.clip((z-lo)/max(1,hi-lo),0,1)
    depth8 = Image.fromarray(np.uint8(depth*255))
    blur = np.asarray(depth8.filter(ImageFilter.GaussianBlur(4)),dtype=float)/255
    shade = light * (.74+.26*depth) * (1-np.minimum(.4,np.maximum(0,blur-depth)*1.6))
    rgb = np.clip(np.array(color)*shade[:,:,None],0,255)
    density = (.20 + .6*rim + .18*depth) if ghost else 1
    return Image.fromarray(np.dstack([rgb,255*mask*alpha*density]).astype("u1"))


def anterior(meshes):
    return project(meshes,W,H,2,np.array([0,-190,0]))


def main():
    context, torso = read_meshes("circulation-context.json",.025)
    _, brain = read_meshes("brain-anatomy.json",.01)
    base = surface(anterior([torso["skull"],torso["thorax"]]), [153,183,192], .70, ghost=True)
    cortex = surface(anterior([brain[k] for k in ("left","right","cerebellum","stem")]), [201,181,170])
    base.alpha_composite(cortex)
    OUT.paste(base,(0,0))

    heart = json.loads((WEB / "heart-anatomy.json").read_text())
    valve = next(p for p in heart["parts"] if p["name"] == "aortic valve")
    points = np.array(valve["positions"]).reshape(-1,3)
    center = (points.min(axis=0)+points.max(axis=0))/2
    def cardiac(names):
        parts = []
        for part in heart["parts"]:
            if part["name"] not in names:
                continue
            v = (np.array(part["positions"]).reshape(-1,3)-center)*heart["millimetersPerUnit"]+context["valve_center_mm"]
            f = np.array(part["indices"]).reshape(-1,3)
            parts.append((v,f,np.ones(len(v))))
        return parts
    chambers = cardiac({"heart left ventricle","left cardiac atrium","heart right ventricle","right cardiac atrium"})
    heart_surface = anterior(chambers)
    card = surface(heart_surface, [188,124,109])
    veins = cardiac({p["name"] for p in heart["parts"] if p["name"].startswith("pulmonary vein")})
    card.alpha_composite(surface(anterior(veins),[189,143,123]))
    for names,color in [
        ({"left anterior descending artery","left circumflex artery","diagonal branch of left anterior descending artery",
          "left coronary artery","left marginal artery","right coronary artery","right marginal artery"},[220,158,126]),
        ({"small cardiac vein","great cardiac vein","middle cardiac vein","left marginal vein"},[156,125,131]),
    ]:
        depth,light,rim = anterior(cardiac(names))
        depth[depth < heart_surface[0]-2.5] = -1e6
        card.alpha_composite(surface((depth,light,rim),color))
    OUT.paste(card,(W,0))

    vessels = [torso["aorta"],torso["arteries"]]
    # Bridge only the missing interval between the two named carotid fragments.
    for side, x1, x2, z0 in [(-1,-15.9,-34.7,31.8),(1,19.2,36.2,28.2)]:
        u = np.linspace(0,1,22)
        theta = np.arange(16)*np.pi/8
        radius = (3.85-1.8*u)[:,None]
        x = x1+(x2-x1)*u + side*1.75*np.sin(np.pi*u)
        verts = np.stack([x[:,None]+radius*np.cos(theta),
                          np.broadcast_to((-176+65*u)[:,None],(len(u),len(theta))),
                          (z0+(26-z0)*u)[:,None]+radius*np.sin(theta)],axis=2).reshape(-1,3)
        i,j = np.mgrid[:len(u)-1,:16]
        a=i*16+j; b=i*16+(j+1)%16
        faces=np.stack([a,b,b+16,a,b+16,a+16],axis=-1).reshape(-1,3)
        vessels.append((verts,faces,np.ones(len(verts))))
    depth,light,rim = anterior(vessels)
    # Keep the ascending aorta visible in the cardiac cutaway. Occlude the
    # posterior descending thoracic segment behind the heart and crop the
    # distal continuation outside the illustrated path.
    yy = np.arange(H)[:,None]
    rear = (yy > 684) & (depth < 18)
    depth[rear & ((depth < heart_surface[0]) | (yy > 804))] = -1e6
    OUT.paste(surface((depth,light,rim),[238,205,175]),(2*W,0))
    OUT.paste(surface(anterior([brain["artery"]]),[245,221,211]),(3*W,0))

    # Magnified inferior-oblique plate of the cerebral arterial bed.
    def basal(parts):
        return project([brain[k] for k in parts],W,580,3.05,np.zeros(3),(.12,-.92,.37),(0,.37,.92))
    basal_tissue = surface(basal(["left","right","cerebellum","stem"]),[198,178,170])
    basal_vessels = surface(basal(["artery"]),[244,217,204])
    OUT.paste(basal_tissue,(4*W,0)); OUT.paste(basal_vessels,(4*W,580))
    OUT.save(WEB/"transit-atlas.webp", lossless=True, method=5)
    print("Wrote", WEB/"transit-atlas.webp")


if __name__ == "__main__":
    main()

