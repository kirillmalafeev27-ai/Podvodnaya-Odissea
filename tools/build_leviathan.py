"""Build the browser-ready abyssal leviathan used by the exterior level.

Run from the repository root:
    blender -b --python tools/build_leviathan.py

The exported creature faces Blender +Y. With Blender's glTF Y-up conversion this
becomes local -Z in Three.js. The root pivot stays close to the centre of mass.
"""

import hashlib
import json
import math
from pathlib import Path

import bpy
from mathutils import Vector


PROJECT_ROOT = Path(__file__).resolve().parents[1]
OUTPUT_GLB = PROJECT_ROOT / "levels" / "leviathan.glb"
REPORT_JSON = PROJECT_ROOT / "audit" / "leviathan_report.json"
PREVIEW_PNG = PROJECT_ROOT / "audit" / "leviathan_preview.png"

ROOT_NAME = "LEVIATHAN_ROOT"
REQUIRED_NODES = [
    ROOT_NAME,
    "LEVIATHAN_BODY",
    "LEVIATHAN_HEAD",
    "LEVIATHAN_MOUTH_CAVITY",
    "LEVIATHAN_JAW_JOINT",
    "LEVIATHAN_JAW_LOWER",
    "LEVIATHAN_TEETH",
    "LEVIATHAN_EYE_LEFT",
    "LEVIATHAN_EYE_RIGHT",
    "LEVIATHAN_FIN_JOINT_LEFT",
    "LEVIATHAN_FIN_JOINT_RIGHT",
    "LEVIATHAN_TAIL_JOINT_01",
    "LEVIATHAN_TAIL_JOINT_02",
    "LEVIATHAN_TAIL_JOINT_03",
    "LEVIATHAN_TAIL_FLUKE",
]


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    scene.render.fps = 24


def srgb_channel(value):
    value = value / 255.0
    if value <= 0.04045:
        return value / 12.92
    return ((value + 0.055) / 1.055) ** 2.4


def rgba(hex_value, alpha=1.0):
    value = hex_value.lstrip("#")
    return (
        srgb_channel(int(value[0:2], 16)),
        srgb_channel(int(value[2:4], 16)),
        srgb_channel(int(value[4:6], 16)),
        alpha,
    )


def shader_socket(shader, *names):
    for name in names:
        socket = shader.inputs.get(name)
        if socket is not None:
            return socket
    return None


def solid_material(name, color, roughness, metallic=0.0, emission=None, strength=0.0):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    material.diffuse_color = rgba(color)
    shader = material.node_tree.nodes.get("Principled BSDF")
    shader_socket(shader, "Base Color").default_value = rgba(color)
    shader_socket(shader, "Roughness").default_value = roughness
    shader_socket(shader, "Metallic").default_value = metallic
    if emission:
        shader_socket(shader, "Emission Color", "Emission").default_value = rgba(emission)
        emission_strength = shader_socket(shader, "Emission Strength")
        if emission_strength:
            emission_strength.default_value = strength
    material["asset_style"] = "Abyssal Signal"
    return material


def periodic_distance(a, b):
    delta = abs(a - b)
    return min(delta, 1.0 - delta)


def build_skin_images():
    width, height = 1024, 512
    base_pixels = []
    normal_pixels = []
    for y in range(height):
        v = y / max(1, height - 1)
        for x in range(width):
            u = x / max(1, width - 1)
            underside = math.exp(-((periodic_distance(u, 0.75) / 0.14) ** 2))
            broad = (
                math.sin(math.tau * (u * 3.0 + v * 1.7)) * 0.50
                + math.sin(math.tau * (u * 7.0 - v * 4.1)) * 0.27
                + math.sin(math.tau * (u * 17.0 + v * 9.0)) * 0.12
            )
            scale_grid = math.sin(math.tau * (u * 28.0 + math.sin(v * math.tau * 5.0) * 0.18))
            scale_grid *= math.sin(math.tau * v * 42.0)
            ridge = max(0.0, scale_grid) ** 5
            scar = math.exp(-(((u - 0.16) / 0.022) ** 2 + ((v - 0.68) / 0.22) ** 2))
            base = (0.027, 0.080, 0.095)
            light = 0.020 * broad + 0.014 * ridge
            r = base[0] + light + underside * 0.085 + scar * 0.12
            g = base[1] + light * 1.35 + underside * 0.100 + scar * 0.025
            b = base[2] + light * 1.60 + underside * 0.105
            base_pixels.extend((max(0.0, min(1.0, r)), max(0.0, min(1.0, g)), max(0.0, min(1.0, b)), 1.0))

            du = (
                math.cos(math.tau * (u * 28.0 + math.sin(v * math.tau * 5.0) * 0.18))
                * math.sin(math.tau * v * 42.0)
            )
            dv = math.sin(math.tau * (u * 28.0 + math.sin(v * math.tau * 5.0) * 0.18)) * math.cos(
                math.tau * v * 42.0
            )
            nx = max(-0.24, min(0.24, -du * 0.115))
            ny = max(-0.24, min(0.24, -dv * 0.115))
            nz = math.sqrt(max(0.001, 1.0 - nx * nx - ny * ny))
            normal_pixels.extend((nx * 0.5 + 0.5, ny * 0.5 + 0.5, nz * 0.5 + 0.5, 1.0))

    base_image = bpy.data.images.new("Leviathan_Skin_BaseColor_1024", width, height, alpha=True)
    base_image.pixels.foreach_set(base_pixels)
    base_image.pack()
    base_image.colorspace_settings.name = "sRGB"

    normal_image = bpy.data.images.new("Leviathan_Skin_Normal_1024", width, height, alpha=True)
    normal_image.pixels.foreach_set(normal_pixels)
    normal_image.pack()
    try:
        normal_image.colorspace_settings.name = "Non-Color"
    except TypeError:
        pass
    return base_image, normal_image


def textured_skin_material(base_image, normal_image):
    material = bpy.data.materials.new("LEV_MAT_Organic_Skin")
    material.use_nodes = True
    nodes = material.node_tree.nodes
    links = material.node_tree.links
    shader = nodes.get("Principled BSDF")
    shader_socket(shader, "Roughness").default_value = 0.62
    shader_socket(shader, "Metallic").default_value = 0.0

    base_node = nodes.new("ShaderNodeTexImage")
    base_node.name = "Leviathan Skin Base Color"
    base_node.image = base_image
    base_node.interpolation = "Linear"
    links.new(base_node.outputs["Color"], shader_socket(shader, "Base Color"))

    normal_texture = nodes.new("ShaderNodeTexImage")
    normal_texture.name = "Leviathan Skin Normal"
    normal_texture.image = normal_image
    normal_texture.interpolation = "Linear"
    normal_texture.image.colorspace_settings.name = "Non-Color"
    normal_map = nodes.new("ShaderNodeNormalMap")
    normal_map.inputs["Strength"].default_value = 0.34
    links.new(normal_texture.outputs["Color"], normal_map.inputs["Color"])
    links.new(normal_map.outputs["Normal"], shader_socket(shader, "Normal"))
    material["asset_style"] = "Abyssal Signal"
    material["uv_layout"] = "U wraps circumference; V follows body length"
    return material


def new_empty(name, parent=None, location=(0.0, 0.0, 0.0), **extras):
    obj = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(obj)
    obj.empty_display_type = "PLAIN_AXES"
    obj.empty_display_size = 0.65
    obj.location = location
    if parent is not None:
        obj.parent = parent
    for key, value in extras.items():
        obj[key] = value
    return obj


def mesh_object(name, vertices, faces, material, parent=None, face_uvs=None, smooth=True, extras=None):
    mesh = bpy.data.meshes.new(f"{name}_MESH")
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    if material is not None:
        mesh.materials.append(material)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    for polygon in mesh.polygons:
        polygon.use_smooth = smooth
    if face_uvs:
        layer = mesh.uv_layers.new(name="UVMap")
        for polygon, polygon_uvs in zip(mesh.polygons, face_uvs):
            for loop_index, uv in zip(polygon.loop_indices, polygon_uvs):
                layer.data[loop_index].uv = uv
    if extras:
        for key, value in extras.items():
            obj[key] = value
    return obj


def loft_mesh(name, rings, segments, material, parent, cap_front=True, cap_back=True, extras=None):
    vertices = []
    faces = []
    face_uvs = []
    ring_count = len(rings)
    for ring_index, ring in enumerate(rings):
        y, width, height, z_offset = ring
        for segment in range(segments + 1):
            u = segment / segments
            angle = math.tau * u
            crown = 1.0 + 0.055 * math.cos(angle * 3.0 + ring_index * 0.44)
            x = math.cos(angle) * width * crown
            z = z_offset + math.sin(angle) * height * (1.0 - 0.035 * math.cos(angle * 2.0))
            vertices.append((x, y, z))
    stride = segments + 1
    for ring_index in range(ring_count - 1):
        v0 = ring_index / max(1, ring_count - 1)
        v1 = (ring_index + 1) / max(1, ring_count - 1)
        for segment in range(segments):
            a = ring_index * stride + segment
            b = a + 1
            c = (ring_index + 1) * stride + segment + 1
            d = c - 1
            faces.append((a, b, c, d))
            u0 = segment / segments
            u1 = (segment + 1) / segments
            face_uvs.append(((u0, v0), (u1, v0), (u1, v1), (u0, v1)))

    if cap_front:
        index = len(vertices)
        y, _, _, z_offset = rings[0]
        vertices.append((0.0, y, z_offset))
        for segment in range(segments):
            faces.append((index, segment + 1, segment))
            angle0 = math.tau * segment / segments
            angle1 = math.tau * (segment + 1) / segments
            face_uvs.append(
                (
                    (0.5, 0.5),
                    (0.5 + math.cos(angle1) * 0.5, 0.5 + math.sin(angle1) * 0.5),
                    (0.5 + math.cos(angle0) * 0.5, 0.5 + math.sin(angle0) * 0.5),
                )
            )
    if cap_back:
        index = len(vertices)
        y, _, _, z_offset = rings[-1]
        vertices.append((0.0, y, z_offset))
        ring_start = (ring_count - 1) * stride
        for segment in range(segments):
            faces.append((index, ring_start + segment, ring_start + segment + 1))
            angle0 = math.tau * segment / segments
            angle1 = math.tau * (segment + 1) / segments
            face_uvs.append(
                (
                    (0.5, 0.5),
                    (0.5 + math.cos(angle0) * 0.5, 0.5 + math.sin(angle0) * 0.5),
                    (0.5 + math.cos(angle1) * 0.5, 0.5 + math.sin(angle1) * 0.5),
                )
            )
    return mesh_object(name, vertices, faces, material, parent, face_uvs, True, extras)


class MeshAccumulator:
    def __init__(self):
        self.vertices = []
        self.faces = []

    def add(self, vertices, faces):
        offset = len(self.vertices)
        self.vertices.extend(vertices)
        self.faces.extend(tuple(offset + value for value in face) for face in faces)

    def object(self, name, material, parent, smooth=False, extras=None):
        return mesh_object(name, self.vertices, self.faces, material, parent, smooth=smooth, extras=extras)


def add_cone_between(accumulator, base, tip, radius, segments=9):
    base = Vector(base)
    tip = Vector(tip)
    axis = tip - base
    length = axis.length
    if length <= 1e-6:
        return
    direction = axis.normalized()
    helper = Vector((0.0, 0.0, 1.0))
    if abs(direction.dot(helper)) > 0.9:
        helper = Vector((1.0, 0.0, 0.0))
    tangent = direction.cross(helper).normalized()
    bitangent = direction.cross(tangent).normalized()
    vertices = []
    for index in range(segments):
        angle = math.tau * index / segments
        point = base + (tangent * math.cos(angle) + bitangent * math.sin(angle)) * radius
        vertices.append(tuple(point))
    vertices.append(tuple(tip))
    vertices.append(tuple(base))
    tip_index = segments
    centre_index = segments + 1
    faces = []
    for index in range(segments):
        nxt = (index + 1) % segments
        faces.append((index, nxt, tip_index))
        faces.append((centre_index, nxt, index))
    accumulator.add(vertices, faces)


def add_box_wedge(accumulator, centre, half_size, skew=(0.0, 0.0, 0.0)):
    cx, cy, cz = centre
    hx, hy, hz = half_size
    sx, sy, sz = skew
    vertices = [
        (cx - hx, cy - hy, cz - hz),
        (cx + hx, cy - hy, cz - hz),
        (cx + hx, cy + hy, cz - hz),
        (cx - hx, cy + hy, cz - hz),
        (cx - hx + sx, cy - hy + sy, cz + hz + sz),
        (cx + hx - sx, cy - hy + sy, cz + hz + sz),
        (cx + hx - sx, cy + hy - sy, cz + hz + sz),
        (cx - hx + sx, cy + hy - sy, cz + hz + sz),
    ]
    faces = [
        (0, 1, 2, 3),
        (4, 7, 6, 5),
        (0, 4, 5, 1),
        (1, 5, 6, 2),
        (2, 6, 7, 3),
        (4, 0, 3, 7),
    ]
    accumulator.add(vertices, faces)


def uv_sphere_mesh(name, centre, radius, material, parent, segments=20, rings=10, extras=None):
    vertices = []
    faces = []
    cx, cy, cz = centre
    for ring in range(rings + 1):
        phi = math.pi * ring / rings
        for segment in range(segments):
            theta = math.tau * segment / segments
            vertices.append(
                (
                    cx + radius[0] * math.sin(phi) * math.cos(theta),
                    cy + radius[1] * math.sin(phi) * math.sin(theta),
                    cz + radius[2] * math.cos(phi),
                )
            )
    for ring in range(rings):
        for segment in range(segments):
            nxt = (segment + 1) % segments
            a = ring * segments + segment
            b = ring * segments + nxt
            c = (ring + 1) * segments + nxt
            d = (ring + 1) * segments + segment
            faces.append((a, b, c, d))
    return mesh_object(name, vertices, faces, material, parent, smooth=True, extras=extras)


def ellipse_disc(name, centre, radii, material, parent, segments=32, extras=None):
    cx, cy, cz = centre
    rx, rz = radii
    vertices = [(cx, cy, cz)]
    for index in range(segments):
        angle = math.tau * index / segments
        vertices.append((cx + math.cos(angle) * rx, cy, cz + math.sin(angle) * rz))
    faces = []
    for index in range(segments):
        faces.append((0, 1 + index, 1 + ((index + 1) % segments)))
    return mesh_object(name, vertices, faces, material, parent, smooth=True, extras=extras)


def append_side_disc(accumulator, side, centre, radii, segments=24):
    cx, cy, cz = centre
    ry, rz = radii
    vertices = [(cx, cy, cz)]
    for index in range(segments):
        angle = math.tau * index / segments
        vertices.append((cx, cy + math.cos(angle) * ry, cz + math.sin(angle) * rz))
    faces = []
    for index in range(segments):
        current = 1 + index
        nxt = 1 + ((index + 1) % segments)
        faces.append((0, current, nxt) if side > 0 else (0, nxt, current))
    accumulator.add(vertices, faces)


def append_vertical_fin(acc, y, base_z, height, length, width):
    half = length * 0.5
    vertices = [
        (-width, y - half, base_z),
        (width, y - half, base_z),
        (-width, y + half, base_z),
        (width, y + half, base_z),
        (0.0, y - half * 0.20, base_z + height),
        (0.0, y + half * 0.66, base_z + height * 0.22),
    ]
    faces = [
        (0, 1, 4),
        (2, 5, 3),
        (0, 4, 5, 2),
        (1, 3, 5, 4),
        (0, 2, 3, 1),
    ]
    acc.add(vertices, faces)


def append_side_scute(acc, side, y, z, body_radius, length=1.25, patch_radius=0.55, depth=0.16):
    x = side * body_radius
    outer = side * (body_radius + depth)
    vertices = [
        (x, y - length, z),
        (x, y, z + patch_radius),
        (x, y + length, z),
        (x, y, z - patch_radius),
        (outer, y - length * 0.70, z),
        (outer, y, z + patch_radius * 0.72),
        (outer, y + length * 0.70, z),
        (outer, y, z - patch_radius * 0.72),
    ]
    faces = [
        (0, 1, 2, 3),
        (4, 7, 6, 5),
        (0, 4, 5, 1),
        (1, 5, 6, 2),
        (2, 6, 7, 3),
        (3, 7, 4, 0),
    ]
    acc.add(vertices, faces)


def fin_mesh(name, side, material, parent):
    vertices = [
        (side * 0.1, 2.2, 0.55),
        (side * 0.5, -1.8, 0.10),
        (side * 6.8, -7.0, -1.6),
        (side * 8.8, -4.4, -1.1),
        (side * 5.2, 0.1, 0.05),
        (side * 0.1, 2.1, 0.05),
        (side * 0.5, -1.8, -0.45),
        (side * 6.8, -7.0, -1.95),
        (side * 8.8, -4.4, -1.43),
        (side * 5.2, 0.1, -0.38),
    ]
    faces = [
        (0, 1, 2, 3, 4),
        (9, 8, 7, 6, 5),
        (0, 5, 6, 1),
        (1, 6, 7, 2),
        (2, 7, 8, 3),
        (3, 8, 9, 4),
        (4, 9, 5, 0),
    ]
    return mesh_object(name, vertices, faces, material, parent, smooth=True, extras={"animatable": True})


def build_creature(materials):
    root = new_empty(
        ROOT_NAME,
        None,
        forward_axis="-Z",
        source_forward_axis="Blender +Y",
        nominal_length_m=37.0,
        collision_radius_m=4.8,
        species="Abyssal Rift Leviathan",
        lod_role="hero predator",
    )
    root.scale = (0.80, 0.80, 0.80)
    root["export_scale"] = 0.80

    body = loft_mesh(
        "LEVIATHAN_BODY",
        [
            (11.0, 4.30, 3.25, 0.40),
            (8.0, 5.05, 4.00, 0.25),
            (4.0, 5.30, 4.35, 0.00),
            (0.0, 5.05, 4.05, -0.08),
            (-4.0, 4.45, 3.55, -0.12),
            (-8.0, 3.55, 2.78, -0.18),
            (-11.5, 2.38, 1.72, -0.18),
        ],
        36,
        materials["skin"],
        root,
        cap_front=True,
        cap_back=True,
        extras={"semantic": "predator_body", "detail_class": "hero"},
    )

    head = loft_mesh(
        "LEVIATHAN_HEAD",
        [
            (8.4, 4.65, 3.75, 0.70),
            (11.2, 5.35, 3.65, 0.80),
            (13.7, 5.05, 3.15, 0.55),
            (15.5, 4.40, 2.55, 0.05),
            (16.6, 3.55, 1.80, -0.45),
        ],
        36,
        materials["skin"],
        root,
        cap_front=True,
        cap_back=True,
        extras={"semantic": "armored_skull"},
    )

    ellipse_disc(
        "LEVIATHAN_MOUTH_CAVITY",
        (0.0, 16.64, -0.82),
        (3.15, 1.18),
        materials["mouth"],
        root,
        40,
        {"semantic": "mouth_target", "attack_target": True},
    )

    jaw_joint = new_empty("LEVIATHAN_JAW_JOINT", root, (0.0, 10.8, -1.65), animatable=True)
    jaw_acc = MeshAccumulator()
    for side in (-1, 1):
        x = side * 2.6
        add_box_wedge(jaw_acc, (x, 3.0, -0.25), (0.54, 3.0, 0.50), (side * -0.18, 0.45, 0.18))
    add_box_wedge(jaw_acc, (0.0, 5.95, -0.25), (3.05, 0.48, 0.58), (0.42, 0.08, 0.16))
    jaw_acc.object(
        "LEVIATHAN_JAW_LOWER",
        materials["armor"],
        jaw_joint,
        smooth=True,
        extras={"semantic": "articulated_lower_jaw", "animatable": True},
    )

    teeth = MeshAccumulator()
    x_positions = (-2.75, -2.15, -1.55, -0.92, -0.31, 0.31, 0.92, 1.55, 2.15, 2.75)
    for index, x in enumerate(x_positions):
        length = 0.72 + (0.28 if abs(x) > 2.4 else 0.12 * ((index + 1) % 2))
        add_cone_between(teeth, (x, 16.88, 0.03), (x * 0.92, 17.18, -0.73 - length * 0.25), 0.16, 8)
        add_cone_between(teeth, (x, 16.92, -1.77), (x * 0.90, 17.20, -0.85 + length * 0.16), 0.15, 8)
    for side in (-1, 1):
        add_cone_between(teeth, (side * 3.08, 16.74, -0.10), (side * 2.72, 17.20, -1.35), 0.24, 9)
    teeth.object("LEVIATHAN_TEETH", materials["teeth"], root, smooth=True, extras={"semantic": "fangs"})

    eye_positions = {
        "LEVIATHAN_EYE_LEFT": (-4.22, 12.16, 2.05),
        "LEVIATHAN_EYE_RIGHT": (4.22, 12.16, 2.05),
    }
    for name, position in eye_positions.items():
        uv_sphere_mesh(
            name,
            position,
            (0.68, 0.48, 0.68),
            materials["eye"],
            root,
            24,
            12,
            {"semantic": "threat_eye", "glow": True},
        )

    pupils = MeshAccumulator()
    append_side_disc(pupils, -1, (-4.825, 12.22, 2.05), (0.17, 0.43), 24)
    append_side_disc(pupils, 1, (4.825, 12.22, 2.05), (0.17, 0.43), 24)
    pupils.object(
        "LEVIATHAN_EYE_PUPILS",
        materials["pupil"],
        root,
        smooth=True,
        extras={"semantic": "vertical_predator_pupils"},
    )

    armor = MeshAccumulator()
    for index, y in enumerate((7.5, 5.2, 2.7, 0.0, -2.9, -5.8, -8.4)):
        body_height = max(2.3, 4.25 - abs(y + 0.5) * 0.13)
        append_vertical_fin(armor, y, body_height - 0.06, 2.15 - index * 0.13, 1.75, 0.24)
    for side in (-1, 1):
        for index, y in enumerate((8.1, 5.4, 2.5, -0.6, -3.9, -6.8)):
            width = max(3.1, 4.9 - abs(y) * 0.16)
            append_side_scute(
                armor,
                side,
                y,
                0.55 + math.sin(index * 1.4) * 1.45,
                width,
                0.90,
                0.56,
                0.24,
            )
    for side in (-1, 1):
        add_cone_between(armor, (side * 3.65, 9.0, 2.8), (side * 5.55, 5.35, 5.75), 0.53, 11)
        add_cone_between(armor, (side * 4.02, 11.3, 2.65), (side * 5.15, 8.8, 4.15), 0.38, 10)
        add_cone_between(armor, (side * 4.00, 11.40, 2.78), (side * 4.78, 14.25, 3.32), 0.31, 10)
    armor.object(
        "LEVIATHAN_ARMOR_SCUTES",
        materials["armor"],
        root,
        smooth=False,
        extras={"semantic": "bone_armor_and_dorsal_ridge"},
    )

    bio = MeshAccumulator()
    for side in (-1, 1):
        for index, y in enumerate((9.4, 7.8, 5.9, 3.7, 1.2, -1.5, -4.2, -6.7, -8.8)):
            width = max(2.55, 4.95 - abs(y) * 0.17)
            z = 1.1 * math.sin(index * 1.23) - 0.3
            append_side_scute(
                bio,
                side,
                y,
                z,
                width + 0.18,
                0.30 + 0.07 * (index % 3),
                0.16,
                0.07,
            )
    for side in (-1, 1):
        for y in (8.2, 6.8, 5.4):
            width = 4.5 + (y - 5.4) * 0.17
            append_side_scute(bio, side, y, -0.45, width + 0.34, 0.46, 0.18, 0.045)
    bio.object(
        "LEVIATHAN_BIOLUMINESCENT_ORGANS",
        materials["bio"],
        root,
        smooth=True,
        extras={"semantic": "bioluminescent_lateral_line", "glow": True},
    )

    fin_left_joint = new_empty("LEVIATHAN_FIN_JOINT_LEFT", root, (-3.55, 1.5, -0.45), animatable=True)
    fin_right_joint = new_empty("LEVIATHAN_FIN_JOINT_RIGHT", root, (3.55, 1.5, -0.45), animatable=True)
    fin_left_joint.rotation_euler.y = math.radians(-10.0)
    fin_right_joint.rotation_euler.y = math.radians(10.0)
    fin_mesh("LEVIATHAN_FIN_LEFT", -1, materials["fin"], fin_left_joint)
    fin_mesh("LEVIATHAN_FIN_RIGHT", 1, materials["fin"], fin_right_joint)

    tendrils = MeshAccumulator()
    tendril_paths = [
        [(-2.2, 15.1, -1.8), (-3.6, 17.9, -2.4), (-5.0, 20.2, -3.2), (-5.8, 21.7, -2.7)],
        [(2.2, 15.1, -1.8), (3.6, 17.9, -2.4), (5.0, 20.2, -3.2), (5.8, 21.7, -2.7)],
        [(-1.1, 15.5, -2.25), (-1.8, 18.7, -3.1), (-2.1, 21.0, -4.0)],
        [(1.1, 15.5, -2.25), (1.8, 18.7, -3.1), (2.1, 21.0, -4.0)],
    ]
    for path_index, path in enumerate(tendril_paths):
        for point_index in range(len(path) - 1):
            taper = 0.18 * (1.0 - point_index / (len(path) + 1))
            add_cone_between(tendrils, path[point_index], path[point_index + 1], taper, 8)
    tendrils.object(
        "LEVIATHAN_SENSORY_TENDRILS",
        materials["fin"],
        root,
        smooth=True,
        extras={"semantic": "sensory_barbels"},
    )

    tail_01 = new_empty("LEVIATHAN_TAIL_JOINT_01", root, (0.0, -11.45, -0.18), animatable=True)
    loft_mesh(
        "LEVIATHAN_TAIL_SEGMENT_01",
        [(0.0, 2.45, 1.75, 0.0), (-2.4, 1.80, 1.30, 0.0), (-4.5, 1.28, 0.92, 0.0)],
        24,
        materials["skin"],
        tail_01,
        True,
        True,
        {"semantic": "articulated_tail"},
    )
    tail_02 = new_empty("LEVIATHAN_TAIL_JOINT_02", tail_01, (0.0, -4.45, 0.0), animatable=True)
    loft_mesh(
        "LEVIATHAN_TAIL_SEGMENT_02",
        [(0.0, 1.30, 0.94, 0.0), (-2.2, 0.94, 0.72, 0.0), (-4.1, 0.70, 0.52, 0.0)],
        20,
        materials["skin"],
        tail_02,
        True,
        True,
        {"semantic": "articulated_tail"},
    )
    tail_03 = new_empty("LEVIATHAN_TAIL_JOINT_03", tail_02, (0.0, -4.02, 0.0), animatable=True)
    loft_mesh(
        "LEVIATHAN_TAIL_SEGMENT_03",
        [(0.0, 0.72, 0.54, 0.0), (-1.8, 0.48, 0.38, 0.0), (-3.2, 0.30, 0.25, 0.0)],
        18,
        materials["skin"],
        tail_03,
        True,
        True,
        {"semantic": "articulated_tail"},
    )
    fluke_vertices = [
        (-0.24, -2.75, 0.0),
        (0.24, -2.75, 0.0),
        (-0.16, -4.5, 5.2),
        (0.16, -4.5, 5.2),
        (-0.13, -5.4, 2.0),
        (0.13, -5.4, 2.0),
        (-0.18, -4.5, -4.8),
        (0.18, -4.5, -4.8),
        (-0.12, -5.5, -1.7),
        (0.12, -5.5, -1.7),
    ]
    fluke_faces = [
        (0, 2, 4, 1),
        (1, 4, 3),
        (2, 3, 4),
        (0, 1, 8, 6),
        (1, 7, 8),
        (6, 8, 7),
        (0, 6, 7, 1),
        (2, 0, 1, 3),
        (4, 8, 1),
    ]
    mesh_object(
        "LEVIATHAN_TAIL_FLUKE",
        fluke_vertices,
        fluke_faces,
        materials["fin"],
        tail_03,
        smooth=True,
        extras={"semantic": "vertical_tail_fluke", "animatable": True},
    )

    scars = MeshAccumulator()
    for side in (-1, 1):
        width = side * 5.18
        for index in range(3):
            y = 8.2 - index * 0.62
            add_box_wedge(scars, (width, y, 0.4 - index * 0.34), (0.055, 0.34, 0.065), (0.0, 0.04, 0.0))
    scars.object(
        "LEVIATHAN_SCARS_AND_GILLS",
        materials["scar"],
        root,
        smooth=False,
        extras={"semantic": "gill_scars"},
    )

    body["runtime_role"] = "leviathan_visual"
    head["attack_direction"] = "local -Z after glTF conversion"
    return root


def descendants(root):
    result = []
    stack = [root]
    while stack:
        obj = stack.pop()
        result.append(obj)
        stack.extend(obj.children)
    return result


def export_model(root):
    OUTPUT_GLB.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in descendants(root):
        obj.hide_render = False
        obj.select_set(True)
    bpy.context.view_layer.objects.active = root
    bpy.ops.export_scene.gltf(
        filepath=str(OUTPUT_GLB),
        export_format="GLB",
        use_selection=True,
        export_materials="EXPORT",
        export_texcoords=True,
        export_normals=True,
        export_tangents=True,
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
        export_draco_texcoord_quantization=12,
        export_draco_color_quantization=8,
        export_draco_generic_quantization=12,
    )


def look_at(obj, target):
    direction = Vector(target) - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def add_area_light(name, location, energy, size, color, target=(0.0, 2.0, 0.0)):
    data = bpy.data.lights.new(name, "AREA")
    data.energy = energy
    data.shape = "DISK"
    data.size = size
    data.color = color
    obj = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = location
    look_at(obj, target)
    return obj


def render_preview(root):
    scene = bpy.context.scene
    try:
        scene.render.engine = "BLENDER_EEVEE_NEXT"
    except TypeError:
        scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.compression = 30
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.render.film_transparent = False

    world = bpy.data.worlds.new("Leviathan_Abyss_World")
    world.use_nodes = True
    background = world.node_tree.nodes.get("Background")
    background.inputs["Color"].default_value = (0.002, 0.012, 0.020, 1.0)
    background.inputs["Strength"].default_value = 0.32
    scene.world = world

    camera_data = bpy.data.cameras.new("LEVIATHAN_PREVIEW_CAMERA")
    camera = bpy.data.objects.new("LEVIATHAN_PREVIEW_CAMERA", camera_data)
    bpy.context.scene.collection.objects.link(camera)
    camera.location = (20.0, 42.0, 13.5)
    camera_data.lens = 59.0
    camera_data.sensor_width = 36.0
    look_at(camera, (0.0, 1.4, -0.2))
    scene.camera = camera

    add_area_light("LEV_PREVIEW_KEY", (-13.0, 22.0, 18.0), 4400, 13.0, (0.34, 0.85, 1.0))
    add_area_light("LEV_PREVIEW_FILL", (16.0, 10.0, 4.0), 2500, 11.0, (0.10, 0.36, 0.52))
    add_area_light("LEV_PREVIEW_RIM", (-9.0, -13.0, 10.0), 3300, 10.0, (0.15, 0.92, 0.82))
    add_area_light("LEV_PREVIEW_MOUTH", (0.0, 24.0, -4.0), 900, 5.0, (0.95, 0.18, 0.08), (0.0, 15.0, -1.0))

    floor_material = solid_material("LEV_PREVIEW_FLOOR", "#07151B", 0.88)
    floor_acc = MeshAccumulator()
    add_box_wedge(floor_acc, (0.0, 1.0, -5.2), (29.0, 30.0, 0.25), (0.0, 0.0, 0.0))
    floor_acc.object("LEV_PREVIEW_SEAFLOOR", floor_material, None, smooth=False)

    PREVIEW_PNG.parent.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(PREVIEW_PNG)
    bpy.ops.render.render(write_still=True)
    return PREVIEW_PNG


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def audit_export():
    reset_scene()
    bpy.ops.import_scene.gltf(filepath=str(OUTPUT_GLB), import_pack_images=False)
    objects = list(bpy.context.scene.objects)
    meshes = [obj for obj in objects if obj.type == "MESH"]
    names = {obj.name for obj in objects}
    corners = []
    mesh_stats = []
    for obj in meshes:
        corners.extend(obj.matrix_world @ Vector(corner) for corner in obj.bound_box)
        triangles = sum(max(0, len(poly.vertices) - 2) for poly in obj.data.polygons)
        mesh_stats.append(
            {
                "name": obj.name,
                "vertices": len(obj.data.vertices),
                "triangles": triangles,
                "materials": [slot.material.name if slot.material else None for slot in obj.material_slots],
                "uv_layers": [layer.name for layer in obj.data.uv_layers],
            }
        )
    minimum = Vector(tuple(min(corner[axis] for corner in corners) for axis in range(3)))
    maximum = Vector(tuple(max(corner[axis] for corner in corners) for axis in range(3)))
    dimensions = maximum - minimum
    return {
        "success": all(name in names for name in REQUIRED_NODES),
        "missing_required_nodes": sorted(set(REQUIRED_NODES) - names),
        "forward_axis_threejs": "-Z",
        "pivot": "root origin near centre of mass",
        "bounds_metres": {
            "minimum": [round(value, 3) for value in minimum],
            "maximum": [round(value, 3) for value in maximum],
            "dimensions": [round(value, 3) for value in dimensions],
        },
        "object_count": len(objects),
        "mesh_count": len(meshes),
        "vertices": sum(len(obj.data.vertices) for obj in meshes),
        "triangles": sum(sum(max(0, len(poly.vertices) - 2) for poly in obj.data.polygons) for obj in meshes),
        "material_count": len(bpy.data.materials),
        "materials": sorted(material.name for material in bpy.data.materials),
        "image_count": len(bpy.data.images),
        "images": [
            {"name": image.name, "size": list(image.size), "packed": image.packed_file is not None}
            for image in bpy.data.images
        ],
        "nodes": sorted(names),
        "mesh_stats": mesh_stats,
    }


def main():
    reset_scene()
    base_image, normal_image = build_skin_images()
    materials = {
        "skin": textured_skin_material(base_image, normal_image),
        "armor": solid_material("LEV_MAT_Bone_Armor", "#173B46", 0.48, 0.08),
        "fin": solid_material("LEV_MAT_Fin_Membrane", "#0B2832", 0.60, 0.0),
        "mouth": solid_material("LEV_MAT_Mouth", "#21090D", 0.82, 0.0),
        "teeth": solid_material("LEV_MAT_Teeth", "#C5D5C5", 0.52, 0.0),
        "eye": solid_material("LEV_MAT_Threat_Eye", "#D45A1F", 0.26, 0.0, "#FF541F", 5.5),
        "pupil": solid_material("LEV_MAT_Eye_Pupil", "#080304", 0.74, 0.0),
        "bio": solid_material("LEV_MAT_Bioluminescence", "#15A9B5", 0.32, 0.0, "#21E4E4", 4.0),
        "scar": solid_material("LEV_MAT_Scars", "#6A332E", 0.72, 0.0),
    }
    root = build_creature(materials)
    export_model(root)
    render_preview(root)
    verification = audit_export()
    report = {
        "asset": "Abyssal Rift Leviathan",
        "style": "Abyssal Signal",
        "blender_version": bpy.app.version_string,
        "output": str(OUTPUT_GLB),
        "bytes": OUTPUT_GLB.stat().st_size,
        "sha256": sha256(OUTPUT_GLB),
        "preview": str(PREVIEW_PNG),
        "required_nodes": REQUIRED_NODES,
        "verification": verification,
        "notes": [
            "The exported root faces local -Z in Three.js and has a centre-of-mass pivot.",
            "Jaw, paired fins and three tail joints are separate named transforms for cheap runtime animation.",
            "The skin uses a packed 1024x512 base-color map plus packed 1024x512 tangent-space normal map.",
            "The hero model uses Draco compression and contains no preview camera, light or seafloor.",
        ],
    }
    REPORT_JSON.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    if not verification["success"]:
        raise SystemExit(f"Missing required nodes: {verification['missing_required_nodes']}")
    print(f"Wrote {OUTPUT_GLB}")
    print(f"Wrote {REPORT_JSON}")
    print(f"Wrote {PREVIEW_PNG}")
    print(json.dumps(verification, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
