r"""
Headless Blender 5.3 Asset Pipeline for Drive Vibe — Bangsaen Coast (Phase 3 + Phase 4).

Run:
  "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --python scripts/build_bangsaen_assets.py

Phase 3 — Optimizes & Draco-compresses existing Bangsaen env GLBs (backing up originals to gitignored `raw_assets/bangsaen_env_backup/`):
  1. palm-tree.glb               (3,999 -> ~1,350 tris, 1K WebP + Draco, saves ~1.2M tris!)
  2. bangsaen-beach-umbrella.glb (7 mats -> 1 palette mat = 1 draw call, 580 -> ~300 tris + Draco)
  3. bangsaen-roundabout.glb     (34 meshes/19 mats -> <= 7 draw calls, ~28.5k -> ~15k tris, preserves Mat_Uplight & 2K signs + Draco)
  4. street-lamp.glb             (Draco + WebP, preserves LightOn emissive material name)

Phase 4 — Builds 4 Modular 3D Thai Coastal Building Kit GLBs (Draco + WebP, glTF +Z front facade, plinth y = -0.15m):
  5. thai-shophouse-2f.glb       (8.8m W x 7.4m H x 9.6m D, 2-story Bangsaen shophouse w/ balcony, awning, AC)
  6. thai-shophouse-3f.glb       (9.4m W x 10.6m H x 10.0m D, 3-story commercial shophouse w/ penthouse & water tank)
  7. thai-beach-cafe.glb         (10.2m W x 4.4m H x 8.6m D, 1-story modern coastal cafe / convenience storefront)
  8. thai-hotel-midrise.glb      (16.4m W x 17.6m H x 13.2m D, 5-story seafront boutique hotel inspired by Kantary Bangsaen)
"""

import math
import os
import shutil
import bpy
import bmesh
import mathutils

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
ENV_DIR = os.path.join(ROOT, "public", "assets", "models", "env")
BACKUP_DIR = os.path.join(ROOT, "raw_assets", "bangsaen_env_backup")

os.makedirs(ENV_DIR, exist_ok=True)
os.makedirs(BACKUP_DIR, exist_ok=True)


def reset_clean_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def ensure_backup(filename):
    """Copies original unoptimized env GLB into gitignored raw_assets backup ONCE so script is idempotent."""
    backup_path = os.path.join(BACKUP_DIR, filename)
    live_path = os.path.join(ENV_DIR, filename)
    if not os.path.exists(backup_path) and os.path.exists(live_path):
        shutil.copy2(live_path, backup_path)
    return backup_path if os.path.exists(backup_path) else live_path


def bake_world_into_mesh_and_reset_obj(obj):
    bpy.context.view_layer.update()
    mat = obj.matrix_world.copy()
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


def flatten_hierarchy_meshes():
    """Bakes parent transforms into every MESH object and deletes EMPTY parents so exports stay flat."""
    bpy.context.view_layer.update()
    for obj in list(bpy.data.objects):
        if obj.type == "MESH":
            bake_world_into_mesh_and_reset_obj(obj)
    for obj in list(bpy.data.objects):
        if obj.type != "MESH":
            bpy.data.objects.remove(obj, do_unlink=True)
    bpy.context.view_layer.update()


def extract_bsdf_color_and_roughness(mat):
    """Reads Principled BSDF base color RGBA + roughness from a solid-color material."""
    col = (0.75, 0.75, 0.75, 1.0)
    rough = 0.78
    if mat and mat.node_tree:
        for n in mat.node_tree.nodes:
            if n.type == "BSDF_PRINCIPLED":
                bc = n.inputs["Base Color"].default_value
                col = (float(bc[0]), float(bc[1]), float(bc[2]), 1.0)
                rough = float(n.inputs["Roughness"].default_value)
                break
    return col, rough


def create_palette_material(mat_name, colors_linear_rgba, roughness=0.78, metallic=0.04):
    """
    Creates a 1-draw-call Principled PBR material backed by a tiny packed horizontal color-swatch
    image (`len(colors)*8 x 8` pixels) so multiple solid-color materials merge into 1 single draw call.
    """
    n = max(1, len(colors_linear_rgba))
    cell_w = 8
    w = n * cell_w
    h = 8
    img = bpy.data.images.new(name=f"{mat_name}_Palette", width=w, height=h, alpha=False)
    pixels = [0.0] * (w * h * 4)

    def lin_to_srgb(c):
        c = max(0.0, min(1.0, c))
        return 12.92 * c if c <= 0.0031308 else 1.055 * (c ** (1.0 / 2.4)) - 0.055

    for idx, rgba in enumerate(colors_linear_rgba):
        sr = lin_to_srgb(rgba[0])
        sg = lin_to_srgb(rgba[1])
        sb = lin_to_srgb(rgba[2])
        for py in range(h):
            for px in range(idx * cell_w, (idx + 1) * cell_w):
                off = (py * w + px) * 4
                pixels[off] = sr
                pixels[off + 1] = sg
                pixels[off + 2] = sb
                pixels[off + 3] = 1.0

    img.pixels.foreach_set(pixels)
    img.pack()

    mat = bpy.data.materials.new(name=mat_name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out_node = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    tex.interpolation = "Closest"
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(bsdf.outputs["BSDF"], out_node.inputs["Surface"])
    return mat


def bake_solid_materials_into_palette_mesh(objs, palette_mat_name, output_mesh_name, roughness=0.78):
    """
    Merges `objs` (which only use solid-color PBR materials) into a single mesh with a single
    palette-textured material, remapping every face's UVs to the center of its material's swatch.
    """
    palette_colors = []
    mat_to_idx = {}

    for obj in objs:
        for slot in obj.data.materials:
            if not slot:
                continue
            if slot.name not in mat_to_idx:
                col, _r = extract_bsdf_color_and_roughness(slot)
                mat_to_idx[slot.name] = len(palette_colors)
                palette_colors.append(col)

    if not palette_colors:
        palette_colors = [(0.75, 0.75, 0.75, 1.0)]

    n = len(palette_colors)
    pal_mat = create_palette_material(palette_mat_name, palette_colors, roughness=roughness)

    # Remap UVs per polygon to exact swatch center BEFORE joining
    for obj in objs:
        mesh = obj.data
        if not mesh.uv_layers:
            mesh.uv_layers.new(name="UVMap")
        uv_layer = mesh.uv_layers.active.data
        mats = obj.data.materials
        for poly in mesh.polygons:
            m = mats[poly.material_index] if poly.material_index < len(mats) else None
            idx = mat_to_idx.get(m.name, 0) if m else 0
            u = (idx + 0.5) / float(n)
            for li in poly.loop_indices:
                uv_layer[li].uv = (u, 0.5)
        mesh.materials.clear()
        mesh.materials.append(pal_mat)
        for poly in mesh.polygons:
            poly.material_index = 0

    bpy.ops.object.select_all(action="DESELECT")
    for obj in objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = output_mesh_name
    joined.data.name = output_mesh_name
    return joined


def apply_decimate(obj, ratio):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    mod = obj.modifiers.new(name="Decimate", type="DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = ratio
    bpy.ops.object.modifier_apply(modifier=mod.name)


def export_draco_env_glb(out_name, image_quality=88, quant_pos=14):
    bpy.ops.outliner.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)
    out_path = os.path.join(ENV_DIR, out_name)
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
        export_draco_position_quantization=quant_pos,
        export_draco_normal_quantization=10,
        export_draco_texcoord_quantization=12,
    )
    tris = sum(
        sum(len(p.vertices) - 2 for p in o.data.polygons)
        for o in bpy.data.objects
        if o.type == "MESH"
    )
    mats = len(set(m.name for o in bpy.data.objects if o.type == "MESH" for m in o.data.materials if m))
    size_kb = os.path.getsize(out_path) / 1024.0
    print(f"[EXPORTED] {out_name:28s} -> {size_kb:7.1f} KB | tris={tris:6d} | mats={mats}")


# ==============================================================================
# PHASE 3: OPTIMIZE & DRACO-COMPRESS EXISTING BANGSAEN ENV GLBS
# ==============================================================================

def optimize_palm_tree():
    src = ensure_backup("palm-tree.glb")
    reset_clean_scene()
    bpy.ops.import_scene.gltf(filepath=src)
    flatten_hierarchy_meshes()

    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    for m in meshes:
        apply_decimate(m, 0.34)
        # Ensure min Z sits flush at 0.0
        zs = [v.co.z for v in m.data.vertices]
        if zs and abs(min(zs)) > 0.005:
            m.data.transform(mathutils.Matrix.Translation((0.0, 0.0, -min(zs))))
            m.data.update()

    export_draco_env_glb("palm-tree.glb", image_quality=86)


def optimize_beach_umbrella():
    src = ensure_backup("bangsaen-beach-umbrella.glb")
    reset_clean_scene()
    bpy.ops.import_scene.gltf(filepath=src)
    flatten_hierarchy_meshes()

    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    # Merge 7 solid-color materials across 2 meshes into 1 single draw-call palette mesh!
    joined = bake_solid_materials_into_palette_mesh(
        meshes, "Mat_BeachUmbrellaPalette", "BangsaenBeachUmbrella", roughness=0.72
    )
    apply_decimate(joined, 0.56)
    joined.data.validate(clean_customdata=False)
    joined.data.update()
    export_draco_env_glb("bangsaen-beach-umbrella.glb", image_quality=90)


def optimize_bangsaen_roundabout():
    src = ensure_backup("bangsaen-roundabout.glb")
    reset_clean_scene()
    bpy.ops.import_scene.gltf(filepath=src)
    flatten_hierarchy_meshes()

    # Keep textured hero materials, Mat_Uplight (emissive!), and metallic Mat_GoldTrim untouched;
    # consolidate the remaining 13 solid-color architectural materials into 1 palette mesh (cuts 12+ draw calls!)
    keep_separate_mats = {
        "Mat_Uplight",
        "Mat_GoldTrim",
        "Mat_CurbStripes",
        "Mat_ScrollFrontSign",
        "Mat_ScrollBackSign",
        "Mat_WhaleShark",
    }

    # Lightly decimate overly dense sculpted organic parts (keeps sharp silhouette & all signs untouched!)
    organic_prefixes = (
        "Sculpture_BrydesWhale",
        "Sculpture_WhaleShark",
        "Hedge_",
        "SandstoneRockery",
        "PottedShrubs",
        "Sphere",
        "TerracottaPots",
    )
    for obj in list(bpy.data.objects):
        if obj.type != "MESH":
            continue
        tris = sum(len(p.vertices) - 2 for p in obj.data.polygons)
        if tris > 400 and any(obj.name.startswith(pre) for pre in organic_prefixes):
            apply_decimate(obj, 0.52)

    # Split multi-material meshes by material first so each mesh has 1 material slot
    for obj in list(bpy.data.objects):
        if obj.type == "MESH" and len(obj.data.materials) > 1:
            bpy.ops.object.select_all(action="DESELECT")
            obj.select_set(True)
            bpy.context.view_layer.objects.active = obj
            bpy.ops.mesh.separate(type="MATERIAL")

    solid_objs = []
    by_keep_mat = {}
    for obj in list(bpy.data.objects):
        if obj.type != "MESH":
            continue
        # Prune unused material slots so slot[0] is the actual polygon material
        used_indices = set(p.material_index for p in obj.data.polygons)
        if not used_indices:
            bpy.data.objects.remove(obj, do_unlink=True)
            continue
        first_idx = min(used_indices)
        mat = obj.data.materials[first_idx] if first_idx < len(obj.data.materials) else None
        if mat:
            obj.data.materials.clear()
            obj.data.materials.append(mat)
            for p in obj.data.polygons:
                p.material_index = 0
        mname = mat.name if mat else ""
        if mname in keep_separate_mats:
            by_keep_mat.setdefault(mname, []).append(obj)
        else:
            solid_objs.append(obj)

    # Join meshes sharing the same kept hero material
    for mname, group_objs in by_keep_mat.items():
        if len(group_objs) > 1:
            bpy.ops.object.select_all(action="DESELECT")
            for o in group_objs:
                o.select_set(True)
            bpy.context.view_layer.objects.active = group_objs[0]
            bpy.ops.object.join()
        active = group_objs[0]
        active.name = f"Roundabout_{mname}"
        active.data.name = active.name

    # Consolidate all 13 opaque solid-color architectural parts into 1 palette-textured mesh!
    if solid_objs:
        bake_solid_materials_into_palette_mesh(
            solid_objs, "Mat_RoundaboutBasePalette", "Roundabout_ArchitecturalBase", roughness=0.76
        )

    export_draco_env_glb("bangsaen-roundabout.glb", image_quality=92)


def optimize_street_lamp():
    src = ensure_backup("street-lamp.glb")
    reset_clean_scene()
    bpy.ops.import_scene.gltf(filepath=src)
    flatten_hierarchy_meshes()
    export_draco_env_glb("street-lamp.glb", image_quality=90)


# ==============================================================================
# PHASE 4: BUILD MODULAR 3D THAI COASTAL BUILDING KIT (4 REAL-SCALE GLBS)
# Coordinate note: Blender +X = glTF +X, Blender -Y = glTF +Z (front facade facing road!),
# Blender +Z = glTF +Y (Up). Plinth extends down to Z = -0.15m so buildings never float.
# ==============================================================================

def make_kit_materials():
    """
    Returns 2 shared lightweight materials per building (2 Draw Calls per instanced kit type!):
      - `body_mat`: 12-swatch Thai coastal palette (stucco, trim, concrete, awning A/B, roof tile, metal, timber, AC, dark parapet, signage, warm deck)
      - `glass_mat`: Glossy dark coastal tinted storefront/balcony glazing (roughness 0.14, subtle warm interior hint)
    """
    palette = [
        (0.86, 0.80, 0.71, 1.0),  # 0: Warm coastal stucco plaster (modulated nicely by setColorAt!)
        (0.76, 0.72, 0.65, 1.0),  # 1: Concrete cornice / trim / balcony slab
        (0.45, 0.44, 0.42, 1.0),  # 2: Ground stone plinth / sidewalk step
        (0.10, 0.34, 0.44, 1.0),  # 3: Coastal teal/navy awning primary / fascia
        (0.92, 0.90, 0.86, 1.0),  # 4: White awning stripe / window mullion
        (0.42, 0.22, 0.16, 1.0),  # 5: Thai terracotta pitched roof tile
        (0.18, 0.20, 0.22, 1.0),  # 6: Dark steel railing / shop frame / gutter
        (0.36, 0.22, 0.12, 1.0),  # 7: Warm tropical timber soffit / slats
        (0.78, 0.78, 0.76, 1.0),  # 8: AC outdoor unit / stainless water tank
        (0.62, 0.20, 0.16, 1.0),  # 9: Warm terracotta/coral accent sign band
        (0.55, 0.58, 0.60, 1.0),  # 10: Corrugated Thai steel roller shutter
        (0.70, 0.66, 0.58, 1.0),  # 11: Rooftop concrete deck / parapet cap
    ]
    body_mat = create_palette_material("Mat_ThaiBuildingBody", palette, roughness=0.80, metallic=0.05)

    glass_mat = bpy.data.materials.new(name="Mat_ThaiBuildingGlass")
    glass_mat.use_nodes = True
    nt = glass_mat.node_tree
    nt.nodes.clear()
    out_n = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = (0.08, 0.14, 0.18, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.14
    bsdf.inputs["Metallic"].default_value = 0.22
    if "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (0.95, 0.78, 0.48, 1.0)
        bsdf.inputs["Emission Strength"].default_value = 0.18
    nt.links.new(bsdf.outputs["BSDF"], out_n.inputs["Surface"])

    return body_mat, glass_mat, len(palette)


class KitMeshBuilder:
    """Clean bmesh helper producing outward-normal architectural boxes mapped to palette swatch or glass."""

    def __init__(self, palette_count):
        self.body_bm = bmesh.new()
        self.glass_bm = bmesh.new()
        self.body_uv = self.body_bm.loops.layers.uv.new("UVMap")
        self.glass_uv = self.glass_bm.loops.layers.uv.new("UVMap")
        self.palette_count = palette_count

    def add_box(self, cx, cy, cz, sx, sy, sz, swatch_idx=0, rot_x=0.0, is_glass=False):
        bm = self.glass_bm if is_glass else self.body_bm
        uv_layer = self.glass_uv if is_glass else self.body_uv
        mat = (
            mathutils.Matrix.Translation((cx, cy, cz))
            @ mathutils.Matrix.Rotation(rot_x, 4, "X")
            @ mathutils.Matrix.Diagonal((sx, sy, sz, 1.0))
        )
        res = bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
        verts = set(res["verts"])
        u = 0.5 if is_glass else (swatch_idx + 0.5) / float(self.palette_count)
        for f in bm.faces:
            if all(v in verts for v in f.verts):
                for loop in f.loops:
                    loop[uv_layer].uv = (u, 0.5)

    def add_pitched_roof(self, w, d, z_base, ridge_h, swatch_idx=5, overhang=0.45):
        """Gable roof sloping along Y (front/back) so overhanging eaves face the street (-Y)."""
        bm = self.body_bm
        uv_layer = self.body_uv
        hw = w * 0.5 + overhang
        hd = d * 0.5 + overhang
        # Left & right sloped roof slabs
        slope_len = math.hypot(hd, ridge_h)
        slope_ang = math.atan2(ridge_h, hd)
        for sign in (-1, 1):
            mid_y = sign * hd * 0.5
            mid_z = z_base + ridge_h * 0.5 + 0.08
            self.add_box(0.0, mid_y, mid_z, hw * 2.0, slope_len + 0.15, 0.16, swatch_idx, rot_x=-sign * slope_ang)
        # Gable side triangles
        u = (swatch_idx + 0.5) / float(self.palette_count)
        for sx in (-w * 0.49, w * 0.49):
            v0 = bm.verts.new((sx, -d * 0.49, z_base))
            v1 = bm.verts.new((sx, d * 0.49, z_base))
            v2 = bm.verts.new((sx, 0.0, z_base + ridge_h))
            face = bm.faces.new((v0, v1, v2) if sx > 0 else (v1, v0, v2))
            for loop in face.loops:
                loop[uv_layer].uv = ((0 + 0.5) / float(self.palette_count), 0.5)

    def finalize(self, prefix, body_mat, glass_mat):
        objs = []
        for bm, mat, suffix in ((self.body_bm, body_mat, "Body"), (self.glass_bm, glass_mat, "Glass")):
            if len(bm.verts) == 0:
                bm.free()
                continue
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
            bmesh.ops.triangulate(bm, faces=bm.faces[:])
            mesh = bpy.data.meshes.new(f"{prefix}_{suffix}")
            bm.to_mesh(mesh)
            bm.free()
            mesh.materials.append(mat)
            obj = bpy.data.objects.new(f"{prefix}_{suffix}", mesh)
            bpy.context.scene.collection.objects.link(obj)
            objs.append(obj)
        return objs


def add_balcony_unit(b, cx, front_y, z_floor, width, rail_swatch=6, slab_swatch=1, with_ac=True):
    """Adds a realistic Thai shophouse protruding concrete balcony slab, railing posts, glass door & AC unit."""
    balc_d = 1.15
    # Concrete slab protruding toward road (-Y)
    b.add_box(cx, front_y - balc_d * 0.5, z_floor + 0.08, width, balc_d, 0.16, slab_swatch)
    # Recessed sliding glass door + frame
    b.add_box(cx, front_y + 0.06, z_floor + 1.18, width * 0.78, 0.14, 2.08, 6)
    b.add_box(cx, front_y + 0.02, z_floor + 1.18, width * 0.72, 0.10, 1.96, 0, is_glass=True)
    # Sunshade lintel above sliding door
    b.add_box(cx, front_y - 0.24, z_floor + 2.34, width * 0.86, 0.46, 0.12, slab_swatch)
    # Steel balcony top handrail + end posts + vertical balusters
    ry = front_y - balc_d + 0.08
    b.add_box(cx, ry, z_floor + 1.02, width, 0.06, 0.06, rail_swatch)
    b.add_box(cx, ry, z_floor + 0.24, width, 0.05, 0.05, rail_swatch)
    b.add_box(cx - width * 0.49, front_y - balc_d * 0.5, z_floor + 1.02, 0.06, balc_d, 0.06, rail_swatch)
    b.add_box(cx + width * 0.49, front_y - balc_d * 0.5, z_floor + 1.02, 0.06, balc_d, 0.06, rail_swatch)
    baluster_count = max(4, int(width / 0.65))
    for i in range(baluster_count + 1):
        bx = cx - width * 0.48 + (width * 0.96) * (i / baluster_count)
        b.add_box(bx, ry, z_floor + 0.56, 0.04, 0.04, 0.92, rail_swatch)
    if with_ac:
        # Mounted outdoor AC condenser box on side of balcony
        b.add_box(cx + width * 0.36, front_y - 0.32, z_floor + 0.52, 0.72, 0.32, 0.54, 8)
        b.add_box(cx + width * 0.36 - 0.10, front_y - 0.49, z_floor + 0.52, 0.34, 0.04, 0.34, 6)


def add_striped_awning(b, w, front_y, z_top, depth=1.85, drop=0.52, swatch_a=3, swatch_b=4):
    """Builds a 3D pitched Thai coastal canvas awning with alternating stripes and front steel support struts."""
    stripes = 8
    sw = w / stripes
    slope_len = math.hypot(depth, drop)
    slope_ang = math.atan2(drop, depth)
    for i in range(stripes):
        sx = -w * 0.5 + (i + 0.5) * sw
        swatch = swatch_a if i % 2 == 0 else swatch_b
        b.add_box(sx, front_y - depth * 0.5, z_top - drop * 0.5, sw + 0.01, slope_len, 0.06, swatch, rot_x=slope_ang)
        # Hanging front valance flap
        b.add_box(sx, front_y - depth, z_top - drop - 0.16, sw + 0.01, 0.05, 0.32, swatch)
    # Angled side steel support struts
    for sx in (-w * 0.44, 0.0, w * 0.44):
        b.add_box(sx, front_y - depth * 0.48, z_top - drop - 0.24, 0.06, depth * 0.92, 0.06, 6, rot_x=-0.22)


def build_thai_shophouse_2f():
    """8.8m W x 7.4m H x 9.6m D — 2-Story Bangsaen Coastal Shophouse (2 bays)."""
    reset_clean_scene()
    body_mat, glass_mat, pcount = make_kit_materials()
    b = KitMeshBuilder(pcount)

    w, d = 8.8, 9.6
    fy = -d * 0.5  # Front facade at Blender -Y (= glTF +Z)

    # 1. Ground plinth embedded to z = -0.15m
    b.add_box(0, 0, -0.02, w + 0.24, d + 0.24, 0.26, 2)
    # 2. Recessed ground-floor core + colonnade columns
    b.add_box(0, 0.55, 1.75, w - 0.2, d - 1.1, 3.35, 0)
    for cx in (-w * 0.46, 0.0, w * 0.46):
        b.add_box(cx, fy + 0.22, 1.75, 0.42, 0.44, 3.35, 1)
    # Left bay: Thai corrugated steel roller shutter; Right bay: sunlit cafe glass door
    b.add_box(-w * 0.23, fy + 0.95, 1.48, w * 0.40, 0.16, 2.75, 10)
    b.add_box(w * 0.23, fy + 0.95, 1.48, w * 0.40, 0.16, 2.75, 6)
    b.add_box(w * 0.23, fy + 0.90, 1.48, w * 0.35, 0.10, 2.55, 0, is_glass=True)
    # Shopfront signboard fascia & striped fabric awning
    b.add_box(0, fy - 0.08, 3.38, w - 0.1, 0.24, 0.62, 3)
    b.add_box(0, fy - 0.22, 3.38, w * 0.72, 0.05, 0.24, 4)
    add_striped_awning(b, w - 0.3, fy, 3.08, depth=1.75, drop=0.48, swatch_a=3, swatch_b=4)

    # 3. 2nd floor main volume + protruding twin balconies + side/rear windows
    b.add_box(0, 0.0, 5.15, w, d, 3.45, 0)
    b.add_box(0, fy, 3.50, w + 0.18, 0.36, 0.22, 1)  # Horizontal cornice band
    add_balcony_unit(b, -w * 0.24, fy, 3.52, w * 0.44, with_ac=False)
    add_balcony_unit(b, w * 0.24, fy, 3.52, w * 0.44, with_ac=True)
    # Rear & side windows so all 4 angles look finished
    for sy in (-1.8, 1.8):
        for sx in (-w * 0.5, w * 0.5):
            b.add_box(sx, sy, 5.15, 0.12, 1.55, 1.35, 0, is_glass=True)
    b.add_box(-2.0, d * 0.5, 5.15, 1.7, 0.12, 1.35, 0, is_glass=True)
    b.add_box(2.0, d * 0.5, 5.15, 1.7, 0.12, 1.35, 0, is_glass=True)

    # 4. Roof parapet & low pitched Thai tiled roof crown (total H ~ 7.45m)
    b.add_box(0, 0, 6.95, w + 0.26, d + 0.26, 0.28, 1)
    b.add_pitched_roof(w - 0.4, d - 0.6, 7.05, 0.75, swatch_idx=5, overhang=0.35)

    b.finalize("ThaiShophouse2F", body_mat, glass_mat)
    export_draco_env_glb("thai-shophouse-2f.glb", image_quality=90)


def build_thai_shophouse_3f():
    """9.4m W x 10.6m H x 10.0m D — 3-Story Bangsaen Commercial Shophouse / Guest House."""
    reset_clean_scene()
    body_mat, glass_mat, pcount = make_kit_materials()
    b = KitMeshBuilder(pcount)

    w, d = 9.4, 10.0
    fy = -d * 0.5

    # Ground plinth & colonnade storefront
    b.add_box(0, 0, -0.02, w + 0.26, d + 0.26, 0.26, 2)
    b.add_box(0, 0.60, 1.80, w - 0.2, d - 1.2, 3.45, 0)
    for cx in (-w * 0.46, 0.0, w * 0.46):
        b.add_box(cx, fy + 0.24, 1.80, 0.44, 0.48, 3.45, 1)
    # Full dual glass commercial ground floor + coral/cream striped awning
    for cx in (-w * 0.23, w * 0.23):
        b.add_box(cx, fy + 1.0, 1.50, w * 0.40, 0.16, 2.80, 6)
        b.add_box(cx, fy + 0.94, 1.50, w * 0.36, 0.10, 2.60, 0, is_glass=True)
    b.add_box(0, fy - 0.08, 3.45, w - 0.1, 0.24, 0.65, 9)
    b.add_box(0, fy - 0.22, 3.45, w * 0.74, 0.05, 0.24, 4)
    add_striped_awning(b, w - 0.3, fy, 3.12, depth=1.80, drop=0.48, swatch_a=9, swatch_b=4)

    # 2nd & 3rd floors + stacked balconies + vertical pilasters
    b.add_box(0, 0.0, 6.65, w, d, 6.35, 0)
    for cx in (-w * 0.49, 0.0, w * 0.49):
        b.add_box(cx, fy, 6.65, 0.28, 0.28, 6.40, 1)
    for fl_idx, zf in enumerate((3.55, 6.65)):
        add_balcony_unit(b, -w * 0.24, fy, zf, w * 0.43, with_ac=(fl_idx == 1))
        add_balcony_unit(b, w * 0.24, fy, zf, w * 0.43, with_ac=(fl_idx == 0))
        # Side & rear windows
        for sx in (-w * 0.5, w * 0.5):
            b.add_box(sx, -1.6, zf + 1.45, 0.12, 1.65, 1.35, 0, is_glass=True)
            b.add_box(sx, 1.9, zf + 1.45, 0.12, 1.65, 1.35, 0, is_glass=True)

    # Rooftop deck, perimeter parapet, stairwell penthouse & stainless water tank (total H ~ 10.7m)
    b.add_box(0, 0, 9.85, w + 0.24, d + 0.24, 0.24, 11)
    b.add_box(0, fy + 0.16, 10.22, w + 0.18, 0.26, 0.65, 1)
    b.add_box(0, -fy - 0.16, 10.22, w + 0.18, 0.26, 0.65, 1)
    b.add_box(-w * 0.49, 0, 10.22, 0.26, d, 0.65, 1)
    b.add_box(w * 0.49, 0, 10.22, 0.26, d, 0.65, 1)
    # Stairwell penthouse & water tank on roof
    b.add_box(-2.2, 2.0, 10.45, 3.2, 3.4, 1.25, 0)
    b.add_box(-2.2, 2.0, 11.12, 3.45, 3.65, 0.16, 11)
    b.add_box(2.5, 2.6, 10.55, 1.15, 1.15, 1.40, 8)

    b.finalize("ThaiShophouse3F", body_mat, glass_mat)
    export_draco_env_glb("thai-shophouse-3f.glb", image_quality=90)


def build_thai_beach_cafe():
    """10.2m W x 4.4m H x 8.6m D — 1-Story Modern Bangsaen Beachfront Cafe / Convenience Storefront."""
    reset_clean_scene()
    body_mat, glass_mat, pcount = make_kit_materials()
    b = KitMeshBuilder(pcount)

    w, d = 10.2, 8.6
    fy = -d * 0.5

    # Ground terrace deck + front entrance step (embedded to -0.15m)
    b.add_box(0, -0.35, 0.02, w + 0.8, d + 1.4, 0.34, 2)
    b.add_box(0, fy - 1.20, -0.03, w * 0.72, 0.55, 0.22, 1)

    # Main cafe building massing with recessed full-width glass vitrine
    b.add_box(0, 0.45, 2.00, w - 0.3, d - 0.9, 3.65, 0)
    # Corner timber cladding accents
    b.add_box(-w * 0.47, fy + 0.35, 2.00, 0.65, 0.85, 3.65, 7)
    b.add_box(w * 0.47, fy + 0.35, 2.00, 0.65, 0.85, 3.65, 7)

    # Wide panoramic cafe glass vitrine + dark steel mullions + glass entry door
    b.add_box(0, fy + 0.04, 1.75, w - 1.4, 0.14, 3.05, 6)
    b.add_box(0, fy - 0.02, 1.75, w - 1.6, 0.10, 2.88, 0, is_glass=True)
    for mx in (-3.0, -1.0, 1.0, 3.0):
        b.add_box(mx, fy - 0.04, 1.75, 0.10, 0.16, 3.05, 6)
    b.add_box(0, fy - 0.04, 2.65, w - 1.4, 0.16, 0.10, 6)
    # Side windows
    for sx in (-w * 0.485, w * 0.485):
        b.add_box(sx, 0.3, 1.95, 0.14, 3.8, 2.15, 0, is_glass=True)

    # Deep overhanging modern coastal roof canopy with warm timber soffit + steel front posts
    b.add_box(0, -0.55, 3.76, w + 1.2, d + 2.4, 0.16, 7)  # Timber underside
    b.add_box(0, -0.55, 4.02, w + 1.35, d + 2.55, 0.38, 6)  # Dark fascia rim
    b.add_box(0, fy - 1.72, 4.02, w * 0.68, 0.14, 0.28, 4)  # Front illuminated signboard bar
    for px in (-w * 0.46, 0.0, w * 0.46):
        b.add_box(px, fy - 1.45, 1.92, 0.16, 0.16, 3.68, 6)

    # Rooftop HVAC condenser unit
    b.add_box(2.4, 1.6, 4.52, 1.55, 1.05, 0.68, 8)

    b.finalize("ThaiBeachCafe", body_mat, glass_mat)
    export_draco_env_glb("thai-beach-cafe.glb", image_quality=90)


def build_thai_hotel_midrise():
    """16.4m W x 17.6m H x 13.2m D — 5-Story Bangsaen Seafront Boutique Hotel (Kantary-inspired)."""
    reset_clean_scene()
    body_mat, glass_mat, pcount = make_kit_materials()
    b = KitMeshBuilder(pcount)

    w, d = 16.4, 13.2
    fy = -d * 0.5

    # Ground podium plinth (embedded to -0.15m)
    b.add_box(0, 0, 0.02, w + 0.8, d + 0.8, 0.34, 2)

    # Ground lobby floor (double-height 4.1m) + recessed glass lobby + porte-cochere canopy
    b.add_box(0, 0.45, 2.20, w - 0.4, d - 0.9, 4.10, 1)
    b.add_box(0, fy + 0.05, 2.05, w - 2.6, 0.18, 3.55, 6)
    b.add_box(0, fy - 0.02, 2.05, w - 2.9, 0.12, 3.35, 0, is_glass=True)
    # Porte-cochere entrance canopy projecting toward road
    b.add_box(0, fy - 1.65, 3.92, 7.6, 3.4, 0.38, 6)
    b.add_box(0, fy - 1.65, 3.70, 7.2, 3.1, 0.10, 7)
    for px in (-3.4, 3.4):
        b.add_box(px, fy - 3.0, 1.96, 0.38, 0.38, 3.90, 1)

    # 4 upper guestroom floors (4.25 -> 16.65m = 3.1m per floor)
    b.add_box(0, 0.0, 10.45, w, d, 12.40, 0)
    # Vertical architectural divider fins along front facade (3 balcony bays per floor)
    for fx in (-w * 0.49, -w * 0.165, w * 0.165, w * 0.49):
        b.add_box(fx, fy - 0.52, 10.45, 0.36, 1.15, 12.50, 1)

    for fl in range(4):
        zf = 4.25 + fl * 3.10
        # Full-width horizontal concrete floor-band cornice
        b.add_box(0, fy - 0.45, zf + 0.10, w + 0.20, 1.05, 0.22, 1)
        for bay_cx in (-w * 0.325, 0.0, w * 0.325):
            # Recessed guestroom balcony door + glass railing
            b.add_box(bay_cx, fy + 0.04, zf + 1.38, 4.3, 0.14, 2.35, 6)
            b.add_box(bay_cx, fy - 0.02, zf + 1.38, 4.0, 0.10, 2.20, 0, is_glass=True)
            b.add_box(bay_cx, fy - 0.96, zf + 0.62, 4.6, 0.08, 0.88, 0, is_glass=True)
            b.add_box(bay_cx, fy - 0.96, zf + 1.08, 4.8, 0.08, 0.08, 6)
        # Side elevation windows
        for sx in (-w * 0.5, w * 0.5):
            for sy in (-3.2, 0.0, 3.2):
                b.add_box(sx, sy, zf + 1.48, 0.14, 2.1, 1.55, 0, is_glass=True)

    # Rooftop architectural crown, cornice & elevator/HVAC penthouse (total H ~ 17.8m)
    b.add_box(0, -0.30, 16.82, w + 0.65, d + 1.0, 0.48, 1)
    b.add_box(0, fy - 0.82, 16.82, 7.8, 0.18, 0.42, 3)  # Hotel rooftop name fascia
    b.add_box(0, 1.2, 17.65, 7.2, 5.4, 1.55, 11)
    b.add_box(0, 1.2, 18.48, 7.5, 5.7, 0.22, 6)

    b.finalize("ThaiHotelMidrise", body_mat, glass_mat)
    export_draco_env_glb("thai-hotel-midrise.glb", image_quality=90)


def main():
    print("=== Phase 3: Optimizing & Draco-Compressing Bangsaen Env GLBs ===")
    optimize_palm_tree()
    optimize_beach_umbrella()
    optimize_bangsaen_roundabout()
    optimize_street_lamp()

    print("\n=== Phase 4: Building Modular 3D Thai Coastal Building Kit ===")
    build_thai_shophouse_2f()
    build_thai_shophouse_3f()
    build_thai_beach_cafe()
    build_thai_hotel_midrise()
    print("\n=== All 8 Bangsaen Coast Draco GLBs built successfully! ===")


if __name__ == "__main__":
    main()
