# Set pieces: the furniture of both levels

> "These models look [bad] with barely any detail. Remake them with proper details, light and shadow maps, roughness and normal maps and place them appropriately." / "Populate the levels."

- **59 kinds** (altars, tombs, ward beds, a crowned statue, gibbets, the stores of Expedition 41 ...), each in three levels of detail (about 2,600 / 760 / 210 triangles), with colour, normal, roughness, metal and occlusion maps in one atlas.
- **Placed:** 400 in Level 1 on 52 floors, 385 in Level 2 on 70 floors, by `bake/plan_set_pieces.mjs`, which refuses any place that would take something away from the player (rings, landings, routes, writing, checkpoints).
- **Solid:** they stop the player, the rope and the Mason's strike (`Level3D`, as decor boxes).
- **Cost:** one draw call, one more for the glow round flames. A fixed pool of vertices holds only the pieces near you (9.8 MB on a computer, less on a headset). Triangles per eye: at most 95,000 on a computer, 12,500 on a headset.
- **Download:** about 22 MB, in the background once a run has started; not part of the offline core.
- `?sets=off` hides them.

## Build
1. Scans: Poly Haven, CC0: `https://api.polyhaven.com/files/<model>` lists the glTF files of each model named in `build_props_library.py` (table `L`); put them at `<src>/<model>/<model>.gltf` with their textures.
2. `python3 tools/abyssal-tether-3d/build_props_sculpt.py --out WORK/sculpt` (made here, no scan)
3. `python3 tools/abyssal-tether-3d/build_props_library.py --src SRC --out WORK/lib`
4. `python3 tools/abyssal-tether-3d/build_props.py --work WORK`
5. `KTX2_TOOLS=DIR node tools/abyssal-tether-3d/encode_props.mjs --work WORK`
6. `node tools/abyssal-tether-3d/bake/plan_set_pieces.mjs`

## Not done yet
The baked light maps do not know about them: they are lit by the lamps, the lantern and its shadow, but throw no baked shadow on the floor.
