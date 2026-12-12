"""Build the offline BodyParts3D thorax, skull and extracranial artery context.

Uses the v4.0 OBJ archive and element table pinned in prepare_brain.py.
Run from the checkout: python tools/prepare_circulation.py
"""
import json
from pathlib import Path
import re
import zipfile

import numpy as np

from prepare_brain import ROOT, ZIP_SHA, TABLE_SHA, confirm, group, load_obj, reduce_mesh, pack, crop_inferior


def tissue(name):
    if name in {"frontal bone", "parietal bone", "occipital bone", "temporal bone", "mandible",
                "zygomatic bone", "maxilla", "nasal bone"}:
        return "skull"
    if name in {"cervical vertebra", "clavicle", "body of sternum", "manubrium"} or re.fullmatch(
            r"(first|second|third|fourth|fifth|sixth|seventh|eighth) (thoracic vertebra|rib|costal cartilage)", name):
        return "thorax"
    if name in {"ascending aorta", "arch of aorta", "brachiocephalic artery", "subclavian artery",
                "common carotid artery", "internal carotid artery", "vertebral artery", "descending thoracic aorta"}:
        return "aorta" if "aorta" in name else "arteries"
    return None


def main():
    archive = ROOT/"build/isa_BP3D_4.0_obj_99.zip"
    table = ROOT/"build/isa_element_parts.txt"
    confirm(archive, ZIP_SHA)
    confirm(table, TABLE_SHA)
    lookup = {}
    brain_elements, valve_elements = set(), set()
    for row in table.read_text(encoding="utf-8").splitlines()[1:]:
        fma, name, element = row.split("\t")
        if kind := tissue(name):
            lookup[element] = kind, name
        if group(int(fma[3:]), name) in {"left", "right", "cerebellum", "stem"}:
            brain_elements.add(element)
        if name == "cusp of aortic valve":
            valve_elements.add(element)
    parts = []
    with zipfile.ZipFile(archive) as z:
        paths = {Path(n).stem:n for n in z.namelist() if n.endswith(".obj")}
        def vertices(elements):
            return np.concatenate([load_obj(z, paths[e])[0] for e in sorted(elements)])
        cerebral = vertices(brain_elements)
        lo, hi = cerebral.min(axis=0), cerebral.max(axis=0)
        center = (lo+hi)/2
        def to_scene(v):
            return (v-center)[..., [0,2,1]] * [1,1,-1]
        valve = vertices(valve_elements)
        landmark = to_scene((valve.min(axis=0)+valve.max(axis=0))/2)
        for kind in ("skull","thorax","aorta","arteries"):
            points, faces, names, offset = [], [], [], 0
            for element, (category, name) in sorted(lookup.items()):
                if category != kind:
                    continue
                p, tris = load_obj(z,paths[element])
                # These arteries continue in the brain atlas. Split on its exact inferior cut.
                if name in {"internal carotid artery", "vertebral artery"}:
                    p *= [1,1,-1]
                    p, tris = crop_inferior(p,tris,-(lo[2]-9))
                    p *= [1,1,-1]
                # The visible field ends below the heart, leaving a flat distal cut.
                if name == "descending thoracic aorta":
                    p, tris = crop_inferior(p,tris,center[2]+landmark[1]-98)
                p, tris = reduce_mesh(p,tris,2.6 if kind in {"skull","thorax"} else .67)
                p = to_scene(p)
                points.append(p); faces.append(tris+offset); offset+=len(p); names.append([element,name])
            p = np.concatenate(points); tris = np.concatenate(faces)
            # 0.025 mm quantization covers the full cardiac-to-cranial field in int16.
            q = np.rint(p*40)
            assert len(p)<65536 and np.abs(q).max()<32767
            parts.append(dict(kind=kind, sources=names, positions=pack(q,"<i2"),faces=pack(tris,"<u2")))
            print(kind,len(names),len(p),len(tris), np.round(p.min(axis=0),1), np.round(p.max(axis=0),1))
    data = {"schema":"circulation-context/v1","mm_per_unit":.025,"valve_center_mm":landmark.round(3).tolist(),"parts":parts}
    print("Valve center in brain atlas space (mm)", data["valve_center_mm"])
    (ROOT/"web/circulation-context.json").write_text(json.dumps(data,separators=(",",":"))+"\n", encoding="utf-8",newline="\n")


if __name__ == "__main__":
    main()

