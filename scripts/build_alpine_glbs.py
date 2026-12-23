r"""
Headless Blender 5.3 asset conversion, metric normalization & Draco compression pipeline
for Drive Vibe v0.2.1 — Alpine Pass (Switzerland).

Run:
  "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --python scripts/build_alpine_glbs.py

Outputs 7 production-ready Draco-compressed .glb assets into public/assets/models/alpine/:
  1. spruce_hero.glb   (~12.2m tall, Spruce_Trunk + Spruce_Foliage MASK alpha-cutout)
  2. spruce_far.glb    (~12.2m tall, 1-draw-call LOD conifer, 1K WebP MASK alpha-cutout)
  3. chalet_a.glb      (~9.6m W x 8.8m H x 8.8m D + stone plinth down to y = -3.05m)
  4. chalet_b.glb      (~11.0m W x 5.8m H x 10.4m D + stone plinth down to y = -3.05m)
  5. boulder_a.glb     (~2.0m diameter photogrammetry granite boulder, ~3.4k tris, 1K PBR)
  6. boulder_b.glb     (~2.0m diameter photogrammetry granite boulder, ~3.2k tris, 1K PBR)
  7. fence_segment.glb (3.55m X-length x 1.25m Y-height modular weathered wood fence, 2 mats)
"""

import json
import math
import os
import struct
import bpy
import bmesh
import mathutils

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
RAW_DIR = os.path.join(ROOT, "raw_assets", "alpine")
OUT_DIR = os.path.join(ROOT, "public", "assets", "models", "alpine")
TEX_DIR = os.path.join(ROOT, "public", "textures", "alpine")

os.makedirs(OUT_DIR, exist_ok=True)


def reset_clean_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def world_bounds(objs):
    min_x = min_y = min_z = float("inf")
    max_x = max_y = max_z = float("-inf")
    for obj in objs:
        if obj.type != "MESH":
            continue
        mw = obj.matrix_world
        for v in obj.data.vertices:
            co = mw @ v.co
            if co.x < min_x:
                min_x = co.x
            if co.y < min_y:
                min_y = co.y
            if co.z < min_z:
                min_z = co.z
            if co.x > max_x:
                max_x = co.x
            if co.y > max_y:
                max_y = co.y
            if co.z > max_z:
                max_z = co.z
    return (min_x, max_x), (min_y, max_y), (min_z, max_z)


def bake_world_into_mesh_and_reset_obj(obj, extra_matrix=None):
    """Bakes obj.matrix_world (and optional extra_matrix) directly into mesh vertices and resets object transform."""
    bpy.context.view_layer.update()
    mat = obj.matrix_world.copy()
    if extra_matrix is not None:
        mat = extra_matrix @ mat
    obj.data = obj.data.copy()
    obj.data.transform(mat)
    obj.data.update()
    obj.parent = None
    obj.matrix_parent_inverse = mathutils.Matrix.Identity(4)
    obj.location = (0.0, 0.0, 0.0)
    obj.rotation_mode = "XYZ"
    obj.rotation_euler = (0.0, 0.0, 0.0)
    obj.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
    obj.scale = (1.0, 1.0, 1.0)
    bpy.context.view_layer.update()


def keep_only_meshes(keep_names):
    """Bakes full parent hierarchy matrix_world into kept meshes FIRST, then removes all other objects/empties."""
    bpy.context.view_layer.update()
    keep_set = set(keep_names)
    for obj in list(bpy.data.objects):
        if obj.type == "MESH" and obj.name in keep_set:
            bake_world_into_mesh_and_reset_obj(obj)

    for obj in list(bpy.data.objects):
        if obj.type != "MESH" or obj.name not in keep_set:
            bpy.data.objects.remove(obj, do_unlink=True)
    # Purge orphan datablocks so unused textures/materials from multi-asset packs are NOT exported!
    bpy.ops.outliner.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)
    bpy.context.view_layer.update()


def clamp_used_images(max_dim):
    used_imgs = set()
    for obj in bpy.data.objects:
        if obj.type != "MESH":
            continue
        for mat in obj.data.materials:
            if not mat or not mat.node_tree:
                continue
            for node in mat.node_tree.nodes:
                if node.type == "TEX_IMAGE" and node.image:
                    used_imgs.add(node.image)

    for img in used_imgs:
        w, h = img.size[0], img.size[1]
        if w <= 0 or h <= 0:
            continue
        hi = max(w, h)
        if hi > max_dim:
            scale = max_dim / float(hi)
            nw = max(4, int(round(w * scale)))
            nh = max(4, int(round(h * scale)))
            img.scale(nw, nh)
            if not img.packed_file:
                try:
                    img.pack()
                except Exception:
                    pass


def patch_glb_materials(glb_path, mask_substrings=None, alpha_cutoff=0.42, force_double_sided=False):
    """
    Deterministically enforces glTF 2.0 material flags (alphaMode='MASK', alphaCutoff, doubleSided)
    inside the exported .glb JSON chunk, keeping 4-byte chunk alignment intact.
    """
    with open(glb_path, "rb") as f:
        raw = f.read()

    magic, version, _total_len = struct.unpack_from("<4sII", raw, 0)
    assert magic == b"glTF" and version == 2, f"Invalid GLB header in {glb_path}"

    json_len, json_type = struct.unpack_from("<II", raw, 12)
    assert json_type == 0x4E4F534A, "Expected JSON chunk first"
    json_bytes = raw[20 : 20 + json_len]
    rest_chunks = raw[20 + json_len :]

    gltf = json.loads(json_bytes.decode("utf-8"))
    changed = False
    mask_subs = [s.lower() for s in (mask_substrings or [])]

    for mat in gltf.get("materials", []):
        mname = (mat.get("name") or "").lower()
        if mask_subs and any(sub in mname for sub in mask_subs):
            mat["alphaMode"] = "MASK"
            mat["alphaCutoff"] = alpha_cutoff
            mat["doubleSided"] = True
            changed = True
        elif force_double_sided:
            mat["doubleSided"] = True
            changed = True

    if not changed:
        return

    new_json = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    pad = (4 - (len(new_json) % 4)) % 4
    if pad:
        new_json += b" " * pad

    new_total = 12 + 8 + len(new_json) + len(rest_chunks)
    header = struct.pack("<4sII", b"glTF", 2, new_total)
    json_hdr = struct.pack("<II", len(new_json), 0x4E4F534A)

    with open(glb_path, "wb") as f:
        f.write(header)
        f.write(json_hdr)
        f.write(new_json)
        f.write(rest_chunks)


def export_draco_glb(out_name, max_tex_dim=1024, image_quality=88, mask_substrings=None, alpha_cutoff=0.42):
    bpy.ops.outliner.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)
    clamp_used_images(max_tex_dim)

    out_path = os.path.join(OUT_DIR, out_name)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=image_quality,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
        export_draco_position_quantization=14,
        export_draco_normal_quantization=10,
        export_draco_texcoord_quantization=12,
    )

    if mask_substrings:
        patch_glb_materials(out_path, mask_substrings=mask_substrings, alpha_cutoff=alpha_cutoff)

    size_mb = os.path.getsize(out_path) / (1024 * 1024)
    print(f"[EXPORTED] {out_name} -> {size_mb:.2f} MB")


def create_stone_plinth_material():
    mat = bpy.data.materials.new(name="Chalet_Stone_Plinth")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out_node = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.90
    bsdf.inputs["Metallic"].default_value = 0.02
    nt.links.new(bsdf.outputs["BSDF"], out_node.inputs["Surface"])

    diff_path = os.path.join(TEX_DIR, "cliff_diff.jpg")
    nor_path = os.path.join(TEX_DIR, "cliff_nor.jpg")
    rough_path = os.path.join(TEX_DIR, "cliff_rough.jpg")

    if os.path.exists(diff_path):
        diff_img = bpy.data.images.load(diff_path)
        diff_img.scale(512, 512)
        diff_img.pack()
        tex_diff = nt.nodes.new("ShaderNodeTexImage")
        tex_diff.image = diff_img
        nt.links.new(tex_diff.outputs["Color"], bsdf.inputs["Base Color"])

    if os.path.exists(rough_path):
        rough_img = bpy.data.images.load(rough_path)
        rough_img.colorspace_settings.name = "Non-Color"
        rough_img.scale(512, 512)
        rough_img.pack()
        tex_rough = nt.nodes.new("ShaderNodeTexImage")
        tex_rough.image = rough_img
        nt.links.new(tex_rough.outputs["Color"], bsdf.inputs["Roughness"])

    if os.path.exists(nor_path):
        nor_img = bpy.data.images.load(nor_path)
        nor_img.colorspace_settings.name = "Non-Color"
        nor_img.scale(512, 512)
        nor_img.pack()
        tex_nor = nt.nodes.new("ShaderNodeTexImage")
        tex_nor.image = nor_img
        nor_map = nt.nodes.new("ShaderNodeNormalMap")
        nor_map.inputs["Strength"].default_value = 1.25
        nt.links.new(tex_nor.outputs["Color"], nor_map.inputs["Color"])
        nt.links.new(nor_map.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def add_stone_plinth_for_chalet(chalet_obj, z_bottom=-3.05, z_top=0.04, inset=0.28):
    """
    Measures the lower-wall footprint of `chalet_obj` (near ground z=0) and creates a clean,
    world-scale UV-mapped stone masonry foundation plinth down to `z_bottom` (-3.05m) so
    hillside chalets never float above sloped Alpine terrain.
    """
    lower_verts = [v.co for v in chalet_obj.data.vertices if -0.15 <= v.co.z <= 1.15]
    if len(lower_verts) < 8:
        lower_verts = [v.co for v in chalet_obj.data.vertices]

    xs = sorted(v.x for v in lower_verts)
    ys = sorted(v.y for v in lower_verts)
    # Use 4th..96th percentile to ignore protruding balcony handrails/stairs so plinth hugs main walls!
    i_lo = max(0, int(len(xs) * 0.04))
    i_hi = min(len(xs) - 1, int(len(xs) * 0.96))
    x0 = xs[i_lo] + inset
    x1 = xs[i_hi] - inset
    y0 = ys[i_lo] + inset
    y1 = ys[i_hi] - inset

    if x1 - x0 < 3.0:
        x0, x1 = xs[0] + 0.2, xs[-1] - 0.2
    if y1 - y0 < 3.0:
        y0, y1 = ys[0] + 0.2, ys[-1] - 0.2

    bm = bmesh.new()
    # 8 corners of foundation plinth box
    v000 = bm.verts.new((x0, y0, z_bottom))
    v100 = bm.verts.new((x1, y0, z_bottom))
    v110 = bm.verts.new((x1, y1, z_bottom))
    v010 = bm.verts.new((x0, y1, z_bottom))
    v001 = bm.verts.new((x0, y0, z_top))
    v101 = bm.verts.new((x1, y0, z_top))
    v111 = bm.verts.new((x1, y1, z_top))
    v011 = bm.verts.new((x0, y1, z_top))

    # 4 side masonry walls + top cap (outward-facing normals)
    faces = [
        bm.faces.new((v000, v100, v101, v001)),  # -Y front/back
        bm.faces.new((v100, v110, v111, v101)),  # +X right
        bm.faces.new((v110, v010, v011, v111)),  # +Y back/front
        bm.faces.new((v010, v000, v001, v011)),  # -X left
        bm.faces.new((v001, v101, v111, v011)),  # +Z top cap
    ]

    uv_layer = bm.loops.layers.uv.new("UVMap")
    tile_m = 2.6
    for face in faces:
        n = face.normal
        for loop in face.loops:
            co = loop.vert.co
            if abs(n.y) > 0.5:
                u, v = co.x / tile_m, co.z / tile_m
            elif abs(n.x) > 0.5:
                u, v = co.y / tile_m, co.z / tile_m
            else:
                u, v = co.x / tile_m, co.y / tile_m
            loop[uv_layer].uv = (u, v)

    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    mesh = bpy.data.meshes.new("Chalet_Plinth_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    plinth_mat = create_stone_plinth_material()
    mesh.materials.append(plinth_mat)

    plinth_obj = bpy.data.objects.new("Chalet_Plinth", mesh)
    bpy.context.scene.collection.objects.link(plinth_obj)
    return plinth_obj


# ==============================================================================
# 1. spruce_hero.glb (Near-Road Realistic PBR Spruce: Trunk + MASK Branch Cards)
# ==============================================================================
def build_spruce_hero():
    reset_clean_scene()
    bpy.ops.import_scene.gltf(filepath=os.path.join(RAW_DIR, "low_poly_forest_tree_pack.glb"))

    trunk_name = "Tree_Trunk_01.002_Tree_Trunk_01_0"
    foliage_name = "Tree_Branches_01.002_Tree_Branches_01_0"
    keep_only_meshes([trunk_name, foliage_name])

    trunk = bpy.data.objects[trunk_name]
    foliage = bpy.data.objects[foliage_name]
    bake_world_into_mesh_and_reset_obj(trunk)
    bake_world_into_mesh_and_reset_obj(foliage)

    # Center horizontally on trunk base & scale total height to 12.20m (matching procedural height!)
    (tx0, tx1), (ty0, ty1), (tz0, _tz1) = world_bounds([trunk])
    (_ax0, _ax1), (_ay0, _ay1), (az0, az1) = world_bounds([trunk, foliage])

    cx = (tx0 + tx1) * 0.5
    cy = (ty0 + ty1) * 0.5
    base_z = min(tz0, az0)
    raw_h = max(0.1, az1 - base_z)
    scale = 12.20 / raw_h

    xf = mathutils.Matrix.Scale(scale, 4) @ mathutils.Matrix.Translation((-cx, -cy, -base_z))
    bake_world_into_mesh_and_reset_obj(trunk, xf)
    bake_world_into_mesh_and_reset_obj(foliage, xf)

    trunk.name = "Spruce_Trunk"
    trunk.data.name = "Spruce_Trunk"
    if trunk.data.materials:
        trunk.data.materials[0].name = "Spruce_Bark_Mat"

    foliage.name = "Spruce_Foliage"
    foliage.data.name = "Spruce_Foliage"
    if foliage.data.materials:
        foliage.data.materials[0].name = "Spruce_Foliage_Mat"

    export_draco_glb(
        "spruce_hero.glb",
        max_tex_dim=1024,
        image_quality=90,
        mask_substrings=["foliage", "branch"],
        alpha_cutoff=0.42,
    )


# ==============================================================================
# 2. spruce_far.glb (Far Mountain Background LOD Conifer: 1 Draw Call, 109 tris)
# ==============================================================================
def build_spruce_far():
    reset_clean_scene()
    bpy.ops.import_scene.gltf(filepath=os.path.join(RAW_DIR, "low_poly_forest_tree_pack.glb"))

    far_name = "Background_Tree_Atlas.004_Background_Tree_Atlas_0"
    keep_only_meshes([far_name])

    far_obj = bpy.data.objects[far_name]
    bake_world_into_mesh_and_reset_obj(far_obj)

    (bx0, bx1), (by0, by1), (bz0, bz1) = world_bounds([far_obj])
    cx = (bx0 + bx1) * 0.5
    cy = (by0 + by1) * 0.5
    raw_h = max(0.1, bz1 - bz0)
    scale = 12.20 / raw_h

    xf = mathutils.Matrix.Scale(scale, 4) @ mathutils.Matrix.Translation((-cx, -cy, -bz0))
    bake_world_into_mesh_and_reset_obj(far_obj, xf)

    far_obj.name = "Spruce_Far_Foliage"
    far_obj.data.name = "Spruce_Far_Foliage"
    if far_obj.data.materials:
        far_obj.data.materials[0].name = "Spruce_Far_Foliage_Mat"

    export_draco_glb(
        "spruce_far.glb",
        max_tex_dim=1024,
        image_quality=86,
        mask_substrings=["foliage", "atlas"],
        alpha_cutoff=0.40,
    )


# ==============================================================================
# 3. chalet_a.glb (High-Detail Bernese Mountain Chalet + Stone Plinth y <= -3.0m)
# ==============================================================================
def build_chalet_a():
    reset_clean_scene()
    bpy.ops.import_scene.gltf(filepath=os.path.join(RAW_DIR, "mountain-chalet.glb"))

    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    keep_only_meshes([o.name for o in meshes])
    chalet = bpy.data.objects[0]
    bake_world_into_mesh_and_reset_obj(chalet)

    (bx0, bx1), (by0, by1), (bz0, bz1) = world_bounds([chalet])
    cx = (bx0 + bx1) * 0.5
    cy = (by0 + by1) * 0.5
    raw_w = max(0.1, bx1 - bx0)
    # Scale uniformly to ~9.4m width (~8.6m depth x ~8.6m height), seating ground floor at z = -0.08m
    scale = 9.40 / raw_w

    xf = (
        mathutils.Matrix.Translation((0.0, 0.0, -0.08))
        @ mathutils.Matrix.Scale(scale, 4)
        @ mathutils.Matrix.Translation((-cx, -cy, -bz0))
    )
    bake_world_into_mesh_and_reset_obj(chalet, xf)

    chalet.name = "Chalet_A_Body"
    chalet.data.name = "Chalet_A_Body"
    if chalet.data.materials:
        chalet.data.materials[0].name = "Chalet_A_Main_Mat"

    add_stone_plinth_for_chalet(chalet, z_bottom=-3.05, z_top=0.04, inset=0.32)

    export_draco_glb("chalet_a.glb", max_tex_dim=2048, image_quality=88)


# ==============================================================================
# 4. chalet_b.glb (Traditional Timber Alpine Chalet + Stone Plinth y <= -3.0m)
# ==============================================================================
def build_chalet_b():
    reset_clean_scene()
    bpy.ops.import_scene.gltf(filepath=os.path.join(RAW_DIR, "alpine_chalet_house.glb"))

    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    keep_only_meshes([o.name for o in meshes])
    chalet = bpy.data.objects[0]
    bake_world_into_mesh_and_reset_obj(chalet)

    (bx0, bx1), (by0, by1), (bz0, _bz1) = world_bounds([chalet])
    cx = (bx0 + bx1) * 0.5
    cy = (by0 + by1) * 0.5
    # Scale slightly (0.94x XY, 1.08x Z -> ~10.9m x 10.3m x 5.8m) and seat floor at z = -0.08m
    scale_mat = mathutils.Matrix.Diagonal((0.94, 0.94, 1.08, 1.0))
    xf = (
        mathutils.Matrix.Translation((0.0, 0.0, -0.08))
        @ scale_mat
        @ mathutils.Matrix.Translation((-cx, -cy, -bz0))
    )
    bake_world_into_mesh_and_reset_obj(chalet, xf)

    chalet.name = "Chalet_B_Body"
    chalet.data.name = "Chalet_B_Body"
    if chalet.data.materials:
        chalet.data.materials[0].name = "Chalet_B_Main_Mat"

    add_stone_plinth_for_chalet(chalet, z_bottom=-3.05, z_top=0.04, inset=0.34)

    export_draco_glb("chalet_b.glb", max_tex_dim=1024, image_quality=88)


# ==============================================================================
# 5 & 6. boulder_a.glb & boulder_b.glb (CC0 Poly Haven Photogrammetry Boulders)
# ==============================================================================
def build_boulder(gltf_rel_path, out_name, decimate_ratio, z_boost=1.0):
    reset_clean_scene()
    bpy.ops.import_scene.gltf(filepath=os.path.join(RAW_DIR, gltf_rel_path))

    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    keep_only_meshes([o.name for o in meshes])
    rock = bpy.data.objects[0]
    bake_world_into_mesh_and_reset_obj(rock)

    # Decimate dense 12k-15k photogrammetry scan down to ~3,200-3,500 crisp game-ready tris
    bpy.context.view_layer.objects.active = rock
    rock.select_set(True)
    mod = rock.modifiers.new(name="Decimate", type="DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = decimate_ratio
    bpy.ops.object.modifier_apply(modifier=mod.name)

    (bx0, bx1), (by0, by1), (bz0, bz1) = world_bounds([rock])
    cx = (bx0 + bx1) * 0.5
    cy = (by0 + by1) * 0.5
    horiz_diam = max(1e-4, max(bx1 - bx0, by1 - by0))
    # Normalize horizontal diameter to 2.00m (~1.00m radius) matching procedural boulder scale 1:1!
    s_xy = 2.00 / horiz_diam
    s_z = s_xy * z_boost

    scale_mat = mathutils.Matrix.Diagonal((s_xy, s_xy, s_z, 1.0))
    xf = scale_mat @ mathutils.Matrix.Translation((-cx, -cy, -bz0))
    bake_world_into_mesh_and_reset_obj(rock, xf)

    base_label = os.path.splitext(out_name)[0]
    rock.name = base_label
    rock.data.name = base_label
    if rock.data.materials:
        rock.data.materials[0].name = f"{base_label}_mat"

    export_draco_glb(out_name, max_tex_dim=1024, image_quality=88)


# ==============================================================================
# 7. fence_segment.glb (Modular 3.55m X-aligned Weathered Wood Fence, 2 Mats)
# ==============================================================================
def build_fence_segment():
    reset_clean_scene()
    bpy.ops.import_scene.gltf(filepath=os.path.join(RAW_DIR, "rough_wood_fence.glb"))

    # Extract 1 proportional two-post + two-rail bay (112 tris total)
    bay_meshes = [
        "Cube_Material.004_0",      # Post 1 (Image_0)
        "Cube.001_Material.001_0",  # Upper Rail (Image_0)
        "Cube.002_Material.005_0",  # Lower Rail (Image_0)
        "Cube.003_Material.006_0",  # Post 2 (Image_1)
    ]
    keep_only_meshes(bay_meshes)

    objs = [bpy.data.objects[n] for n in bay_meshes]
    for o in objs:
        bake_world_into_mesh_and_reset_obj(o)

    # Consolidate duplicate materials sharing Image_0 so entire valley fence uses only 2 draw calls!
    primary_mat = bpy.data.objects["Cube.001_Material.001_0"].data.materials[0]
    primary_mat.name = "Fence_Wood_A"
    secondary_mat = bpy.data.objects["Cube.003_Material.006_0"].data.materials[0]
    secondary_mat.name = "Fence_Wood_B"

    for name in ["Cube_Material.004_0", "Cube.001_Material.001_0", "Cube.002_Material.005_0"]:
        o = bpy.data.objects[name]
        o.data.materials.clear()
        o.data.materials.append(primary_mat)

    # Join the 3Fence_Wood_A parts into 1 mesh
    bpy.ops.object.select_all(action="DESELECT")
    for name in ["Cube_Material.004_0", "Cube.001_Material.001_0", "Cube.002_Material.005_0"]:
        bpy.data.objects[name].select_set(True)
    bpy.context.view_layer.objects.active = bpy.data.objects["Cube.001_Material.001_0"]
    bpy.ops.object.join()
    part_a = bpy.context.view_layer.objects.active
    part_a.name = "Fence_Bay_A"
    part_a.data.name = "Fence_Bay_A"

    part_b = bpy.data.objects["Cube.003_Material.006_0"]
    part_b.name = "Fence_Bay_B"
    part_b.data.name = "Fence_Bay_B"

    # Rotate 90 deg around Z so fence length (originally along Blender Y) aligns along Blender X (= glTF X)!
    rot_z = mathutils.Matrix.Rotation(math.radians(90.0), 4, "Z")
    bake_world_into_mesh_and_reset_obj(part_a, rot_z)
    bake_world_into_mesh_and_reset_obj(part_b, rot_z)

    # Scale cleanly to match procedural fence bay dimensions: 3.55m X-length x 0.20m depth x 1.25m height (minY = 0)
    (bx0, bx1), (by0, by1), (bz0, bz1) = world_bounds([part_a, part_b])
    cx = (bx0 + bx1) * 0.5
    cy = (by0 + by1) * 0.5
    sx = 3.55 / max(1e-4, bx1 - bx0)
    sy = 0.20 / max(1e-4, by1 - by0)
    sz = 1.25 / max(1e-4, bz1 - bz0)

    xf = mathutils.Matrix.Diagonal((sx, sy, sz, 1.0)) @ mathutils.Matrix.Translation((-cx, -cy, -bz0))
    bake_world_into_mesh_and_reset_obj(part_a, xf)
    bake_world_into_mesh_and_reset_obj(part_b, xf)

    export_draco_glb("fence_segment.glb", max_tex_dim=1024, image_quality=88)


def main():
    print("=== Building Drive Vibe v0.2.1 Alpine Pass Draco GLBs ===")
    build_spruce_hero()
    build_spruce_far()
    build_chalet_a()
    build_chalet_b()
    build_boulder("polyhaven/rock_07/rock_07_1k.gltf", "boulder_a.glb", decimate_ratio=0.23, z_boost=1.0)
    build_boulder("polyhaven/rock_09/rock_09_1k.gltf", "boulder_b.glb", decimate_ratio=0.26, z_boost=1.75)
    build_fence_segment()
    print("=== All 7 Alpine Pass Draco GLBs built successfully! ===")


if __name__ == "__main__":
    main()
