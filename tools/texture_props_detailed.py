import argparse
import csv
import hashlib
import json
import math
import shutil
import statistics
import sys
from collections import Counter, defaultdict, deque
from dataclasses import dataclass, field
from pathlib import Path

import bpy
from mathutils import Vector


STYLE_NAME = "Abyssal Signal — Structural v2"
ATLAS_SIZE = 256
TILES_PER_SIDE = 4
TILE_SIZE = ATLAS_SIZE // TILES_PER_SIDE
UV_GUTTER_PX = 5

ORGANIC_TOKENS = ("coral", "kelp", "plant", "growth", "biome")
GEOLOGY_TOKENS = (
    "stone",
    "basalt",
    "crystal",
    "lava",
    "shard",
    "blue_shar",
    "_shar_",
)
DERELICT_TOKENS = ("rust", "cracked", "derelict")

INTERFACE_TOKENS = ("screen", "console", "command", "holographic", "microscope")
CONTAINER_TOKENS = ("crate", "storage", "cabinet", "pod", "case")
MACHINERY_TOKENS = ("core", "generator", "arm", "reel", "microscope", "car")
ARCHITECTURE_TOKENS = ("portal", "ring", "platform", "pad", "conduit", "arch")
ENERGY_TOKENS = ("quantum", "teleport", "fusion", "core", "holographic", "stasis")


ROLE_TILES = {
    "primary": (0, 1),
    "ribbed_primary": (1,),
    "panel": (2, 3),
    "recess": (4,),
    "vent": (5,),
    "trim": (6,),
    "cable": (7,),
    "glass": (8,),
    "interface": (9,),
    "warning": (10,),
    "damage": (11,),
    "natural_body": (12,),
    "natural_tip": (13,),
    "signal_dim": (14,),
    "signal": (15,),
}

ROLE_MATERIAL = {
    "primary": 0,
    "ribbed_primary": 0,
    "natural_body": 0,
    "panel": 1,
    "recess": 1,
    "vent": 1,
    "trim": 1,
    "cable": 1,
    "glass": 1,
    "interface": 1,
    "warning": 1,
    "damage": 1,
    "natural_tip": 1,
    "signal_dim": 2,
    "signal": 2,
}


PALETTES = {
    "tech": [
        "#0D252E",
        "#123640",
        "#174B57",
        "#23616B",
        "#071216",
        "#172F36",
        "#66787B",
        "#172327",
        "#0A2630",
        "#125B68",
        "#E57B25",
        "#704126",
        "#153A40",
        "#2C6971",
        "#1D8596",
        "#31C7DC",
    ],
    "derelict": [
        "#17262A",
        "#203338",
        "#294047",
        "#33525A",
        "#090F12",
        "#17282A",
        "#849092",
        "#1B2528",
        "#163A3B",
        "#1F625A",
        "#B65A25",
        "#6B2E18",
        "#24383A",
        "#49605A",
        "#A13E1D",
        "#FF6A1A",
    ],
    "geology": [
        "#111A20",
        "#18262E",
        "#253541",
        "#376475",
        "#090F13",
        "#18252C",
        "#52646A",
        "#1A2428",
        "#122B34",
        "#158FAD",
        "#6B6A4C",
        "#4B554E",
        "#253541",
        "#35BDD0",
        "#158FAD",
        "#78E9F2",
    ],
    "organic": [
        "#0D2D2B",
        "#123E38",
        "#176152",
        "#23826A",
        "#071614",
        "#123B32",
        "#B7C2A8",
        "#18362F",
        "#123D3D",
        "#267A70",
        "#D07D65",
        "#A84E46",
        "#176152",
        "#79D6A5",
        "#229B85",
        "#44E0C2",
    ],
}


@dataclass
class Metrics:
    faces: list[int]
    area: float
    center: Vector
    normal: Vector
    coherence: float
    minimum: Vector
    maximum: Vector
    dims: Vector
    upper: float
    outwardness: float
    shape: str
    area_fraction: float
    size_fraction: float


@dataclass
class Region:
    index: int
    shell_index: int
    faces: list[int]
    metrics: Metrics
    shell_metrics: Metrics
    role: str = "primary"
    tile: int = 0
    material_index: int = 0
    projection_mode: str = ""


def parse_args():
    if "--" not in sys.argv:
        raise SystemExit("Pass script arguments after --")
    parser = argparse.ArgumentParser()
    parser.add_argument("audit_json")
    parser.add_argument("output_dir")
    parser.add_argument("report_json")
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--contains", default="")
    return parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def classify_model(name):
    lower = name.lower()
    if any(token in lower for token in ORGANIC_TOKENS):
        category = "organic"
    elif any(token in lower for token in GEOLOGY_TOKENS):
        category = "geology"
    elif any(token in lower for token in DERELICT_TOKENS):
        category = "derelict"
    else:
        category = "tech"

    if "biome" in lower:
        subtype = "biome"
    elif any(token in lower for token in INTERFACE_TOKENS):
        subtype = "interface"
    elif any(token in lower for token in CONTAINER_TOKENS):
        subtype = "container"
    elif any(token in lower for token in MACHINERY_TOKENS):
        subtype = "machinery"
    elif any(token in lower for token in ARCHITECTURE_TOKENS):
        subtype = "architecture"
    elif "crystal" in lower or "shard" in lower or "blue_shar" in lower:
        subtype = "crystal"
    elif "coral" in lower:
        subtype = "coral"
    elif "kelp" in lower:
        subtype = "kelp"
    else:
        subtype = "generic"
    return category, subtype


def hex_color(value):
    value = value.lstrip("#")
    return tuple(int(value[index : index + 2], 16) / 255.0 for index in (0, 2, 4))


def scale_color(color, factor):
    return tuple(max(0.0, min(1.0, channel * factor)) for channel in color)


def mix_color(a, b, amount):
    return tuple(a[i] * (1.0 - amount) + b[i] * amount for i in range(3))


class Canvas:
    def __init__(self, size):
        self.size = size
        self.pixels = [0.0] * (size * size * 4)

    def set(self, x, y, color):
        if not (0 <= x < self.size and 0 <= y < self.size):
            return
        offset = (y * self.size + x) * 4
        self.pixels[offset : offset + 4] = [color[0], color[1], color[2], 1.0]

    def fill_rect(self, x0, y0, x1, y1, color):
        for y in range(max(0, y0), min(self.size, y1)):
            for x in range(max(0, x0), min(self.size, x1)):
                self.set(x, y, color)

    def line(self, x0, y0, x1, y1, color, width=1):
        dx = abs(x1 - x0)
        dy = -abs(y1 - y0)
        sx = 1 if x0 < x1 else -1
        sy = 1 if y0 < y1 else -1
        error = dx + dy
        while True:
            half = width // 2
            self.fill_rect(x0 - half, y0 - half, x0 - half + width, y0 - half + width, color)
            if x0 == x1 and y0 == y1:
                break
            doubled = 2 * error
            if doubled >= dy:
                error += dy
                x0 += sx
            if doubled <= dx:
                error += dx
                y0 += sy


def draw_tile(canvas, tile_index, base_color):
    col = tile_index % TILES_PER_SIDE
    row = tile_index // TILES_PER_SIDE
    x0 = col * TILE_SIZE
    y0 = row * TILE_SIZE
    x1 = x0 + TILE_SIZE
    y1 = y0 + TILE_SIZE
    dark = scale_color(base_color, 0.48)
    shadow = scale_color(base_color, 0.70)
    light = mix_color(base_color, (1.0, 1.0, 1.0), 0.18)
    bright = mix_color(base_color, (1.0, 1.0, 1.0), 0.34)

    canvas.fill_rect(x0, y0, x1, y1, base_color)
    canvas.fill_rect(x0, y0, x1, y0 + 4, dark)
    canvas.fill_rect(x0, y1 - 4, x1, y1, dark)
    canvas.fill_rect(x0, y0, x0 + 4, y1, dark)
    canvas.fill_rect(x1 - 4, y0, x1, y1, dark)
    canvas.fill_rect(x0 + 4, y0 + 4, x1 - 4, y0 + 6, light)
    canvas.fill_rect(x0 + 4, y0 + 4, x0 + 6, y1 - 4, light)

    if tile_index == 0:
        canvas.fill_rect(x0 + 9, y0 + 10, x1 - 9, y1 - 10, scale_color(base_color, 0.94))
        for px, py in ((10, 10), (52, 10), (10, 52), (52, 52)):
            canvas.fill_rect(x0 + px, y0 + py, x0 + px + 3, y0 + py + 3, bright)
    elif tile_index == 1:
        for offset in (14, 27, 40, 53):
            canvas.fill_rect(x0 + 7, y0 + offset, x1 - 7, y0 + offset + 3, shadow)
            canvas.fill_rect(x0 + 7, y0 + offset + 3, x1 - 7, y0 + offset + 4, light)
    elif tile_index == 2:
        canvas.fill_rect(x0 + 9, y0 + 9, x1 - 9, y1 - 9, shadow)
        canvas.fill_rect(x0 + 13, y0 + 13, x1 - 13, y1 - 13, scale_color(base_color, 1.05))
        canvas.fill_rect(x0 + 30, y0 + 13, x0 + 34, y1 - 13, dark)
    elif tile_index == 3:
        canvas.fill_rect(x0 + 8, y0 + 8, x1 - 8, y1 - 8, scale_color(base_color, 0.82))
        canvas.fill_rect(x0 + 12, y0 + 12, x1 - 12, y1 - 12, base_color)
        for px, py in ((12, 12), (48, 12), (12, 48), (48, 48)):
            canvas.fill_rect(x0 + px, y0 + py, x0 + px + 4, y0 + py + 4, bright)
    elif tile_index == 4:
        canvas.fill_rect(x0 + 7, y0 + 7, x1 - 7, y1 - 7, dark)
        canvas.fill_rect(x0 + 13, y0 + 13, x1 - 13, y1 - 13, scale_color(base_color, 0.63))
        canvas.fill_rect(x0 + 18, y0 + 18, x1 - 18, y1 - 18, scale_color(base_color, 0.80))
    elif tile_index == 5:
        canvas.fill_rect(x0 + 7, y0 + 8, x1 - 7, y1 - 8, dark)
        for offset in range(12, 54, 7):
            canvas.fill_rect(x0 + 10, y0 + offset, x1 - 10, y0 + offset + 3, light)
    elif tile_index == 6:
        for offset in range(9, 58, 8):
            canvas.fill_rect(x0 + offset, y0 + 6, x0 + offset + 3, y1 - 6, light if offset % 16 else shadow)
        canvas.fill_rect(x0 + 6, y0 + 29, x1 - 6, y0 + 35, bright)
    elif tile_index == 7:
        canvas.fill_rect(x0 + 7, y0 + 7, x1 - 7, y1 - 7, shadow)
        for offset in (14, 28, 42):
            canvas.fill_rect(x0 + 6, y0 + offset, x1 - 6, y0 + offset + 5, bright)
        canvas.fill_rect(x0 + 28, y0 + 7, x0 + 36, y1 - 7, dark)
    elif tile_index == 8:
        canvas.fill_rect(x0 + 7, y0 + 7, x1 - 7, y1 - 7, dark)
        glass = mix_color(base_color, (0.20, 0.85, 0.95), 0.34)
        canvas.fill_rect(x0 + 12, y0 + 12, x1 - 12, y1 - 12, glass)
        canvas.line(x0 + 14, y0 + 48, x0 + 48, y0 + 14, light, 2)
        canvas.line(x0 + 24, y0 + 52, x0 + 52, y0 + 24, light, 1)
    elif tile_index == 9:
        canvas.fill_rect(x0 + 7, y0 + 7, x1 - 7, y1 - 7, dark)
        for offset in range(12, 54, 6):
            canvas.fill_rect(x0 + 11, y0 + offset, x1 - 11, y0 + offset + 2, bright)
        canvas.fill_rect(x0 + 28, y0 + 12, x0 + 34, y1 - 12, base_color)
    elif tile_index == 10:
        canvas.fill_rect(x0 + 5, y0 + 5, x1 - 5, y1 - 5, dark)
        for start in range(-48, 80, 16):
            for offset in range(7):
                canvas.line(
                    x0 + start + offset,
                    y0 + 7,
                    x0 + start + 42 + offset,
                    y1 - 7,
                    base_color,
                    1,
                )
    elif tile_index == 11:
        canvas.fill_rect(x0 + 5, y0 + 5, x1 - 5, y1 - 5, shadow)
        chips = ((11, 13), (18, 42), (25, 20), (32, 50), (39, 29), (47, 14), (51, 44))
        for index, (px, py) in enumerate(chips):
            size = 3 + (index % 3)
            canvas.fill_rect(x0 + px, y0 + py, x0 + px + size, y0 + py + size, dark)
        canvas.line(x0 + 12, y0 + 49, x0 + 26, y0 + 32, light, 2)
        canvas.line(x0 + 26, y0 + 32, x0 + 43, y0 + 37, light, 2)
    elif tile_index == 12:
        for offset in (13, 22, 35, 47, 55):
            canvas.line(x0 + 5, y0 + offset, x1 - 5, y0 + offset - 4, shadow, 2)
        canvas.fill_rect(x0 + 8, y0 + 28, x1 - 8, y0 + 31, light)
    elif tile_index == 13:
        canvas.line(x0 + 31, y0 + 7, x0 + 31, y1 - 7, bright, 3)
        canvas.line(x0 + 31, y0 + 22, x0 + 13, y0 + 12, light, 2)
        canvas.line(x0 + 31, y0 + 30, x0 + 51, y0 + 18, light, 2)
        canvas.line(x0 + 31, y0 + 40, x0 + 15, y0 + 52, light, 2)
        for px, py in ((12, 12), (49, 17), (14, 50), (45, 47)):
            canvas.fill_rect(x0 + px, y0 + py, x0 + px + 5, y0 + py + 5, bright)
    elif tile_index == 14:
        canvas.fill_rect(x0 + 7, y0 + 7, x1 - 7, y1 - 7, dark)
        canvas.fill_rect(x0 + 13, y0 + 25, x1 - 13, y0 + 39, base_color)
        for px in (16, 27, 38, 49):
            canvas.fill_rect(x0 + px, y0 + 29, x0 + px + 5, y0 + 35, bright)
    elif tile_index == 15:
        canvas.fill_rect(x0 + 6, y0 + 6, x1 - 6, y1 - 6, dark)
        canvas.fill_rect(x0 + 10, y0 + 10, x1 - 10, y1 - 10, base_color)
        canvas.fill_rect(x0 + 17, y0 + 17, x1 - 17, y1 - 17, bright)
        canvas.fill_rect(x0 + 23, y0 + 23, x1 - 23, y1 - 23, base_color)
        canvas.fill_rect(x0 + 29, y0 + 12, x0 + 35, y1 - 12, bright)
        canvas.fill_rect(x0 + 12, y0 + 29, x1 - 12, y0 + 35, bright)


def create_atlas(category, subtype):
    palette = list(PALETTES[category])
    if category == "organic" and subtype == "coral":
        palette[12] = "#26343A"
        palette[13] = "#D07D65"
        palette[14] = "#A84E46"
        palette[15] = "#44E0C2"
    elif category == "organic" and subtype == "biome":
        palette[8] = "#174F59"
        palette[9] = "#238A91"
        palette[12] = "#163C37"
        palette[13] = "#54A982"
    canvas = Canvas(ATLAS_SIZE)
    for tile_index, color_value in enumerate(palette):
        draw_tile(canvas, tile_index, hex_color(color_value))
    image = bpy.data.images.new(
        name=f"AS2_{category}_{subtype}_Structural_Atlas_256",
        width=ATLAS_SIZE,
        height=ATLAS_SIZE,
        alpha=True,
        float_buffer=False,
    )
    image.colorspace_settings.name = "sRGB"
    image.pixels.foreach_set(canvas.pixels)
    image.pack()
    return image


def principled_input(node, *names):
    for name in names:
        socket = node.inputs.get(name)
        if socket is not None:
            return socket
    return None


def create_textured_material(name, image, metallic, roughness, emission_strength=0.0):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    nodes = material.node_tree.nodes
    links = material.node_tree.links
    nodes.clear()
    output = nodes.new("ShaderNodeOutputMaterial")
    shader = nodes.new("ShaderNodeBsdfPrincipled")
    texture = nodes.new("ShaderNodeTexImage")
    texture.image = image
    texture.interpolation = "Closest"
    texture.extension = "CLIP"
    links.new(texture.outputs["Color"], principled_input(shader, "Base Color"))
    principled_input(shader, "Metallic").default_value = metallic
    principled_input(shader, "Roughness").default_value = roughness
    if emission_strength > 0:
        emission = principled_input(shader, "Emission Color", "Emission")
        strength = principled_input(shader, "Emission Strength")
        if emission is not None:
            links.new(texture.outputs["Color"], emission)
        if strength is not None:
            strength.default_value = emission_strength
    links.new(shader.outputs["BSDF"], output.inputs["Surface"])
    return material


def create_materials(category, image):
    if category == "tech":
        base_values = (0.54, 0.50)
        detail_values = (0.80, 0.34)
    elif category == "derelict":
        base_values = (0.42, 0.68)
        detail_values = (0.66, 0.46)
    elif category == "geology":
        base_values = (0.02, 0.82)
        detail_values = (0.04, 0.48)
    else:
        base_values = (0.01, 0.68)
        detail_values = (0.02, 0.50)
    return (
        create_textured_material(f"AS2_{category}_Base", image, *base_values),
        create_textured_material(f"AS2_{category}_Detail", image, *detail_values),
        create_textured_material(f"AS2_{category}_Signal", image, 0.04, 0.24, 1.9),
    )


def mesh_bounds(mesh):
    if not mesh.vertices:
        return Vector((-0.5, -0.5, -0.5)), Vector((0.5, 0.5, 0.5))
    minimum = Vector((math.inf, math.inf, math.inf))
    maximum = Vector((-math.inf, -math.inf, -math.inf))
    for vertex in mesh.vertices:
        for axis in range(3):
            minimum[axis] = min(minimum[axis], vertex.co[axis])
            maximum[axis] = max(maximum[axis], vertex.co[axis])
    return minimum, maximum


def connected_shells(mesh):
    vertex_count = len(mesh.vertices)
    parent = list(range(vertex_count))
    rank = [0] * vertex_count

    def find(value):
        while parent[value] != value:
            parent[value] = parent[parent[value]]
            value = parent[value]
        return value

    def union(a, b):
        root_a = find(a)
        root_b = find(b)
        if root_a == root_b:
            return
        if rank[root_a] < rank[root_b]:
            parent[root_a] = root_b
        elif rank[root_a] > rank[root_b]:
            parent[root_b] = root_a
        else:
            parent[root_b] = root_a
            rank[root_a] += 1

    for edge in mesh.edges:
        union(edge.vertices[0], edge.vertices[1])

    shells = defaultdict(list)
    for polygon in mesh.polygons:
        root = find(polygon.vertices[0])
        shells[root].append(polygon.index)
    return sorted(shells.values(), key=len, reverse=True)


def compute_metrics(mesh, face_indices, global_minimum, global_maximum, total_area):
    area = 0.0
    weighted_center = Vector((0.0, 0.0, 0.0))
    weighted_normal = Vector((0.0, 0.0, 0.0))
    minimum = Vector((math.inf, math.inf, math.inf))
    maximum = Vector((-math.inf, -math.inf, -math.inf))

    for face_index in face_indices:
        polygon = mesh.polygons[face_index]
        polygon_area = max(polygon.area, 1e-12)
        area += polygon_area
        weighted_center += polygon.center * polygon_area
        weighted_normal += polygon.normal * polygon_area
        for vertex_index in polygon.vertices:
            coordinate = mesh.vertices[vertex_index].co
            for axis in range(3):
                minimum[axis] = min(minimum[axis], coordinate[axis])
                maximum[axis] = max(maximum[axis], coordinate[axis])

    center = weighted_center / max(area, 1e-12)
    normal_length = weighted_normal.length
    normal = weighted_normal.normalized() if normal_length > 1e-12 else Vector((0.0, 0.0, 1.0))
    coherence = min(1.0, normal_length / max(area, 1e-12))
    dims = maximum - minimum
    sorted_dims = sorted((max(dims[0], 1e-12), max(dims[1], 1e-12), max(dims[2], 1e-12)), reverse=True)
    largest, middle, smallest = sorted_dims
    if middle / largest < 0.22 and smallest / largest < 0.12:
        shape = "rod"
    elif smallest / largest < 0.14 and middle / largest >= 0.20 and coherence > 0.48:
        shape = "plate"
    else:
        shape = "bulky"

    global_dims = global_maximum - global_minimum
    global_diagonal = max(global_dims.length, 1e-12)
    upper = (center.z - global_minimum.z) / max(global_dims.z, 1e-12)
    global_center = (global_minimum + global_maximum) * 0.5
    radial = center - global_center
    outwardness = normal.dot(radial.normalized()) if radial.length > 1e-12 else 0.0
    return Metrics(
        faces=face_indices,
        area=area,
        center=center,
        normal=normal,
        coherence=coherence,
        minimum=minimum,
        maximum=maximum,
        dims=dims,
        upper=max(0.0, min(1.0, upper)),
        outwardness=outwardness,
        shape=shape,
        area_fraction=area / max(total_area, 1e-12),
        size_fraction=dims.length / global_diagonal,
    )


def segment_planar_patches(mesh, face_indices, category, global_diagonal):
    face_count = len(face_indices)
    if face_count < (170 if category in ("tech", "derelict") else 320) or face_count > 50000:
        return [face_indices]

    edge_faces = defaultdict(list)
    for face_index in face_indices:
        vertices = mesh.polygons[face_index].vertices
        for index in range(len(vertices)):
            a = vertices[index]
            b = vertices[(index + 1) % len(vertices)]
            edge_faces[(min(a, b), max(a, b))].append(face_index)

    adjacency = defaultdict(list)
    for adjacent_faces in edge_faces.values():
        if len(adjacent_faces) == 2:
            a, b = adjacent_faces
            adjacency[a].append(b)
            adjacency[b].append(a)

    threshold = math.cos(math.radians(24.0 if category in ("tech", "derelict") else 42.0))
    plane_tolerance = global_diagonal * (0.018 if category in ("tech", "derelict") else 0.035)
    remaining = set(face_indices)
    patches = []

    while remaining:
        seed = remaining.pop()
        seed_polygon = mesh.polygons[seed]
        seed_normal = seed_polygon.normal.copy()
        seed_center = seed_polygon.center.copy()
        patch = [seed]
        queue = deque([seed])
        while queue:
            current = queue.popleft()
            for neighbor in adjacency.get(current, ()):
                if neighbor not in remaining:
                    continue
                polygon = mesh.polygons[neighbor]
                normal_match = seed_normal.dot(polygon.normal) >= threshold
                plane_distance = abs((polygon.center - seed_center).dot(seed_normal))
                if normal_match and plane_distance <= plane_tolerance:
                    remaining.remove(neighbor)
                    patch.append(neighbor)
                    queue.append(neighbor)
        patches.append(patch)

    minimum_faces = max(12, int(face_count * 0.002))
    patches.sort(key=len, reverse=True)
    kept = [patch for patch in patches if len(patch) >= minimum_faces][:24]
    kept_ids = {id(patch) for patch in kept}
    merged = []
    for patch in patches:
        if id(patch) not in kept_ids:
            merged.extend(patch)
    if merged:
        kept.append(merged)
    return kept or [face_indices]


def initial_shell_role(category, subtype, metrics):
    micro = metrics.size_fraction < 0.04 or metrics.area_fraction < 0.0007
    major = metrics.size_fraction > 0.24 or metrics.area_fraction > 0.012

    if category in ("tech", "derelict"):
        if metrics.upper < 0.13 and metrics.normal.z < 0.25:
            return "recess"
        if metrics.shape == "rod":
            return "cable" if not major else "ribbed_primary"
        if metrics.shape == "plate":
            return "panel"
        if micro:
            return "trim"
        return "primary"

    if subtype == "crystal":
        if metrics.shape == "rod" or metrics.upper > 0.66:
            return "natural_tip"
        return "natural_body"
    if subtype == "kelp":
        return "natural_tip" if metrics.shape == "rod" or metrics.upper > 0.58 else "natural_body"
    if subtype == "coral":
        return "natural_tip" if metrics.shape != "bulky" else "natural_body"
    if subtype == "biome" and metrics.shape == "plate" and metrics.coherence > 0.60:
        return "glass"
    return "natural_body" if major or metrics.shape == "bulky" else "natural_tip"


def build_regions(mesh, category, subtype):
    global_minimum, global_maximum = mesh_bounds(mesh)
    global_diagonal = max((global_maximum - global_minimum).length, 1e-12)
    total_area = sum(max(polygon.area, 0.0) for polygon in mesh.polygons)
    shells = connected_shells(mesh)
    regions = []
    shell_metrics_list = []

    for shell_index, shell_faces in enumerate(shells):
        shell_metrics = compute_metrics(
            mesh,
            shell_faces,
            global_minimum,
            global_maximum,
            total_area,
        )
        shell_metrics_list.append(shell_metrics)
        shell_role = initial_shell_role(category, subtype, shell_metrics)
        patches = segment_planar_patches(mesh, shell_faces, category, global_diagonal)

        for patch_faces in patches:
            patch_metrics = compute_metrics(
                mesh,
                patch_faces,
                global_minimum,
                global_maximum,
                total_area,
            )
            role = shell_role
            patch_share = patch_metrics.area / max(shell_metrics.area, 1e-12)
            if category in ("tech", "derelict"):
                if patch_metrics.normal.z < -0.45 and patch_metrics.upper < 0.65:
                    role = "recess"
                elif patch_metrics.coherence > 0.82 and patch_metrics.shape == "plate":
                    role = "panel"
                elif patch_share < 0.045 and patch_metrics.area_fraction < 0.006:
                    role = "trim"
                elif shell_role == "primary" and patch_metrics.coherence < 0.42:
                    role = "ribbed_primary"
            elif subtype == "crystal" and patch_metrics.upper > 0.58 and patch_share < 0.55:
                role = "natural_tip"

            regions.append(
                Region(
                    index=len(regions),
                    shell_index=shell_index,
                    faces=patch_faces,
                    metrics=patch_metrics,
                    shell_metrics=shell_metrics,
                    role=role,
                )
            )
    return regions, shells, shell_metrics_list, total_area


def assign_semantic_roles(regions, category, subtype, name, total_area):
    lower = name.lower()
    high_energy = any(token in lower for token in ENERGY_TOKENS)

    if category in ("tech", "derelict"):
        if subtype in ("interface", "container", "biome"):
            interface_candidates = [
                region
                for region in regions
                if region.role == "panel"
                and region.metrics.upper > 0.38
                and region.metrics.coherence > 0.72
                and region.metrics.area_fraction < 0.035
            ]
            interface_candidates.sort(
                key=lambda region: (
                    region.metrics.upper
                    + region.metrics.coherence
                    - region.metrics.area_fraction * 8.0
                ),
                reverse=True,
            )
            interface_budget = total_area * (0.06 if subtype == "interface" else 0.025)
            used = 0.0
            for region in interface_candidates:
                if used + region.metrics.area > interface_budget * 1.25:
                    continue
                region.role = "interface" if subtype != "biome" else "glass"
                used += region.metrics.area
                if used >= interface_budget * 0.70:
                    break

        signal_budget = total_area * (
            0.045 if high_energy or subtype == "interface" else (0.012 if category == "derelict" else 0.018)
        )
        candidates = [
            region
            for region in regions
            if region.role in ("trim", "panel", "interface", "cable")
            and region.metrics.area <= signal_budget * 0.80
        ]
        candidates.sort(
            key=lambda region: (
                region.metrics.upper * 1.8
                + region.metrics.coherence * 0.8
                + (0.7 if region.metrics.shape == "plate" else 0.0)
                + (0.5 if region.role == "interface" else 0.0)
                - region.metrics.area_fraction * 35.0
            ),
            reverse=True,
        )
        used = 0.0
        for region in candidates:
            if used + region.metrics.area > signal_budget * 1.20:
                continue
            region.role = "signal" if used < signal_budget * 0.55 else "signal_dim"
            used += region.metrics.area
            if used >= signal_budget * 0.88:
                break

        warning_budget = total_area * (0.012 if category == "derelict" else 0.020)
        warning_candidates = [
            region
            for region in regions
            if region.role in ("panel", "trim", "cable")
            and 0.22 < region.metrics.upper < 0.86
            and region.metrics.area <= warning_budget * 0.75
        ]
        warning_candidates.sort(
            key=lambda region: (
                region.metrics.coherence
                + (0.5 if region.metrics.shape in ("plate", "rod") else 0.0)
                - region.metrics.area_fraction * 25.0
            ),
            reverse=True,
        )
        used = 0.0
        for region in warning_candidates:
            if used + region.metrics.area > warning_budget:
                continue
            region.role = "warning"
            used += region.metrics.area
            if used >= warning_budget * 0.65:
                break

        if category == "derelict":
            damage_budget = total_area * 0.12
            damage_candidates = [
                region
                for region in regions
                if region.role in ("trim", "recess", "ribbed_primary", "panel")
            ]
            damage_candidates.sort(
                key=lambda region: (
                    (1.0 - region.metrics.coherence) * 1.4
                    + (1.0 - region.metrics.outwardness) * 0.5
                    + (0.5 if region.metrics.upper < 0.55 else 0.0)
                ),
                reverse=True,
            )
            used = 0.0
            for region in damage_candidates:
                if used + region.metrics.area > damage_budget * 1.15:
                    continue
                region.role = "damage"
                used += region.metrics.area
                if used >= damage_budget * 0.80:
                    break
    else:
        if subtype == "crystal":
            tip_budget = total_area * 0.46
        elif subtype == "coral":
            tip_budget = total_area * 0.30
        elif subtype == "kelp":
            tip_budget = total_area * 0.38
        elif subtype == "biome":
            tip_budget = total_area * 0.18
        elif category == "geology":
            tip_budget = total_area * 0.12
        else:
            tip_budget = total_area * 0.22

        tip_candidates = [
            region
            for region in regions
            if region.role == "natural_body"
            and region.metrics.area <= tip_budget * 0.32
            and region.metrics.upper > 0.12
        ]
        tip_candidates.sort(
            key=lambda region: (
                region.metrics.upper * 1.25
                + (0.65 if region.metrics.shape == "rod" else 0.0)
                + (0.30 if region.metrics.shape == "plate" else 0.0)
                + (1.0 - min(1.0, region.metrics.area_fraction * 18.0))
                + (1.0 - region.metrics.coherence) * (0.45 if subtype == "coral" else 0.15)
            ),
            reverse=True,
        )
        used = sum(
            region.metrics.area for region in regions if region.role == "natural_tip"
        )
        for region in tip_candidates:
            if used + region.metrics.area > tip_budget * 1.08:
                continue
            region.role = "natural_tip"
            used += region.metrics.area
            if used >= tip_budget * 0.88:
                break

        signal_budget = total_area * (0.035 if subtype == "crystal" else 0.015)
        candidates = [
            region
            for region in regions
            if region.role == "natural_tip"
            and region.metrics.area <= signal_budget * 0.75
            and region.metrics.upper > 0.45
        ]
        candidates.sort(
            key=lambda region: (
                region.metrics.upper * 1.6
                + (1.0 - region.metrics.area_fraction * 30.0)
                + (0.4 if region.metrics.shape == "rod" else 0.0)
            ),
            reverse=True,
        )
        used = 0.0
        for region in candidates:
            if used + region.metrics.area > signal_budget * 1.15:
                continue
            region.role = "signal" if subtype == "crystal" else "signal_dim"
            used += region.metrics.area
            if used >= signal_budget * 0.75:
                break

    for region in regions:
        variants = ROLE_TILES[region.role]
        region.tile = variants[(region.shell_index + region.index) % len(variants)]
        region.material_index = ROLE_MATERIAL[region.role]


def projection_basis(region):
    metrics = region.metrics
    shell = region.shell_metrics
    if metrics.coherence > 0.68 and len(region.faces) >= 3:
        normal = metrics.normal.normalized()
        reference = Vector((0.0, 0.0, 1.0)) if abs(normal.z) < 0.88 else Vector((1.0, 0.0, 0.0))
        axis_u = normal.cross(reference)
        if axis_u.length < 1e-8:
            reference = Vector((0.0, 1.0, 0.0))
            axis_u = normal.cross(reference)
        axis_u.normalize()
        axis_v = normal.cross(axis_u).normalized()
        return axis_u, axis_v, "local_planar"

    dims = shell.dims if shell.shape in ("rod", "plate") else metrics.dims
    axes = sorted(range(3), key=lambda axis: dims[axis], reverse=True)
    if shell.shape == "rod":
        u_index, v_index = axes[1], axes[0]
        mode = "rod_box"
    else:
        u_index, v_index = axes[0], axes[1]
        mode = "dominant_box"
    axis_u = Vector((1.0 if u_index == 0 else 0.0, 1.0 if u_index == 1 else 0.0, 1.0 if u_index == 2 else 0.0))
    axis_v = Vector((1.0 if v_index == 0 else 0.0, 1.0 if v_index == 1 else 0.0, 1.0 if v_index == 2 else 0.0))
    return axis_u, axis_v, mode


def create_structural_uv(mesh, regions):
    while mesh.uv_layers:
        mesh.uv_layers.remove(mesh.uv_layers[0])
    uv_layer = mesh.uv_layers.new(name="UV_AbyssalStructural")

    for region in regions:
        axis_u, axis_v, mode = projection_basis(region)
        region.projection_mode = mode
        minimum_u = math.inf
        maximum_u = -math.inf
        minimum_v = math.inf
        maximum_v = -math.inf

        for face_index in region.faces:
            polygon = mesh.polygons[face_index]
            for vertex_index in polygon.vertices:
                coordinate = mesh.vertices[vertex_index].co
                projected_u = coordinate.dot(axis_u)
                projected_v = coordinate.dot(axis_v)
                minimum_u = min(minimum_u, projected_u)
                maximum_u = max(maximum_u, projected_u)
                minimum_v = min(minimum_v, projected_v)
                maximum_v = max(maximum_v, projected_v)

        span_u = max(maximum_u - minimum_u, 1e-12)
        span_v = max(maximum_v - minimum_v, 1e-12)
        tile_col = region.tile % TILES_PER_SIDE
        tile_row = region.tile // TILES_PER_SIDE
        u0 = (tile_col * TILE_SIZE + UV_GUTTER_PX + 0.5) / ATLAS_SIZE
        u1 = ((tile_col + 1) * TILE_SIZE - UV_GUTTER_PX - 0.5) / ATLAS_SIZE
        v0 = (tile_row * TILE_SIZE + UV_GUTTER_PX + 0.5) / ATLAS_SIZE
        v1 = ((tile_row + 1) * TILE_SIZE - UV_GUTTER_PX - 0.5) / ATLAS_SIZE

        for face_index in region.faces:
            polygon = mesh.polygons[face_index]
            polygon.material_index = region.material_index
            for loop_index in polygon.loop_indices:
                vertex_index = mesh.loops[loop_index].vertex_index
                coordinate = mesh.vertices[vertex_index].co
                normalized_u = (coordinate.dot(axis_u) - minimum_u) / span_u
                normalized_v = (coordinate.dot(axis_v) - minimum_v) / span_v
                uv_layer.data[loop_index].uv = (
                    u0 + normalized_u * (u1 - u0),
                    v0 + normalized_v * (v1 - v0),
                )

    mesh.uv_layers.active = uv_layer
    uv_layer.active_render = True


def apply_materials(mesh, materials):
    mesh.materials.clear()
    for material in materials:
        mesh.materials.append(material)


def export_glb(path, export_normals=True):
    bpy.ops.export_scene.gltf(
        filepath=str(path),
        export_format="GLB",
        export_materials="EXPORT",
        export_texcoords=True,
        export_normals=export_normals,
        export_tangents=False,
        export_cameras=False,
        export_lights=False,
        export_animations=False,
        export_skins=False,
        export_morph=False,
        export_attributes=False,
        export_yup=True,
        export_image_format="AUTO",
        export_image_add_webp=False,
        export_unused_images=False,
        export_unused_textures=False,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=10,
        export_draco_position_quantization=14,
        export_draco_normal_quantization=10,
        export_draco_texcoord_quantization=12,
        export_draco_color_quantization=8,
        export_draco_generic_quantization=12,
    )


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def output_name(source):
    return f"{source.stem}_structural_textured.glb"


def role_summary(regions, total_area):
    totals = defaultdict(float)
    for region in regions:
        totals[region.role] += region.metrics.area
    return {
        role: round(area / max(total_area, 1e-12), 5)
        for role, area in sorted(totals.items())
    }


def process_model(source, output_dir):
    reset_scene()
    bpy.ops.import_scene.gltf(filepath=str(source), import_pack_images=False)
    category, subtype = classify_model(source.name)
    image = create_atlas(category, subtype)
    materials = create_materials(category, image)
    mesh_objects = [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]
    if not mesh_objects:
        raise RuntimeError("No mesh objects imported")

    total_regions = 0
    total_shells = 0
    total_vertices = 0
    total_triangles = 0
    role_totals = defaultdict(float)
    projection_modes = Counter()

    for obj in mesh_objects:
        mesh = obj.data
        regions, shells, _shell_metrics, total_area = build_regions(mesh, category, subtype)
        assign_semantic_roles(regions, category, subtype, source.name, total_area)
        apply_materials(mesh, materials)
        create_structural_uv(mesh, regions)
        total_regions += len(regions)
        total_shells += len(shells)
        total_vertices += len(mesh.vertices)
        total_triangles += sum(max(0, len(polygon.vertices) - 2) for polygon in mesh.polygons)
        for role, share in role_summary(regions, total_area).items():
            role_totals[role] += share
        projection_modes.update(region.projection_mode for region in regions)

    output = output_dir / output_name(source)
    export_glb(output, export_normals=True)
    source_bytes = source.stat().st_size
    output_bytes = output.stat().st_size
    ratio = output_bytes / source_bytes if source_bytes else None

    if ratio is not None and ratio > 2.0:
        # First compact fallback: collapse the detail primitive into the base primitive.
        for obj in mesh_objects:
            mesh = obj.data
            for polygon in mesh.polygons:
                if polygon.material_index == 1:
                    polygon.material_index = 0
        export_glb(output, export_normals=True)
        output_bytes = output.stat().st_size
        ratio = output_bytes / source_bytes

    if ratio is not None and ratio > 2.0:
        # The sources contain no normals; this final fallback preserves geometry and UV.
        export_glb(output, export_normals=False)
        output_bytes = output.stat().st_size
        ratio = output_bytes / source_bytes

    return {
        "source": str(source),
        "output": str(output),
        "style": STYLE_NAME,
        "category": category,
        "subtype": subtype,
        "mesh_objects": len(mesh_objects),
        "shells": total_shells,
        "regions": total_regions,
        "role_area_shares": dict(sorted(role_totals.items())),
        "projection_modes": dict(projection_modes),
        "vertices": total_vertices,
        "triangles": total_triangles,
        "uv_map": "UV_AbyssalStructural",
        "atlas": f"{ATLAS_SIZE}x{ATLAS_SIZE} embedded structural PNG",
        "materials": [material.name for material in materials],
        "source_bytes": source_bytes,
        "output_bytes": output_bytes,
        "size_ratio": round(ratio, 4) if ratio is not None else None,
        "within_2x": ratio is not None and ratio <= 2.0,
        "sha256": sha256(output),
    }


def clone_cached_result(source, output_dir, cached):
    output = output_dir / output_name(source)
    shutil.copy2(cached["output"], output)
    result = dict(cached)
    result["source"] = str(source)
    result["output"] = str(output)
    result["source_bytes"] = source.stat().st_size
    result["output_bytes"] = output.stat().st_size
    result["size_ratio"] = round(result["output_bytes"] / result["source_bytes"], 4)
    result["within_2x"] = result["size_ratio"] <= 2.0
    result["sha256"] = sha256(output)
    result["duplicate_of"] = cached["source"]
    return result


def write_csv(report, path):
    fields = [
        "source",
        "output",
        "category",
        "subtype",
        "shells",
        "regions",
        "vertices",
        "triangles",
        "uv_map",
        "atlas",
        "source_bytes",
        "output_bytes",
        "size_ratio",
        "within_2x",
        "sha256",
        "duplicate_of",
        "error",
    ]
    with path.open("w", newline="", encoding="utf-8-sig") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(report["models"])


def main():
    args = parse_args()
    audit_path = Path(args.audit_json)
    output_dir = Path(args.output_dir)
    report_path = Path(args.report_json)
    output_dir.mkdir(parents=True, exist_ok=True)
    report_path.parent.mkdir(parents=True, exist_ok=True)

    audit = json.loads(audit_path.read_text(encoding="utf-8"))
    sources = [Path(item["source"]) for item in audit["models"] if "error" not in item]
    if args.contains:
        sources = [path for path in sources if args.contains.lower() in path.name.lower()]
    if args.limit:
        sources = sources[: args.limit]

    report = {
        "style": STYLE_NAME,
        "blender_version": bpy.app.version_string,
        "atlas_size": ATLAS_SIZE,
        "model_count": len(sources),
        "models": [],
    }
    cache = {}

    for index, source in enumerate(sources, 1):
        print(f"[{index}/{len(sources)}] Structural texturing {source.name}")
        try:
            source_hash = sha256(source)
            if source_hash in cache:
                result = clone_cached_result(source, output_dir, cache[source_hash])
                print(f"  -> duplicate reused: {Path(result['output']).name}")
            else:
                result = process_model(source, output_dir)
                cache[source_hash] = result
                print(
                    f"  -> {Path(result['output']).name}: "
                    f"{result['shells']} shells, {result['regions']} regions, "
                    f"{result['output_bytes']} bytes ({result['size_ratio']:.3f}x)"
                )
            report["models"].append(result)
        except Exception as exc:
            print(f"  !! {type(exc).__name__}: {exc}")
            report["models"].append(
                {
                    "source": str(source),
                    "error": f"{type(exc).__name__}: {exc}",
                }
            )

    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    write_csv(report, report_path.with_suffix(".csv"))
    failures = [item for item in report["models"] if "error" in item or not item.get("within_2x")]
    print(f"Wrote report: {report_path}")
    print(f"Failures: {len(failures)}")
    if failures:
        raise SystemExit(2)


if __name__ == "__main__":
    main()
