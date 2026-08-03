import hashlib
import json
import math
from pathlib import Path

import bpy
from mathutils import Vector


PROJECT_ROOT = Path(__file__).resolve().parents[1]
OUTPUT_GLB = PROJECT_ROOT / "levels" / "gameplay_assets.glb"
REPORT_JSON = PROJECT_ROOT / "audit" / "gameplay_assets_report.json"
PREVIEW_DIR = PROJECT_ROOT / "level_previews"

STYLE_NAME = "Abyssal Signal — Gameplay Assets"
REQUIRED_ROOTS = [
    "GAMEPLAY_ASSETS_ROOT",
    "ASSET__PART__pressure_hull",
    "ASSET__PART__propulsion_core",
    "ASSET__PART__navigation_array",
    "ASSET__PART__life_support",
    "ASSET__PART__power_cell",
    "ASSET__OXYGEN_CYLINDER",
    "ASSET__CORPSE_DIVER",
    "ASSET__SHIP",
]
REQUIRED_STAGES = [f"SHIP_STAGE__{index}" for index in range(1, 6)]


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0


def srgb_to_linear(value):
    value = value / 255.0
    if value <= 0.04045:
        return value / 12.92
    return ((value + 0.055) / 1.055) ** 2.4


def hex_color(value, alpha=1.0):
    value = value.lstrip("#")
    return (
        srgb_to_linear(int(value[0:2], 16)),
        srgb_to_linear(int(value[2:4], 16)),
        srgb_to_linear(int(value[4:6], 16)),
        alpha,
    )


def principled_input(node, *names):
    for name in names:
        socket = node.inputs.get(name)
        if socket is not None:
            return socket
    return None


def make_material(name, color, metallic, roughness, emission=None, emission_strength=0.0):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    material.diffuse_color = hex_color(color)
    shader = material.node_tree.nodes.get("Principled BSDF")
    principled_input(shader, "Base Color").default_value = hex_color(color)
    principled_input(shader, "Metallic").default_value = metallic
    principled_input(shader, "Roughness").default_value = roughness
    if emission is not None:
        emission_socket = principled_input(shader, "Emission Color", "Emission")
        if emission_socket is not None:
            emission_socket.default_value = hex_color(emission)
        strength_socket = principled_input(shader, "Emission Strength")
        if strength_socket is not None:
            strength_socket.default_value = emission_strength
    material["style"] = STYLE_NAME
    return material


def build_materials():
    return {
        "hull": make_material("AS_GP_Hull", "#0D2933", 0.72, 0.38),
        "panel": make_material("AS_GP_Panel_Teal", "#176071", 0.56, 0.42),
        "panel_dark": make_material("AS_GP_Panel_Deep", "#102E38", 0.62, 0.48),
        "metal": make_material("AS_GP_Exposed_Metal", "#74888C", 0.90, 0.28),
        "metal_dark": make_material("AS_GP_Gunmetal", "#2D4147", 0.86, 0.36),
        "rubber": make_material("AS_GP_Rubber_Recess", "#071317", 0.03, 0.76),
        "glass": make_material("AS_GP_Optical_Glass", "#123B4C", 0.12, 0.20),
        "fabric": make_material("AS_GP_Diver_Fabric", "#183B43", 0.08, 0.66),
        "fabric_dark": make_material("AS_GP_Diver_Shadow", "#0A2027", 0.06, 0.75),
        "worn": make_material("AS_GP_Worn_Brass", "#77512F", 0.58, 0.50),
        "white": make_material("AS_GP_Stencil_White", "#B8D1D1", 0.22, 0.44),
        "cyan": make_material(
            "AS_GP_Signal_Cyan", "#25BBD0", 0.10, 0.24, emission="#35D9EE", emission_strength=3.2
        ),
        "amber": make_material(
            "AS_GP_Signal_Amber", "#D67526", 0.08, 0.28, emission="#FF8D31", emission_strength=2.6
        ),
        "red": make_material(
            "AS_GP_Signal_Red", "#8C2925", 0.05, 0.34, emission="#E24137", emission_strength=1.5
        ),
    }


def new_empty(name, parent=None, location=(0.0, 0.0, 0.0), **extras):
    obj = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(obj)
    obj.empty_display_type = "PLAIN_AXES"
    obj.empty_display_size = 0.4
    obj.location = location
    if parent is not None:
        obj.parent = parent
    for key, value in extras.items():
        obj[key] = value
    return obj


def apply_bevel(obj, width, segments=2):
    if width <= 0.0:
        return
    modifier = obj.modifiers.new("AS_Applied_Bevel", "BEVEL")
    modifier.width = width
    modifier.segments = segments
    modifier.limit_method = "ANGLE"
    modifier.angle_limit = math.radians(25.0)
    if hasattr(modifier, "harden_normals"):
        modifier.harden_normals = True
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.modifier_apply(modifier=modifier.name)
    obj.select_set(False)


def finish_mesh(obj, material, parent, semantic, smooth=False, bevel=0.0, **extras):
    if material is not None:
        obj.data.materials.append(material)
    if bevel > 0.0:
        apply_bevel(obj, bevel)
    for polygon in obj.data.polygons:
        polygon.use_smooth = smooth
    obj.parent = parent
    obj["semantic"] = semantic
    for key, value in extras.items():
        obj[key] = value
    return obj


def add_box(name, location, dimensions, material, parent, rotation=(0.0, 0.0, 0.0),
            bevel=0.08, semantic="layered_panel"):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=location, rotation=rotation)
    obj = bpy.context.object
    obj.name = name
    obj.dimensions = dimensions
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return finish_mesh(obj, material, parent, semantic, smooth=False, bevel=bevel)


def add_cylinder(name, location, radius, depth, material, parent, vertices=24,
                 rotation=(0.0, 0.0, 0.0), bevel=0.045, semantic="machined_body"):
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=vertices,
        radius=radius,
        depth=depth,
        location=location,
        rotation=rotation,
    )
    obj = bpy.context.object
    obj.name = name
    return finish_mesh(obj, material, parent, semantic, smooth=True, bevel=bevel)


def add_cone(name, location, radius1, radius2, depth, material, parent, vertices=24,
             rotation=(0.0, 0.0, 0.0), bevel=0.035, semantic="machined_body"):
    bpy.ops.mesh.primitive_cone_add(
        vertices=vertices,
        radius1=radius1,
        radius2=radius2,
        depth=depth,
        location=location,
        rotation=rotation,
    )
    obj = bpy.context.object
    obj.name = name
    return finish_mesh(obj, material, parent, semantic, smooth=True, bevel=bevel)


def add_sphere(name, location, scale, material, parent, segments=28, rings=14,
               rotation=(0.0, 0.0, 0.0), semantic="formed_shell"):
    bpy.ops.mesh.primitive_uv_sphere_add(
        segments=segments,
        ring_count=rings,
        location=location,
        rotation=rotation,
    )
    obj = bpy.context.object
    obj.name = name
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return finish_mesh(obj, material, parent, semantic, smooth=True)


def add_torus(name, location, major_radius, minor_radius, material, parent,
              rotation=(0.0, 0.0, 0.0), major_segments=32, minor_segments=8,
              semantic="reinforcement_ring"):
    bpy.ops.mesh.primitive_torus_add(
        major_radius=major_radius,
        minor_radius=minor_radius,
        major_segments=major_segments,
        minor_segments=minor_segments,
        location=location,
        rotation=rotation,
    )
    obj = bpy.context.object
    obj.name = name
    return finish_mesh(obj, material, parent, semantic, smooth=True)


def add_bolt(name, location, normal, radius, depth, material, parent):
    normal = Vector(normal).normalized()
    rotation = normal.to_track_quat("Z", "Y").to_euler()
    return add_cylinder(
        name,
        location,
        radius,
        depth,
        material,
        parent,
        vertices=12,
        rotation=rotation,
        bevel=min(radius * 0.18, 0.015),
        semantic="fastener",
    )


def add_beam(name, start, end, radius, material, parent, vertices=16, semantic="pipe"):
    start = Vector(start)
    end = Vector(end)
    vector = end - start
    midpoint = (start + end) * 0.5
    rotation = vector.to_track_quat("Z", "Y").to_euler()
    return add_cylinder(
        name,
        midpoint,
        radius,
        vector.length,
        material,
        parent,
        vertices=vertices,
        rotation=rotation,
        bevel=min(radius * 0.20, 0.025),
        semantic=semantic,
    )


def add_cable(name, points, radius, material, parent, semantic="cable"):
    curve = bpy.data.curves.new(name + "_Curve", "CURVE")
    curve.dimensions = "3D"
    curve.resolution_u = 3
    curve.bevel_depth = radius
    curve.bevel_resolution = 2
    spline = curve.splines.new("BEZIER")
    spline.bezier_points.add(len(points) - 1)
    for point, coordinate in zip(spline.bezier_points, points):
        point.co = coordinate
        point.handle_left_type = "AUTO"
        point.handle_right_type = "AUTO"
    obj = bpy.data.objects.new(name, curve)
    bpy.context.scene.collection.objects.link(obj)
    obj.parent = parent
    obj.data.materials.append(material)
    obj["semantic"] = semantic
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.convert(target="MESH")
    obj = bpy.context.object
    obj.name = name
    obj.select_set(False)
    for polygon in obj.data.polygons:
        polygon.use_smooth = True
    return obj


def add_panel(name, center, size, material, trim_material, parent, normal_axis="Y"):
    width, height = size
    if normal_axis == "Y":
        add_box(name + "__PLATE", center, (width, 0.11, height), material, parent, bevel=0.055)
        x, y, z = center
        for suffix, loc, dims in (
            ("TOP", (x, y - 0.065, z + height * 0.43), (width * 0.90, 0.06, 0.055)),
            ("BOTTOM", (x, y - 0.065, z - height * 0.43), (width * 0.90, 0.06, 0.055)),
            ("LEFT", (x - width * 0.43, y - 0.065, z), (0.055, 0.06, height * 0.78)),
            ("RIGHT", (x + width * 0.43, y - 0.065, z), (0.055, 0.06, height * 0.78)),
        ):
            add_box(name + "__FRAME_" + suffix, loc, dims, trim_material, parent, bevel=0.018)
        for index, (sx, sz) in enumerate(((-1, -1), (-1, 1), (1, -1), (1, 1)), 1):
            add_bolt(
                name + f"__BOLT_{index:02d}",
                (x + sx * width * 0.39, y - 0.135, z + sz * height * 0.37),
                (0.0, -1.0, 0.0),
                0.045,
                0.06,
                trim_material,
                parent,
            )


def add_grille(name, center, width, height, material, recess_material, parent, bars=6):
    x, y, z = center
    add_box(name + "__RECESS", center, (width, 0.10, height), recess_material, parent, bevel=0.045)
    add_box(name + "__FRAME_T", (x, y - 0.065, z + height * 0.47), (width, 0.07, 0.07),
            material, parent, bevel=0.02)
    add_box(name + "__FRAME_B", (x, y - 0.065, z - height * 0.47), (width, 0.07, 0.07),
            material, parent, bevel=0.02)
    for index in range(bars):
        bx = x - width * 0.42 + index * width * 0.84 / max(1, bars - 1)
        add_box(
            name + f"__BAR_{index + 1:02d}",
            (bx, y - 0.075, z),
            (0.045, 0.055, height * 0.82),
            material,
            parent,
            bevel=0.012,
            semantic="vent_grille",
        )


def add_dish(name, location, radius, depth, material, parent, rotation=(0.0, 0.0, 0.0)):
    rings = 6
    segments = 32
    vertices = [(0.0, 0.0, 0.0)]
    for ring in range(1, rings + 1):
        r = radius * ring / rings
        z = depth * (r / radius) ** 2
        for index in range(segments):
            angle = math.tau * index / segments
            vertices.append((math.cos(angle) * r, math.sin(angle) * r, z))
    faces = []
    for index in range(segments):
        faces.append((0, 1 + index, 1 + (index + 1) % segments))
    for ring in range(1, rings):
        current = 1 + (ring - 1) * segments
        following = 1 + ring * segments
        for index in range(segments):
            nxt = (index + 1) % segments
            faces.append((current + index, following + index, following + nxt, current + nxt))
    mesh = bpy.data.meshes.new(name + "_Mesh")
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = location
    obj.rotation_euler = rotation
    return finish_mesh(obj, material, parent, "navigation_dish", smooth=True)


def add_capsule_between(name, start, end, radius, material, parent):
    add_beam(name + "__SHAFT", start, end, radius, material, parent, vertices=20, semantic="suit_limb")
    add_sphere(name + "__JOINT_A", start, (radius, radius, radius), material, parent, 20, 10,
               semantic="suit_joint")
    add_sphere(name + "__JOINT_B", end, (radius, radius, radius), material, parent, 20, 10,
               semantic="suit_joint")


def build_pressure_hull(root, materials, prefix="PRESSURE"):
    add_cylinder(prefix + "__CORE", (0.0, 0.0, 1.25), 1.0, 2.8, materials["hull"], root,
                 vertices=32, rotation=(0.0, math.pi * 0.5, 0.0), bevel=0.065)
    add_sphere(prefix + "__DOME_L", (-1.42, 0.0, 1.25), (0.58, 0.98, 0.98),
               materials["hull"], root)
    add_sphere(prefix + "__DOME_R", (1.42, 0.0, 1.25), (0.58, 0.98, 0.98),
               materials["hull"], root)
    for index, x in enumerate((-1.12, -0.38, 0.38, 1.12), 1):
        add_torus(prefix + f"__RING_{index:02d}", (x, 0.0, 1.25), 1.02, 0.085,
                  materials["metal_dark"], root, rotation=(0.0, math.pi * 0.5, 0.0))
    add_panel(prefix + "__SERVICE_PANEL", (0.0, -0.96, 1.30), (1.45, 0.70),
              materials["panel"], materials["metal"], root)
    add_grille(prefix + "__REAR_GRILLE", (0.0, 0.965, 1.14), 1.20, 0.58,
               materials["metal_dark"], materials["rubber"], root)
    add_box(prefix + "__TOP_SPINE", (0.0, 0.0, 2.20), (1.85, 0.28, 0.22),
            materials["panel_dark"], root, bevel=0.07)
    for x in (-0.72, 0.72):
        add_beam(prefix + f"__HANDLE_POST_{x:+.0f}A", (x, -0.18, 2.18), (x, -0.18, 2.53),
                 0.055, materials["metal"], root)
        add_beam(prefix + f"__HANDLE_POST_{x:+.0f}B", (x, 0.18, 2.18), (x, 0.18, 2.53),
                 0.055, materials["metal"], root)
    add_beam(prefix + "__HANDLE_BAR_F", (-0.72, -0.18, 2.53), (0.72, -0.18, 2.53),
             0.065, materials["metal"], root)
    add_beam(prefix + "__HANDLE_BAR_B", (-0.72, 0.18, 2.53), (0.72, 0.18, 2.53),
             0.065, materials["metal"], root)
    add_bolt(prefix + "__GAUGE_CASE", (0.72, -1.04, 1.68), (0.0, -1.0, 0.0),
             0.23, 0.13, materials["metal"], root)
    add_bolt(prefix + "__GAUGE_FACE", (0.72, -1.115, 1.68), (0.0, -1.0, 0.0),
             0.17, 0.025, materials["glass"], root)
    add_box(prefix + "__GAUGE_TICK", (0.72, -1.135, 1.68), (0.025, 0.025, 0.13),
            materials["cyan"], root, rotation=(0.25, 0.0, 0.25), bevel=0.005,
            semantic="emissive_marking")
    for side in (-1, 1):
        for index, angle in enumerate((0.0, math.pi * 0.5, math.pi, math.pi * 1.5), 1):
            add_bolt(
                prefix + f"__END_{side:+d}_BOLT_{index:02d}",
                (side * 1.88, math.cos(angle) * 0.72, 1.25 + math.sin(angle) * 0.72),
                (side, 0.0, 0.0),
                0.075,
                0.10,
                materials["metal"],
                root,
            )
    add_cable(
        prefix + "__PRESSURE_LINE",
        [(-0.95, -0.88, 1.85), (-0.30, -1.12, 2.02), (0.42, -1.10, 1.88), (0.62, -1.04, 1.72)],
        0.045,
        materials["rubber"],
        root,
    )
    add_box(prefix + "__ID_STRIPE", (-0.50, -1.035, 1.03), (0.62, 0.035, 0.09),
            materials["amber"], root, bevel=0.012, semantic="emissive_marking")


def build_propulsion_core(root, materials, prefix="PROPULSION"):
    add_cylinder(prefix + "__CASING", (0.0, 0.0, 1.05), 0.73, 2.55, materials["metal_dark"],
                 root, vertices=32, rotation=(0.0, math.pi * 0.5, 0.0), bevel=0.055)
    for index, x in enumerate((-0.95, -0.42, 0.12, 0.67), 1):
        add_torus(prefix + f"__COIL_{index:02d}", (x, 0.0, 1.05), 0.77, 0.075,
                  materials["panel"], root, rotation=(0.0, math.pi * 0.5, 0.0))
    add_cone(prefix + "__NOZZLE", (1.55, 0.0, 1.05), 0.88, 0.48, 0.72,
             materials["metal"], root, vertices=32, rotation=(0.0, math.pi * 0.5, 0.0),
             bevel=0.045)
    add_bolt(prefix + "__NOZZLE_DARK", (1.93, 0.0, 1.05), (1.0, 0.0, 0.0),
             0.46, 0.10, materials["rubber"], root)
    add_bolt(prefix + "__INTAKE", (-1.34, 0.0, 1.05), (-1.0, 0.0, 0.0),
             0.66, 0.12, materials["rubber"], root)
    add_bolt(prefix + "__INTAKE_CORE", (-1.42, 0.0, 1.05), (-1.0, 0.0, 0.0),
             0.18, 0.07, materials["cyan"], root)
    for index, angle in enumerate([math.tau * i / 6 for i in range(6)], 1):
        y = math.cos(angle) * 0.40
        z = 1.05 + math.sin(angle) * 0.40
        add_beam(prefix + f"__TURBINE_VANE_{index:02d}", (-1.48, 0.0, 1.05),
                 (-1.52, y, z), 0.035, materials["metal"], root, vertices=10,
                 semantic="turbine_vane")
    add_box(prefix + "__FIN_TOP", (-0.05, 0.0, 1.86), (1.10, 0.22, 0.34),
            materials["panel_dark"], root, bevel=0.055)
    add_box(prefix + "__FIN_BOTTOM", (-0.05, 0.0, 0.24), (1.10, 0.22, 0.34),
            materials["panel_dark"], root, bevel=0.055)
    add_box(prefix + "__FIN_FRONT", (-0.05, -0.81, 1.05), (1.05, 0.28, 0.33),
            materials["panel"], root, bevel=0.05)
    add_panel(prefix + "__CONTROL", (0.36, -0.805, 1.23), (0.62, 0.44),
              materials["panel"], materials["metal"], root)
    add_cable(
        prefix + "__POWER_CABLE_A",
        [(-0.85, 0.62, 1.35), (-0.25, 0.93, 1.62), (0.55, 0.88, 1.50), (1.10, 0.55, 1.30)],
        0.052,
        materials["rubber"],
        root,
    )
    add_cable(
        prefix + "__POWER_CABLE_B",
        [(-0.80, 0.58, 0.78), (-0.12, 0.92, 0.55), (0.62, 0.84, 0.62), (1.05, 0.50, 0.82)],
        0.042,
        materials["amber"],
        root,
        semantic="signal_cable",
    )
    for index, x in enumerate((-0.65, 0.0, 0.65), 1):
        add_bolt(prefix + f"__CASE_BOLT_{index:02d}", (x, -0.83, 0.73), (0.0, -1.0, 0.0),
                 0.055, 0.07, materials["metal"], root)


def build_navigation_array(root, materials, prefix="NAV"):
    add_box(prefix + "__BASE", (0.0, 0.0, 0.22), (2.45, 1.75, 0.42),
            materials["hull"], root, bevel=0.14)
    add_panel(prefix + "__BASE_PANEL", (0.0, -0.895, 0.34), (1.35, 0.40),
              materials["panel"], materials["metal"], root)
    add_cylinder(prefix + "__TURNTABLE", (0.0, 0.0, 0.58), 0.72, 0.30,
                 materials["metal_dark"], root, vertices=28, bevel=0.06)
    add_torus(prefix + "__TURNTABLE_RING", (0.0, 0.0, 0.72), 0.73, 0.07,
              materials["cyan"], root)
    add_cylinder(prefix + "__MAST", (0.0, 0.0, 1.24), 0.20, 1.10,
                 materials["metal"], root, vertices=20)
    add_dish(prefix + "__DISH", (0.0, 0.0, 1.68), 1.25, 0.38,
             materials["panel"], root, rotation=(math.radians(-24), 0.0, math.radians(12)))
    add_torus(prefix + "__DISH_RIM", (0.0, 0.16, 2.03), 1.22, 0.055,
              materials["metal"], root,
              rotation=(math.radians(-24), 0.0, math.radians(12)))
    add_beam(prefix + "__DISH_SUPPORT_L", (-0.58, 0.0, 0.70), (-0.70, 0.08, 1.78),
             0.055, materials["metal_dark"], root)
    add_beam(prefix + "__DISH_SUPPORT_R", (0.58, 0.0, 0.70), (0.70, 0.08, 1.78),
             0.055, materials["metal_dark"], root)
    add_beam(prefix + "__FEED_ARM", (0.0, 0.10, 1.72), (0.0, -0.08, 2.52),
             0.045, materials["metal"], root)
    add_sphere(prefix + "__FEED", (0.0, -0.08, 2.52), (0.16, 0.16, 0.16),
               materials["cyan"], root, 20, 10, semantic="sensor_emitter")
    for index, x in enumerate((-0.86, 0.86), 1):
        add_box(prefix + f"__SENSOR_POD_{index:02d}", (x, -0.45, 0.74), (0.42, 0.62, 0.34),
                materials["panel_dark"], root, bevel=0.11, semantic="sensor_pod")
        add_bolt(prefix + f"__SENSOR_LENS_{index:02d}", (x, -0.78, 0.74), (0.0, -1.0, 0.0),
                 0.12, 0.07, materials["glass"], root)
    add_cable(
        prefix + "__DATA_CABLE",
        [(-0.92, 0.20, 0.55), (-0.55, 0.65, 0.83), (-0.22, 0.52, 1.22), (0.0, 0.30, 1.48)],
        0.045,
        materials["rubber"],
        root,
    )
    for index, x in enumerate((-0.75, -0.25, 0.25, 0.75), 1):
        add_bolt(prefix + f"__BASE_BOLT_{index:02d}", (x, -0.91, 0.20), (0.0, -1.0, 0.0),
                 0.05, 0.07, materials["metal"], root)


def build_life_support(root, materials, prefix="LIFE"):
    add_box(prefix + "__SKID", (0.0, 0.0, 0.18), (2.55, 1.55, 0.34),
            materials["hull"], root, bevel=0.12)
    for index, x in enumerate((-0.62, 0.62), 1):
        add_cylinder(prefix + f"__TANK_{index:02d}", (x, 0.12, 1.22), 0.42, 1.78,
                     materials["panel"], root, vertices=28, bevel=0.055)
        add_sphere(prefix + f"__TANK_TOP_{index:02d}", (x, 0.12, 2.12),
                   (0.42, 0.42, 0.30), materials["panel"], root, 24, 12)
        add_sphere(prefix + f"__TANK_BOTTOM_{index:02d}", (x, 0.12, 0.34),
                   (0.42, 0.42, 0.26), materials["panel"], root, 24, 12)
        for band, z in enumerate((0.67, 1.26, 1.82), 1):
            add_torus(prefix + f"__TANK_{index:02d}_BAND_{band:02d}",
                      (x, 0.12, z), 0.425, 0.048, materials["metal_dark"], root,
                      major_segments=24)
        add_bolt(prefix + f"__TANK_VALVE_{index:02d}", (x, 0.12, 2.38), (0.0, 0.0, 1.0),
                 0.11, 0.20, materials["metal"], root)
    add_beam(prefix + "__MANIFOLD", (-0.62, 0.12, 2.38), (0.62, 0.12, 2.38),
             0.085, materials["metal"], root)
    add_box(prefix + "__FILTER_HOUSING", (0.0, -0.62, 1.22), (1.10, 0.54, 1.25),
            materials["panel_dark"], root, bevel=0.11)
    add_grille(prefix + "__FILTER_GRILLE", (0.0, -0.905, 1.26), 0.78, 0.72,
               materials["metal"], materials["rubber"], root, bars=7)
    add_bolt(prefix + "__GAUGE_CASE", (0.0, -0.94, 1.83), (0.0, -1.0, 0.0),
             0.18, 0.10, materials["metal"], root)
    add_bolt(prefix + "__GAUGE_FACE", (0.0, -1.005, 1.83), (0.0, -1.0, 0.0),
             0.13, 0.025, materials["glass"], root)
    add_box(prefix + "__STATUS", (0.0, -0.955, 0.74), (0.52, 0.035, 0.08),
            materials["cyan"], root, bevel=0.012, semantic="emissive_marking")
    add_cable(prefix + "__HOSE_L", [(-0.62, 0.32, 2.33), (-0.95, 0.62, 2.05),
                                    (-1.08, 0.54, 1.32), (-0.86, 0.28, 0.72)],
              0.055, materials["rubber"], root)
    add_cable(prefix + "__HOSE_R", [(0.62, 0.32, 2.33), (0.98, 0.60, 2.02),
                                    (1.10, 0.48, 1.30), (0.88, 0.28, 0.72)],
              0.055, materials["rubber"], root)
    for x in (-1.05, 1.05):
        add_beam(prefix + f"__CAGE_{x:+.0f}_A", (x, -0.58, 0.32), (x, -0.58, 2.15),
                 0.05, materials["metal_dark"], root)
        add_beam(prefix + f"__CAGE_{x:+.0f}_B", (x, 0.60, 0.32), (x, 0.60, 2.15),
                 0.05, materials["metal_dark"], root)


def build_power_cell(root, materials, prefix="POWER"):
    add_cylinder(prefix + "__BASE", (0.0, 0.0, 0.22), 1.08, 0.38,
                 materials["hull"], root, vertices=8, bevel=0.09)
    add_cylinder(prefix + "__TOP", (0.0, 0.0, 2.30), 1.08, 0.38,
                 materials["hull"], root, vertices=8, bevel=0.09)
    add_cylinder(prefix + "__CORE", (0.0, 0.0, 1.25), 0.52, 1.70,
                 materials["cyan"], root, vertices=28, bevel=0.06, semantic="power_core")
    for index, z in enumerate((0.55, 1.02, 1.49, 1.96), 1):
        add_torus(prefix + f"__CORE_RING_{index:02d}", (0.0, 0.0, z), 0.56, 0.055,
                  materials["metal"], root, major_segments=24)
    for index, angle in enumerate([math.tau * i / 6 for i in range(6)], 1):
        x = math.cos(angle) * 0.84
        y = math.sin(angle) * 0.84
        add_beam(prefix + f"__CAGE_RAIL_{index:02d}", (x, y, 0.40), (x, y, 2.12),
                 0.065, materials["metal_dark"], root)
        add_box(
            prefix + f"__COOLING_FIN_{index:02d}",
            (math.cos(angle) * 1.00, math.sin(angle) * 1.00, 1.28),
            (0.16, 0.62, 0.72),
            materials["panel"],
            root,
            rotation=(0.0, 0.0, angle),
            bevel=0.05,
            semantic="cooling_fin",
        )
    add_panel(prefix + "__CONTROL_PANEL", (0.0, -1.105, 1.25), (0.92, 0.66),
              materials["panel_dark"], materials["metal"], root)
    add_box(prefix + "__CHARGE_BAR", (0.0, -1.18, 1.25), (0.52, 0.035, 0.10),
            materials["amber"], root, bevel=0.012, semantic="emissive_marking")
    add_cable(prefix + "__BUS_A", [(-0.48, 0.20, 2.13), (-0.78, 0.52, 1.78),
                                   (-0.80, 0.50, 0.72), (-0.50, 0.20, 0.42)],
              0.052, materials["rubber"], root)
    add_cable(prefix + "__BUS_B", [(0.48, 0.20, 2.13), (0.78, 0.52, 1.78),
                                   (0.80, 0.50, 0.72), (0.50, 0.20, 0.42)],
              0.052, materials["amber"], root, semantic="power_bus")
    for index, angle in enumerate([math.tau * i / 8 for i in range(8)], 1):
        add_bolt(prefix + f"__BASE_BOLT_{index:02d}",
                 (math.cos(angle) * 0.83, math.sin(angle) * 0.83, 0.42),
                 (0.0, 0.0, 1.0), 0.05, 0.07, materials["metal"], root)


def build_oxygen_cylinder(root, materials):
    prefix = "OXYGEN"
    add_cylinder(prefix + "__BODY", (0.0, 0.0, 0.82), 0.29, 1.10,
                 materials["panel"], root, vertices=28, bevel=0.045)
    add_sphere(prefix + "__TOP_DOME", (0.0, 0.0, 1.38), (0.29, 0.29, 0.22),
               materials["panel"], root, 24, 12)
    add_sphere(prefix + "__BOTTOM_DOME", (0.0, 0.0, 0.27), (0.29, 0.29, 0.20),
               materials["panel_dark"], root, 24, 12)
    for index, z in enumerate((0.48, 1.08), 1):
        add_torus(prefix + f"__BAND_{index:02d}", (0.0, 0.0, z), 0.295, 0.042,
                  materials["metal_dark"], root, major_segments=24)
    add_cylinder(prefix + "__NECK", (0.0, 0.0, 1.57), 0.11, 0.24,
                 materials["metal"], root, vertices=16)
    add_torus(prefix + "__HANDWHEEL", (0.0, -0.02, 1.70), 0.20, 0.035,
              materials["metal"], root, rotation=(math.pi * 0.5, 0.0, 0.0),
              major_segments=24, minor_segments=6, semantic="valve")
    add_beam(prefix + "__HANDWHEEL_SPOKE_A", (-0.17, -0.02, 1.70), (0.17, -0.02, 1.70),
             0.022, materials["metal"], root, vertices=10, semantic="valve")
    add_beam(prefix + "__HANDWHEEL_SPOKE_B", (0.0, -0.02, 1.53), (0.0, -0.02, 1.87),
             0.022, materials["metal"], root, vertices=10, semantic="valve")
    add_bolt(prefix + "__GAUGE", (0.22, -0.02, 1.58), (1.0, 0.0, 0.0),
             0.10, 0.08, materials["glass"], root)
    add_box(prefix + "__LABEL_PLATE", (0.0, -0.295, 0.84), (0.34, 0.035, 0.34),
            materials["white"], root, bevel=0.025, semantic="id_panel")
    add_box(prefix + "__LABEL_STRIPE", (0.0, -0.318, 0.84), (0.25, 0.018, 0.07),
            materials["cyan"], root, bevel=0.008, semantic="emissive_marking")
    for x in (-0.22, 0.22):
        add_beam(prefix + f"__HANDLE_POST_{x:+.0f}", (x, 0.12, 1.38), (x, 0.12, 1.82),
                 0.035, materials["metal_dark"], root)
    add_beam(prefix + "__HANDLE_BAR", (-0.22, 0.12, 1.82), (0.22, 0.12, 1.82),
             0.04, materials["metal_dark"], root)
    add_bolt(prefix + "__PORT", (-0.25, -0.05, 1.55), (-1.0, 0.0, 0.0),
             0.07, 0.12, materials["amber"], root)


def build_corpse_diver(root, materials):
    prefix = "CORPSE"
    add_box(prefix + "__TORSO", (0.0, 0.05, 0.48), (0.96, 1.25, 0.50),
            materials["fabric"], root, rotation=(0.0, 0.06, -0.05), bevel=0.20,
            semantic="armored_suit")
    add_box(prefix + "__CHEST_PANEL", (0.0, 0.12, 0.75), (0.62, 0.72, 0.14),
            materials["panel_dark"], root, rotation=(0.0, 0.06, -0.05), bevel=0.09,
            semantic="suit_panel")
    for x in (-0.31, 0.31):
        add_box(prefix + f"__CHEST_STRAP_{x:+.0f}", (x, 0.10, 0.79), (0.08, 0.82, 0.06),
                materials["metal_dark"], root, rotation=(0.0, 0.06, -0.05), bevel=0.025,
                semantic="suit_strap")
    add_box(prefix + "__BACKPACK", (0.0, -0.06, 0.93), (0.78, 0.92, 0.38),
            materials["panel_dark"], root, rotation=(0.0, 0.04, -0.05), bevel=0.13,
            semantic="life_support_pack")
    add_cylinder(prefix + "__BACK_TANK", (0.0, -0.16, 1.12), 0.20, 0.80,
                 materials["panel"], root, vertices=20, rotation=(math.pi * 0.5, 0.0, -0.05),
                 semantic="life_support_tank")
    add_sphere(prefix + "__HELMET", (0.03, 0.92, 0.66), (0.50, 0.48, 0.42),
               materials["metal_dark"], root, 28, 14, rotation=(0.0, 0.05, -0.10),
               semantic="diver_helmet")
    add_sphere(prefix + "__VISOR", (0.00, 1.29, 0.68), (0.34, 0.11, 0.24),
               materials["glass"], root, 24, 12, rotation=(0.0, 0.05, -0.10),
               semantic="helmet_visor")
    add_torus(prefix + "__HELMET_RING", (0.03, 0.76, 0.57), 0.38, 0.055,
              materials["metal"], root, rotation=(math.pi * 0.5, 0.0, -0.10),
              major_segments=28)
    add_box(prefix + "__HELMET_LAMP", (-0.34, 1.12, 0.91), (0.16, 0.22, 0.14),
            materials["metal_dark"], root, bevel=0.05, semantic="helmet_light")
    add_bolt(prefix + "__HELMET_LENS", (-0.34, 1.24, 0.91), (0.0, 1.0, 0.0),
             0.055, 0.05, materials["red"], root)
    shoulder_l = (-0.52, 0.30, 0.48)
    elbow_l = (-1.06, 0.76, 0.31)
    hand_l = (-1.52, 1.07, 0.22)
    shoulder_r = (0.52, 0.24, 0.48)
    elbow_r = (0.94, -0.18, 0.28)
    hand_r = (0.62, -0.79, 0.18)
    hip_l = (-0.30, -0.58, 0.40)
    knee_l = (-0.53, -1.42, 0.29)
    foot_l = (-0.72, -2.17, 0.18)
    hip_r = (0.30, -0.58, 0.40)
    knee_r = (0.58, -1.42, 0.24)
    foot_r = (0.92, -2.02, 0.15)
    add_capsule_between(prefix + "__ARM_L_UPPER", shoulder_l, elbow_l, 0.18, materials["fabric"], root)
    add_capsule_between(prefix + "__ARM_L_LOWER", elbow_l, hand_l, 0.15, materials["fabric_dark"], root)
    add_capsule_between(prefix + "__ARM_R_UPPER", shoulder_r, elbow_r, 0.18, materials["fabric"], root)
    add_capsule_between(prefix + "__ARM_R_LOWER", elbow_r, hand_r, 0.15, materials["fabric_dark"], root)
    add_capsule_between(prefix + "__LEG_L_UPPER", hip_l, knee_l, 0.23, materials["fabric"], root)
    add_capsule_between(prefix + "__LEG_L_LOWER", knee_l, foot_l, 0.19, materials["fabric_dark"], root)
    add_capsule_between(prefix + "__LEG_R_UPPER", hip_r, knee_r, 0.23, materials["fabric"], root)
    add_capsule_between(prefix + "__LEG_R_LOWER", knee_r, foot_r, 0.19, materials["fabric_dark"], root)
    for suffix, point in (("HAND_L", hand_l), ("HAND_R", hand_r)):
        add_sphere(prefix + "__" + suffix, point, (0.18, 0.22, 0.14),
                   materials["rubber"], root, 20, 10, semantic="suit_glove")
    add_box(prefix + "__BOOT_L", (-0.73, -2.28, 0.18), (0.34, 0.52, 0.26),
            materials["rubber"], root, rotation=(0.10, 0.0, -0.12), bevel=0.09,
            semantic="suit_boot")
    add_box(prefix + "__BOOT_R", (0.98, -2.10, 0.15), (0.36, 0.52, 0.26),
            materials["rubber"], root, rotation=(-0.08, 0.0, 0.22), bevel=0.09,
            semantic="suit_boot")
    add_cable(prefix + "__BREATHING_HOSE",
              [(0.38, 0.88, 0.82), (0.64, 0.50, 1.04), (0.53, -0.08, 1.16), (0.26, -0.36, 1.02)],
              0.045, materials["rubber"], root)
    add_box(prefix + "__ID_PATCH", (-0.23, 0.23, 0.84), (0.26, 0.24, 0.035),
            materials["white"], root, rotation=(0.0, 0.06, -0.05), bevel=0.018,
            semantic="suit_marking")


def build_ship_stage_1(stage, materials):
    prefix = "SHIP_S1"
    add_sphere(prefix + "__PRESSURE_HULL", (0.0, 0.0, 1.60), (1.58, 3.20, 1.16),
               materials["hull"], stage, 36, 18, semantic="ship_pressure_hull")
    ring_specs = [(-2.45, 0.88), (-1.25, 1.36), (0.0, 1.60), (1.25, 1.36), (2.45, 0.88)]
    for index, (y, radius) in enumerate(ring_specs, 1):
        add_torus(prefix + f"__FRAME_RING_{index:02d}", (0.0, y, 1.60), radius, 0.075,
                  materials["metal_dark"], stage, rotation=(math.pi * 0.5, 0.0, 0.0))
    for side in (-1, 1):
        x = side * 1.50
        for index, y in enumerate((-1.45, 0.0, 1.45), 1):
            add_box(prefix + f"__SIDE_PANEL_{side:+d}_{index:02d}", (x, y, 1.55),
                    (0.16, 1.05, 0.70), materials["panel"], stage,
                    rotation=(0.0, 0.0, 0.02 * side), bevel=0.07, semantic="ship_armor_panel")
            for bolt_index, z in enumerate((1.30, 1.80), 1):
                add_bolt(prefix + f"__PANEL_BOLT_{side:+d}_{index:02d}_{bolt_index:02d}",
                         (x + side * 0.10, y, z), (side, 0.0, 0.0), 0.045, 0.06,
                         materials["metal"], stage)
    add_box(prefix + "__TOP_SPINE", (0.0, 0.0, 2.73), (0.48, 4.45, 0.26),
            materials["panel_dark"], stage, bevel=0.10, semantic="ship_spine")
    for x in (-1.12, 1.12):
        add_beam(prefix + f"__SKID_{x:+.0f}", (x, -2.65, 0.38), (x, 2.35, 0.38),
                 0.10, materials["metal_dark"], stage, semantic="ship_skid")
        add_beam(prefix + f"__SKID_STRUT_A_{x:+.0f}", (x, -1.65, 0.38), (x * 0.78, -1.35, 0.78),
                 0.07, materials["metal_dark"], stage)
        add_beam(prefix + f"__SKID_STRUT_B_{x:+.0f}", (x, 1.45, 0.38), (x * 0.78, 1.15, 0.78),
                 0.07, materials["metal_dark"], stage)
    add_box(prefix + "__BELLY_PANEL", (0.0, -0.10, 0.47), (1.55, 2.40, 0.18),
            materials["rubber"], stage, bevel=0.08, semantic="ship_belly")


def build_ship_stage_2(stage, materials):
    prefix = "SHIP_S2"
    for side in (-1, 1):
        x = side * 1.98
        add_cylinder(prefix + f"__THRUSTER_{side:+d}", (x, -2.10, 1.18), 0.56, 2.60,
                     materials["metal_dark"], stage, vertices=28,
                     rotation=(math.pi * 0.5, 0.0, 0.0), bevel=0.055,
                     semantic="ship_thruster")
        add_sphere(prefix + f"__THRUSTER_NOSE_{side:+d}", (x, -0.82, 1.18),
                   (0.56, 0.45, 0.56), materials["panel"], stage, 24, 12)
        add_cone(prefix + f"__NOZZLE_{side:+d}", (x, -3.58, 1.18), 0.72, 0.43, 0.62,
                 materials["metal"], stage, vertices=28,
                 rotation=(math.pi * 0.5, 0.0, 0.0), bevel=0.045, semantic="ship_nozzle")
        add_bolt(prefix + f"__NOZZLE_DARK_{side:+d}", (x, -3.92, 1.18), (0.0, -1.0, 0.0),
                 0.41, 0.08, materials["rubber"], stage)
        for index, y in enumerate((-2.90, -2.15, -1.40), 1):
            add_torus(prefix + f"__THRUSTER_RING_{side:+d}_{index:02d}", (x, y, 1.18),
                      0.58, 0.055, materials["panel"], stage,
                      rotation=(math.pi * 0.5, 0.0, 0.0), major_segments=24)
        add_box(prefix + f"__TAIL_FIN_{side:+d}", (side * 2.42, -3.05, 1.62),
                (0.70, 1.35, 0.20), materials["panel_dark"], stage,
                rotation=(0.0, math.radians(side * 12), 0.0), bevel=0.08,
                semantic="ship_fin")
        add_cable(prefix + f"__THRUSTER_CABLE_{side:+d}",
                  [(side * 1.45, -0.85, 1.78), (side * 1.82, -1.20, 1.92),
                   (side * 2.18, -1.86, 1.73), (side * 2.14, -2.70, 1.55)],
                  0.055, materials["rubber"], stage)
    add_box(prefix + "__TAIL_BRIDGE", (0.0, -3.05, 1.52), (3.45, 0.38, 0.34),
            materials["panel_dark"], stage, bevel=0.10, semantic="ship_tail_frame")
    add_box(prefix + "__AMBER_ID", (0.0, -3.27, 1.54), (0.72, 0.035, 0.09),
            materials["amber"], stage, bevel=0.014, semantic="emissive_marking")


def build_ship_stage_3(stage, materials):
    prefix = "SHIP_S3"
    add_sphere(prefix + "__COCKPIT_FRAME", (0.0, 1.58, 2.12), (1.30, 1.50, 0.82),
               materials["panel_dark"], stage, 32, 16, semantic="ship_cockpit_frame")
    add_sphere(prefix + "__VIEWPORT", (0.0, 2.43, 2.18), (1.06, 0.56, 0.61),
               materials["glass"], stage, 32, 16, semantic="ship_viewport")
    for index, angle in enumerate((-0.62, 0.0, 0.62), 1):
        x = math.sin(angle) * 1.03
        z = 2.18 + math.cos(angle) * 0.56
        add_beam(prefix + f"__VIEWPORT_RIB_{index:02d}", (x, 2.85, 1.67),
                 (x, 2.90, z), 0.045, materials["metal"], stage, semantic="viewport_frame")
    add_cylinder(prefix + "__NAV_MAST", (0.0, 0.45, 3.25), 0.13, 0.90,
                 materials["metal"], stage, vertices=18)
    add_dish(prefix + "__SONAR_DISH", (0.0, 0.45, 3.74), 0.52, 0.14,
             materials["panel"], stage, rotation=(math.radians(-30), 0.0, 0.0))
    add_sphere(prefix + "__SONAR_FEED", (0.0, 0.30, 4.05), (0.09, 0.09, 0.09),
               materials["cyan"], stage, 16, 8, semantic="sensor_emitter")
    for side in (-1, 1):
        add_box(prefix + f"__SENSOR_CHEEK_{side:+d}", (side * 1.20, 1.45, 1.88),
                (0.28, 0.78, 0.42), materials["panel"], stage, bevel=0.10,
                semantic="sensor_pod")
        add_bolt(prefix + f"__SENSOR_LENS_{side:+d}", (side * 1.37, 1.82, 1.90),
                 (side, 0.0, 0.0), 0.10, 0.08, materials["cyan"], stage)
    add_box(prefix + "__FORWARD_MARK", (0.0, 2.98, 1.64), (0.62, 0.04, 0.10),
            materials["cyan"], stage, bevel=0.012, semantic="emissive_marking")
    add_cable(prefix + "__NAV_DATA", [(-0.28, 0.42, 3.10), (-0.56, 0.20, 2.80),
                                      (-0.72, 0.48, 2.38), (-0.95, 0.90, 2.08)],
              0.04, materials["rubber"], stage)


def build_ship_stage_4(stage, materials):
    prefix = "SHIP_S4"
    for side in (-1, 1):
        x = side * 1.86
        add_cylinder(prefix + f"__LIFE_TANK_{side:+d}", (x, 0.18, 1.02), 0.38, 2.25,
                     materials["panel"], stage, vertices=24,
                     rotation=(math.pi * 0.5, 0.0, 0.0), bevel=0.05,
                     semantic="ship_life_support")
        for index, y in enumerate((-0.68, 0.18, 1.04), 1):
            add_torus(prefix + f"__LIFE_BAND_{side:+d}_{index:02d}", (x, y, 1.02),
                      0.39, 0.045, materials["metal_dark"], stage,
                      rotation=(math.pi * 0.5, 0.0, 0.0), major_segments=24)
        add_box(prefix + f"__TANK_GUARD_{side:+d}", (side * 2.18, 0.18, 1.02),
                (0.15, 2.20, 0.86), materials["metal_dark"], stage, bevel=0.06,
                semantic="tank_guard")
        add_cable(prefix + f"__O2_HOSE_{side:+d}",
                  [(side * 1.72, 1.12, 1.32), (side * 1.48, 1.34, 1.58),
                   (side * 1.26, 1.18, 1.92), (side * 1.06, 0.82, 2.10)],
                  0.052, materials["rubber"], stage)
    for side in (-1, 1):
        cx = side * 1.52
        add_box(prefix + f"__VENT_RECESS_{side:+d}", (cx, 0.35, 2.20),
                (0.10, 1.18, 0.52), materials["rubber"], stage, bevel=0.04,
                semantic="ship_vent")
        for index, y in enumerate((-0.05, 0.20, 0.45, 0.70), 1):
            add_box(prefix + f"__VENT_BAR_{side:+d}_{index:02d}", (cx + side * 0.07, y, 2.20),
                    (0.05, 0.13, 0.42), materials["metal"], stage, bevel=0.012,
                    semantic="vent_grille")
    add_beam(prefix + "__MANIFOLD", (-1.84, 1.20, 1.33), (1.84, 1.20, 1.33),
             0.075, materials["metal"], stage)
    add_box(prefix + "__LIFE_STATUS", (0.0, 1.24, 1.36), (0.55, 0.035, 0.09),
            materials["cyan"], stage, bevel=0.012, semantic="emissive_marking")


def build_ship_stage_5(stage, materials):
    prefix = "SHIP_S5"
    add_cylinder(prefix + "__POWER_CORE", (0.0, -1.12, 2.72), 0.36, 1.10,
                 materials["cyan"], stage, vertices=24, bevel=0.05,
                 semantic="ship_power_core")
    add_cylinder(prefix + "__POWER_CAP_TOP", (0.0, -1.12, 3.32), 0.58, 0.20,
                 materials["metal_dark"], stage, vertices=8, bevel=0.05)
    add_cylinder(prefix + "__POWER_CAP_BOTTOM", (0.0, -1.12, 2.12), 0.58, 0.20,
                 materials["metal_dark"], stage, vertices=8, bevel=0.05)
    for index, angle in enumerate([math.tau * i / 4 for i in range(4)], 1):
        x = math.cos(angle) * 0.48
        y = -1.12 + math.sin(angle) * 0.48
        add_beam(prefix + f"__POWER_CAGE_{index:02d}", (x, y, 2.20), (x, y, 3.24),
                 0.045, materials["metal"], stage)
    for side in (-1, 1):
        add_box(prefix + f"__FINAL_ARMOR_FRONT_{side:+d}", (side * 1.38, 2.18, 1.25),
                (0.30, 1.15, 0.70), materials["panel"], stage,
                rotation=(0.0, 0.0, side * 0.09), bevel=0.09,
                semantic="ship_final_armor")
        add_box(prefix + f"__FINAL_ARMOR_REAR_{side:+d}", (side * 1.42, -1.72, 1.70),
                (0.28, 1.15, 0.72), materials["panel_dark"], stage,
                rotation=(0.0, 0.0, -side * 0.08), bevel=0.09,
                semantic="ship_final_armor")
        add_box(prefix + f"__TAIL_PLANE_{side:+d}", (side * 1.18, -3.55, 2.18),
                (1.28, 1.15, 0.18), materials["panel_dark"], stage,
                rotation=(0.0, side * 0.10, 0.0), bevel=0.08,
                semantic="ship_fin")
    add_box(prefix + "__KEEL_FIN", (0.0, -3.55, 2.35), (0.18, 1.05, 1.08),
            materials["panel_dark"], stage, bevel=0.07, semantic="ship_fin")
    add_cable(prefix + "__POWER_BUS_L", [(-0.34, -1.10, 2.24), (-0.62, -0.82, 1.98),
                                         (-0.96, -0.88, 1.80), (-1.38, -1.30, 1.58)],
              0.052, materials["amber"], stage, semantic="power_bus")
    add_cable(prefix + "__POWER_BUS_R", [(0.34, -1.10, 2.24), (0.62, -0.82, 1.98),
                                         (0.96, -0.88, 1.80), (1.38, -1.30, 1.58)],
              0.052, materials["rubber"], stage, semantic="power_bus")
    for index, x in enumerate((-0.42, -0.14, 0.14, 0.42), 1):
        add_box(prefix + f"__TOP_MARK_{index:02d}", (x, 0.34, 2.89),
                (0.12, 0.55, 0.035), materials["white"] if index in (1, 4) else materials["cyan"],
                stage, bevel=0.012, semantic="ship_marking")


def build_asset_library(materials):
    library = new_empty(
        "GAMEPLAY_ASSETS_ROOT",
        style=STYLE_NAME,
        kind="asset_library",
        unit_scale_meters=1.0,
        asset_count=8,
        ship_stage_count=5,
    )
    part_specs = [
        ("pressure_hull", (-8.0, 5.0, 0.0), build_pressure_hull),
        ("propulsion_core", (-4.0, 5.0, 0.0), build_propulsion_core),
        ("navigation_array", (0.0, 5.0, 0.0), build_navigation_array),
        ("life_support", (4.0, 5.0, 0.0), build_life_support),
        ("power_cell", (8.0, 5.0, 0.0), build_power_cell),
    ]
    roots = {}
    for order, (part_id, location, builder) in enumerate(part_specs, 1):
        root = new_empty(
            f"ASSET__PART__{part_id}",
            parent=library,
            location=location,
            kind="gameplay_asset",
            asset_type="ship_part",
            asset_id=part_id,
            assembly_order=order,
            pickup=True,
            local_origin="root",
        )
        builder(root, materials, prefix=part_id.upper())
        roots[part_id] = root

    oxygen = new_empty(
        "ASSET__OXYGEN_CYLINDER",
        parent=library,
        location=(-3.5, -3.0, 0.0),
        kind="gameplay_asset",
        asset_type="resource_pickup",
        resource="oxygen",
        oxygen_units=5,
        pickup=True,
    )
    build_oxygen_cylinder(oxygen, materials)
    roots["oxygen_cylinder"] = oxygen

    corpse = new_empty(
        "ASSET__CORPSE_DIVER",
        parent=library,
        location=(2.0, -2.0, 0.0),
        kind="gameplay_asset",
        asset_type="corpse_visual",
        static=True,
        rigged=False,
        gore=False,
    )
    build_corpse_diver(corpse, materials)
    roots["corpse_diver"] = corpse

    ship = new_empty(
        "ASSET__SHIP",
        parent=library,
        location=(0.0, -12.0, 0.0),
        kind="gameplay_asset",
        asset_type="expedition_submersible",
        forward_axis="+Y",
        stage_mode="incremental_additive",
        stage_count=5,
    )
    stage_builders = [
        ("pressure_hull", build_ship_stage_1),
        ("propulsion_core", build_ship_stage_2),
        ("navigation_array", build_ship_stage_3),
        ("life_support", build_ship_stage_4),
        ("power_cell", build_ship_stage_5),
    ]
    stages = {}
    for index, (part_id, builder) in enumerate(stage_builders, 1):
        stage = new_empty(
            f"SHIP_STAGE__{index}",
            parent=ship,
            kind="ship_stage",
            stage_index=index,
            stage_mode="incremental_additive",
            required_part_id=part_id,
        )
        builder(stage, materials)
        stages[index] = stage
    roots["ship"] = ship
    return library, roots, stages


def descendants(root):
    result = []
    stack = list(root.children)
    while stack:
        obj = stack.pop()
        result.append(obj)
        stack.extend(obj.children)
    return result


def object_triangles(obj):
    if obj.type != "MESH":
        return 0
    obj.data.calc_loop_triangles()
    return len(obj.data.loop_triangles)


def hierarchy_stats(root):
    objects = descendants(root)
    meshes = [obj for obj in objects if obj.type == "MESH"]
    materials = sorted(
        {
            slot.material.name
            for obj in meshes
            for slot in obj.material_slots
            if slot.material is not None
        }
    )
    return {
        "root": root.name,
        "object_count": len(objects),
        "mesh_count": len(meshes),
        "triangles": sum(object_triangles(obj) for obj in meshes),
        "materials": materials,
    }


def select_hierarchy(root):
    bpy.ops.object.select_all(action="DESELECT")
    root.select_set(True)
    for obj in descendants(root):
        obj.select_set(True)
    bpy.context.view_layer.objects.active = root


def export_library(library):
    OUTPUT_GLB.parent.mkdir(parents=True, exist_ok=True)
    select_hierarchy(library)
    bpy.ops.export_scene.gltf(
        filepath=str(OUTPUT_GLB),
        export_format="GLB",
        use_selection=True,
        export_materials="EXPORT",
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_cameras=False,
        export_lights=False,
        export_animations=False,
        export_skins=False,
        export_morph=False,
        export_attributes=False,
        export_extras=True,
        export_yup=True,
        export_image_format="AUTO",
        export_unused_images=False,
        export_unused_textures=False,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=8,
        export_draco_position_quantization=14,
        export_draco_normal_quantization=10,
        export_draco_texcoord_quantization=10,
        export_draco_color_quantization=8,
        export_draco_generic_quantization=12,
    )


def look_at(obj, point):
    direction = Vector(point) - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def make_preview_material():
    return make_material("AS_GP_Preview_Floor", "#071017", 0.05, 0.72)


def add_area_light(name, color, energy, size):
    data = bpy.data.lights.new(name, "AREA")
    data.color = color
    data.energy = energy
    data.shape = "DISK"
    data.size = size
    obj = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def setup_preview_scene():
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 840
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "8"
    scene.render.image_settings.compression = 30
    scene.render.film_transparent = False
    scene.view_settings.look = "AgX - Medium High Contrast"

    world = bpy.data.worlds.new("AS_GP_Preview_World")
    world.use_nodes = True
    background = world.node_tree.nodes.get("Background")
    background.inputs["Color"].default_value = hex_color("#050C12")
    background.inputs["Strength"].default_value = 0.34
    scene.world = world

    camera_data = bpy.data.cameras.new("AS_GP_Preview_Camera")
    camera = bpy.data.objects.new("AS_GP_Preview_Camera", camera_data)
    bpy.context.scene.collection.objects.link(camera)
    camera_data.lens = 52.0
    camera_data.sensor_width = 36.0
    scene.camera = camera

    floor_material = make_preview_material()
    add_box("AS_GP_PREVIEW_FLOOR", (0.0, -4.0, -0.18), (60.0, 60.0, 0.25),
            floor_material, None, bevel=0.08, semantic="preview_only")

    key = add_area_light("AS_GP_Key", (0.62, 0.82, 1.0), 1250, 7.0)
    fill = add_area_light("AS_GP_Fill", (0.28, 0.82, 0.78), 850, 6.0)
    rim = add_area_light("AS_GP_Rim", (1.0, 0.46, 0.18), 900, 5.0)
    return camera, key, fill, rim


def set_asset_visibility(library, visible_roots):
    visible = set()
    for root in visible_roots:
        visible.add(root)
        visible.update(descendants(root))
    for obj in descendants(library):
        if obj.type == "MESH":
            obj.hide_render = obj not in visible


def render_preview(scene_tools, library, visible_roots, filename, camera_location, target,
                   floor_center=(0.0, -4.0, -0.18), lens=52.0):
    camera, key, fill, rim = scene_tools
    set_asset_visibility(library, visible_roots)
    floor = bpy.data.objects.get("AS_GP_PREVIEW_FLOOR")
    floor.location = floor_center
    camera.location = camera_location
    camera.data.lens = lens
    look_at(camera, target)
    distance = max(4.0, (Vector(camera_location) - Vector(target)).length)
    light_distance = min(distance, 9.0)
    key.location = Vector(target) + Vector(
        (-light_distance * 0.45, -light_distance * 0.35, light_distance * 0.75)
    )
    fill.location = Vector(target) + Vector(
        (light_distance * 0.55, -light_distance * 0.10, light_distance * 0.35)
    )
    rim.location = Vector(target) + Vector(
        (light_distance * 0.20, light_distance * 0.55, light_distance * 0.65)
    )
    look_at(key, target)
    look_at(fill, target)
    look_at(rim, target)
    path = PREVIEW_DIR / filename
    bpy.context.scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
    return path


def render_previews(library, roots, stages):
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    tools = setup_preview_scene()
    previews = []
    part_roots = [roots[key] for key in (
        "pressure_hull", "propulsion_core", "navigation_array", "life_support", "power_cell"
    )]
    saved_part_locations = {root: root.location.copy() for root in part_roots}
    part_preview_locations = {
        roots["pressure_hull"]: (-6.0, 4.0, 0.0),
        roots["propulsion_core"]: (-3.0, 4.0, 0.0),
        roots["navigation_array"]: (0.0, 4.0, 0.0),
        roots["life_support"]: (3.0, 4.0, 0.0),
        roots["power_cell"]: (6.0, 4.0, 0.0),
    }
    for root, location in part_preview_locations.items():
        root.location = location
    previews.append(
        render_preview(
            tools,
            library,
            part_roots,
            "gameplay_assets_parts_fps.png",
            (0.0, -14.0, 1.72),
            (0.0, 4.0, 1.25),
            floor_center=(0.0, 4.0, -0.18),
            lens=40.0,
        )
    )
    for root, location in saved_part_locations.items():
        root.location = location

    equipment_roots = [roots["oxygen_cylinder"], roots["corpse_diver"]]
    saved_equipment_locations = {root: root.location.copy() for root in equipment_roots}
    roots["oxygen_cylinder"].location = (-2.4, -2.5, 0.0)
    roots["corpse_diver"].location = (0.4, -2.1, 0.0)
    previews.append(
        render_preview(
            tools,
            library,
            equipment_roots,
            "gameplay_assets_equipment_fps.png",
            (0.0, -10.8, 1.65),
            (0.0, -2.3, 0.68),
            floor_center=(0.0, -3.0, -0.18),
            lens=40.0,
        )
    )
    for root, location in saved_equipment_locations.items():
        root.location = location
    previews.append(
        render_preview(
            tools,
            library,
            [roots["ship"]],
            "gameplay_ship_fps_closeup.png",
            (7.2, -3.2, 1.70),
            (0.0, -11.0, 1.45),
            floor_center=(0.0, -12.0, -0.18),
            lens=52.0,
        )
    )

    saved_locations = {index: stage.location.copy() for index, stage in stages.items()}
    for index, stage in stages.items():
        stage.location.x = (index - 3) * 4.6
        stage.location.y = 0.0
    previews.append(
        render_preview(
            tools,
            library,
            [roots["ship"]],
            "gameplay_ship_stages_exploded.png",
            (0.0, 12.0, 8.8),
            (0.0, -12.0, 1.45),
            floor_center=(0.0, -12.0, -0.18),
            lens=32.0,
        )
    )
    for index, stage in stages.items():
        stage.location = saved_locations[index]
    return previews


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def verify_export():
    reset_scene()
    bpy.ops.import_scene.gltf(filepath=str(OUTPUT_GLB), import_pack_images=False)
    names = {obj.name for obj in bpy.context.scene.objects}
    roots = {}
    for name in REQUIRED_ROOTS:
        obj = bpy.data.objects.get(name)
        if obj is not None:
            roots[name] = hierarchy_stats(obj)
    stages = {}
    for name in REQUIRED_STAGES:
        obj = bpy.data.objects.get(name)
        if obj is not None:
            stages[name] = hierarchy_stats(obj)
    mesh_objects = [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]
    return {
        "success": all(name in names for name in REQUIRED_ROOTS + REQUIRED_STAGES),
        "missing_required_nodes": sorted(set(REQUIRED_ROOTS + REQUIRED_STAGES) - names),
        "object_count": len(bpy.context.scene.objects),
        "mesh_count": len(mesh_objects),
        "triangles": sum(object_triangles(obj) for obj in mesh_objects),
        "material_count": len(bpy.data.materials),
        "image_count": len(bpy.data.images),
        "root_stats": roots,
        "ship_stage_stats": stages,
    }


def main():
    reset_scene()
    materials = build_materials()
    library, roots, stages = build_asset_library(materials)
    root_stats_before = {
        root.name: hierarchy_stats(root)
        for key, root in roots.items()
    }
    stage_stats_before = {
        stage.name: hierarchy_stats(stage)
        for stage in stages.values()
    }
    export_library(library)
    previews = render_previews(library, roots, stages)
    verification = verify_export()

    REPORT_JSON.parent.mkdir(parents=True, exist_ok=True)
    report = {
        "style": STYLE_NAME,
        "blender_version": bpy.app.version_string,
        "output": str(OUTPUT_GLB),
        "bytes": OUTPUT_GLB.stat().st_size,
        "sha256": sha256(OUTPUT_GLB),
        "required_roots": REQUIRED_ROOTS,
        "required_ship_stages": REQUIRED_STAGES,
        "root_stats_pre_export": root_stats_before,
        "ship_stage_stats_pre_export": stage_stats_before,
        "reimport_verification": verification,
        "previews": [str(path) for path in previews],
        "notes": [
            "Ship stage groups are incremental and additive; enable stages 1..N.",
            "All asset geometry is built from applied beveled forms plus layered panels, seams, fasteners, cables, grilles and emissive markings.",
            "Preview cameras, lights and floor are not exported to gameplay_assets.glb.",
        ],
    }
    REPORT_JSON.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    if not verification["success"]:
        raise SystemExit("Gameplay asset GLB is missing required stable nodes")
    print(f"Wrote {OUTPUT_GLB}")
    print(f"Wrote {REPORT_JSON}")
    for path in previews:
        print(f"Wrote {path}")


if __name__ == "__main__":
    main()
