"""THE LANTERN - set pieces, stage 2: the scanned models (Poly Haven, CC0) made light enough for a headset (Blender 5.x / the `bpy` module).

Every model keeps its look and loses its weight: the scan (4,000-100,000 triangles, 1-2k maps) is the HIGH model; a LOW one of a few hundred triangles is
decimated from it, unwrapped afresh, and everything the scan had is BAKED onto it with Cycles: colour, normal (the scan's shape + its own normal map),
roughness, metalness, and occlusion (the scan's own x a fresh ray-traced one).

  python3 tools/abyssal-tether-3d/build_props_library.py --src DIR --out DIR [--only a,b,...]
--src holds <name>/<name>.gltf as Poly Haven ships them (fetch: see docs/abyssal-tether-3d/plans/SET_PIECES.md).
Out: <out>/<source>/{diff,nor,arm}.png + mesh.npz, the same as build_props_sculpt.py. Next: build_props.py.
"""
import argparse
import importlib.util
import math
import os
import sys

here = os.path.dirname(os.path.abspath(__file__))
ap = argparse.ArgumentParser()
ap.add_argument('--src', default='/opt/props/src')
ap.add_argument('--out', default='/opt/props/work/lib')
ap.add_argument('--only', default='')
args = ap.parse_args()
sys.argv = [sys.argv[0], '--out', args.out]
import bpy  # noqa: E402  first: bmesh / mathutils load after it

spec = importlib.util.spec_from_file_location('sculpt', os.path.join(here, 'build_props_sculpt.py'))
S = importlib.util.module_from_spec(spec)
spec.loader.exec_module(S)
import bmesh  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

# name: (model, triangles, map size, options)     parts: {part: [name fragments]} bakes several objects of one model into one map
L = {
    'barrel': ('wine_barrel_01', 420, 512, {'wrap': 0.012, 'cage': 0.03}),
    'crateA': ('wooden_crate_01', 400, 512, {'wrap': 0.0085, 'cage': 0.03}),
    'crateB': ('wooden_crate_02', 340, 512, {}),
    'crateC': ('wooden_military_crate', 420, 512, {'wrap': 0.011, 'cage': 0.025}),
    'chest': ('treasure_chest', 700, 512, {'parts_over': 0.09, 'wrap': 0.009, 'cage': 0.03}),
    'cabinet': ('GothicCabinet_01', 1500, 1024, {}),
    'commode': ('GothicCommode_01', 760, 512, {}),
    'bookshelf': ('wooden_bookshelf_worn', 640, 512, {'wrap': 0.0125, 'cage': 0.02}),
    'books': ('book_encyclopedia_set_01', 520, 512, {'wrap': 0.0045, 'cage': 0.03, 'parts': {'row': ['book01', 'book02', 'book03', 'book04', 'book05', 'book06', 'book07', 'book08'], 'one': ['book09'], 'two': ['book10']}, 'tris': {'row': 300, 'one': 70, 'two': 70}}),
    'gbed': ('GothicBed_01', 1100, 512, {}),
    'chair': ('WoodenChair_01', 900, 512, {}),
    'pewbench': ('painted_wooden_bench', 300, 512, {}),
    'table': ('wooden_picnic_table', 700, 512, {}),
    'wheelchair': ('wheelchair_01', 2000, 512, {}),
    'candelabra': ('brass_candleholders', 1500, 512, {'parts': {'tall': ['holder_03'], 'mid': ['holder_02'], 'small': ['holder_01']}, 'tris': {'tall': 1000, 'mid': 320, 'small': 180}, 'drop': ['flame']}),
    'chandelier': ('Chandelier_03', 2200, 512, {'drop': ['glass']}),
    'bust': ('marble_bust_01', 420, 256, {}),
    'firepit': ('stone_fire_pit', 560, 512, {}),
    'boulder': ('boulder_01', 320, 512, {}),
    'ladder': ('wooden_ladder_02', 420, 256, {}),
    'stove': ('barrel_stove', 420, 256, {'drum': True, 'cage': 0.035}),
    'clock': ('vintage_grandfather_clock_01', 700, 512, {'wrap': 0.012, 'cage': 0.02}),
    'ctable': ('gothic_coffee_table', 760, 512, {}),
    'lion': ('lion_head', 420, 256, {}),
    'statue': ('gothic_statue', 1800, 1024, {}),
    'door': ('large_castle_door', 760, 1024, {'parts': {'frame': ['door_frame'], 'right': ['door_right'], 'left': ['door_left']}, 'tris': {'frame': 160, 'right': 320, 'left': 300}}),
    'pipes': ('modular_industrial_pipes_01', 1300, 512, {'each': 170}),
    'bucket': ('wooden_bucket_01', 340, 256, {}),
    'pick': ('picke_dirty_01', 170, 256, {}),
    'spade': ('rusted_spade_01', 170, 256, {}),
    'vice': ('bench_vice_01', 420, 256, {'drop': ['Icosphere'], 'scale': 0.14}),
    'axe': ('wooden_axe', 140, 256, {}),
    'lamp': ('Lantern_01', 620, 256, {'drop': ['glass'], 'wrap': 0.0024, 'cage': 0.03}),
    'basket': ('wicker_basket_01', 240, 256, {'wrap': 0.012, 'cage': 0.04}),
    'goblets': ('brass_goblets', 420, 256, {'parts': {'a': ['goblet_01'], 'b': ['goblet_02'], 'c': ['goblet_03']}, 'tris': {'a': 140, 'b': 140, 'c': 140}}),
    'medbox': ('medical_box', 260, 256, {'wrap': 0.006, 'cage': 0.03}),
    'stool': ('wooden_stool_01', 260, 256, {}),
    'gasmask': ('old_gas_mask', 620, 256, {}),
    'suitcase': ('vintage_suitcase', 420, 512, {'wrap': 0.006, 'cage': 0.03, 'parts': {'a': ['suitcase_01'], 'b': ['suitcase_02']}, 'tris': {'a': 210, 'b': 210}}),
    'saw': ('handsaw_wood', 90, 256, {}),
    'crutch': ('vintage_crutches_01', 200, 256, {'parts': {'a': ['crutch01']}, 'tris': {'a': 200}}),
    'pot': ('brass_pot_01', 240, 256, {}),
    'sack': ('cement_bag', 260, 256, {'cloth': True}),
    'hammer': ('wooden_hammer_01', 90, 256, {}),
}


def emission(mats, pick):
    """Every material shows `pick`(its Principled inputs) as light, so EMIT bakes it untouched."""
    for m in mats:
        nt = m.node_tree
        N, K = nt.nodes, nt.links
        bs = next((n for n in N if n.type == 'BSDF_PRINCIPLED'), None)
        out = next(n for n in N if n.type == 'OUTPUT_MATERIAL')
        em = N.get('EMIT_BAKE') or N.new('ShaderNodeEmission')
        em.name = 'EMIT_BAKE'
        for l in list(em.inputs[0].links):
            K.remove(l)
        if pick == 'diff':
            src = bs.inputs['Base Color']
            if src.links:
                K.new(src.links[0].from_socket, em.inputs[0])
            else:
                em.inputs[0].default_value = src.default_value
        else:
            c = N.get('ARM_BAKE') or N.new('ShaderNodeCombineColor')
            c.name = 'ARM_BAKE'
            for i, k in ((1, 'Roughness'), (2, 'Metallic')):
                src = bs.inputs[k]
                if src.links:
                    K.new(src.links[0].from_socket, c.inputs[i])
                else:
                    c.inputs[i].default_value = src.default_value
            img = next((n for n in N if n.type == 'TEX_IMAGE' and n.image and '_arm_' in n.image.name), None)
            c.inputs[0].default_value = 1
            if img is not None:
                s = N.get('ARM_SEP') or N.new('ShaderNodeSeparateColor')
                s.name = 'ARM_SEP'
                K.new(img.outputs[0], s.inputs[0])
                K.new(s.outputs[0], c.inputs[0])
            K.new(c.outputs[0], em.inputs[0])
        if pick is None:
            K.new(bs.outputs[0], out.inputs[0])
        else:
            K.new(em.outputs[0], out.inputs[0])


def build(name):
    model, tris, res, o = L[name]
    S.reset()
    sc = bpy.context.scene
    bpy.ops.import_scene.gltf(filepath=f'{args.src}/{model}/{model}.gltf', loglevel=50)
    obs = [x for x in sc.objects if x.type == 'MESH']
    for x in obs:
        x.data = x.data.copy()
        x.data.transform(x.matrix_world)
        x.parent = None
        x.matrix_world = Matrix.Identity(4)
    for x in [x for x in sc.objects if x.type != 'MESH']:
        bpy.data.objects.remove(x)
    drop = o.get('drop', [])
    for x in list(obs):
        if any(d in x.name for d in drop) or not x.data.materials:
            obs.remove(x)
            bpy.data.objects.remove(x)
            continue
        bad = [i for i, m in enumerate(x.data.materials) if m and any(d in m.name for d in drop)]
        if bad:
            bm = bmesh.new()
            bm.from_mesh(x.data)
            bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index in bad], context='FACES')
            bm.to_mesh(x.data)
            bm.free()

    def join(group):
        bpy.ops.object.select_all(action='DESELECT')
        for x in group:
            x.select_set(True)
        bpy.context.view_layer.objects.active = group[0]
        if len(group) > 1:
            bpy.ops.object.join()
        return bpy.context.view_layer.objects.active

    if 'each' in o:
        groups = {f'p{i}': [x] for i, x in enumerate(obs)}
        want = {k: o['each'] for k in groups}
    elif 'parts' in o:
        groups = {k: [x for x in obs if any(f in x.name for f in fr)] for k, fr in o['parts'].items()}
        want = o['tris']
        for x in obs:
            if not any(x in g for g in groups.values()):
                bpy.data.objects.remove(x)
    else:
        groups = {'all': obs}
        want = {'all': tris}
    pairs = []
    size = 0
    for k, g in groups.items():
        h = join(g)
        h.name = f'{k}_high'
        if 'scale' in o:
            h.data.transform(Matrix.Scale(o['scale'], 4))
        P = np.empty(len(h.data.vertices) * 3, np.float32)
        h.data.vertices.foreach_get('co', P)
        P = P.reshape(-1, 3)
        lo, hi = P.min(0), P.max(0)
        h.data.transform(Matrix.Translation((-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2])))
        ext = float((hi - lo).max())
        size = max(size, ext)
        w = S.add(h.data.copy(), k)
        if 'parts_over' in o:  # the scan models every rivet; the low one does not
            bm = bmesh.new()
            bm.from_mesh(w.data)
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=ext * 0.0004)
            seen = set()
            kill = []
            for v0 in bm.verts:
                if v0 in seen:
                    continue
                isl, st = [v0], [v0]
                seen.add(v0)
                while st:
                    for e in st.pop().link_edges:
                        for q in e.verts:
                            if q not in seen:
                                seen.add(q)
                                st.append(q)
                                isl.append(q)
                c = np.array([tuple(q.co) for q in isl])
                if np.linalg.norm(c.max(0) - c.min(0)) < o['parts_over']:
                    kill += isl
            bmesh.ops.delete(bm, geom=kill, context='VERTS')
            bm.to_mesh(w.data)
            bm.free()
        if 'drum' in o:  # an open drum, laid out by hand: its thin torn wall does not survive a decimator
            r, H = float(min(hi[0] - lo[0], hi[1] - lo[1])) / 2, float(hi[2] - lo[2])
            D = S.Solid().lathe([(r * 0.97, 0), (r * 0.985, H * 0.33), (r, H * 0.36), (r * 0.985, H * 0.39), (r * 0.985, H * 0.64), (r, H * 0.67), (r * 0.985, H * 0.7), (r * 0.985, H), (r * 0.94, H), (r * 0.93, H * 0.3), (r * 0.9, H * 0.28)], (0, 0, 0), 16)
            me = bpy.data.meshes.new(k)
            me.from_pydata(np.concatenate(D.V).tolist(), [], D.F)
            w.data = me
            m = w.modifiers.new('t', 'TRIANGULATE')
            S.apply(w)
        elif 'wrap' in o:
            m = w.modifiers.new('r', 'REMESH')
            m.mode = 'VOXEL'
            m.voxel_size = o['wrap']
            S.apply(w)
            m = w.modifiers.new('s', 'SMOOTH')
            m.factor = 0.5
            m.iterations = 3
            S.apply(w)
        else:
            m = w.modifiers.new('w', 'WELD')
            m.merge_threshold = ext * 0.0006
            S.apply(w)
        S.decimate(w, want[k])
        w.data.materials.clear()
        w.data.set_sharp_from_angle(angle=math.radians(52))
        pairs.append((w, h))
        S.log(f'  {name}.{k}: {len(h.data.polygons)} -> {len(w.data.polygons)}  {" x ".join("%.2f" % v for v in hi - lo)}')
    S.unwrap([p[0] for p in pairs], 0.005, 60)
    parts = {}
    for i, (w, h) in enumerate(pairs):
        parts.update(S.grab(w))
        for x in (w, h):
            x.data.transform(Matrix.Translation((i * size * 1.6, 0, 0)))
    lo = join([p[0] for p in pairs])
    hi = join([p[1] for p in pairs])
    if o.get('cloth'):  # the shape is good, the print is not: old hessian instead
        hi.data.materials.clear()
        hi.data.materials.append(S.surface('hessian', 'hessian_230', 0.3, (0.55, 0.46, 0.33), 0.7, 0.0012, (0.6, 1.0), 0.9, 0.2, stain=((0.05, 0.035, 0.022), 0.7, 4.0, 0.55), ao=0.06))
    mats = [m for m in hi.data.materials if m]
    mat = bpy.data.materials.new('bake')
    mat.use_nodes = True
    node = mat.node_tree.nodes.new('ShaderNodeTexImage')
    mat.node_tree.nodes.active = node
    lo.data.materials.clear()
    lo.data.materials.append(mat)
    ims = {}
    for k in ('diff', 'arm', 'nor', 'ao'):
        im = bpy.data.images.new(f'{name}_{k}', res, res, alpha=True)
        im.colorspace_settings.name = 'sRGB' if k == 'diff' else 'Non-Color'
        im.generated_color = (0, 0, 0, 0)
        ims[k] = im
    sc.world.light_settings.distance = min(0.35, size * 0.25)
    # twice: close to the surface first, then from further out for what the first pass missed
    A = {}
    c0 = size * o.get('cage', 0.014)
    for cage in (c0, c0 * 4.5):
        B = {}
        for k, typ, smp in (('diff', 'EMIT', 4), ('arm', 'EMIT', 4), ('nor', 'NORMAL', 4), ('ao', 'AO', 24)):
            emission(mats, k if typ == 'EMIT' else None)
            node.image = ims[k]
            sc.cycles.samples = smp
            bpy.ops.object.select_all(action='DESELECT')
            hi.select_set(True)
            lo.select_set(True)
            bpy.context.view_layer.objects.active = lo
            bpy.ops.object.bake(type=typ, use_selected_to_active=True, use_cage=True, cage_extrusion=cage, max_ray_distance=cage * 2.5, use_clear=True, margin=0)
            a = np.empty(res * res * 4, np.float32)
            ims[k].pixels.foreach_get(a)
            B[k] = a.reshape(res, res, 4)[::-1].copy()
        hit = (B['diff'][..., :3].sum(-1) > 0.004) | (B['arm'][..., 1] > 0.02)
        if not A:
            A, mask = B, hit
        else:
            new = hit & ~mask
            for k in A:
                A[k][new] = B[k][new]
            S.log(f'  second pass filled {new.mean() * 100:.1f} %')
            mask = mask | hit
    out = os.path.join(args.out, name)
    os.makedirs(out, exist_ok=True)
    from PIL import Image
    ao = A['ao'][..., :1] * np.sqrt(np.clip(A['arm'][..., :1], 0, 1))
    maps = {'diff': A['diff'][..., :3], 'nor': A['nor'][..., :3], 'arm': np.concatenate([ao, A['arm'][..., 1:3]], -1)}
    for k, a in maps.items():
        a = S.dilate(a, mask)
        Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)).save(os.path.join(out, f'{k}.png'))
    np.savez(os.path.join(out, 'mesh.npz'), **parts)
    S.log(f'{name}: {res} px, {mask.mean() * 100:.0f} % used')


for k in args.only.split(',') if args.only else L:
    try:
        build(k)
    except Exception as e:  # one bad model must not stop the rest
        import traceback
        traceback.print_exc()
        S.log(f'{k} FAILED: {e!r}')
S.log('done')
