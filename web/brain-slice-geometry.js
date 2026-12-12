// Atlas coordinates are millimetres. v grows upward on the section plate.
const axes = {
  sagittal: [0, 2, 1],   // normal x; anterior z, superior y
  coronal: [2, 0, 1],    // normal z; left x, superior y
  axial: [1, 0, 2]       // normal y; left x, anterior z
};

function traceContours(nodes, edges) {
  const closed = [], open = [];
  const visited = new Uint8Array(edges.length);
  function follow(first, edge) {
    const points = [first.u, first.v];
    let current = first;
    while (!visited[edge.id]) {
      visited[edge.id] = 1;
      current = edge.a === current ? edge.b : edge.a;
      if (current === first) break;
      points.push(current.u, current.v);
      if (current.edges.length !== 2) break;
      edge = current.edges[0] === edge ? current.edges[1] : current.edges[0];
    }
    const paths = current === first && points.length >= 6 ? closed : open;
    paths.push(Float32Array.from(points));
  }
  // Stop chains at boundaries and nonmanifold junctions. A ring may return
  // to its own junction; unrelated open ends are never joined to fill tissue.
  for (const node of nodes.values()) {
    if (node.edges.length === 2) continue;
    for (const edge of node.edges) if (!visited[edge.id]) follow(node, edge);
  }
  for (const edge of edges) if (!visited[edge.id]) follow(edge.a, edge);
  return {closed, open};
}

function cutPart(part, dimensions, offset, epsilon, weld) {
  const {kind, positions, indices} = part;
  const [normal, u, v] = dimensions;
  const nodes = new Map(), edges = [], lineKeys = new Set(), flatEdges = new Map();
  function node(x, y) {
    // Shared edges can be encoded with duplicate vertex IDs, or interpolated
    // in reverse order. Join numerically identical endpoints in plate space.
    const key = Math.round(x / weld) + ":" + Math.round(y / weld);
    let point = nodes.get(key);
    if (!point) {
      point = {id:nodes.size, u:x, v:y, edges:[]};
      nodes.set(key, point);
    }
    return point;
  }
  function connection(a, b, coplanar = false) {
    if (a === b) return;
    const key = a.id < b.id ? a.id + ":" + b.id : b.id + ":" + a.id;
    // For a patch lying in the plane, only its boundary survives. Interior
    // triangulation diagonals occur twice and cancel.
    if (coplanar) {
      if (flatEdges.has(key)) flatEdges.delete(key);
      else flatEdges.set(key, [a,b]);
      return;
    }
    if (lineKeys.has(key)) return;
    lineKeys.add(key);
    const edge = {id:edges.length, a, b};
    edges.push(edge); a.edges.push(edge); b.edges.push(edge);
  }
  function vertex(i) { return node(positions[i+u], positions[i+v]); }
  function crossing(i, j, di, dj) {
    const t = di / (di-dj);
    return node(positions[i+u] + t*(positions[j+u]-positions[i+u]),
                positions[i+v] + t*(positions[j+v]-positions[i+v]));
  }
  const ids = new Int32Array(3), distances = new Float64Array(3);
  for (let face=0; face<indices.length; face+=3) {
    const a = indices[face]*3, b = indices[face+1]*3, c = indices[face+2]*3;
    const da = positions[a+normal]-offset, db = positions[b+normal]-offset, dc = positions[c+normal]-offset;
    if ((da>epsilon && db>epsilon && dc>epsilon) || (da< -epsilon && db< -epsilon && dc< -epsilon)) continue;
    ids[0]=a; ids[1]=b; ids[2]=c;
    distances[0]=Math.abs(da)<=epsilon ? 0 : da;
    distances[1]=Math.abs(db)<=epsilon ? 0 : db;
    distances[2]=Math.abs(dc)<=epsilon ? 0 : dc;
    if (distances[0]===0 && distances[1]===0 && distances[2]===0) {
      const p=vertex(a), q=vertex(b), r=vertex(c);
      connection(p,q,true); connection(q,r,true); connection(r,p,true);
    } else {
      let first=null;
      for (let k=0; k<3; k++) {
        const next=(k+1)%3, di=distances[k], dj=distances[next];
        let pt;
        if (di===0) pt=vertex(ids[k]);
        else if ((di<0 && dj>0) || (di>0 && dj<0)) pt=crossing(ids[k],ids[next],di,dj);
        else continue;
        if (first) { connection(first,pt); break; }
        first=pt;
      }
    }
  }
  for (const [a,b] of flatEdges.values()) connection(a,b);
  const segments = new Float32Array(edges.length*4);
  for (const {id,a,b} of edges) {
    segments[id*4]=a.u; segments[id*4+1]=a.v;
    segments[id*4+2]=b.u; segments[id*4+3]=b.v;
  }
  return {kind,segments,...traceContours(nodes,edges)};
}

export function createBrainSlicer(parts) {
  if (!Array.isArray(parts) || !parts.length) throw new TypeError("A registered triangle atlas is required.");
  const low=[Infinity,Infinity,Infinity], high=[-Infinity,-Infinity,-Infinity];
  for (const {positions,indices} of parts) {
    if (!positions?.length || positions.length%3 || !indices?.length || indices.length%3)
      throw new RangeError("Atlas coordinates and triangle indices must come in triples.");
    for (let i=0; i<positions.length; i++) {
      const axis=i%3, p=positions[i];
      if (!Number.isFinite(p)) throw new RangeError("Invalid atlas coordinate.");
      low[axis]=Math.min(low[axis],p); high[axis]=Math.max(high[axis],p);
    }
    const count=positions.length/3;
    for (const i of indices) if (!Number.isInteger(i) || i<0 || i>=count) throw new RangeError("Invalid atlas index.");
  }
  const extents = Object.fromEntries(Object.entries(axes).map(([plane,[n,u,v]])=>[plane,
    Object.freeze({min:low[n],max:high[n],uMin:low[u],uMax:high[u],vMin:low[v],vMax:high[v]})]));
  let previous;
  function bounds(plane) {
    if (!Object.hasOwn(extents, plane)) throw new RangeError("Unknown anatomical section plane.");
    return extents[plane];
  }
  function slice(plane,offsetMm) {
    const box=bounds(plane);
    if (!Number.isFinite(offsetMm)) throw new RangeError("A finite section offset in mm is required.");
    if (previous?.plane===plane && previous.offsetMm===offsetMm) return previous;
    // Atlas positions arrive as Float32; decimal slider values may lie less
    // than one float ULP from a nominally coincident atlas vertex.
    const epsilon=Math.max(1,Math.abs(box.min),Math.abs(box.max))*6e-8;
    const weld=Math.max(1,box.uMax-box.uMin,box.vMax-box.vMin)*1e-9;
    previous={plane,offsetMm,bounds:box,parts:parts.map(part=>cutPart(part,axes[plane],offsetMm,epsilon,weld))};
    return previous;
  }
  return {bounds,slice};
}
