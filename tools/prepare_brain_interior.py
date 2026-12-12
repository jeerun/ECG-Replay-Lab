"""Extract deep cerebral structures in the coordinate frame of the local brain atlas."""
import json
from pathlib import Path
import zipfile

import numpy as np

from prepare_brain import ROOT, ZIP_SHA, TABLE_SHA, confirm, group, load_obj, reduce_mesh, pack

STYLES = {
    "lateral ventricle": ("ventricle", "#6cc9df"),
    "third ventricle": ("ventricle", "#6cc9df"),
    "fourth ventricle": ("ventricle", "#6cc9df"),
    "thalamus": ("thalamus", "#e2ae71"),
    "caudate nucleus": ("caudate", "#df867b"),
    "putamen": ("putamen", "#b990c1"),
    "globus pallidus": ("pallidum", "#c2b075"),
    "hippocampus": ("hippocampus", "#86bda0"),
    "internal capsule": ("internal-capsule", "#ddd2b8"),
    "corpus callosum": ("corpus-callosum", "#f0dcc1"),
}

def main():
    atlas, table = ROOT/"build/isa_BP3D_4.0_obj_99.zip", ROOT/"build/isa_element_parts.txt"
    confirm(atlas, ZIP_SHA)
    confirm(table, TABLE_SHA)
    cortical, elements = set(), {}
    for row in table.read_text(encoding="utf-8").splitlines()[1:]:
        fma, name, element = row.split("\t")
        if group(int(fma[3:]), name) in {"left","right","cerebellum","stem"}:
            cortical.add(element)
        common = name.removeprefix("left ").removeprefix("right ")
        if common in STYLES and (name != common or common in {"third ventricle","fourth ventricle","corpus callosum"}):
            elements[element] = (fma,name,*STYLES[common])
    parts=[]
    with zipfile.ZipFile(atlas) as z:
        paths = {Path(n).stem:n for n in z.namelist() if n.endswith(".obj")}
        cortical_points = np.concatenate([load_obj(z,paths[e])[0] for e in sorted(cortical)])
        center = (cortical_points.min(axis=0)+cortical_points.max(axis=0))/2
        for element,(fma,name,kind,color) in sorted(elements.items()):
            p,tri = load_obj(z,paths[element])
            p,tri = reduce_mesh(p,tri,.43)
            q = np.rint((p-center)[:,[0,2,1]] * [100,100,-100])
            assert np.max(np.abs(q))<32767 and len(p)<65536
            parts.append(dict(kind=kind, name=name, fma=fma, element=element, color=color,
                             positions=pack(q,"<i2"),faces=pack(tri,"<u2")))
    data = {"schema":"circulation-deep/v1","mm_per_unit":.01,"parts":parts}
    (ROOT/"web/circulation-deep.json").write_text(json.dumps(data,separators=(",",":"))+"\n",encoding="utf-8",newline="\n")
    print(len(parts),"deep structures", [(p["name"],p["fma"]) for p in parts])


if __name__=="__main__":
    main()

