"""THE LANTERN (ABYSSAL TETHER 3D) - THE USHER v2: from the sculpted volumes (usher_sculpt.py) to assets/models/usher.glb.

    python build_usher.py --out CACHE/rig           (bpy) the skeleton, the clips and the throat's curve: the old builder, only its mesh is thrown away
    python build_usher_sculpt.py sculpt|mesh|bake PART      as in build_mason_sculpt.py, whose steps these are
    python build_usher_sculpt.py pack [OUT]         bones, clips, skin, one atlas -> OUT/usher.glb (PNG maps)
    python build_usher_sculpt.py all [OUT]          everything, three parts at a time
Then compress_glbs.mjs --only usher, then compress_glb_textures.mjs --only usher (in that order).

What the game reads (src/render/usherView.js): meshes Usher_LOD0..2 (one draw each, material Usher_body: albedo, normal, ORM) and Usher_glow (the light in
his mouth), one skin, the clips Idle / Walk / Lunge / Listen, `extras.usher` = { fingers, bell }. Bones: the 34 of build_usher.py, plus nine per hand
(Hand_X_fMa/b: four fingers of two joints and a thumb) and Bell (the toll bell on his hip swings).
_MASK: r wet meat, g the place along the throat (0 no throat .. 1 its end), b how loose the cloth hangs (in the mouth: how much of its light falls there), a skin.
CACHE = $USHER_CACHE or the system temp dir.
"""

import io
import json
import math
import os
import struct
import subprocess
import sys
import tempfile

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import build_mason_sculpt as S  # noqa: E402
import usher_sculpt as U  # noqa: E402
from mason_rig_gltf import ARRAY_BUFFER, ELEMENT_ARRAY_BUFFER, F32, I8, U8, U16, Bin, quantise_weights  # noqa: E402
from mason_sculpt import cells, crack, fbm, sstep  # noqa: E402
from usher_sculpt import BONE, BRASS, CLOTH, FLESH, LEATHER, SHIRT, SILK, SKIN, TOOTH, VEIN  # noqa: E402

CACHE = os.environ.get("USHER_CACHE") or os.path.join(tempfile.gettempdir(), "at3d-usher")
ATLAS = 2048
# part -> (the atlas), tile (x, y, w, h) from the TOP left, triangles per LOD
PARTS = {
    "coat": (0, (0, 0, 1024, 2048), (10600, 2600, 660)),
    "throat": (0, (1024, 0, 1024, 1024), (9000, 2300, 620)),
    "arm": (0, (1024, 1024, 512, 1024), (2600, 520, 130)),
    "mouth": (0, (1536, 1024, 512, 512), (3500, 760, 200)),
    "leg": (0, (1536, 1536, 512, 512), (1300, 330, 90)),
}
NECKS = 14
srgb, mix = S.srgb, S.mix


def micro(kind, p):
    """The relief no voxel holds (metres), by material."""
    x, y, z = p.T
    if kind == CLOTH:  # a heavy cloth gone to felt
        return 0.0011 * fbm(x, y, z, 170, 502, 3) + 0.0018 * fbm(x, y * 0.7, z, 40, 503, 3)
    if kind == FLESH:
        return 0.0016 * fbm(x, y * 0.25, z, 170, 511, 3) + 0.0015 * fbm(x, y, z, 55, 512, 2)
    if kind == BONE:
        return 0.0011 * fbm(x, y * 2, z, 120, 521, 3) - 0.0012 * sstep(0.32, 0.12, cells(x, y, z, 150, 522)) * sstep(0.45, 0.6, fbm(x, y, z, 26, 523, 2)) - 0.0012 * crack(x, y, z, 524, 22.0, 0.012)
    if kind == SKIN:
        w = fbm(x, y, z, 16, 533, 2) * 0.05
        return 0.0019 * np.abs(fbm(x + w, y * 1.8, z + w, 75, 531, 3) - 0.5) * 2 + 0.0007 * fbm(x, y, z, 260, 532, 2) - 0.0009 * sstep(0.3, 0.08, cells(x, y, z, 190, 534))
    if kind == BRASS:
        return 0.0009 * fbm(x, y, z, 110, 541, 3) - 0.0011 * sstep(0.3, 0.1, cells(x, y, z, 120, 542))
    if kind == TOOTH:
        return 0.0005 * fbm(x, y, z, 200, 551, 2)
    if kind == LEATHER:
        return 0.0008 * fbm(x, y, z, 160, 561, 2) - 0.0016 * crack(x, y, z, 562, 60.0, 0.04)
    if kind == VEIN:
        return 0.0008 * fbm(x, y, z, 140, 571, 2)
    return 0.0011 * fbm(x, y, z, 110, 581, 3)


def paint(name, kind, P, N, ao, wear, raw):
    """(albedo linear, roughness, metal) of every texel. Three colours, kept clean: a coat like a hole in the dark, bone white, wet red."""
    n = len(P)
    x, y, z = P.T
    col, rough, metal = np.zeros((n, 3)), np.full(n, 0.8), np.zeros(n)
    big, mid, fine = fbm(x, y, z, 5, 601, 3), fbm(x, y, z, 22, 602, 3), fbm(x, y, z, 90, 603, 3)
    edge = np.clip((wear - 0.52) * 3.0, 0, 1)
    pit = np.clip((0.5 - wear) * 3.0, 0, 1)
    deep = np.clip(sstep(0.5, 0.12, ao) * 0.8 + pit * 0.35, 0, 1)
    one = np.ones((n, 1))

    def put(m, c, r, me=0.0):
        col[m], rough[m] = c[m], np.broadcast_to(r, (n,))[m]
        metal[m] = np.broadcast_to(me, (n,))[m]

    # the coat: blue-black once; threadbare grey where it rubs, dust on what faces up, dried mud at the hem
    c = mix(srgb(0.205, 0.21, 0.235) * one, srgb(0.15, 0.155, 0.175), sstep(0.35, 0.65, big))
    c = mix(c, srgb(0.27, 0.262, 0.255), sstep(0.55, 0.72, fbm(x, y * 0.5, z, 9, 604, 3)) * 0.6)
    c = mix(c, srgb(0.33, 0.325, 0.325), sstep(0.3, 1.0, edge) * (0.2 + 0.5 * fine))
    c = mix(c, srgb(0.36, 0.35, 0.33), np.clip(N[:, 1], 0, 1) * sstep(0.45, 0.65, mid) * 0.5)
    c = mix(c, srgb(0.3, 0.27, 0.235), sstep(0.72, 0.5, y + 0.12 * (mid - 0.5)) * 0.55 * (name == "coat"))
    c = mix(c, srgb(0.05, 0.05, 0.06), deep * 0.8)
    put(kind == CLOTH, c, 0.94 + 0.05 * (fine - 0.5))
    # linen, yellowed
    c = mix(srgb(0.74, 0.7, 0.61) * one, srgb(0.56, 0.49, 0.38), sstep(0.4, 0.68, mid))
    c = mix(c, srgb(0.2, 0.15, 0.11), deep * 0.8)
    put(kind == SHIRT, c, 0.86)
    c = mix(srgb(0.075, 0.075, 0.09) * one, srgb(0.2, 0.2, 0.22), edge * 0.7)
    put(kind == SILK, c, 0.42 + 0.2 * fine)
    c = mix(srgb(0.085, 0.075, 0.07) * one, srgb(0.27, 0.22, 0.18), np.clip(edge * 0.8 + sstep(0.6, 0.7, mid) * 0.4, 0, 1))
    c = mix(c, srgb(0.02, 0.02, 0.02), deep * 0.7)
    put(kind == LEATHER, c, 0.34 + 0.35 * sstep(0.45, 0.7, mid))
    # brass: brown with age, bright where hands and cloth have kept it so
    dull = np.clip(sstep(0.4, 0.62, mid) * 0.75 + deep - edge * 0.8, 0, 1)
    c = mix(srgb(0.83, 0.64, 0.33) * one, srgb(0.3, 0.2, 0.1), dull)
    c = mix(c, srgb(0.2, 0.33, 0.27), sstep(0.62, 0.72, fbm(x, y, z, 40, 606, 2)) * dull * 0.8)
    put(kind == BRASS, c, 0.3 + 0.4 * dull + 0.1 * (fine - 0.5), 1 - 0.75 * dull)

    c = mix(srgb(0.76, 0.25, 0.21) * one, srgb(0.56, 0.11, 0.1), sstep(0.32, 0.68, mid))
    c = mix(c, srgb(0.88, 0.62, 0.54), sstep(0.58, 0.74, fbm(x, y * 0.25, z, 80, 611, 3)) * (0.25 + 0.6 * edge))
    c = mix(c, srgb(0.22, 0.018, 0.02), deep)
    if name == "throat":  # old meat: dark, where it is not wet
        c = mix(c, srgb(0.3, 0.03, 0.035), 0.3 + 0.45 * sstep(0.35, 0.65, big))
    put(kind == FLESH, c, 0.36 - 0.12 * sstep(0.45, 0.65, mid) + 0.14 * fine)
    c = mix(srgb(0.9, 0.86, 0.76) * one, srgb(0.8, 0.73, 0.6), sstep(0.4, 0.7, mid))
    c = mix(c, srgb(0.96, 0.935, 0.87), edge * 0.6)
    c = mix(c, srgb(0.56, 0.13, 0.1), raw * 0.7)
    c = mix(c, srgb(0.3, 0.08, 0.06), deep * 0.85)
    if name == "throat":  # gristle: stained, filmed over, never two hoops alike
        c = mix(c, srgb(0.62, 0.42, 0.33), sstep(0.38, 0.62, fbm(x, y, z, 9, 612, 3)) * 0.8)
        c = mix(c, srgb(0.4, 0.07, 0.06), sstep(0.5, 0.62, fbm(x, y * 0.6, z, 13, 613, 3)) * 0.85)
    put(kind == BONE, c, 0.5 - 0.14 * edge + 0.12 * (fine - 0.5))
    vein = np.clip(1 - np.abs(fbm(x, y * 0.6, z, 15, 621, 3) - 0.5) * 34, 0, 1) * sstep(0.46, 0.6, fbm(x, y, z, 7, 622, 2))
    c = mix(srgb(0.76, 0.73, 0.69) * one, srgb(0.62, 0.585, 0.57), sstep(0.35, 0.7, big))
    c = mix(c, srgb(0.55, 0.4, 0.42), sstep(0.5, 0.68, fbm(x, y, z, 8, 624, 3)) * 0.5)  # bruised
    c = mix(c, srgb(0.42, 0.3, 0.42), vein * 0.55)
    c = mix(c, srgb(0.92, 0.89, 0.85), edge * 0.5)
    c = mix(c, srgb(0.67, 0.16, 0.13), sstep(0.12, 0.75, raw) * 0.9)
    c = mix(c, srgb(0.27, 0.09, 0.09), deep * 0.8)
    if name == "arm":  # fingertips gone black
        c = mix(c, srgb(0.1, 0.075, 0.085), sstep(0.63, 0.55, y) * 0.85)
    put(kind == SKIN, c, 0.6 - 0.24 * raw - 0.16 * sstep(0.52, 0.7, fbm(x, y, z, 11, 623, 3)))
    c = mix(srgb(0.94, 0.9, 0.79) * one, srgb(0.84, 0.74, 0.54), sstep(0.4, 0.7, mid))
    c = mix(c, srgb(0.5, 0.09, 0.07), np.clip(raw * 0.8 + deep * 0.7, 0, 1))
    if name == "arm":
        c = mix(c, srgb(0.13, 0.1, 0.09), np.full(n, 0.75))
    put(kind == TOOTH, c, 0.25 + 0.16 * fine)
    c = mix(srgb(0.27, 0.05, 0.1) * one, srgb(0.14, 0.03, 0.09), sstep(0.35, 0.65, mid))
    put(kind == VEIN, c, 0.3 + 0.15 * fine)

    # what ran down him when it came out
    blood = np.zeros(n)
    if name == "coat":
        run = fbm(x * 2.4, y * 0.22, z * 2.4, 11, 631, 3)
        blood = sstep(1.2, 1.62, y) * sstep(0.44, 0.58, run + 0.16 * sstep(1.45, 1.62, y)) * sstep(-0.02, 0.06, z) * np.where(kind == SHIRT, 1.0, 0.75)
        d = np.hypot((x - 0.14) * 0.9, (y - 1.255) * 0.7)
        blood = np.maximum(blood, sstep(0.105, 0.06, d + 0.03 * (mid - 0.5)) * (z > 0.03) * 0.9)
        blood = np.maximum(blood, sstep(0.62, 0.7, run) * sstep(1.2, 0.9, y) * sstep(0.02, 0.1, x) * (z > 0) * 0.7)
    elif name == "arm":
        blood = sstep(0.55, 0.66, fbm(x, y, z, 18, 632, 3)) * sstep(0.8, 0.66, y) * 0.8
    elif name == "mouth":
        blood = sstep(0.56, 0.66, fbm(x, y, z, 16, 633, 3)) * 0.6
    blood = np.clip(blood, 0, 1) * (kind != BRASS)
    bc = mix(srgb(0.5, 0.045, 0.035) * one, srgb(0.3, 0.022, 0.02), sstep(0.35, 0.65, fine))
    cloth = (kind == CLOTH) | (kind == SILK)
    bc = np.where(cloth[:, None], bc * 0.55, bc)
    col = mix(col, bc, blood * 0.88)
    rough = rough * (1 - blood) + blood * (0.24 + 0.2 * fine)
    return np.clip(col, 0.002, 1), np.clip(rough, 0.18, 1), np.clip(metal, 0, 1)


# build_mason_sculpt.py does the work, on these parts and with these colours
S.PARTS, S.CACHE, S.paint, S.micro, S.M.PARTS = PARTS, CACHE, paint, micro, U.PARTS
S.REACH, S.GRAIN, S.RAW, S.THIN = 0.14, 0.0011, ((0.005, 0.5), (0.011, 0.3), (0.021, 0.2)), {"arm", "mouth"}


# ---------------------------------------------------------------------------------------------------------------------
# the rig of build_usher.py
# ---------------------------------------------------------------------------------------------------------------------
def read_glb(path):
    b = open(path, "rb").read()
    n = struct.unpack("<I", b[12:16])[0]
    return json.loads(b[20 : 20 + n]), b[28 + n :]


def quat(m):
    """Rotation matrix -> glTF quaternion (x, y, z, w)."""
    w = math.sqrt(max(0.0, 1 + m[0, 0] + m[1, 1] + m[2, 2])) / 2
    if w > 1e-3:
        return [(m[2, 1] - m[1, 2]) / (4 * w), (m[0, 2] - m[2, 0]) / (4 * w), (m[1, 0] - m[0, 1]) / (4 * w), w]
    v, e = np.linalg.eigh((m + m.T) / 2)
    return [*e[:, np.argmax(v)], 0.0]


def local(nd):
    x, y, z, w = nd.get("rotation", (0, 0, 0, 1))
    A = np.eye(4)
    A[:3, :3] = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]) * np.array(nd.get("scale", (1, 1, 1)))
    A[:3, 3] = nd.get("translation", (0, 0, 0))
    return A


def throat_frames(path, s):
    """(point, A1, T, A2) of the bent throat at arc lengths s: the straight part's x, y, z go to A1, T, A2."""
    d = np.diff(path, axis=0)
    l = np.concatenate([[0], np.cumsum(np.linalg.norm(d, axis=1))])
    T = np.gradient(path, l, axis=0)
    T /= np.linalg.norm(T, axis=1, keepdims=True)
    A = np.zeros_like(T)
    a = np.array([1.0, 0, 0])
    for i, t in enumerate(T):  # carried along without a twist
        a = a - t * (a @ t)
        a /= np.linalg.norm(a)
        A[i] = a
    q = np.clip(s, 0, l[-1])
    at = lambda V: np.stack([np.interp(q, l, V[:, k]) for k in range(3)], 1)
    C, t, a = at(path), at(T), at(A)
    t /= np.linalg.norm(t, axis=1, keepdims=True)
    a -= t * (a * t).sum(1, keepdims=True)
    a /= np.linalg.norm(a, axis=1, keepdims=True)
    return C + t * (s - q)[:, None], a, t, np.cross(a, t)


def pack(out_dir):
    from PIL import Image

    rep = json.load(open(os.path.join(CACHE, "rig", "usher_report.json")))
    js, raw = read_glb(os.path.join(CACHE, "rig", "usher.glb"))
    path = np.array(rep["throat"], float)
    arc = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))])
    L = arc[-1]
    sj = arc[np.linspace(0, len(path) - 1, NECKS + 1).astype(int)]

    def acc(i):
        a = js["accessors"][i]
        v = js["bufferViews"][a["bufferView"]]
        n = {"SCALAR": 1, "VEC3": 3, "VEC4": 4, "MAT4": 16}[a["type"]]
        assert a["componentType"] == F32 and not v.get("byteStride")
        o = v.get("byteOffset", 0) + a.get("byteOffset", 0)
        return np.frombuffer(raw, np.float32, a["count"] * n, o).reshape(a["count"], n)

    skin = js["skins"][0]
    old = skin["joints"]
    ibm = {js["nodes"][j]["name"]: m.reshape(4, 4).T.astype(float) for j, m in zip(old, acc(skin["inverseBindMatrices"]))}
    par = {c: i for i, n in enumerate(js["nodes"]) for c in n.get("children", [])}
    nodes, new = [], {}
    for j in old:  # the joints' order puts parents first
        n = js["nodes"][j]
        new[j] = len(nodes)
        nodes.append({"name": n["name"], **{k: n[k] for k in ("translation", "rotation", "scale") if k in n}})
        if par.get(j) in new:
            nodes[new[par[j]]].setdefault("children", []).append(new[j])
    idx = {n["name"]: i for i, n in enumerate(nodes)}
    W = {}

    def walk(i, M):
        W[nodes[i]["name"]] = M = M @ local(nodes[i])
        for c in nodes[i].get("children", []):
            walk(c, M)

    walk(idx["Root"], np.eye(4))
    for k, m in ibm.items():
        assert np.abs(W[k] @ m - np.eye(4)).max() < 2e-4, ("the armature is not at the origin", k)
    assert np.linalg.norm(W["Neck01"][:3, 3] - path[0]) < 1e-3 and np.linalg.norm(W["Maw"][:3, 3] - path[-1]) < 1e-3

    def add(name, parent, at):
        """A joint of ours: at rest its axes are the model's."""
        A = np.eye(4)
        A[:3, 3] = at
        lo = np.linalg.inv(W[parent]) @ A
        W[name] = A
        idx[name] = len(nodes)
        nodes.append({"name": name, "translation": [float(v) for v in lo[:3, 3]], "rotation": [float(v) for v in quat(lo[:3, :3])]})
        nodes[idx[parent]].setdefault("children", []).append(idx[name])
        ibm[name] = np.linalg.inv(A)

    chains = U.finger_chains()
    fingers = []
    for s, m in (("L", 1), ("R", -1)):
        for f, pts in enumerate(chains):
            names = ["Hand_%s_f%d%s" % (s, f, j) for j in ("ab" if f < 4 else "a")]
            for j, nm in enumerate(names):
                add(nm, names[j - 1] if j else "Hand_" + s, pts[j if f < 4 else 1] * [m, 1, 1])
            curl = np.array([0, 0, -1.0]) if f < 4 else np.cross(pts[2] - pts[1], [-0.6, -0.5, -0.6])
            curl /= np.linalg.norm(curl)
            # a turn about `curl` closes the finger, one about `side` spreads it (a mirrored axis turns the other way)
            side = np.array([-1.0, 0, 0]) if f < 4 else np.array([0, 0, 1.0])
            mirrored = lambda v, m=m: [round(float(c), 4) for c in v * [1, m, m]]  # (an axis of rotation, not a direction)
            fingers.append(dict(hand=s, bones=names, curl=mirrored(curl), side=mirrored(side), out=round(1 - f * 2 / 3, 3) if f < 4 else 1.0))
    add("Bell", "Pelvis", U.BELL_AT)
    names = [n["name"] for n in nodes]

    def along(p, a, b):
        a, b = np.asarray(a, float), np.asarray(b, float)
        return ((p - a) @ (b - a)) / ((b - a) @ (b - a))

    def seg(p, pts):
        """(distance, arc position) to a chain."""
        best, s, base = np.full(len(p), 9.0), np.zeros(len(p)), 0.0
        for a, b in zip(pts[:-1], pts[1:]):
            l = np.linalg.norm(b - a)
            t = np.clip(((p - a) @ (b - a)) / (l * l), 0, 1)
            d = np.linalg.norm(p - a - t[:, None] * (b - a), axis=1)
            on = d < best
            best, s, base = np.where(on, d, best), np.where(on, base + t * l, s), base + l
        return best, s

    def weights(name, p, k, side):
        """n x bones, from the place in the part's own space."""
        w = np.zeros((len(p), len(names)))
        x, y, z = p.T
        lr = "L" if side > 0 else "R"

        def chain(nm, t):  # t 0..len-1, one link into the next
            t = np.clip(t, 0, len(nm) - 1)
            i = np.minimum(t.astype(int), len(nm) - 2)
            q = np.array([idx[n] for n in nm])
            np.add.at(w, (np.arange(len(p)), q[i]), 1 - (t - i))
            np.add.at(w, (np.arange(len(p)), q[i + 1]), t - i)

        def blend(nm, t):  # over what is there
            t = np.clip(np.broadcast_to(np.asarray(t, float), (len(p),)), 0, 1)
            w[:] *= 1 - t[:, None]
            w[:, idx[nm]] += t

        if name == "coat":
            chain(["Pelvis", "Spine1", "Spine2", "Spine3"], np.interp(y, [0.96, 1.1, 1.28, 1.45], [0, 1, 2, 3]))
            for s, m in (("L", 1), ("R", -1)):
                blend("Clavicle_" + s, sstep(0.1, 0.24, x * m) * sstep(1.36, 1.5, y) * 0.8)
            legs = 0.82 * sstep(0.97, 0.56, y)  # open in front and behind: each half goes with its leg
            left = sstep(-0.05, 0.07, x)
            blend("Thigh_L", legs * left)
            blend("Thigh_R", np.where(1 - legs * left > 1e-6, legs * (1 - left) / np.maximum(1 - legs * left, 1e-6), 0))
            bell = (k == BRASS) & (y < 0.95) & (x > 0.12)
            w[bell] = 0
            w[bell, idx["Bell"]] = 1
        elif name == "throat":
            chain(["Neck%02d" % (i + 1) for i in range(NECKS)] + ["Maw"], np.interp(y, sj, np.arange(NECKS + 1)))
            blend("Spine3", np.clip(1 - y / 0.14, 0, 1))
        elif name == "mouth":
            w[:, idx["Maw"]] = 1
        elif name == "arm":
            t = along(p, U.SHOULDER, U.ELBOW)
            u = along(p, U.ELBOW, U.WRIST)
            e = sstep(-0.2, 0.2, np.where(t > 1.0, u, t - 1.0))
            w[:, idx["UpperArm_" + lr]], w[:, idx["Forearm_" + lr]] = 1 - e, e
            blend("Clavicle_" + lr, sstep(1.5, 1.57, y) * 0.6)
            hand = (k == SKIN) | (k == TOOTH)
            blend("Hand_" + lr, np.where(hand, sstep(0.885, 0.845, y), 0.0))
            D = [seg(p, c) for c in chains]
            f = np.argmin([d for d, _ in D], 0)
            for i, c in enumerate(chains):
                m = hand & (f == i)
                s = D[i][1]
                l = np.linalg.norm(c[1] - c[0])
                if i < 4:
                    blend("Hand_%s_f%da" % (lr, i), np.where(m, sstep(-0.004, 0.012, s) * (y < c[0][1] + 0.008), 0.0))
                    blend("Hand_%s_f%db" % (lr, i), np.where(m, sstep(l - 0.01, l + 0.01, s), 0.0))
                else:
                    blend("Hand_%s_f4a" % lr, np.where(m, sstep(l - 0.012, l + 0.012, s), 0.0))
        elif name == "leg":
            t = along(p, U.HIP, U.KNEE)
            e = sstep(0.82, 1.18, t)
            w[:, idx["Thigh_" + lr]], w[:, idx["Shin_" + lr]] = 1 - e, e
            blend("Pelvis", sstep(0.86, 0.97, y) * 0.7)
            blend("Foot_" + lr, np.where((k == LEATHER) | (k == SILK), 1.0, 0.0))
        return w

    U.THROAT_L = L
    atlas = {k: np.zeros((ATLAS, ATLAS, 3), np.float32) for k in "ano"}
    atlas["n"][:], atlas["o"][:] = (0.5, 0.5, 1), (1, 1, 0)
    lods = [[], [], []]
    for name, (_, (tx, ty, tw, th), _) in PARTS.items():
        maps = np.load(S.cache(name + "_maps.npz"))
        for k in "ano":
            atlas[k][ty : ty + th, tx : tx + tw] = maps[k]
        zl, vol = np.load(S.cache(name + "_lod.npz")), np.load(S.cache(name + ".npz"))
        lo, h, mm = vol["lo"], float(vol["h"]), vol["m"]
        for lod in range(3):
            p, uv, tri = zl[f"p{lod}"].astype(float), zl[f"uv{lod}"], zl[f"i{lod}"]
            n = S.H.vnormals(p, tri)
            q = np.clip(np.round((p - n * h * 1.2 - lo) / h).astype(int), 0, np.array(mm.shape) - 1)
            k = mm[q[:, 0], q[:, 1], q[:, 2]]
            uv = np.stack([(tx + uv[:, 0] * tw) / ATLAS, (ty + (1 - uv[:, 1]) * th) / ATLAS], 1)
            mask = np.zeros((len(p), 4))
            mask[:, 0] = (k == FLESH) | (k == VEIN)
            mask[:, 3] = k == SKIN
            if name == "coat":
                mask[:, 2] = np.where(k == CLOTH, sstep(0.9, 0.47, p[:, 1]), 0)
            if name in ("throat", "mouth"):
                s = p[:, 1] + (L if name == "mouth" else 0)
                mask[:, 1] = np.clip(s / L, 0.004, 1)
                if name == "mouth":  # how much of the light in it falls on this
                    d = np.array([0, 0.055, 0]) - p
                    l = np.linalg.norm(d, axis=1)
                    mask[:, 2] = np.clip((d * n).sum(1) / l, 0, 1) * 0.0075 / (0.004 + l * l) * sstep(0.03, 0.05, p[:, 1])
                C, a, t, b = throat_frames(path, s)
                P = C + a * p[:, :1] + b * p[:, 2:]
                N = a * n[:, :1] + t * n[:, 1:2] + b * n[:, 2:]
            else:
                P, N = p, n
            for side in (1, -1) if name in ("arm", "leg") else (1,):
                m = np.array([side, 1, 1])
                lods[lod].append(dict(P=P * m, N=N * m, UV=uv, I=tri if side > 0 else tri[:, ::-1], W=weights(name, p, k, side), M=mask))

    # the light in his mouth: tissue stretched across it, a hole in the middle
    r0, seg_n, rings = 0.092, 24, 4
    C, a, t, b = (v[0] for v in throat_frames(path, np.array([L])))
    P, UV, I = [], [], []
    for i in range(rings + 1):
        for j in range(seg_n):
            q, r = 2 * math.pi * j / seg_n, i / rings
            P.append(C + (a * math.sin(q) + b * math.cos(q)) * r0 * r + t * (0.05 + 0.02 * r**2 - 0.028 * (1 - r) ** 2))
            UV.append((0.5 + 0.5 * r * math.sin(q), 0.5 + 0.5 * r * math.cos(q)))
    for i in range(rings):
        for j in range(seg_n):
            q, w = i * seg_n + j, i * seg_n + (j + 1) % seg_n
            I += ([(q, q + seg_n, w + seg_n)] + ([(q, w + seg_n, w)] if i else []))
    P, I = np.array(P), np.array(I)
    if np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]])[0] @ t < 0:
        I = I[:, ::-1]
    gw = np.zeros((len(P), len(names)))
    gw[:, idx["Maw"]] = 1
    glow = dict(P=P, N=np.tile(t, (len(P), 1)), UV=np.array(UV), I=I, W=gw, M=np.tile([0.0, 1, 0, 0], (len(P), 1)))

    bn = Bin()
    images, tris = [], []
    os.makedirs(out_dir, exist_ok=True)
    for k, role in (("n", "normal"), ("o", "orm"), ("a", "albedo")):
        im = Image.fromarray(np.round(np.clip(atlas[k], 0, 1) * 255).astype(np.uint8))
        im.save(S.cache("atlas_%s.png" % role), compress_level=1)
        buf = io.BytesIO()
        im.save(buf, "PNG", compress_level=3)
        images.append({"name": "Usher_" + role, "mimeType": "image/png", "bufferView": bn.view(buf.getvalue())})
    meshes = []

    def mesh(name, parts, mat):
        off = np.cumsum([0] + [len(e["P"]) for e in parts])
        cat = lambda k: np.concatenate([e[k] for e in parts])
        P, N, I = cat("P").astype(np.float32), cat("N"), np.concatenate([e["I"] + off[i] for i, e in enumerate(parts)])
        assert len(P) < 65536
        N = N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
        W4 = cat("W")
        j = np.argsort(-W4, 1)[:, :4]
        w = np.take_along_axis(W4, j, 1)
        w[w < 0.004] = 0
        w /= w.sum(1, keepdims=True)
        w = quantise_weights(w)
        j = np.where(w > 0, j, 0)
        n4 = np.zeros((len(P), 4), np.int8)
        n4[:, :3] = np.rint(N * 127)
        at = {
            "POSITION": bn.accessor(P, F32, "VEC3", ARRAY_BUFFER, minmax=True),
            "NORMAL": bn.accessor(n4, I8, "VEC3", ARRAY_BUFFER, normalized=True, stride=4, count=len(P)),
            "TEXCOORD_0": bn.accessor(np.rint(np.clip(cat("UV"), 0, 1) * 65535).astype(np.uint16), U16, "VEC2", ARRAY_BUFFER, normalized=True),
            "JOINTS_0": bn.accessor(j.astype(np.uint8), U8, "VEC4", ARRAY_BUFFER),
            "WEIGHTS_0": bn.accessor(w, U8, "VEC4", ARRAY_BUFFER, normalized=True),
            "_MASK": bn.accessor(np.rint(np.clip(cat("M"), 0, 1) * 255).astype(np.uint8), U8, "VEC4", ARRAY_BUFFER, normalized=True),
        }
        meshes.append({"name": name, "primitives": [{"attributes": at, "indices": bn.accessor(I.astype(np.uint16).ravel(), U16, "SCALAR", ELEMENT_ARRAY_BUFFER, count=I.size), "material": mat, "mode": 4}]})
        tris.append(len(I))

    for lod in range(3):
        mesh("Usher_LOD%d" % lod, lods[lod], 0)
    mesh("Usher_glow", [glow], 1)
    clips = []

    def rest(c):
        nd = nodes[new[c["target"]["node"]]]
        return np.array(nd.get(c["target"]["path"], {"translation": (0, 0, 0), "rotation": (0, 0, 0, 1), "scale": (1, 1, 1)}[c["target"]["path"]]))

    # a joint that one clip moves needs its track in all of them (or it would stay where that clip left it); one that none moves needs none
    moved = {(c["target"]["node"], c["target"]["path"]) for an in js["animations"] for c in an["channels"] if np.abs(acc(an["samplers"][c["sampler"]]["output"]) - rest(c)).max() > 1e-5}
    for an in js["animations"]:
        cache, out = {}, {"name": an["name"], "samplers": [], "channels": []}

        def copy(i):
            if i not in cache:
                v = acc(i)
                cache[i] = bn.accessor(v, F32, js["accessors"][i]["type"], minmax=v.shape[1] == 1)
            return cache[i]

        for c in an["channels"]:
            sm = an["samplers"][c["sampler"]]
            if (c["target"]["node"], c["target"]["path"]) not in moved:
                continue
            out["samplers"].append({"input": copy(sm["input"]), "output": copy(sm["output"]), "interpolation": sm.get("interpolation", "LINEAR")})
            out["channels"].append({"sampler": len(out["samplers"]) - 1, "target": {"node": new[c["target"]["node"]], "path": c["target"]["path"]}})
        clips.append(out)
    binds = bn.accessor(np.array([ibm[n].T.ravel() for n in names], np.float32), F32, "MAT4")
    first = len(nodes)
    for i, m in enumerate(meshes):
        nodes.append({"name": m["name"], "mesh": i, "skin": 0})
    doc = {
        "asset": {"version": "2.0", "generator": "THE LANTERN build_usher_sculpt.py"},
        "scene": 0,
        "scenes": [{"name": "Usher", "nodes": [idx["Root"]] + list(range(first, len(nodes)))}],
        "nodes": nodes,
        "skins": [{"name": "UsherSkin", "joints": list(range(first)), "inverseBindMatrices": binds, "skeleton": idx["Root"]}],
        "meshes": meshes,
        "materials": [
            {"name": "Usher_body", "pbrMetallicRoughness": {"baseColorTexture": {"index": 2}, "metallicRoughnessTexture": {"index": 1}}, "normalTexture": {"index": 0}, "occlusionTexture": {"index": 1}},
            {"name": "Usher_glow", "pbrMetallicRoughness": {"baseColorFactor": [0.012, 0.003, 0.002, 1], "roughnessFactor": 0.35, "metallicFactor": 0}, "emissiveFactor": [0.95, 0.8, 0.72]},
        ],
        "textures": [{"sampler": 0, "source": i} for i in range(3)],
        "samplers": [{"magFilter": 9729, "minFilter": 9987, "wrapS": 33071, "wrapT": 33071}],
        "images": images,
        "animations": clips,
        "accessors": bn.accessors,
        "bufferViews": bn.views,
        "buffers": [{"byteLength": len(bn.data)}],
        "extras": {"usher": {"version": 2, "throat": round(float(L), 4), "fingers": fingers, "bell": "Bell"}},
    }
    jb = json.dumps(doc, separators=(",", ":")).encode()
    jb += b" " * (-len(jb) % 4)
    bd = bytes(bn.data) + b"\0" * (-len(bn.data) % 4)
    out = os.path.join(out_dir, "usher.glb")
    with open(out, "wb") as fh:
        fh.write(struct.pack("<III", 0x46546C67, 2, 28 + len(jb) + len(bd)) + struct.pack("<II", len(jb), 0x4E4F534A) + jb + struct.pack("<II", len(bd), 0x004E4942) + bd)
    print("wrote", out, "%.1f MB," % (os.path.getsize(out) / 1e6), first, "bones, triangles", tris, "throat %.3f" % L)


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "all"
    if cmd == "all":
        subprocess.check_call([sys.executable, os.path.join(HERE, "build_usher.py"), "--out", os.path.join(CACHE, "rig")])
        for step in ("sculpt", "mesh", "bake"):
            todo, live = list(PARTS), []
            while todo or live:
                while todo and len(live) < 3:
                    live.append(subprocess.Popen([sys.executable, __file__, step, todo.pop(0)]))
                if live.pop(0).wait():
                    sys.exit("failed in " + step)
        pack(sys.argv[2] if len(sys.argv) > 2 else S.MODELS)
    elif cmd == "pack":
        pack(sys.argv[2] if len(sys.argv) > 2 else S.MODELS)
    else:
        rp = os.path.join(CACHE, "rig", "usher_report.json")
        if os.path.exists(rp):
            q = np.array(json.load(open(rp))["throat"], float)
            U.THROAT_L = float(np.linalg.norm(np.diff(q, axis=0), axis=1).sum())
        for part in sys.argv[2:]:
            {"sculpt": S.sculpt, "mesh": S.mesh, "bake": S.bake}[cmd](part)
