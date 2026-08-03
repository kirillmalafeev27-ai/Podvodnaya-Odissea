import argparse
import hashlib
import json
import math
import random
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Quaternion, Vector


STYLE = "Abyssal Signal — Expedition Levels v1"
EXTERIOR_FILE = "exterior_seafloor_all_locations.glb"
INTERIOR_FILES = {
    "main_base": "interior_main_base.glb",
    "research_outpost": "interior_research_outpost.glb",
    "service_depot": "interior_service_depot.glb",
    "derelict_station": "interior_derelict_station.glb",
    "sonar_beacon": "interior_sonar_beacon.glb",
}

SITES = {
    "main_base": {
        "title_ru": "Главная подводная база",
        "position": (0.0, 0.0),
        "radius": 36.0,
        "heading_deg": 180.0,
        "theme": "safe_hub",
    },
    "research_outpost": {
        "title_ru": "Исследовательский пост",
        "position": (-198.0, 142.0),
        "radius": 29.0,
        "heading_deg": 135.0,
        "theme": "biolab",
    },
    "service_depot": {
        "title_ru": "Сервисно-заправочная станция",
        "position": (172.0, 128.0),
        "radius": 33.0,
        "heading_deg": 225.0,
        "theme": "industrial",
    },
    "derelict_station": {
        "title_ru": "Заброшенная станция",
        "position": (-215.0, -172.0),
        "radius": 31.0,
        "heading_deg": 135.0,
        "theme": "derelict",
    },
    "sonar_beacon": {
        "title_ru": "Маяк-ретранслятор",
        "position": (148.0, -198.0),
        "radius": 28.0,
        "heading_deg": 225.0,
        "theme": "crystal_relay",
    },
}

ROUTES = {
    "research_outpost": [
        (0.0, 0.0), (-32.0, 28.0), (-68.0, 52.0), (-88.0, 92.0),
        (-135.0, 82.0), (-170.0, 115.0), (-198.0, 142.0),
    ],
    "service_depot": [
        (0.0, 0.0), (38.0, 18.0), (70.0, 54.0), (112.0, 46.0),
        (138.0, 82.0), (160.0, 92.0), (172.0, 128.0),
    ],
    "derelict_station": [
        (0.0, 0.0), (-28.0, -35.0), (-70.0, -48.0), (-93.0, -92.0),
        (-135.0, -105.0), (-165.0, -148.0), (-215.0, -172.0),
    ],
    "sonar_beacon": [
        (0.0, 0.0), (30.0, -25.0), (62.0, -42.0), (77.0, -88.0),
        (118.0, -103.0), (109.0, -158.0), (148.0, -198.0),
    ],
}

# Terrain is the primary exploration system. Remote structures sit in bowls
# enclosed by broken ridges; the authored corridors cut readable passes through
# those ridges without turning the seafloor into roads or flat ribbons.
ENTRY_CORRIDOR = [(0.0, -52.0), (0.0, -28.0), (0.0, 0.0)]
NAVIGATION_CORRIDORS = {**ROUTES, "main_entry": ENTRY_CORRIDOR}
ROUTE_CORRIDOR_INNER = 5.5
ROUTE_CORRIDOR_OUTER = 10.5
TERRAIN_MIN_Z = -29.0
TERRAIN_MAX_Z = 31.0

SITE_RELIEF = {
    "main_base": {
        "pad_inner": 22.0, "pad_outer": 39.0, "basin_drop": 3.0,
        "ridge_amp": 16.0, "ring_radius": 55.0, "ring_width": 13.0, "phase": 0.35,
    },
    "research_outpost": {
        "pad_inner": 18.0, "pad_outer": 35.0, "basin_drop": 7.0,
        "ridge_amp": 18.5, "ring_radius": 53.0, "ring_width": 12.0, "phase": 1.15,
    },
    "service_depot": {
        "pad_inner": 20.0, "pad_outer": 39.0, "basin_drop": 6.5,
        "ridge_amp": 18.5, "ring_radius": 57.0, "ring_width": 13.5, "phase": 2.05,
    },
    "derelict_station": {
        "pad_inner": 19.0, "pad_outer": 37.0, "basin_drop": 9.0,
        "ridge_amp": 20.5, "ring_radius": 55.0, "ring_width": 12.5, "phase": 3.10,
    },
    "sonar_beacon": {
        "pad_inner": 16.5, "pad_outer": 34.0, "basin_drop": 9.5,
        "ridge_amp": 21.5, "ring_radius": 51.0, "ring_width": 11.5, "phase": 4.20,
    },
}

ASSET_TOKENS = {
    "microscope": "Advanced_Microscope",
    "stone_arch": "Arch_of_the_Blue",
    "aurora_drone": "Aurora_Ring_Drone",
    "crystal_cluster_a": "Azure_Crystal_Cluster_0730190425",
    "crystal_cluster_b": "Azure_Crystal_Cluster_0730190441",
    "crystal_spire": "Azure_Crystal_Spire",
    "lava_spire": "Azure_Lava_Spire",
    "basalt": "Azure_veined_Basalt",
    "utility_pod": "Bluecore_Utility_Pod",
    "coral_garden": "Colorful_Coral_Garden",
    "coral_stone": "Coral_Among_the_Stone",
    "cosmic_sphere": "Cosmic_Sphere",
    "cracked_console": "Cracked_Command_Conso",
    "cracked_platform": "Cracked_Stone_Platfor",
    "cryo_cabinet": "Cryo_Jar_Storage_Cabi",
    "derelict_stasis": "Derelict_Stasis_Capsu",
    "kelp_garden": "Emerald_Kelp_Garden",
    "fusion_cylinder": "Fusion_Core_Cylinder",
    "fusion_generator": "Fusion_Core_Generator",
    "cargo_platform": "Futuristic_Cargo_Plat",
    "pedestrian_gate": "Futuristic_Pedestrian",
    "plant_crate": "Futuristic_Plant_Crat",
    "growth_capsule": "Growth_Capsule",
    "service_car": "High_Tech_Service_Car",
    "holo_console": "Holographic_Command_C",
    "holo_table": "Holographic_Command_T",
    "articulate": "Industrial_Articulate",
    "cable_reel": "Industrial_cable_reel",
    "robot_arm": "Industrial_Robotic_Ar",
    "conduit": "Interstellar_Conduit",
    "loading_module": "Interstellar_Loading",
    "server": "Nebula_Core_Server",
    "research_bench": "Nebula_Research_Bench",
    "storage_pod": "Orbital_Storage_Pod",
    "cargo_crate": "Quantum_Cargo_Crate",
    "portal_ring": "Quantum_Portal_Ring",
    "storage_crate": "Quantum_Storage_Crate",
    "storage_cube": "Quantum_Storage_Cube",
    "equipment_case": "Rugged_Equipment_Case",
    "field_console": "Rugged_Holographic_Fi",
    "rusted_portal": "Rusted_Portal",
    "rust_octagonal": "Rusting_Octagonal_Por",
    "landing_pad": "Starport_Landing_Pad",
    "stasis_core": "Stasis_Core_Pod",
    "stasis_pod": "Stasis_Pod",
    "stone_tower": "Stone_Tower_of_Blue",
    "teleport_platform": "Teleportation_Platfor",
    "teleport_ring": "Teleportation_Ring",
    "tri_arm": "Tri_Arm_Robotic_Platf",
    "tri_console": "Tri_Screen_Command_Co",
    "tri_bench": "Tri_Seat_Command_Benc",
    "habitat_crate": "Underwater_Habitat_Cr",
}

PALETTE = {
    "sand_dark": (0.055, 0.082, 0.088, 1.0),
    "sand_mid": (0.095, 0.118, 0.112, 1.0),
    "silt": (0.145, 0.154, 0.135, 1.0),
    "path": (0.235, 0.255, 0.225, 1.0),
    "rock": (0.055, 0.075, 0.083, 1.0),
    "rock_light": (0.105, 0.135, 0.145, 1.0),
    "hull": (0.045, 0.115, 0.135, 1.0),
    "hull_panel": (0.09, 0.19, 0.21, 1.0),
    "interior_floor": (0.055, 0.075, 0.082, 1.0),
    "interior_wall": (0.10, 0.16, 0.17, 1.0),
    "interior_panel": (0.16, 0.23, 0.23, 1.0),
    "derelict_wall": (0.135, 0.095, 0.075, 1.0),
    "door_dark": (0.008, 0.015, 0.018, 1.0),
    "coral_rose": (0.58, 0.17, 0.20, 1.0),
    "coral_orange": (0.77, 0.29, 0.10, 1.0),
    "coral_lavender": (0.36, 0.20, 0.48, 1.0),
    "coral_teal": (0.025, 0.34, 0.31, 1.0),
    "coral_ice": (0.08, 0.44, 0.56, 1.0),
    "coral_gold": (0.48, 0.34, 0.08, 1.0),
    "coral_pale": (0.46, 0.54, 0.46, 1.0),
    "signal_cyan": (0.02, 0.62, 0.80, 1.0),
    "signal_amber": (0.95, 0.32, 0.055, 1.0),
    "signal_green": (0.06, 0.64, 0.36, 1.0),
    "signal_red": (0.72, 0.055, 0.035, 1.0),
}


def parse_args():
    if "--" not in sys.argv:
        raise SystemExit("Pass arguments after --")
    parser = argparse.ArgumentParser()
    parser.add_argument("props_dir")
    parser.add_argument("output_dir")
    return parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.unit_settings.system = "METRIC"
    bpy.context.scene.unit_settings.length_unit = "METERS"


def ensure_collection(name):
    collection = bpy.data.collections.get(name)
    if collection is None:
        collection = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(collection)
    return collection


def new_empty(name, location=(0.0, 0.0, 0.0), parent=None, collection=None, **extras):
    obj = bpy.data.objects.new(name, None)
    (collection or bpy.context.scene.collection).objects.link(obj)
    obj.location = location
    obj.empty_display_type = "ARROWS"
    obj.empty_display_size = 1.0
    if parent is not None:
        obj.parent = parent
    for key, value in extras.items():
        obj[key] = value
    return obj


def make_material(name, color, roughness=0.78, metallic=0.0, emission=None, emission_strength=0.0):
    existing = bpy.data.materials.get(name)
    if existing is not None:
        return existing
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.diffuse_color = color
    shader = mat.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = color
    shader.inputs["Roughness"].default_value = roughness
    shader.inputs["Metallic"].default_value = metallic
    alpha_input = shader.inputs.get("Alpha")
    if alpha_input is not None:
        alpha_input.default_value = color[3]
    if color[3] < 0.999:
        try:
            mat.surface_render_method = "DITHERED"
        except (AttributeError, TypeError):
            if hasattr(mat, "blend_method"):
                mat.blend_method = "BLEND"
        mat.use_backface_culling = False
    if emission is not None:
        emission_input = shader.inputs.get("Emission Color") or shader.inputs.get("Emission")
        if emission_input is not None:
            emission_input.default_value = emission
        strength_input = shader.inputs.get("Emission Strength")
        if strength_input is not None:
            strength_input.default_value = emission_strength
    return mat


GROUND_PROFILES = {
    "sediment": {
        "base": (0.075, 0.108, 0.112), "secondary": (0.105, 0.142, 0.137),
        "vein": (0.035, 0.070, 0.078), "roughness": 0.91,
        "ripple": 0.70, "fracture": 0.20, "pebble": 0.42, "normal": 2.4,
    },
    "bedrock": {
        "base": (0.042, 0.067, 0.076), "secondary": (0.086, 0.118, 0.124),
        "vein": (0.025, 0.190, 0.205), "roughness": 0.84,
        "ripple": 0.20, "fracture": 0.92, "pebble": 0.18, "normal": 3.8,
    },
    "silt": {
        "base": (0.120, 0.139, 0.125), "secondary": (0.165, 0.177, 0.148),
        "vein": (0.072, 0.094, 0.088), "roughness": 0.97,
        "ripple": 0.42, "fracture": 0.08, "pebble": 0.24, "normal": 1.55,
    },
    "shell_sand": {
        "base": (0.135, 0.166, 0.153), "secondary": (0.205, 0.224, 0.188),
        "vein": (0.075, 0.128, 0.128), "roughness": 0.93,
        "ripple": 0.88, "fracture": 0.05, "pebble": 0.58, "normal": 2.0,
    },
}


def ground_height_signal(u, v, seed, profile):
    """Tileable authored microrelief shared by colour, normal and roughness maps."""
    warp_u = u + 0.045 * math.sin(math.tau * (v * 3.0 + seed * 0.031))
    warp_v = v + 0.038 * math.sin(math.tau * (u * 4.0 - seed * 0.023))
    ripple = 0.5 + 0.5 * math.sin(
        math.tau * (warp_u * 9.0 + 0.34 * math.sin(math.tau * warp_v * 3.0))
    )
    cross_ripple = 0.5 + 0.5 * math.sin(
        math.tau * (warp_v * 7.0 - 0.22 * math.cos(math.tau * warp_u * 4.0))
    )
    cellular = (
        0.5 + 0.5 * math.sin(math.tau * (u * 17.0 + v * 13.0 + seed * 0.11))
    ) * (
        0.5 + 0.5 * math.cos(math.tau * (u * 19.0 - v * 11.0 - seed * 0.07))
    )
    fracture_wave = abs(math.sin(math.tau * (u * 3.0 - v * 5.0 + seed * 0.047)))
    fracture = max(0.0, 0.18 - fracture_wave) / 0.18
    fine = 0.5 + 0.5 * math.sin(math.tau * (u * 41.0 + v * 37.0 + seed * 0.19))
    height = (
        profile["ripple"] * ((ripple - 0.5) * 0.58 + (cross_ripple - 0.5) * 0.26)
        + profile["pebble"] * max(0.0, cellular - 0.70) * 1.55
        - profile["fracture"] * fracture * 0.78
        + (fine - 0.5) * 0.075
    )
    return height, ripple, cellular, fracture, fine


def make_ground_material(name, profile_key, seed, size=256):
    """Bake a compact repeatable PBR ground set that exports cleanly to GLB.

    glTF cannot carry Blender's procedural triplanar node graphs.  The terrain
    therefore receives dominant-axis UVs in ``make_terrain`` and these tileable
    base/normal/roughness maps, which retain scale on walls as well as floors.
    """
    existing = bpy.data.materials.get(name)
    if existing is not None:
        return existing
    profile = GROUND_PROFILES[profile_key]
    heights = [0.0] * (size * size)
    signals = [None] * (size * size)
    for py in range(size):
        v = py / size
        for px in range(size):
            u = px / size
            data = ground_height_signal(u, v, seed, profile)
            index = py * size + px
            heights[index] = data[0]
            signals[index] = data[1:]

    color_pixels = [0.0] * (size * size * 4)
    normal_pixels = [0.0] * (size * size * 4)
    roughness_pixels = [0.0] * (size * size * 4)
    base = Vector(profile["base"])
    secondary = Vector(profile["secondary"])
    vein = Vector(profile["vein"])
    for py in range(size):
        for px in range(size):
            index = py * size + px
            height = heights[index]
            ripple, cellular, fracture, fine = signals[index]
            sediment_mix = max(0.0, min(1.0, 0.32 + height * 0.58 + (fine - 0.5) * 0.16))
            mineral_mix = max(0.0, min(1.0, fracture * profile["fracture"] * 0.72))
            colour = base.lerp(secondary, sediment_mix).lerp(vein, mineral_mix)
            colour *= 0.94 + max(0.0, cellular - 0.72) * 0.22 + (ripple - 0.5) * 0.035
            left = heights[py * size + (px - 1) % size]
            right = heights[py * size + (px + 1) % size]
            down = heights[((py - 1) % size) * size + px]
            up = heights[((py + 1) % size) * size + px]
            normal = Vector((
                -(right - left) * profile["normal"],
                -(up - down) * profile["normal"],
                1.0,
            )).normalized()
            roughness = max(0.58, min(1.0, profile["roughness"] - abs(height) * 0.055 + fracture * 0.035))
            offset = index * 4
            color_pixels[offset:offset + 4] = (
                max(0.0, min(1.0, colour.x)),
                max(0.0, min(1.0, colour.y)),
                max(0.0, min(1.0, colour.z)),
                1.0,
            )
            normal_pixels[offset:offset + 4] = (
                normal.x * 0.5 + 0.5, normal.y * 0.5 + 0.5, normal.z * 0.5 + 0.5, 1.0,
            )
            roughness_pixels[offset:offset + 4] = (roughness, roughness, roughness, 1.0)

    def packed_image(suffix, pixels, non_color=False):
        image = bpy.data.images.new(f"{name}_{suffix}_{size}", width=size, height=size, alpha=True)
        image.pixels.foreach_set(pixels)
        if non_color:
            image.colorspace_settings.name = "Non-Color"
        image.pack()
        return image

    base_image = packed_image("BaseColor", color_pixels)
    normal_image = packed_image("Normal", normal_pixels, non_color=True)
    roughness_image = packed_image("Roughness", roughness_pixels, non_color=True)
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    material.diffuse_color = (*profile["base"], 1.0)
    nodes = material.node_tree.nodes
    links = material.node_tree.links
    shader = nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = profile["roughness"]
    base_texture = nodes.new("ShaderNodeTexImage")
    base_texture.name = f"{profile_key}_BaseColor"
    base_texture.image = base_image
    base_texture.extension = "REPEAT"
    normal_texture = nodes.new("ShaderNodeTexImage")
    normal_texture.name = f"{profile_key}_Normal"
    normal_texture.image = normal_image
    normal_texture.extension = "REPEAT"
    normal_texture.image.colorspace_settings.name = "Non-Color"
    normal_map = nodes.new("ShaderNodeNormalMap")
    normal_map.inputs["Strength"].default_value = 0.72
    roughness_texture = nodes.new("ShaderNodeTexImage")
    roughness_texture.name = f"{profile_key}_Roughness"
    roughness_texture.image = roughness_image
    roughness_texture.extension = "REPEAT"
    roughness_texture.image.colorspace_settings.name = "Non-Color"
    links.new(base_texture.outputs["Color"], shader.inputs["Base Color"])
    links.new(normal_texture.outputs["Color"], normal_map.inputs["Color"])
    links.new(normal_map.outputs["Normal"], shader.inputs["Normal"])
    links.new(roughness_texture.outputs["Color"], shader.inputs["Roughness"])
    return material


def make_seafloor_material():
    return make_ground_material("ENV_Seafloor_Sediment_PBR", "sediment", 17)


def make_rock_material(name, base_color, seed):
    """Create a compact baked mottled texture that survives glTF export.

    The older rocks were uniformly coloured stretched ico-spheres.  A small
    repeatable atlas gives the new faceted boulders readable strata and mineral
    speckling without adding a large texture payload.
    """
    existing = bpy.data.materials.get(name)
    if existing is not None:
        return existing
    size = 256
    image = bpy.data.images.new(f"{name}_Atlas_256", width=size, height=size, alpha=True)
    pixels = [0.0] * (size * size * 4)
    base = Vector(base_color[:3])
    for py in range(size):
        v = py / size
        for px in range(size):
            u = px / size
            strata = math.sin(math.tau * (v * 7.0 + 0.42 * math.sin(u * math.tau * 2.0 + seed)))
            fracture = abs(math.sin(math.tau * (u * 5.0 - v * 3.0 + seed * 0.17)))
            grain = math.sin(math.tau * (u * 37.0 + v * 29.0 + seed * 0.31))
            vein = max(0.0, 0.13 - abs(math.sin(math.tau * (u * 2.2 + v * 1.7 + seed))))
            value = strata * 0.020 + grain * 0.011 - fracture * 0.014 + vein * 0.30
            color = (
                max(0.0, min(1.0, base.x + value * 0.82)),
                max(0.0, min(1.0, base.y + value)),
                max(0.0, min(1.0, base.z + value * 1.08)),
                1.0,
            )
            offset = (py * size + px) * 4
            pixels[offset:offset + 4] = color
    image.pixels.foreach_set(pixels)
    image.pack()
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    material.diffuse_color = (*base, 1.0)
    shader = material.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = 0.93
    texture = material.node_tree.nodes.new("ShaderNodeTexImage")
    texture.name = "Rock_Strata_Atlas"
    texture.image = image
    texture.interpolation = "Linear"
    texture.extension = "REPEAT"
    material.node_tree.links.new(texture.outputs["Color"], shader.inputs["Base Color"])
    return material


def build_materials():
    mats = {
        "seafloor": make_seafloor_material(),
        "terrain_rock": make_ground_material("ENV_Seafloor_Bedrock_PBR", "bedrock", 31),
        "terrain_silt": make_ground_material("ENV_Seafloor_Basin_Silt_PBR", "silt", 47),
        "terrain_sand": make_ground_material("ENV_Seafloor_Shell_Sand_PBR", "shell_sand", 59),
        "sand_dark": make_material("ENV_Seafloor_Dark", PALETTE["sand_dark"], 0.96),
        "sand_mid": make_material("ENV_Seafloor_Mid", PALETTE["sand_mid"], 0.94),
        "silt": make_material("ENV_Seafloor_Silt", PALETTE["silt"], 0.98),
        "path": make_material("ENV_Safe_Path", PALETTE["path"], 0.90),
        "rock": make_rock_material("ENV_Rock_Dark_Textured", PALETTE["rock"], 3),
        "rock_light": make_rock_material("ENV_Rock_Light_Textured", PALETTE["rock_light"], 11),
        "hull": make_material("ARCH_Hull", PALETTE["hull"], 0.48, 0.68),
        "hull_panel": make_material("ARCH_Hull_Panel", PALETTE["hull_panel"], 0.43, 0.56),
        "floor": make_material("INT_Floor", PALETTE["interior_floor"], 0.70, 0.42),
        "wall": make_material("INT_Wall", PALETTE["interior_wall"], 0.58, 0.48),
        "panel": make_material("INT_Panel", PALETTE["interior_panel"], 0.50, 0.48),
        "derelict_wall": make_material("INT_Derelict_Wall", PALETTE["derelict_wall"], 0.82, 0.28),
        "door_dark": make_material("ARCH_Sealed_Door", PALETTE["door_dark"], 0.38, 0.62),
        "water_surface": make_material(
            "OCEAN_Water_Surface", (0.018, 0.19, 0.27, 0.30), 0.17, 0.05,
            (0.015, 0.20, 0.28, 1.0), 0.35,
        ),
        "water_haze": make_material(
            "OCEAN_Distant_Haze", (0.006, 0.055, 0.078, 0.38), 0.88, 0.0,
        ),
        "caustic": make_material(
            "OCEAN_Caustic_Decal", (0.13, 0.63, 0.72, 0.26), 0.32, 0.0,
            (0.10, 0.58, 0.70, 1.0), 1.15,
        ),
        "particulate": make_material(
            "OCEAN_Suspended_Particles", (0.46, 0.72, 0.70, 0.58), 0.82, 0.0,
            (0.19, 0.34, 0.32, 1.0), 0.28,
        ),
        "bubble": make_material(
            "OCEAN_Bubble", (0.42, 0.80, 0.88, 0.38), 0.16, 0.0,
            (0.10, 0.32, 0.40, 1.0), 0.42,
        ),
        "fish": make_material("BIO_Fish_Silhouette", (0.008, 0.035, 0.047, 1.0), 0.72, 0.04),
        "fish_glint": make_material(
            "BIO_Fish_Glint", (0.025, 0.16, 0.19, 1.0), 0.48, 0.10,
            (0.02, 0.22, 0.27, 1.0), 0.22,
        ),
        "kelp_ribbon": make_material("BIO_Kelp_Ribbon", (0.018, 0.19, 0.13, 1.0), 0.84, 0.0),
        "seagrass": make_material("BIO_Seagrass", (0.028, 0.245, 0.145, 1.0), 0.86, 0.0),
        "cyan": make_material(
            "SIGNAL_Cyan",
            (0.02, 0.18, 0.22, 1.0),
            0.30,
            0.30,
            PALETTE["signal_cyan"],
            4.0,
        ),
        "amber": make_material(
            "SIGNAL_Amber",
            (0.20, 0.055, 0.012, 1.0),
            0.35,
            0.22,
            PALETTE["signal_amber"],
            3.8,
        ),
        "green": make_material(
            "SIGNAL_Green",
            (0.018, 0.15, 0.07, 1.0),
            0.38,
            0.18,
            PALETTE["signal_green"],
            3.5,
        ),
        "red": make_material(
            "SIGNAL_Red",
            (0.18, 0.018, 0.01, 1.0),
            0.40,
            0.20,
            PALETTE["signal_red"],
            3.2,
        ),
    }
    for key in (
        "coral_rose",
        "coral_orange",
        "coral_lavender",
        "coral_teal",
        "coral_ice",
        "coral_gold",
        "coral_pale",
    ):
        mats[key] = make_material(f"BIO_{key}", PALETTE[key], 0.76, 0.02)
    return mats


class PrimitiveLibrary:
    def __init__(self):
        self.cubes = {}
        self.cylinders = {}
        self.spheres = {}
        self.toruses = {}

    @staticmethod
    def _detach_data(obj, material):
        mesh = obj.data
        mesh.name = f"PROTO_{obj.name}_{material.name}"
        mesh.use_fake_user = True
        mesh.materials.clear()
        mesh.materials.append(material)
        bpy.data.objects.remove(obj, do_unlink=True)
        return mesh

    def cube(self, material):
        if material.name not in self.cubes:
            bpy.ops.mesh.primitive_cube_add(size=1.0)
            obj = bpy.context.object
            bevel = obj.modifiers.new(name="Construction edge bevel", type="BEVEL")
            bevel.width = 0.035
            bevel.segments = 2
            bevel.limit_method = "ANGLE"
            bpy.context.view_layer.objects.active = obj
            obj.select_set(True)
            bpy.ops.object.modifier_apply(modifier=bevel.name)
            self.cubes[material.name] = self._detach_data(obj, material)
        return self.cubes[material.name]

    def cylinder(self, material, vertices=12):
        key = (material.name, vertices)
        if key not in self.cylinders:
            bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=1.0, depth=1.0)
            obj = bpy.context.object
            obj.data.transform(Matrix.Translation((0.0, 0.0, 0.5)))
            self.cylinders[key] = self._detach_data(obj, material)
        return self.cylinders[key]

    def sphere(self, material, segments=16, rings=8, ico=False):
        key = (material.name, segments, rings, ico)
        if key not in self.spheres:
            if ico:
                bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=1.0)
            else:
                bpy.ops.mesh.primitive_uv_sphere_add(segments=segments, ring_count=rings, radius=1.0)
            self.spheres[key] = self._detach_data(bpy.context.object, material)
        return self.spheres[key]

    def torus(self, material, major_segments=20, minor_segments=6):
        key = (material.name, major_segments, minor_segments)
        if key not in self.toruses:
            bpy.ops.mesh.primitive_torus_add(
                major_segments=major_segments,
                minor_segments=minor_segments,
                location=(0.0, 0.0, 0.0),
                major_radius=1.0,
                minor_radius=0.08,
            )
            self.toruses[key] = self._detach_data(bpy.context.object, material)
        return self.toruses[key]


def object_from_mesh(mesh, name, location, scale=(1.0, 1.0, 1.0), rotation=(0.0, 0.0, 0.0),
                     parent=None, collection=None, semantic=None, **extras):
    obj = bpy.data.objects.new(name, mesh)
    (collection or bpy.context.scene.collection).objects.link(obj)
    obj.location = location
    obj.scale = scale
    obj.rotation_euler = rotation
    if parent is not None:
        obj.parent = parent
    if semantic:
        obj["semantic"] = semantic
    for key, value in extras.items():
        obj[key] = value
    return obj


def add_box(primitives, material, name, location, dimensions, rotation_z=0.0, parent=None,
            collection=None, semantic="architecture", **extras):
    obj = object_from_mesh(
        primitives.cube(material),
        name,
        location,
        scale=dimensions,
        rotation=(0.0, 0.0, rotation_z),
        parent=parent,
        collection=collection,
        semantic=semantic,
        **extras,
    )
    return obj


def add_cylinder(primitives, material, name, location, radius, depth, rotation=(0.0, 0.0, 0.0),
                 vertices=12, parent=None, collection=None, semantic="architecture", **extras):
    return object_from_mesh(
        primitives.cylinder(material, vertices),
        name,
        location,
        scale=(radius, radius, depth),
        rotation=rotation,
        parent=parent,
        collection=collection,
        semantic=semantic,
        **extras,
    )


def add_cylinder_between(primitives, material, name, start, end, radius, parent=None,
                         collection=None, semantic="pipe", **extras):
    start_v = Vector(start)
    end_v = Vector(end)
    direction = end_v - start_v
    length = max(direction.length, 1e-5)
    obj = object_from_mesh(
        primitives.cylinder(material, 10),
        name,
        start_v,
        scale=(radius, radius, length),
        parent=parent,
        collection=collection,
        semantic=semantic,
        **extras,
    )
    obj.rotation_mode = "QUATERNION"
    obj.rotation_quaternion = direction.to_track_quat("Z", "Y")
    return obj


def add_sphere(primitives, material, name, location, scale, parent=None, collection=None,
               semantic="architecture", ico=False, **extras):
    return object_from_mesh(
        primitives.sphere(material, ico=ico),
        name,
        location,
        scale=scale,
        parent=parent,
        collection=collection,
        semantic=semantic,
        **extras,
    )


def add_torus(primitives, material, name, location, scale, rotation=(0.0, 0.0, 0.0),
              parent=None, collection=None, semantic="structure_ring", **extras):
    return object_from_mesh(
        primitives.torus(material),
        name,
        location,
        scale=scale,
        rotation=rotation,
        parent=parent,
        collection=collection,
        semantic=semantic,
        **extras,
    )


def detail_name(kind, name):
    return f"DETAIL__{kind.upper()}__{name}"


def add_detail_box(primitives, material, kind, name, location, dimensions, rotation_z=0.0,
                   parent=None, collection=None, semantic="structural_detail", **extras):
    return add_box(
        primitives,
        material,
        detail_name(kind, name),
        location,
        dimensions,
        rotation_z=rotation_z,
        parent=parent,
        collection=collection,
        semantic=semantic,
        structural_detail_kind=kind,
        **extras,
    )


def add_detail_cylinder(primitives, material, kind, name, location, radius, depth,
                        rotation=(0.0, 0.0, 0.0), vertices=12, parent=None, collection=None,
                        semantic="structural_detail", **extras):
    return add_cylinder(
        primitives,
        material,
        detail_name(kind, name),
        location,
        radius,
        depth,
        rotation=rotation,
        vertices=vertices,
        parent=parent,
        collection=collection,
        semantic=semantic,
        structural_detail_kind=kind,
        **extras,
    )


def add_detail_cylinder_between(primitives, material, kind, name, start, end, radius,
                                parent=None, collection=None, semantic="structural_detail",
                                **extras):
    return add_cylinder_between(
        primitives,
        material,
        detail_name(kind, name),
        start,
        end,
        radius,
        parent=parent,
        collection=collection,
        semantic=semantic,
        structural_detail_kind=kind,
        **extras,
    )


def add_detail_torus(primitives, material, kind, name, location, scale,
                     rotation=(0.0, 0.0, 0.0), parent=None, collection=None,
                     semantic="structural_detail", **extras):
    return add_torus(
        primitives,
        material,
        detail_name(kind, name),
        location,
        scale,
        rotation=rotation,
        parent=parent,
        collection=collection,
        semantic=semantic,
        structural_detail_kind=kind,
        **extras,
    )


class AssetLibrary:
    def __init__(self, props_dir, collection, root):
        self.props_dir = Path(props_dir)
        self.collection = collection
        self.root = root
        self.files = sorted(self.props_dir.glob("*.glb"))
        self.cache = {}
        self.counts = {}

    def resolve(self, key):
        token = ASSET_TOKENS[key].lower()
        matches = [
            path for path in self.files
            if token in path.name.lower() and " (1)_" not in path.name.lower()
        ]
        if not matches:
            matches = [path for path in self.files if token in path.name.lower()]
        if not matches:
            raise FileNotFoundError(f"No modular prop matches {key}: {ASSET_TOKENS[key]}")
        return matches[0]

    def _load(self, key):
        if key in self.cache:
            return self.cache[key]
        path = self.resolve(key)
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=str(path), import_pack_images=False)
        imported = [obj for obj in bpy.data.objects if obj not in before]
        meshes = [obj for obj in imported if obj.type == "MESH"]
        if len(meshes) != 1:
            raise RuntimeError(f"Expected one mesh in {path.name}, got {len(meshes)}")
        obj = meshes[0]
        mesh = obj.data
        mesh.transform(obj.matrix_world)
        obj.matrix_world = Matrix.Identity(4)
        coords = [vertex.co.copy() for vertex in mesh.vertices]
        minimum = Vector(tuple(min(co[axis] for co in coords) for axis in range(3)))
        maximum = Vector(tuple(max(co[axis] for co in coords) for axis in range(3)))
        center_xy = Vector(((minimum.x + maximum.x) * 0.5, (minimum.y + maximum.y) * 0.5, minimum.z))
        mesh.transform(Matrix.Translation(-center_xy))
        dims = maximum - minimum
        extent = max(dims.x, dims.y, dims.z, 1e-6)
        mesh.name = f"MODULE_{key}"
        mesh.use_fake_user = True
        for imported_obj in imported:
            bpy.data.objects.remove(imported_obj, do_unlink=True)
        self.cache[key] = {
            "mesh": mesh,
            "path": path,
            "extent": extent,
            "dims": dims,
        }
        return self.cache[key]

    def place(self, key, location, size, rotation_z=0.0, rotation_xyz=None, stretch=(1.0, 1.0, 1.0),
              parent=None, semantic="modular_prop", name=None, **extras):
        proto = self._load(key)
        index = self.counts.get(key, 0) + 1
        self.counts[key] = index
        scale = size / proto["extent"]
        if rotation_xyz is None:
            rotation_xyz = (0.0, 0.0, rotation_z)
        obj = object_from_mesh(
            proto["mesh"],
            name or f"PROP__{key}__{index:03d}",
            location,
            scale=(scale * stretch[0], scale * stretch[1], scale * stretch[2]),
            rotation=rotation_xyz,
            parent=parent or self.root,
            collection=self.collection,
            semantic=semantic,
            module_key=key,
            source_glb=proto["path"].name,
            **extras,
        )
        return obj

    def used_assets(self):
        result = []
        for key in sorted(self.cache):
            result.append(
                {
                    "key": key,
                    "source": self.cache[key]["path"].name,
                    "instances": self.counts.get(key, 0),
                }
            )
        return result


def oriented_gaussian(x, y, cx, cy, major, minor, angle):
    dx = x - cx
    dy = y - cy
    cos_a = math.cos(angle)
    sin_a = math.sin(angle)
    along = dx * cos_a + dy * sin_a
    across = -dx * sin_a + dy * cos_a
    return math.exp(-((along / major) ** 2 + (across / minor) ** 2))


def raw_height(x, y):
    # Four spatial bands keep the 520 x 460 m floor from reading as one inflated
    # plane: continent-scale bowls, meso ridges, eroded shelves and sub-ten-metre
    # sediment folds.  The last band is deliberately below player height and is
    # sampled by the 2 m grid, so it reads in first person without noisy spikes.
    warped_x = x + 19.0 * math.sin(y * 0.013) + 8.0 * math.sin((x - y) * 0.009)
    warped_y = y + 16.0 * math.sin(x * 0.012)
    broad = 5.15 * math.sin(warped_x * 0.0125) + 4.15 * math.cos(warped_y * 0.0165)
    cross = 3.05 * math.sin((x + y) * 0.0205) + 2.15 * math.cos((x - 1.65 * y) * 0.018)
    mid_relief = 1.65 * math.sin(x * 0.041 + y * 0.017) + 1.15 * math.cos(y * 0.046 - x * 0.013)
    local_ripple = 0.85 * math.sin(x * 0.064 + math.sin(y * 0.026))
    micro_erosion = (
        0.52 * math.sin(x * 0.145 + y * 0.057 + 0.7 * math.sin(y * 0.041))
        + 0.34 * math.cos(y * 0.172 - x * 0.038)
        + 0.22 * math.sin((x - y) * 0.235)
    )
    ridged_texture = (
        3.20 * ((1.0 - abs(math.sin(warped_x * 0.028 + warped_y * 0.011))) ** 2.2 - 0.34)
        + 2.15 * ((1.0 - abs(math.sin(warped_y * 0.034 - warped_x * 0.009))) ** 2.0 - 0.36)
    )
    # Broad flat-topped shelves separated by broken scarps.  Tanh keeps the
    # transition organic rather than creating quantised heightfield steps.
    shelf_wave = (
        math.sin(warped_x * 0.021 - warped_y * 0.010)
        + 0.62 * math.sin(warped_y * 0.028 + warped_x * 0.006)
    )
    eroded_shelves = 1.35 * math.tanh(shelf_wave * 1.55)

    central_basin = -6.80 * math.exp(-((x / 88.0) ** 2 + (y / 75.0) ** 2))
    eastern_ridge = 14.60 * math.exp(-(((x - 145.0) / 70.0) ** 2 + ((y + 72.0) / 36.0) ** 2))
    western_shelf = 11.80 * math.exp(-(((x + 174.0) / 60.0) ** 2 + ((y - 118.0) / 43.0) ** 2))
    northern_ridge = 10.40 * math.exp(-(((x - 20.0) / 116.0) ** 2 + ((y - 182.0) / 28.0) ** 2))
    western_trench = -18.80 * math.exp(-(((x + 126.0) / 35.0) ** 2 + ((y + 18.0) / 108.0) ** 2))
    southern_basin = -13.80 * math.exp(-(((x - 8.0) / 82.0) ** 2 + ((y + 182.0) / 36.0) ** 2))
    sonar_canyon = -11.40 * math.exp(-(((x - 176.0) / 32.0) ** 2 + ((y + 128.0) / 82.0) ** 2))

    mountain_chains = (
        8.5 * oriented_gaussian(x, y, -116.0, 24.0, 150.0, 19.0, math.radians(66.0))
        + 8.0 * oriented_gaussian(x, y, 108.0, 18.0, 148.0, 21.0, math.radians(-61.0))
        + 7.5 * oriented_gaussian(x, y, -8.0, 194.0, 168.0, 17.0, math.radians(2.0))
        + 6.8 * oriented_gaussian(x, y, 6.0, -207.0, 158.0, 18.0, math.radians(-4.0))
    )
    # Occlusion shoulders sit between the hub and remote sites. They conceal
    # the architecture from a direct overview while leaving the corridor cuts
    # below to form navigable saddles and canyon mouths.
    occlusion_shoulders = (
        7.4 * oriented_gaussian(x, y, -118.0, 92.0, 62.0, 15.0, math.radians(38.0))
        + 7.0 * oriented_gaussian(x, y, 111.0, 82.0, 66.0, 16.0, math.radians(-42.0))
        + 8.1 * oriented_gaussian(x, y, -128.0, -108.0, 67.0, 15.0, math.radians(-38.0))
        + 8.5 * oriented_gaussian(x, y, 111.0, -125.0, 73.0, 15.0, math.radians(44.0))
    )
    # Localised knuckles break long silhouettes into recognisable landmarks.
    rock_knuckles = (
        4.6 * oriented_gaussian(x, y, -58.0, 166.0, 26.0, 17.0, math.radians(12.0))
        + 4.2 * oriented_gaussian(x, y, 78.0, 178.0, 24.0, 16.0, math.radians(-18.0))
        + 4.9 * oriented_gaussian(x, y, -56.0, -174.0, 28.0, 17.0, math.radians(-10.0))
        + 4.4 * oriented_gaussian(x, y, 64.0, -184.0, 25.0, 15.0, math.radians(14.0))
    )
    return (
        broad + cross + mid_relief + ridged_texture + eroded_shelves + local_ripple + micro_erosion
        + central_basin + eastern_ridge + western_shelf + northern_ridge
        + western_trench + southern_basin + sonar_canyon + mountain_chains
        + occlusion_shoulders + rock_knuckles
    )


def site_heights():
    return {
        key: max(
            TERRAIN_MIN_Z + 2.0,
            min(TERRAIN_MAX_Z - 4.0, raw_height(*data["position"]) - SITE_RELIEF[key]["basin_drop"]),
        )
        for key, data in SITES.items()
    }


SITE_HEIGHTS = site_heights()


def segment_projection(point, a, b):
    px, py = point
    ax, ay = a
    bx, by = b
    dx = bx - ax
    dy = by - ay
    length_sq = max(dx * dx + dy * dy, 1e-8)
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / length_sq))
    closest = (ax + dx * t, ay + dy * t)
    return t, math.hypot(px - closest[0], py - closest[1])


def control_height(point):
    for key, data in SITES.items():
        if math.dist(point, data["position"]) < 0.01:
            return SITE_HEIGHTS[key]
    return raw_height(*point)


def smoothed_corridor_heights(points, maximum_control_slope=0.19):
    heights = [control_height(point) for point in points]
    if len(points) <= 2:
        return heights
    # Keep both authored endpoints fixed and relax only the intermediate control
    # points. This prevents a deep hidden-base bowl from creating a near-vertical
    # final approach while preserving the surrounding ridge height.
    for _pass in range(3):
        for index in range(len(points) - 2, 0, -1):
            limit = maximum_control_slope * math.dist(points[index], points[index + 1])
            heights[index] = max(heights[index + 1] - limit, min(heights[index + 1] + limit, heights[index]))
        for index in range(1, len(points) - 1):
            limit = maximum_control_slope * math.dist(points[index - 1], points[index])
            heights[index] = max(heights[index - 1] - limit, min(heights[index - 1] + limit, heights[index]))
    return heights


CORRIDOR_SEGMENTS = []
for corridor_id, points in NAVIGATION_CORRIDORS.items():
    heights = (
        smoothed_corridor_heights(points)
        if corridor_id in ROUTES else [control_height(point) for point in points]
    )
    CORRIDOR_SEGMENTS.extend(
        (a, b, heights[index], heights[index + 1])
        for index, (a, b) in enumerate(zip(points, points[1:]))
    )


def corridor_floor_sample(x, y):
    closest = None
    for a, b, height_a, height_b in CORRIDOR_SEGMENTS:
        t, distance = segment_projection((x, y), a, b)
        if closest is None or distance < closest[0]:
            closest = (distance, height_a * (1.0 - t) + height_b * t)
    return closest


def shelter_ridge_height(key, x, y):
    data = SITES[key]
    profile = SITE_RELIEF[key]
    sx, sy = data["position"]
    dx = x - sx
    dy = y - sy
    distance = math.hypot(dx, dy)
    angle = math.atan2(dy, dx)
    irregular_radius = profile["ring_radius"] * (
        1.0
        + 0.075 * math.sin(angle * 3.0 + profile["phase"])
        + 0.035 * math.sin(angle * 5.0 - profile["phase"] * 0.7)
    )
    radial = math.exp(-((distance - irregular_radius) / profile["ring_width"]) ** 2)
    broad_shoulder = 0.32 * math.exp(
        -((distance - irregular_radius * 1.18) / (profile["ring_width"] * 1.65)) ** 2
    )
    angular_lobes = max(
        0.42,
        0.76
        + 0.20 * math.sin(angle * 3.0 + profile["phase"])
        + 0.12 * math.sin(angle * 5.0 - profile["phase"]),
    )
    return profile["ridge_amp"] * angular_lobes * (radial + broad_shoulder)


def terrain_height(x, y):
    height = raw_height(x, y)
    for key in SITES:
        height += shelter_ridge_height(key, x, y)

    # Cut traversable valleys through the mountain field. At the centre line
    # the height follows a smooth interpolation between authored waypoints; the
    # full rugged profile returns outside the feathered corridor.
    corridor_distance, corridor_height = corridor_floor_sample(x, y)
    if corridor_distance < ROUTE_CORRIDOR_OUTER:
        t = max(0.0, min(1.0, (
            corridor_distance - ROUTE_CORRIDOR_INNER
        ) / (ROUTE_CORRIDOR_OUTER - ROUTE_CORRIDOR_INNER)))
        blend = t * t * (3.0 - 2.0 * t)
        height = corridor_height * (1.0 - blend) + height * blend

    for key, data in SITES.items():
        sx, sy = data["position"]
        profile = SITE_RELIEF[key]
        radius = profile["pad_outer"]
        distance = math.hypot(x - sx, y - sy)
        if distance < radius:
            inner_flat = profile["pad_inner"]
            if distance <= inner_flat:
                return SITE_HEIGHTS[key]
            t = max(0.0, min(1.0, (distance - inner_flat) / (radius - inner_flat)))
            smooth = t * t * (3.0 - 2.0 * t)
            height = SITE_HEIGHTS[key] * (1.0 - smooth) + height * smooth
    return max(TERRAIN_MIN_Z, min(TERRAIN_MAX_Z, height))


def percentile(values, fraction):
    if not values:
        return 0.0
    ordered = sorted(values)
    position = max(0.0, min(1.0, fraction)) * (len(ordered) - 1)
    lower = int(math.floor(position))
    upper = int(math.ceil(position))
    if lower == upper:
        return ordered[lower]
    blend = position - lower
    return ordered[lower] * (1.0 - blend) + ordered[upper] * blend


def route_relief_metrics(sample_spacing=2.0):
    slopes = []
    total_3d = 0.0
    per_route = {}
    for route_id, points in ROUTES.items():
        route_3d = 0.0
        route_slopes = []
        for a, b in zip(points, points[1:]):
            planar = math.dist(a, b)
            steps = max(1, int(math.ceil(planar / sample_spacing)))
            previous = (a[0], a[1], terrain_height(a[0], a[1]))
            for step in range(1, steps + 1):
                t = step / steps
                x = a[0] * (1.0 - t) + b[0] * t
                y = a[1] * (1.0 - t) + b[1] * t
                current = (x, y, terrain_height(x, y))
                horizontal = max(1e-6, math.hypot(current[0] - previous[0], current[1] - previous[1]))
                rise = current[2] - previous[2]
                route_slopes.append(abs(rise) / horizontal)
                route_3d += math.sqrt(horizontal * horizontal + rise * rise)
                previous = current
        slopes.extend(route_slopes)
        total_3d += route_3d
        per_route[route_id] = {
            "length_3d_m": round(route_3d, 3),
            "slope_p95": round(percentile(route_slopes, 0.95), 4),
        }
    return {
        "route_total_length_3d_m": round(total_3d, 3),
        "route_slope_p50": round(percentile(slopes, 0.50), 4),
        "route_slope_p95": round(percentile(slopes, 0.95), 4),
        "routes": per_route,
    }


def site_shelter_metrics():
    result = {}
    for site_id, site in SITES.items():
        profile = SITE_RELIEF[site_id]
        sx, sy = site["position"]
        rises = []
        for index in range(48):
            angle = math.tau * index / 48.0
            radius = profile["ring_radius"]
            x = sx + math.cos(angle) * radius
            y = sy + math.sin(angle) * radius
            rises.append(terrain_height(x, y) - SITE_HEIGHTS[site_id])
        result[site_id] = {
            "rise_p25_m": round(percentile(rises, 0.25), 3),
            "rise_median_m": round(percentile(rises, 0.50), 3),
            "rise_p75_m": round(percentile(rises, 0.75), 3),
            "high_sector_fraction": round(sum(value >= 7.0 for value in rises) / len(rises), 3),
        }
    return result


def make_terrain(materials, root, collection, size_x=520.0, size_y=460.0, nx=260, ny=230):
    vertices = []
    faces = []
    for iy in range(ny + 1):
        y = -size_y * 0.5 + size_y * iy / ny
        for ix in range(nx + 1):
            x = -size_x * 0.5 + size_x * ix / nx
            vertices.append((x, y, terrain_height(x, y)))
    stride = nx + 1
    for iy in range(ny):
        for ix in range(nx):
            a = iy * stride + ix
            b = a + 1
            d = (iy + 1) * stride + ix
            c = d + 1
            faces.append((a, b, c, d))
    mesh = bpy.data.meshes.new("MESH_Seafloor_Terrain")
    mesh.from_pydata(vertices, [], faces)
    mesh.materials.append(materials["seafloor"])
    mesh.materials.append(materials["terrain_rock"])
    mesh.materials.append(materials["terrain_silt"])
    mesh.materials.append(materials["terrain_sand"])
    mesh.update()
    material_faces = {"sediment": 0, "bedrock": 0, "silt": 0, "shell_sand": 0}
    for polygon in mesh.polygons:
        polygon.use_smooth = True
        center = sum(
            (mesh.vertices[index].co for index in polygon.vertices), Vector((0.0, 0.0, 0.0))
        ) / len(polygon.vertices)
        average_z = center.z
        neighbour_mean = (
            terrain_height(center.x - 6.0, center.y)
            + terrain_height(center.x + 6.0, center.y)
            + terrain_height(center.x, center.y - 6.0)
            + terrain_height(center.x, center.y + 6.0)
        ) * 0.25
        basin_depth = neighbour_mean - average_z
        pocket = math.sin(center.x * 0.051 + center.y * 0.019) * math.cos(
            center.y * 0.043 - center.x * 0.014
        )
        # Slope, height and local concavity produce readable geological bands.
        # The masks are broad enough to avoid salt-and-pepper face noise.
        if polygon.normal.z < 0.915 or average_z > 17.0:
            polygon.material_index = 1
            material_faces["bedrock"] += 1
        elif polygon.normal.z > 0.972 and average_z < -6.0 and basin_depth > 0.32:
            polygon.material_index = 2
            material_faces["silt"] += 1
        elif polygon.normal.z > 0.965 and average_z < 8.0 and pocket > 0.34:
            polygon.material_index = 3
            material_faces["shell_sand"] += 1
        else:
            material_faces["sediment"] += 1

    # Per-face dominant-axis projection is a GLB-safe triplanar substitute.
    # Steep canyon walls use YZ/XZ UVs, while floors use XY, keeping the same
    # 18 m texel scale instead of stretching a top-down atlas vertically.
    uv_layer = mesh.uv_layers.new(name="UV_Seafloor_DominantAxis")
    texture_scale_m = 18.0
    for polygon in mesh.polygons:
        normal = polygon.normal
        dominant = max(range(3), key=lambda axis: abs(normal[axis]))
        for loop_index in polygon.loop_indices:
            vertex = mesh.vertices[mesh.loops[loop_index].vertex_index].co
            if dominant == 0:
                uv = (vertex.y / texture_scale_m, vertex.z / texture_scale_m)
            elif dominant == 1:
                uv = (vertex.x / texture_scale_m, vertex.z / texture_scale_m)
            else:
                uv = (vertex.x / texture_scale_m, vertex.y / texture_scale_m)
            uv_layer.data[loop_index].uv = uv
    obj = bpy.data.objects.new("TERRAIN__SEAFLOOR", mesh)
    collection.objects.link(obj)
    obj.parent = root
    obj["semantic"] = "walkable_terrain"
    obj["collision_hint"] = "terrain"
    min_z = min(vertex[2] for vertex in vertices)
    max_z = max(vertex[2] for vertex in vertices)
    terrain_z = [vertex[2] for vertex in vertices]
    mean_z = sum(terrain_z) / len(terrain_z)
    height_std = math.sqrt(sum((value - mean_z) ** 2 for value in terrain_z) / len(terrain_z))
    dx = size_x / nx
    dy = size_y / ny
    slopes = []
    for iy in range(1, ny):
        for ix in range(1, nx):
            center = iy * stride + ix
            dz_dx = (vertices[center + 1][2] - vertices[center - 1][2]) / (2.0 * dx)
            dz_dy = (vertices[center + stride][2] - vertices[center - stride][2]) / (2.0 * dy)
            slopes.append(math.hypot(dz_dx, dz_dy))
    p05_z = percentile(terrain_z, 0.05)
    p95_z = percentile(terrain_z, 0.95)
    relief_routes = route_relief_metrics()
    shelter = site_shelter_metrics()
    obj["terrain_grid_x"] = nx
    obj["terrain_grid_y"] = ny
    obj["map_size_x_m"] = size_x
    obj["map_size_y_m"] = size_y
    obj["map_area_m2"] = round(size_x * size_y, 2)
    obj["terrain_min_z"] = round(min_z, 4)
    obj["terrain_max_z"] = round(max_z, 4)
    obj["terrain_range_z"] = round(max_z - min_z, 4)
    obj["terrain_height_std_m"] = round(height_std, 4)
    obj["terrain_p05_z"] = round(p05_z, 4)
    obj["terrain_p50_z"] = round(percentile(terrain_z, 0.50), 4)
    obj["terrain_p95_z"] = round(p95_z, 4)
    obj["terrain_p95_p05_m"] = round(p95_z - p05_z, 4)
    obj["terrain_slope_p50"] = round(percentile(slopes, 0.50), 4)
    obj["terrain_slope_p90"] = round(percentile(slopes, 0.90), 4)
    obj["terrain_slope_p95"] = round(percentile(slopes, 0.95), 4)
    obj["terrain_slope_p99"] = round(percentile(slopes, 0.99), 4)
    obj["terrain_slope_over_10deg_fraction"] = round(
        sum(value >= math.tan(math.radians(10.0)) for value in slopes) / len(slopes), 4
    )
    obj["terrain_slope_over_18deg_fraction"] = round(
        sum(value >= math.tan(math.radians(18.0)) for value in slopes) / len(slopes), 4
    )
    obj["terrain_profile"] = "mountainous_ridged_bowls"
    obj["route_corridor_inner_m"] = ROUTE_CORRIDOR_INNER
    obj["route_corridor_outer_m"] = ROUTE_CORRIDOR_OUTER
    obj["terrain_material_layer_count"] = len(material_faces)
    obj["terrain_material_projection"] = "dominant_axis_glb_safe"
    obj["terrain_material_texture_scale_m"] = texture_scale_m
    obj["terrain_material_faces_json"] = json.dumps(material_faces, separators=(",", ":"))
    obj["terrain_rock_faces"] = material_faces["bedrock"]
    obj["terrain_silt_faces"] = material_faces["silt"]
    obj["route_total_length_3d_m"] = relief_routes["route_total_length_3d_m"]
    obj["route_slope_p95"] = relief_routes["route_slope_p95"]
    obj["site_shelter_min_median_rise_m"] = min(
        metrics["rise_median_m"] for metrics in shelter.values()
    )
    root["terrain_profile"] = "mountainous_ridged_bowls"
    root["route_corridor_inner_m"] = ROUTE_CORRIDOR_INNER
    root["route_corridor_outer_m"] = ROUTE_CORRIDOR_OUTER
    root["route_total_length_3d_m"] = relief_routes["route_total_length_3d_m"]
    root["route_slope_p95"] = relief_routes["route_slope_p95"]
    root["site_shelter_metrics_json"] = json.dumps(shelter, separators=(",", ":"))
    root["terrain_material_layer_count"] = len(material_faces)
    root["terrain_material_projection"] = "dominant_axis_glb_safe"
    root["terrain_material_faces_json"] = json.dumps(material_faces, separators=(",", ":"))
    return obj


def custom_mesh(name, vertices, faces, material):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.materials.append(material)
    mesh.update()
    mesh.use_fake_user = True
    return mesh


def add_cylindrical_uv(mesh, layer_name="UV_Rock"):
    minimum_z = min((vertex.co.z for vertex in mesh.vertices), default=0.0)
    maximum_z = max((vertex.co.z for vertex in mesh.vertices), default=1.0)
    z_span = max(maximum_z - minimum_z, 1e-6)
    layer = mesh.uv_layers.new(name=layer_name)
    for polygon in mesh.polygons:
        loop_uvs = []
        for loop_index in polygon.loop_indices:
            vertex = mesh.vertices[mesh.loops[loop_index].vertex_index].co
            u = (math.atan2(vertex.y, vertex.x) / math.tau) % 1.0
            v = (vertex.z - minimum_z) / z_span * 1.65
            loop_uvs.append([loop_index, u, v])
        if loop_uvs and max(item[1] for item in loop_uvs) - min(item[1] for item in loop_uvs) > 0.5:
            for item in loop_uvs:
                if item[1] < 0.25:
                    item[1] += 1.0
        for loop_index, u, v in loop_uvs:
            layer.data[loop_index].uv = (u * 2.25, v)


def make_boulder_prototypes(materials, count=8):
    """Build reusable non-primitive boulder silhouettes with layered strata."""
    prototypes = []
    for variant in range(count):
        local_rng = random.Random(4813 + variant * 97)
        sides = 10 + variant % 3
        levels = (
            (0.00, 0.70),
            (0.12, 1.00),
            (0.38, 0.93),
            (0.64, 0.72),
            (0.84, 0.43),
        )
        stretch_x = local_rng.uniform(0.88, 1.18)
        stretch_y = local_rng.uniform(0.70, 1.04)
        lean = Vector((local_rng.uniform(-0.16, 0.16), local_rng.uniform(-0.13, 0.13)))
        vertices = []
        faces = []
        for level_index, (z, base_radius) in enumerate(levels):
            twist = level_index * local_rng.uniform(-0.09, 0.11)
            for side in range(sides):
                angle = math.tau * side / sides + twist
                radial = base_radius * (
                    1.0
                    + 0.14 * math.sin(side * 2.17 + variant * 0.8)
                    + local_rng.uniform(-0.075, 0.075)
                )
                vertices.append((
                    math.cos(angle) * radial * stretch_x + lean.x * z,
                    math.sin(angle) * radial * stretch_y + lean.y * z,
                    z * local_rng.uniform(0.97, 1.035),
                ))
        for level_index in range(len(levels) - 1):
            lower = level_index * sides
            upper = (level_index + 1) * sides
            for side in range(sides):
                nxt = (side + 1) % sides
                faces.append((lower + side, lower + nxt, upper + nxt, upper + side))
        apex_index = len(vertices)
        vertices.append((lean.x * 1.15, lean.y * 1.15, 1.0))
        top_start = (len(levels) - 1) * sides
        for side in range(sides):
            faces.append((top_start + side, top_start + (side + 1) % sides, apex_index))
        faces.append(tuple(reversed(range(sides))))
        material = materials["rock"] if variant % 3 else materials["rock_light"]
        mesh = custom_mesh(f"MESH_Boulder_Strata_{variant + 1:02d}", vertices, faces, material)
        add_cylindrical_uv(mesh)
        for polygon in mesh.polygons:
            polygon.use_smooth = polygon.center.z > 0.08
        prototypes.append(mesh)
    return prototypes


def make_seagrass_patch_mesh(material, variant=0):
    local_rng = random.Random(8107 + variant * 43)
    vertices = []
    faces = []
    for blade in range(9 + variant):
        angle = local_rng.uniform(0.0, math.tau)
        base_x = local_rng.uniform(-0.48, 0.48)
        base_y = local_rng.uniform(-0.48, 0.48)
        height = local_rng.uniform(0.62, 1.18)
        width = local_rng.uniform(0.055, 0.125)
        sway = local_rng.uniform(0.10, 0.28)
        side_x = math.cos(angle) * width
        side_y = math.sin(angle) * width
        bend_x = -math.sin(angle) * sway
        bend_y = math.cos(angle) * sway
        base = len(vertices)
        segments = 6
        for segment in range(segments + 1):
            t = segment / segments
            taper = max(0.10, 1.0 - t * 0.86)
            wave = math.sin(t * math.pi * 1.35 + blade * 0.7) * sway * t
            center_x = base_x + bend_x * t * t + math.cos(angle) * wave
            center_y = base_y + bend_y * t * t + math.sin(angle) * wave
            vertices.extend([
                (center_x - side_x * taper, center_y - side_y * taper, height * t),
                (center_x + side_x * taper, center_y + side_y * taper, height * t),
            ])
        for segment in range(segments):
            index = base + segment * 2
            faces.append((index, index + 1, index + 3, index + 2))
    return custom_mesh(f"MESH_Seagrass_Patch_{variant + 1:02d}", vertices, faces, material)


def make_reef_carpet_mesh(material, variant=0):
    """Compact reusable low-profile reef mat for dense distant coverage.

    Each object represents several small polyps, so the visual density can rise
    without importing another high-poly prop or creating unique geometry per
    placement.  The uneven footprint deliberately avoids a circular stamp.
    """
    local_rng = random.Random(16091 + variant * 71 + sum(ord(char) for char in material.name))
    vertices = []
    faces = []
    bud_count = 8 + variant * 2
    for bud in range(bud_count):
        angle = local_rng.uniform(0.0, math.tau)
        distance = (local_rng.random() ** 0.72) * local_rng.uniform(0.25, 0.92)
        center = Vector((
            math.cos(angle) * distance * local_rng.uniform(0.75, 1.15),
            math.sin(angle) * distance * local_rng.uniform(0.58, 0.96),
            local_rng.uniform(0.03, 0.12),
        ))
        radius = local_rng.uniform(0.10, 0.22)
        append_coral_bud(
            vertices,
            faces,
            center,
            radius,
            height_scale=local_rng.uniform(0.72, 1.18),
        )
    mesh = custom_mesh(
        f"MESH_Reef_Carpet_{material.name}_{variant + 1:02d}",
        vertices,
        faces,
        material,
    )
    mesh["effective_polyp_count"] = bud_count
    return mesh


def append_tapered_tube(vertices, faces, start, end, start_radius, end_radius, sides=7):
    start = Vector(start)
    end = Vector(end)
    axis = end - start
    if axis.length < 1e-5:
        return
    axis.normalize()
    reference = Vector((0.0, 0.0, 1.0))
    if abs(axis.dot(reference)) > 0.90:
        reference = Vector((1.0, 0.0, 0.0))
    side_a = axis.cross(reference).normalized()
    side_b = axis.cross(side_a).normalized()
    base = len(vertices)
    for center, radius in ((start, start_radius), (end, end_radius)):
        for side in range(sides):
            angle = math.tau * side / sides
            point = center + side_a * (math.cos(angle) * radius) + side_b * (math.sin(angle) * radius)
            vertices.append(tuple(point))
    for side in range(sides):
        nxt = (side + 1) % sides
        faces.append((base + side, base + nxt, base + sides + nxt, base + sides + side))
    faces.append(tuple(reversed(range(base, base + sides))))
    faces.append(tuple(range(base + sides, base + sides * 2)))


def append_coral_bud(vertices, faces, center, radius, height_scale=1.35):
    center = Vector(center)
    base = len(vertices)
    vertices.extend([
        tuple(center + Vector((radius, 0.0, 0.0))),
        tuple(center + Vector((-radius, 0.0, 0.0))),
        tuple(center + Vector((0.0, radius, 0.0))),
        tuple(center + Vector((0.0, -radius, 0.0))),
        tuple(center + Vector((0.0, 0.0, radius * height_scale))),
        tuple(center + Vector((0.0, 0.0, -radius * 0.72))),
    ])
    faces.extend([
        (base + 4, base + 0, base + 2), (base + 4, base + 2, base + 1),
        (base + 4, base + 1, base + 3), (base + 4, base + 3, base + 0),
        (base + 5, base + 2, base + 0), (base + 5, base + 1, base + 2),
        (base + 5, base + 3, base + 1), (base + 5, base + 0, base + 3),
    ])


def make_ocean_canopy(materials, root, collection, size_x=520.0, size_y=460.0,
                      water_z=42.0):
    nx, ny = 28, 25
    vertices = []
    faces = []
    for iy in range(ny + 1):
        y = -size_y * 0.54 + size_y * 1.08 * iy / ny
        for ix in range(nx + 1):
            x = -size_x * 0.54 + size_x * 1.08 * ix / nx
            wave = 0.52 * math.sin(x * 0.032 + y * 0.014) + 0.24 * math.cos(y * 0.047)
            vertices.append((x, y, water_z + wave))
    stride = nx + 1
    for iy in range(ny):
        for ix in range(nx):
            a = iy * stride + ix
            faces.append((a, a + 1, a + stride + 1, a + stride))
    surface_mesh = custom_mesh("MESH_Ocean_Surface_Waves", vertices, faces, materials["water_surface"])
    surface = object_from_mesh(
        surface_mesh, "OCEAN__WATER_SURFACE", (0.0, 0.0, 0.0),
        parent=root, collection=collection, semantic="ocean_surface",
        collision_hint="none", water_height_m=water_z,
    )

    sides = 64
    radius = math.hypot(size_x * 0.5, size_y * 0.5) + 18.0
    bottom_z = -36.0
    curtain_vertices = []
    curtain_faces = []
    for level_z in (bottom_z, water_z + 1.0):
        for index in range(sides):
            angle = math.tau * index / sides
            wobble = 1.0 + 0.018 * math.sin(angle * 7.0)
            curtain_vertices.append((math.cos(angle) * radius * wobble,
                                     math.sin(angle) * radius * wobble, level_z))
    for index in range(sides):
        nxt = (index + 1) % sides
        curtain_faces.append((index, nxt, sides + nxt, sides + index))
    curtain_mesh = custom_mesh(
        "MESH_Ocean_Distant_Curtain", curtain_vertices, curtain_faces, materials["water_haze"]
    )
    object_from_mesh(
        curtain_mesh, "OCEAN__DISTANT_HAZE_CURTAIN", (0.0, 0.0, 0.0),
        parent=root, collection=collection, semantic="ocean_haze",
        collision_hint="none", horizon_radius_m=round(radius, 2),
    )
    return surface


def make_caustic_mesh(material):
    vertices = [(0.0, 0.0, 0.0)]
    rim = [
        (1.00, 0.00), (0.67, 0.42), (0.24, 0.82), (-0.22, 0.72),
        (-0.78, 0.48), (-0.94, -0.04), (-0.55, -0.55), (-0.05, -0.78),
        (0.55, -0.62), (0.86, -0.28),
    ]
    vertices.extend((x, y, 0.0) for x, y in rim)
    faces = []
    for index in range(len(rim)):
        faces.append((0, index + 1, (index + 1) % len(rim) + 1))
    return custom_mesh("MESH_Caustic_Irregular_Patch", vertices, faces, material)


def make_particle_cloud_mesh(material):
    vertices = []
    faces = []
    offsets = (
        (-0.38, -0.24, -0.30), (0.31, -0.18, -0.12), (-0.12, 0.34, -0.05),
        (0.39, 0.27, 0.18), (-0.28, 0.12, 0.31), (0.05, -0.38, 0.38),
        (-0.42, 0.38, 0.06), (0.22, 0.06, -0.40),
    )
    for index, (x, y, z) in enumerate(offsets):
        radius = 0.025 + (index % 3) * 0.009
        base = len(vertices)
        vertices.extend([
            (x + radius, y, z), (x - radius, y, z),
            (x, y + radius, z), (x, y - radius, z),
            (x, y, z + radius * 1.5), (x, y, z - radius * 1.5),
        ])
        faces.extend([
            (base + 4, base + 0, base + 2), (base + 4, base + 2, base + 1),
            (base + 4, base + 1, base + 3), (base + 4, base + 3, base + 0),
            (base + 5, base + 2, base + 0), (base + 5, base + 1, base + 2),
            (base + 5, base + 3, base + 1), (base + 5, base + 0, base + 3),
        ])
    return custom_mesh("MESH_Suspended_Particle_Cloud", vertices, faces, material)


def append_lowpoly_fish(vertices, faces, offset, scale):
    ox, oy, oz = offset
    source = [
        (0.82, 0.0, 0.0), (0.02, 0.0, 0.27), (0.02, 0.0, -0.22),
        (0.02, 0.18, 0.0), (0.02, -0.18, 0.0), (-0.62, 0.0, 0.0),
        (-0.58, 0.0, 0.04), (-1.02, 0.0, 0.36), (-0.98, 0.0, -0.32),
    ]
    base = len(vertices)
    vertices.extend((ox + x * scale, oy + y * scale, oz + z * scale) for x, y, z in source)
    faces.extend([
        (base + 0, base + 1, base + 3), (base + 0, base + 3, base + 2),
        (base + 0, base + 2, base + 4), (base + 0, base + 4, base + 1),
        (base + 5, base + 3, base + 1), (base + 5, base + 2, base + 3),
        (base + 5, base + 4, base + 2), (base + 5, base + 1, base + 4),
        (base + 6, base + 7, base + 8), (base + 8, base + 7, base + 6),
    ])


def make_fish_school_mesh(material):
    vertices = []
    faces = []
    offsets = (
        (0.0, 0.0, 0.0), (-1.2, 0.7, 0.28), (-1.5, -0.8, -0.18),
        (-2.7, 0.18, 0.46), (-3.2, -0.92, 0.08), (-3.6, 1.0, -0.28),
        (-4.8, 0.25, 0.18), (-5.3, -0.68, 0.52), (-5.8, 0.94, 0.02),
    )
    for index, offset in enumerate(offsets):
        append_lowpoly_fish(vertices, faces, offset, 0.72 + (index % 4) * 0.09)
    return custom_mesh("MESH_Lowpoly_Fish_School", vertices, faces, material)


def make_kelp_ribbon_mesh(material):
    vertices = []
    faces = []
    segments = 9
    for axis in range(2):
        base = len(vertices)
        for index in range(segments + 1):
            t = index / segments
            width = 0.52 * (1.0 - t * 0.60)
            sway = 0.16 * math.sin(t * math.tau * 1.35)
            if axis == 0:
                vertices.extend([(-width, sway, t), (width, sway, t)])
            else:
                vertices.extend([(sway, -width, t), (sway, width, t)])
        for index in range(segments):
            a = base + index * 2
            faces.extend([(a, a + 1, a + 3, a + 2), (a + 2, a + 3, a + 1, a)])
    return custom_mesh("MESH_Kelp_Cross_Ribbon", vertices, faces, material)


def make_bubble_trail_mesh(material):
    vertices = []
    faces = []
    major_segments = 10
    minor_segments = 4
    for bubble in range(7):
        radius = 0.055 + bubble * 0.012
        center = (0.09 * math.sin(bubble * 1.7), 0.07 * math.cos(bubble * 1.2), bubble * 0.42)
        base = len(vertices)
        for major in range(major_segments):
            a = math.tau * major / major_segments
            for minor in range(minor_segments):
                b = math.tau * minor / minor_segments
                ring = radius + radius * 0.22 * math.cos(b)
                vertices.append((
                    center[0] + math.cos(a) * ring,
                    center[1] + math.sin(a) * ring,
                    center[2] + radius * 0.22 * math.sin(b),
                ))
        for major in range(major_segments):
            for minor in range(minor_segments):
                a = base + major * minor_segments + minor
                b = base + ((major + 1) % major_segments) * minor_segments + minor
                c = base + ((major + 1) % major_segments) * minor_segments + (minor + 1) % minor_segments
                d = base + major * minor_segments + (minor + 1) % minor_segments
                faces.append((a, b, c, d))
    return custom_mesh("MESH_Bubble_Trail_Custom", vertices, faces, material)


def make_distant_spire_mesh(material):
    sides = 7
    levels = ((0.0, 0.58), (0.34, 0.46), (0.67, 0.27), (0.88, 0.16))
    vertices = []
    faces = []
    for level_index, (z, radius) in enumerate(levels):
        for index in range(sides):
            angle = math.tau * index / sides
            irregular = 1.0 + 0.16 * math.sin(index * 2.1 + level_index * 1.7)
            vertices.append((math.cos(angle) * radius * irregular,
                             math.sin(angle) * radius * irregular, z))
    apex = len(vertices)
    vertices.append((0.06, -0.04, 1.0))
    for level_index in range(len(levels) - 1):
        start = level_index * sides
        nxt = (level_index + 1) * sides
        for index in range(sides):
            j = (index + 1) % sides
            faces.append((start + index, start + j, nxt + j, nxt + index))
    top_start = (len(levels) - 1) * sides
    for index in range(sides):
        faces.append((top_start + index, top_start + (index + 1) % sides, apex))
    faces.append(tuple(reversed(range(sides))))
    return custom_mesh("MESH_Distant_Rock_Spire", vertices, faces, material)


def add_ocean_environment(primitives, materials, root, collection, rng,
                          size_x=520.0, size_y=460.0):
    make_ocean_canopy(materials, root, collection, size_x, size_y)
    caustic_mesh = make_caustic_mesh(materials["caustic"])
    particle_mesh = make_particle_cloud_mesh(materials["particulate"])
    fish_mesh = make_fish_school_mesh(materials["fish"])
    kelp_mesh = make_kelp_ribbon_mesh(materials["kelp_ribbon"])
    bubble_mesh = make_bubble_trail_mesh(materials["bubble"])
    spire_mesh = make_distant_spire_mesh(materials["rock"])
    counts = {
        "caustic_patches": 0,
        "particle_clouds": 0,
        "fish_schools": 0,
        "kelp_ribbons": 0,
        "bubble_trails": 0,
        "distant_spires": 0,
    }

    for index in range(120):
        x = rng.uniform(-size_x * 0.47, size_x * 0.47)
        y = rng.uniform(-size_y * 0.46, size_y * 0.46)
        z = terrain_height(x, y) + 0.10
        scale_x = rng.uniform(2.8, 7.5)
        scale_y = rng.uniform(0.7, 2.0)
        object_from_mesh(
            caustic_mesh, f"CAUSTIC__PATCH_{index + 1:03d}", (x, y, z),
            scale=(scale_x, scale_y, 1.0), rotation=(0.0, 0.0, rng.uniform(0.0, math.tau)),
            parent=root, collection=collection, semantic="caustic_decal",
            collision_hint="none",
        )
        counts["caustic_patches"] += 1

    for index in range(180):
        x = rng.uniform(-size_x * 0.48, size_x * 0.48)
        y = rng.uniform(-size_y * 0.47, size_y * 0.47)
        floor_z = terrain_height(x, y)
        z = min(37.0, floor_z + rng.uniform(2.0, 17.0))
        object_from_mesh(
            particle_mesh, f"OCEAN__PARTICLE_CLOUD_{index + 1:03d}", (x, y, z),
            scale=(rng.uniform(1.6, 3.3), rng.uniform(1.6, 3.3), rng.uniform(1.5, 3.1)),
            rotation=(rng.uniform(-0.2, 0.2), rng.uniform(-0.2, 0.2), rng.uniform(0.0, math.tau)),
            parent=root, collection=collection, semantic="suspended_particulate",
            collision_hint="none",
        )
        counts["particle_clouds"] += 1

    school_zones = (
        (-235.0, -70.0, 55.0, 205.0), (55.0, 235.0, 50.0, 205.0),
        (-235.0, -55.0, -205.0, -55.0), (55.0, 235.0, -210.0, -50.0),
        (-80.0, 80.0, -85.0, 85.0),
    )
    school_index = 0
    for xmin, xmax, ymin, ymax in school_zones:
        for _ in range(6):
            x = rng.uniform(xmin, xmax)
            y = rng.uniform(ymin, ymax)
            if near_site(x, y, 6.0):
                continue
            school_index += 1
            z = min(34.0, terrain_height(x, y) + rng.uniform(5.5, 13.5))
            object_from_mesh(
                fish_mesh, f"OCEAN__FISH_SCHOOL_{school_index:03d}", (x, y, z),
                scale=(rng.uniform(1.1, 2.0), rng.uniform(0.9, 1.6), rng.uniform(0.9, 1.5)),
                rotation=(rng.uniform(-0.08, 0.08), rng.uniform(-0.12, 0.12), rng.uniform(0.0, math.tau)),
                parent=root, collection=collection, semantic="fish_school",
                collision_hint="none", fish_count=9,
            )
            counts["fish_schools"] += 1

    kelp_zones = (
        (-245.0, -90.0, 55.0, 215.0, 105, 13),
        (55.0, 235.0, 35.0, 210.0, 78, 10),
        (-235.0, -70.0, -215.0, -55.0, 72, 10),
        (45.0, 235.0, -215.0, -40.0, 74, 10),
        (-78.0, 78.0, -84.0, 88.0, 50, 7),
    )
    kelp_index = 0
    kelp_cluster_count = 0
    for xmin, xmax, ymin, ymax, count, anchor_count in kelp_zones:
        raw_anchors = make_cluster_anchors(
            rng, (xmin, xmax, ymin, ymax), anchor_count, 18.0,
            route_clearance=5.0, site_clearance=4.0,
            slope_min=0.01, slope_max=0.58, floor_max=28.0,
        )
        anchors = [
            make_ecological_anchor(
                rng,
                point,
                rng.uniform(8.0, 14.8),
                index,
                f"KELP_ZONE_{kelp_cluster_count + 1}",
            )
            for index, point in enumerate(raw_anchors)
        ]
        kelp_cluster_count += len(anchors)
        if not anchors:
            continue
        for member_index in range(count):
            anchor = anchors[member_index] if member_index < len(anchors) else weighted_ecological_anchor(rng, anchors)
            point = sample_ecological_cluster_point(
                rng, anchor, profile="high", route_clearance=2.5,
                site_clearance=2.0, slope_max=0.72, floor_max=31.0,
            )
            if point is None:
                continue
            x, y, z, slope, _normal = point
            kelp_index += 1
            anchor["profile_counts"]["high"] += 1
            object_from_mesh(
                kelp_mesh, f"OCEAN__KELP_RIBBON_{kelp_index:03d}",
                (x, y, z),
                scale=(rng.uniform(0.55, 1.2), rng.uniform(0.55, 1.2), rng.uniform(2.8, 7.5)),
                rotation=(0.0, 0.0, rng.uniform(0.0, math.tau)),
                parent=root, collection=collection, semantic="kelp_ribbon",
                collision_hint="foliage", terrain_slope=round(slope, 4),
                cluster_index=anchors.index(anchor) + 1,
                silhouette_profile="high",
                performance_class="distance_cull_foliage",
            )
            counts["kelp_ribbons"] += 1
    root["ocean_kelp_cluster_count"] = kelp_cluster_count

    vent_centers = (
        (-188.0, -154.0), (-221.0, -132.0), (177.0, -188.0),
        (218.0, -144.0), (166.0, 121.0), (210.0, 166.0),
    )
    bubble_index = 0
    for cx, cy in vent_centers:
        for _ in range(5):
            x = cx + rng.uniform(-6.0, 6.0)
            y = cy + rng.uniform(-6.0, 6.0)
            bubble_index += 1
            object_from_mesh(
                bubble_mesh, f"OCEAN__BUBBLE_TRAIL_{bubble_index:03d}",
                (x, y, terrain_height(x, y) + 0.15),
                scale=(rng.uniform(1.3, 2.3), rng.uniform(1.3, 2.3), rng.uniform(1.2, 2.0)),
                rotation=(0.0, 0.0, rng.uniform(0.0, math.tau)),
                parent=root, collection=collection, semantic="bubble_trail",
                collision_hint="none",
            )
            counts["bubble_trails"] += 1

    spire_index = 0
    for angle in [math.tau * index / 30.0 for index in range(30)]:
        radius_x = size_x * rng.uniform(0.40, 0.47)
        radius_y = size_y * rng.uniform(0.40, 0.47)
        x = math.cos(angle) * radius_x
        y = math.sin(angle) * radius_y
        if near_site(x, y, 10.0):
            continue
        spire_index += 1
        height = rng.uniform(8.0, 23.0)
        object_from_mesh(
            spire_mesh, f"OCEAN__DISTANT_SPIRE_{spire_index:03d}",
            (x, y, terrain_height(x, y) - 0.15),
            scale=(height * rng.uniform(0.36, 0.62), height * rng.uniform(0.36, 0.62), height),
            rotation=(0.0, 0.0, rng.uniform(0.0, math.tau)),
            parent=root, collection=collection, semantic="distant_silhouette",
            collision_hint="landmark",
        )
        counts["distant_spires"] += 1

    for key, value in counts.items():
        root[f"ocean_{key}"] = value
    root["ocean_surface_height_m"] = 42.0
    return counts


def point_segment_distance(point, a, b):
    point_v = Vector(point)
    a_v = Vector(a)
    b_v = Vector(b)
    segment = b_v - a_v
    denom = max(segment.length_squared, 1e-8)
    t = max(0.0, min(1.0, (point_v - a_v).dot(segment) / denom))
    return (point_v - (a_v + segment * t)).length


def near_route(x, y, margin=5.0):
    for points in NAVIGATION_CORRIDORS.values():
        for a, b in zip(points, points[1:]):
            if point_segment_distance((x, y), a, b) < margin:
                return True
    return False


def near_site(x, y, extra=5.0):
    for data in SITES.values():
        sx, sy = data["position"]
        if math.hypot(x - sx, y - sy) < data["radius"] + extra:
            return True
    return False


def near_site_core(x, y, extra=3.0):
    """Protect only the actual building pad, leaving its mountain ring alive."""
    for key, data in SITES.items():
        sx, sy = data["position"]
        if math.hypot(x - sx, y - sy) < SITE_RELIEF[key]["pad_inner"] + extra:
            return True
    return False


def terrain_gradient(x, y, step=2.0):
    dz_dx = (terrain_height(x + step, y) - terrain_height(x - step, y)) / (2.0 * step)
    dz_dy = (terrain_height(x, y + step) - terrain_height(x, y - step)) / (2.0 * step)
    normal = Vector((-dz_dx, -dz_dy, 1.0)).normalized()
    return dz_dx, dz_dy, math.hypot(dz_dx, dz_dy), normal


def sample_scatter_point(rng, bounds, route_clearance=4.0, site_clearance=3.0,
                         hard_site=False, slope_min=0.0, slope_max=1.4,
                         floor_max=35.0, attempts=90):
    xmin, xmax, ymin, ymax = bounds
    for _attempt in range(attempts):
        x = rng.uniform(xmin, xmax)
        y = rng.uniform(ymin, ymax)
        if route_clearance > 0.0 and near_route(x, y, route_clearance):
            continue
        if hard_site:
            if near_site(x, y, site_clearance):
                continue
        elif near_site_core(x, y, site_clearance):
            continue
        z = terrain_height(x, y)
        if floor_max is not None and z > floor_max:
            continue
        _gx, _gy, slope, normal = terrain_gradient(x, y)
        if slope < slope_min or slope > slope_max:
            continue
        return x, y, z, slope, normal
    return None


def sample_cluster_point(rng, center, radius, route_clearance=4.0, site_clearance=3.0,
                         hard_site=False, slope_min=0.0, slope_max=1.4,
                         floor_max=35.0, attempts=40):
    """Sample a natural island around an anchor without filling the whole map."""
    cx, cy = center[:2]
    for _attempt in range(attempts):
        angle = rng.uniform(0.0, math.tau)
        distance = radius * (rng.random() ** 0.82)
        x = cx + math.cos(angle) * distance
        y = cy + math.sin(angle) * distance
        if not (-257.0 < x < 257.0 and -227.0 < y < 227.0):
            continue
        if route_clearance > 0.0 and near_route(x, y, route_clearance):
            continue
        if hard_site:
            if near_site(x, y, site_clearance):
                continue
        elif near_site_core(x, y, site_clearance):
            continue
        z = terrain_height(x, y)
        if floor_max is not None and z > floor_max:
            continue
        _gx, _gy, slope, normal = terrain_gradient(x, y)
        if slope < slope_min or slope > slope_max:
            continue
        return x, y, z, slope, normal
    return None


def make_ecological_anchor(rng, point, radius, index, biome):
    """Attach deterministic shape and density variation to a cluster anchor."""
    density_bands = (0.34, 0.52, 0.76, 1.04, 1.43, 1.88)
    band = (index * 5 + sum(ord(char) for char in biome)) % len(density_bands)
    orientation = rng.uniform(0.0, math.tau)
    lobe_count = 2 + ((index + len(biome)) % 3)
    return {
        "point": point,
        "radius": radius,
        "density_weight": density_bands[band] * rng.uniform(0.90, 1.10),
        "orientation": orientation,
        "aspect": rng.uniform(0.48, 0.88),
        "void_angle": orientation + rng.uniform(-1.15, 1.15),
        "void_half_width": rng.uniform(0.34, 0.68),
        "lobe_angles": [
            orientation + math.tau * lobe / lobe_count + rng.uniform(-0.24, 0.24)
            for lobe in range(lobe_count)
        ],
        "profile_counts": {"low": 0, "mid": 0, "high": 0},
    }


def weighted_ecological_anchor(rng, anchors):
    if not anchors:
        return None
    return rng.choices(
        anchors,
        weights=[anchor["density_weight"] for anchor in anchors],
        k=1,
    )[0]


def sample_ecological_cluster_point(
        rng, anchor, profile="mid", route_clearance=4.0, site_clearance=3.0,
        hard_site=False, slope_min=0.0, slope_max=1.4, floor_max=35.0,
        attempts=56):
    """Sample an anisotropic, lobed cluster with a readable internal void.

    A mixture of dense lobes and sparse satellites produces natural groups,
    while the excluded angular wedge prevents every cluster from becoming a
    uniformly filled disc.  Low cover spreads widest; tall silhouettes remain
    closer to protected cluster cores.
    """
    profile_settings = {
        "low": (0.64, 1.16, 0.74, 0.18),
        "mid": (0.42, 1.00, 0.62, 0.12),
        "high": (0.22, 0.82, 0.54, 0.08),
    }
    inner, outer, radial_power, satellite_chance = profile_settings[profile]
    cx, cy = anchor["point"][:2]
    radius = anchor["radius"]
    cos_orientation = math.cos(anchor["orientation"])
    sin_orientation = math.sin(anchor["orientation"])
    for _attempt in range(attempts):
        satellite = rng.random() < satellite_chance
        lobe_angle = rng.choice(anchor["lobe_angles"])
        angle = lobe_angle + rng.gauss(0.0, 0.34 if satellite else 0.22)
        normalized_distance = inner + (outer - inner) * (rng.random() ** radial_power)
        if satellite:
            normalized_distance *= rng.uniform(1.03, 1.20)

        angle_to_void = abs(
            (angle - anchor["void_angle"] + math.pi) % math.tau - math.pi
        )
        if angle_to_void < anchor["void_half_width"] and normalized_distance > inner * 0.72:
            continue

        local_x = math.cos(angle) * radius * normalized_distance
        local_y = math.sin(angle) * radius * normalized_distance * anchor["aspect"]
        x = cx + local_x * cos_orientation - local_y * sin_orientation
        y = cy + local_x * sin_orientation + local_y * cos_orientation
        if not (-257.0 < x < 257.0 and -227.0 < y < 227.0):
            continue
        if route_clearance > 0.0 and near_route(x, y, route_clearance):
            continue
        if hard_site:
            if near_site(x, y, site_clearance):
                continue
        elif near_site_core(x, y, site_clearance):
            continue
        z = terrain_height(x, y)
        if floor_max is not None and z > floor_max:
            continue
        _gx, _gy, slope, normal = terrain_gradient(x, y)
        if slope < slope_min or slope > slope_max:
            continue
        return x, y, z, slope, normal
    return None


def make_cluster_anchors(rng, bounds, count, minimum_spacing, **sample_kwargs):
    anchors = []
    attempts = max(24, count * 16)
    for _attempt in range(attempts):
        if len(anchors) >= count:
            break
        point = sample_scatter_point(rng, bounds, **sample_kwargs)
        if point is None:
            continue
        if any(math.hypot(point[0] - other[0], point[1] - other[1]) < minimum_spacing for other in anchors):
            continue
        anchors.append(point)
    return anchors


def align_object_to_terrain(obj, normal, yaw, influence=1.0):
    blended = Vector((
        normal.x * influence,
        normal.y * influence,
        max(0.25, normal.z),
    )).normalized()
    alignment = blended.to_track_quat("Z", "Y")
    obj.rotation_mode = "QUATERNION"
    obj.rotation_quaternion = Quaternion(blended, yaw) @ alignment
    return obj


def make_path_ribbon(name, points, width, material, root, collection):
    vertices = []
    faces = []
    samples = []
    for segment_index, (a, b) in enumerate(zip(points, points[1:])):
        steps = max(2, int(math.dist(a, b) / 3.5))
        for step in range(steps):
            if segment_index > 0 and step == 0:
                continue
            t = step / steps
            samples.append((a[0] * (1 - t) + b[0] * t, a[1] * (1 - t) + b[1] * t))
    samples.append(points[-1])
    for index, point in enumerate(samples):
        if index == 0:
            tangent = Vector(samples[1]) - Vector(samples[0])
        elif index == len(samples) - 1:
            tangent = Vector(samples[-1]) - Vector(samples[-2])
        else:
            tangent = Vector(samples[index + 1]) - Vector(samples[index - 1])
        tangent.normalize()
        side = Vector((-tangent.y, tangent.x)) * (width * 0.5)
        z = terrain_height(point[0], point[1]) + 0.08
        vertices.append((point[0] - side.x, point[1] - side.y, z))
        vertices.append((point[0] + side.x, point[1] + side.y, z))
    for index in range(len(samples) - 1):
        a = index * 2
        faces.append((a, a + 1, a + 3, a + 2))
    mesh = bpy.data.meshes.new(f"MESH_{name}")
    mesh.from_pydata(vertices, [], faces)
    mesh.materials.append(material)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)
    obj.parent = root
    obj["semantic"] = "navigation_path"
    return obj


def add_route_beacons(primitives, materials, root, collection):
    counter = 0
    for route_id, points in ROUTES.items():
        for a, b in zip(points, points[1:]):
            distance = math.dist(a, b)
            steps = max(1, int(distance / 20.0))
            for step in range(1, steps + 1):
                t = step / (steps + 1)
                x = a[0] * (1 - t) + b[0] * t
                y = a[1] * (1 - t) + b[1] * t
                z = terrain_height(x, y)
                counter += 1
                add_cylinder(
                    primitives,
                    materials["hull"],
                    f"NAV_BEACON_POST__{counter:03d}",
                    (x, y, z),
                    0.14,
                    1.45,
                    vertices=8,
                    parent=root,
                    collection=collection,
                    semantic="navigation_beacon",
                    route_id=route_id,
                )
                add_sphere(
                    primitives,
                    materials["cyan"],
                    f"NAV_BEACON_LIGHT__{counter:03d}",
                    (x, y, z + 1.53),
                    (0.25, 0.25, 0.25),
                    parent=root,
                    collection=collection,
                    semantic="navigation_signal",
                    ico=True,
                )
                add_detail_torus(
                    primitives,
                    materials["hull_panel"],
                    "nav_fixture",
                    f"ROUTE_{counter:03d}",
                    (x, y, z + 1.12),
                    (0.34, 0.34, 0.24),
                    parent=root,
                    collection=collection,
                    semantic="navigation_fixture",
                    route_id=route_id,
                )
                for side, dx in (("L", -0.22), ("R", 0.22)):
                    add_detail_box(
                        primitives,
                        materials["hull_panel"],
                        "nav_fin",
                        f"{counter:03d}_{side}",
                        (x + dx, y, z + 0.55),
                        (0.10, 0.42, 0.62),
                        parent=root,
                        collection=collection,
                        semantic="navigation_fixture",
                        route_id=route_id,
                    )


def add_rock_field(primitives, materials, root, collection, rng):
    del primitives  # Rocks use authored reusable meshes, never primitive spheres.
    prototypes = make_boulder_prototypes(materials)
    zones = [
        (-250, -70, -215, 210, 96),
        (-72, 78, 118, 220, 50),
        (50, 245, 18, 215, 86),
        (-245, -52, -220, -42, 84),
        (40, 238, -220, -36, 86),
        (-86, 86, -90, 92, 60),
    ]
    counter = 0
    large_counter = 0

    def place_boulder(point, diameter, semantic="seafloor_rock", site_id=None):
        nonlocal counter, large_counter
        x, y, z, slope, normal = point
        counter += 1
        if diameter >= 6.0:
            large_counter += 1
        size_class = "large" if diameter >= 9.8 else "medium" if diameter >= 6.0 else "small"
        height = min(diameter * rng.uniform(0.33, 0.47), max(2.2, 38.3 - z))
        horizontal = diameter * 0.50
        obj = object_from_mesh(
            rng.choice(prototypes),
            f"ROCK__{semantic.upper()}__{counter:03d}",
            (x, y, z - min(0.28, diameter * 0.035)),
            scale=(horizontal, horizontal, height),
            parent=root,
            collection=collection,
            semantic=semantic,
            collision_hint="none" if diameter < 4.8 else "rock",
            rock_diameter_m=round(diameter, 3),
            rock_height_m=round(height, 3),
            rock_size_class=size_class,
            terrain_slope=round(slope, 4),
            shelter_site=site_id or "",
            silhouette_profile="mid",
            performance_class="distance_cull_small" if diameter < 6.0 else "persistent_landmark",
        )
        align_object_to_terrain(obj, normal, rng.uniform(0.0, math.tau), influence=0.58)
        return obj

    for zone_index, (xmin, xmax, ymin, ymax, count) in enumerate(zones):
        anchor_target = max(4, round(count / 13.0))
        raw_anchors = make_cluster_anchors(
            rng,
            (xmin, xmax, ymin, ymax),
            anchor_target,
            minimum_spacing=22.0,
            route_clearance=11.0,
            site_clearance=7.0,
            hard_site=True,
            slope_max=1.18,
            floor_max=29.0,
        )
        anchors = [
            make_ecological_anchor(
                rng,
                point,
                rng.uniform(13.0, 23.0),
                index,
                f"ROCK_FIELD_{zone_index + 1}",
            )
            for index, point in enumerate(raw_anchors)
        ]
        for member_index in range(count):
            roll = rng.random()
            if roll < 0.58:
                diameter = rng.uniform(3.2, 6.0)
            elif roll < 0.88:
                diameter = rng.uniform(6.0, 9.6)
            else:
                diameter = rng.uniform(9.8, 14.0)
            use_cluster = anchors and (member_index < len(anchors) or rng.random() < 0.78)
            if use_cluster:
                anchor = anchors[member_index] if member_index < len(anchors) else weighted_ecological_anchor(rng, anchors)
                point = sample_ecological_cluster_point(
                    rng,
                    anchor,
                    profile="mid",
                    route_clearance=7.0 + diameter * 0.58,
                    site_clearance=diameter * 0.55 + 1.5,
                    hard_site=True,
                    slope_max=1.35,
                    floor_max=31.0,
                )
            else:
                point = sample_scatter_point(
                    rng,
                    (xmin, xmax, ymin, ymax),
                    route_clearance=7.0 + diameter * 0.58,
                    site_clearance=diameter * 0.55 + 1.5,
                    hard_site=True,
                    slope_max=1.35,
                    floor_max=31.0,
                )
            if point is not None:
                place_boulder(point, diameter)

    # Hero outcrops reinforce the enclosing ridges. They are deliberately
    # broken into groups, leaving the authored valley/door approach open.
    shelter_counter = 0
    for site_id, site in SITES.items():
        profile = SITE_RELIEF[site_id]
        sx, sy = site["position"]
        placed = 0
        for candidate in range(32):
            if placed >= 7:
                break
            angle = profile["phase"] + math.tau * candidate / 17.0 + rng.uniform(-0.10, 0.10)
            radius = profile["ring_radius"] + rng.uniform(-profile["ring_width"] * 0.42,
                                                           profile["ring_width"] * 0.40)
            x = sx + math.cos(angle) * radius
            y = sy + math.sin(angle) * radius
            diameter = rng.uniform(10.5, 16.5)
            if near_route(x, y, 8.5 + diameter * 0.56):
                continue
            z = terrain_height(x, y)
            if z > 31.0:
                continue
            _gx, _gy, slope, normal = terrain_gradient(x, y)
            if slope > 1.55:
                continue
            place_boulder(
                (x, y, z, slope, normal), diameter,
                semantic="shelter_outcrop", site_id=site_id,
            )
            placed += 1
            shelter_counter += 1

    root["terrain_rock_count"] = counter
    root["terrain_large_rock_count"] = large_counter
    root["terrain_shelter_outcrop_count"] = shelter_counter


def add_branch_coral(primitives, material, name, location, height, rng, root, collection):
    del primitives
    x, y, z = location
    variant = sum(ord(character) for character in name) % 3
    mesh_name = f"MESH_CoralBranch_{material.name}_{variant + 1:02d}"
    mesh = bpy.data.meshes.get(mesh_name)
    if mesh is None:
        local_rng = random.Random(12031 + variant * 317 + sum(ord(character) for character in material.name))
        vertices = []
        faces = []
        trunk_end = Vector((0.0, 0.0, 1.0))
        append_tapered_tube(
            vertices, faces, (0.0, 0.0, 0.0), trunk_end,
            0.082, 0.052, sides=8,
        )
        branch_count = local_rng.randint(3, 6)
        for index in range(branch_count):
            level = local_rng.uniform(0.28, 0.86)
            angle = local_rng.uniform(0.0, math.tau)
            length = local_rng.uniform(0.24, 0.47)
            start = Vector((0.0, 0.0, level))
            end = start + Vector(
                (
                    math.cos(angle) * length * local_rng.uniform(0.45, 0.75),
                    math.sin(angle) * length * local_rng.uniform(0.45, 0.75),
                    length * local_rng.uniform(0.48, 0.82),
                )
            )
            append_tapered_tube(vertices, faces, start, end, 0.048, 0.025, sides=7)
            append_coral_bud(vertices, faces, end, local_rng.uniform(0.075, 0.105))
        append_coral_bud(vertices, faces, trunk_end, 0.12, height_scale=1.45)
        mesh = custom_mesh(mesh_name, vertices, faces, material)
        mesh["coral_branch_count"] = branch_count
        for polygon in mesh.polygons:
            polygon.use_smooth = True
    branch_count = int(mesh.get("coral_branch_count", 4))
    return object_from_mesh(
        mesh, name, (x, y, z),
        scale=(height, height, height),
        rotation=(0.0, 0.0, rng.uniform(0.0, math.tau)),
        parent=root, collection=collection, semantic="coral_patch",
        collision_hint="foliage", coral_branch_count=branch_count,
    )


def scatter_biomes(primitives, materials, assets, root, collection, rng):
    biome_specs = [
        {
            "name": "RESEARCH_LUMINOUS_REEF",
            "bounds": (-248, -72, 42, 215),
            "colors": ["coral_rose", "coral_lavender", "coral_pale"],
            "coral_count": 112, "clusters": 12, "cluster_radius": (8.0, 15.5),
        },
        {
            "name": "NORTH_KELP_TERRACE",
            "bounds": (-72, 92, 126, 220),
            "colors": ["coral_teal", "coral_ice", "coral_pale"],
            "coral_count": 78, "clusters": 9, "cluster_radius": (7.5, 13.8),
        },
        {
            "name": "SERVICE_SHELF_REEF",
            "bounds": (58, 242, 26, 210),
            "colors": ["coral_teal", "coral_pale", "coral_gold"],
            "coral_count": 105, "clusters": 11, "cluster_radius": (8.0, 15.5),
        },
        {
            "name": "DERELICT_WARM_REEF",
            "bounds": (-248, -54, -218, -42),
            "colors": ["coral_orange", "coral_gold", "coral_rose"],
            "coral_count": 112, "clusters": 12, "cluster_radius": (7.5, 14.8),
        },
        {
            "name": "SONAR_CRYSTAL_CANYON",
            "bounds": (42, 232, -222, -38),
            "colors": ["coral_ice", "coral_lavender", "coral_teal"],
            "coral_count": 108, "clusters": 11, "cluster_radius": (8.0, 15.8),
        },
        {
            "name": "CENTRAL_SAFE_LAGOON",
            "bounds": (-82, 86, -78, 84),
            "colors": ["coral_pale", "coral_teal", "coral_ice"],
            "coral_count": 65, "clusters": 8, "cluster_radius": (7.0, 12.8),
        },
    ]
    all_cluster_anchors = []
    cluster_summary = {}
    for spec in biome_specs:
        raw_anchors = make_cluster_anchors(
            rng, spec["bounds"], spec["clusters"], minimum_spacing=17.5,
            route_clearance=6.2, site_clearance=4.2,
            slope_min=0.018, slope_max=0.66, floor_max=29.0,
        )
        anchors = []
        for local_index, point in enumerate(raw_anchors):
            anchor = make_ecological_anchor(
                rng,
                point,
                rng.uniform(*spec["cluster_radius"]),
                local_index,
                spec["name"],
            )
            anchor.update({
                "biome": spec["name"],
                "index": local_index + 1,
                "colors": spec["colors"],
            })
            anchors.append(anchor)
            all_cluster_anchors.append(anchor)
        spec["anchors"] = anchors
        cluster_summary[spec["name"]] = {
            "cluster_count": len(anchors),
            "target_corals": spec["coral_count"],
            "radius_min_m": spec["cluster_radius"][0],
            "radius_max_m": spec["cluster_radius"][1],
            "density_model": "weighted_lobed_with_void_sector",
        }

    coral_index = 0
    coral_profile_counts = {"mid": 0, "high": 0}
    for spec in biome_specs:
        anchors = spec["anchors"]
        if not anchors:
            continue
        for member_index in range(spec["coral_count"]):
            seeded_hero = member_index < len(anchors)
            anchor = anchors[member_index] if seeded_hero else weighted_ecological_anchor(rng, anchors)
            silhouette_profile = "high" if seeded_hero or rng.random() < 0.10 else "mid"
            point = anchor["point"] if seeded_hero else sample_ecological_cluster_point(
                rng,
                anchor,
                profile=silhouette_profile,
                route_clearance=3.2,
                site_clearance=2.2,
                slope_min=0.025,
                slope_max=0.88,
                floor_max=31.0,
            )
            if point is None:
                continue
            x, y, z, slope, normal = point
            coral_index += 1
            color_key = anchor["colors"][(anchor["index"] + member_index) % len(anchor["colors"])]
            if silhouette_profile == "high":
                role = "hero"
                height = rng.uniform(4.0, 6.5)
            else:
                role = "medium_reef"
                height = rng.uniform(1.65, 3.9)
            coral = add_branch_coral(
                primitives,
                materials[color_key],
                f"CORAL__{spec['name']}__{coral_index:03d}",
                (x, y, z),
                height,
                rng,
                root,
                collection,
            )
            coral["terrain_slope"] = round(slope, 4)
            coral["biome_cluster_id"] = f"{spec['name']}__{anchor['index']:02d}"
            coral["cluster_role"] = role
            coral["silhouette_profile"] = silhouette_profile
            coral["performance_class"] = "persistent_hero" if silhouette_profile == "high" else "distance_cull_foliage"
            anchor["profile_counts"][silhouette_profile] += 1
            coral_profile_counts[silhouette_profile] += 1
            align_object_to_terrain(coral, normal, rng.uniform(0.0, math.tau), influence=0.22)
    root["terrain_coral_patch_count"] = coral_index

    modular_specs = [
        ("coral_garden", (-242, -72, 38, 212), 40, 6.2, 10.2),
        ("coral_stone", (-250, -58, -218, 12), 40, 5.4, 9.2),
        ("kelp_garden", (-238, -72, 72, 218), 44, 5.2, 9.6),
        ("coral_garden", (58, 238, 28, 212), 38, 6.0, 9.8),
        ("coral_stone", (45, 235, -218, -36), 40, 5.2, 8.8),
        ("kelp_garden", (-74, 92, 122, 220), 38, 4.8, 8.8),
        ("coral_garden", (-242, -62, -218, -48), 38, 6.0, 10.0),
    ]
    modular_count = 0
    for key, bounds, count, min_size, max_size in modular_specs:
        xmin, xmax, ymin, ymax = bounds
        candidates = [
            anchor for anchor in all_cluster_anchors
            if xmin <= anchor["point"][0] <= xmax and ymin <= anchor["point"][1] <= ymax
        ]
        if not candidates:
            continue
        for member_index in range(count):
            anchor = candidates[member_index] if member_index < len(candidates) else weighted_ecological_anchor(rng, candidates)
            point = sample_ecological_cluster_point(
                rng, anchor, profile="mid",
                route_clearance=3.8, site_clearance=2.8,
                slope_max=0.82, floor_max=31.0,
            )
            if point is None:
                continue
            x, y, z, slope, normal = point
            obj = assets.place(
                key,
                (x, y, z - 0.08),
                rng.uniform(min_size, max_size),
                rotation_z=rng.uniform(0.0, math.tau),
                parent=root,
                semantic="modular_biome",
                collision_hint="foliage",
                terrain_slope=round(slope, 4),
                biome_cluster_id=f"{anchor['biome']}__{anchor['index']:02d}",
                cluster_role="medium_mass",
                silhouette_profile="mid",
                performance_class="distance_cull_foliage",
            )
            align_object_to_terrain(obj, normal, rng.uniform(0.0, math.tau), influence=0.20)
            anchor["profile_counts"]["mid"] += 1
            modular_count += 1
    root["terrain_modular_biome_count"] = modular_count

    grass_meshes = [make_seagrass_patch_mesh(materials["seagrass"], variant) for variant in range(4)]
    grass_zones = (
        (-248, -68, 34, 218, 160),
        (-76, 86, 112, 220, 110),
        (46, 242, 18, 214, 145),
        (-246, -52, -220, -36, 135),
        (38, 238, -220, -32, 135),
        (-92, 92, -94, 98, 95),
    )
    grass_count = 0
    for xmin, xmax, ymin, ymax, count in grass_zones:
        candidates = [
            anchor for anchor in all_cluster_anchors
            if xmin <= anchor["point"][0] <= xmax and ymin <= anchor["point"][1] <= ymax
        ]
        if not candidates:
            continue
        for member_index in range(count):
            anchor = candidates[member_index] if member_index < len(candidates) else weighted_ecological_anchor(rng, candidates)
            point = sample_ecological_cluster_point(
                rng, anchor, profile="low",
                route_clearance=1.8, site_clearance=1.6,
                slope_max=0.72, floor_max=31.0,
            )
            if point is None:
                continue
            x, y, z, slope, normal = point
            grass_count += 1
            patch = object_from_mesh(
                grass_meshes[grass_count % len(grass_meshes)],
                f"SEAGRASS__PATCH_{grass_count:03d}",
                (x, y, z),
                scale=(rng.uniform(1.25, 2.55), rng.uniform(1.25, 2.55), rng.uniform(1.0, 2.35)),
                parent=root, collection=collection, semantic="seagrass_patch",
                collision_hint="foliage", terrain_slope=round(slope, 4),
                biome_cluster_id=f"{anchor['biome']}__{anchor['index']:02d}",
                cluster_role="low_groundcover",
                silhouette_profile="low",
                performance_class="distance_cull_groundcover",
                effective_blade_count=9 + grass_count % len(grass_meshes),
            )
            align_object_to_terrain(patch, normal, rng.uniform(0.0, math.tau), influence=0.14)
            anchor["profile_counts"]["low"] += 1
    root["terrain_seagrass_patch_count"] = grass_count

    carpet_materials = ("coral_teal", "coral_pale", "coral_gold", "coral_ice")
    carpet_meshes = [
        make_reef_carpet_mesh(materials[material_key], variant)
        for material_key in carpet_materials
        for variant in range(2)
    ]
    carpet_zones = (
        (-248, -68, 34, 218, 80),
        (-76, 86, 112, 220, 50),
        (46, 242, 18, 214, 65),
        (-246, -52, -220, -36, 60),
        (38, 238, -220, -32, 65),
        (-92, 92, -94, 98, 40),
    )
    carpet_count = 0
    effective_polyp_count = 0
    for xmin, xmax, ymin, ymax, count in carpet_zones:
        candidates = [
            anchor for anchor in all_cluster_anchors
            if xmin <= anchor["point"][0] <= xmax and ymin <= anchor["point"][1] <= ymax
        ]
        if not candidates:
            continue
        for member_index in range(count):
            anchor = candidates[member_index] if member_index < len(candidates) else weighted_ecological_anchor(rng, candidates)
            point = sample_ecological_cluster_point(
                rng,
                anchor,
                profile="low",
                route_clearance=1.45,
                site_clearance=1.35,
                slope_max=0.82,
                floor_max=31.0,
            )
            if point is None:
                continue
            x, y, z, slope, normal = point
            carpet_count += 1
            mesh = carpet_meshes[(carpet_count + anchor["index"]) % len(carpet_meshes)]
            polyps = int(mesh.get("effective_polyp_count", 8))
            effective_polyp_count += polyps
            carpet = object_from_mesh(
                mesh,
                f"SEAGRASS__REEF_CARPET_{carpet_count:03d}",
                (x, y, z + 0.015),
                scale=(rng.uniform(0.85, 1.75), rng.uniform(0.78, 1.58), rng.uniform(0.72, 1.30)),
                rotation=(0.0, 0.0, rng.uniform(0.0, math.tau)),
                parent=root,
                collection=collection,
                semantic="reef_groundcover",
                collision_hint="foliage",
                terrain_slope=round(slope, 4),
                biome_cluster_id=f"{anchor['biome']}__{anchor['index']:02d}",
                cluster_role="low_reef_carpet",
                silhouette_profile="low",
                performance_class="distance_cull_groundcover",
                effective_element_count=polyps,
            )
            align_object_to_terrain(carpet, normal, rng.uniform(0.0, math.tau), influence=0.16)
            anchor["profile_counts"]["low"] += 1
    root["terrain_reef_groundcover_count"] = carpet_count
    root["terrain_effective_reef_polyp_count"] = effective_polyp_count

    geology_specs = [
        ("basalt", (-248, -88, -210, 206), 30, 7.0, 13.5),
        ("basalt", (62, 238, 28, 212), 26, 6.8, 12.5),
        ("crystal_cluster_a", (48, 232, -220, -38), 28, 4.8, 9.2),
        ("crystal_cluster_b", (42, 232, -220, -34), 26, 4.5, 8.8),
        ("crystal_spire", (62, 224, -218, -52), 18, 7.5, 13.5),
        ("lava_spire", (-242, -72, -214, -64), 16, 7.0, 12.5),
    ]
    geology_count = 0
    geology_profile_counts = {"mid": 0, "high": 0}
    for key, bounds, count, min_size, max_size in geology_specs:
        for _ in range(count):
            size = rng.uniform(min_size, max_size)
            point = sample_scatter_point(
                rng, bounds, route_clearance=6.0 + size * 0.48,
                site_clearance=2.0 + size * 0.48, hard_site=True,
                slope_max=1.28, floor_max=31.0,
            )
            if point is None:
                continue
            x, y, z, slope, normal = point
            silhouette_profile = "high" if "spire" in key else "mid"
            obj = assets.place(
                key,
                (x, y, z - 0.12),
                size,
                rotation_z=rng.uniform(0.0, math.tau),
                parent=root,
                semantic="geology_landmark",
                collision_hint="rock",
                geology_size_m=round(size, 3),
                terrain_slope=round(slope, 4),
                silhouette_profile=silhouette_profile,
                performance_class="persistent_landmark",
            )
            align_object_to_terrain(obj, normal, rng.uniform(0.0, math.tau), influence=0.62)
            geology_count += 1
            geology_profile_counts[silhouette_profile] += 1
    root["terrain_geology_landmark_count"] = geology_count

    cluster_totals = [sum(anchor["profile_counts"].values()) for anchor in all_cluster_anchors]
    positive_totals = [value for value in cluster_totals if value > 0]
    cluster_mean = sum(positive_totals) / len(positive_totals) if positive_totals else 0.0
    cluster_variance = (
        sum((value - cluster_mean) ** 2 for value in positive_totals) / len(positive_totals)
        if positive_totals else 0.0
    )
    density_cv = math.sqrt(cluster_variance) / cluster_mean if cluster_mean else 0.0
    density_contrast = max(positive_totals) / min(positive_totals) if positive_totals else 0.0
    mean_void_fraction = (
        sum(anchor["void_half_width"] / math.pi for anchor in all_cluster_anchors)
        / len(all_cluster_anchors)
        if all_cluster_anchors else 0.0
    )
    for spec in biome_specs:
        anchors = spec["anchors"]
        cluster_summary[spec["name"]]["actual_profile_counts"] = {
            profile: sum(anchor["profile_counts"][profile] for anchor in anchors)
            for profile in ("low", "mid", "high")
        }
        cluster_summary[spec["name"]]["member_count_min"] = min(
            (sum(anchor["profile_counts"].values()) for anchor in anchors), default=0
        )
        cluster_summary[spec["name"]]["member_count_max"] = max(
            (sum(anchor["profile_counts"].values()) for anchor in anchors), default=0
        )

    low_profile_count = grass_count + carpet_count
    mid_profile_count = (
        coral_profile_counts["mid"] + modular_count
        + int(root.get("terrain_rock_count", 0)) + geology_profile_counts["mid"]
    )
    high_profile_count = (
        coral_profile_counts["high"] + int(root.get("ocean_kelp_ribbons", 0))
        + geology_profile_counts["high"]
    )
    root["terrain_biome_cluster_count"] = len(all_cluster_anchors)
    root["terrain_cluster_hierarchy"] = "low_mid_high_lobed_islands_with_voids"
    root["terrain_biome_clusters_json"] = json.dumps(cluster_summary, separators=(",", ":"))
    root["terrain_clustered_instance_count"] = (
        coral_index + modular_count + grass_count + carpet_count
        + int(root.get("ocean_kelp_ribbons", 0))
    )
    root["terrain_low_profile_count"] = low_profile_count
    root["terrain_mid_profile_count"] = mid_profile_count
    root["terrain_high_profile_count"] = high_profile_count
    root["terrain_silhouette_profile_counts_json"] = json.dumps({
        "low": low_profile_count,
        "mid": mid_profile_count,
        "high": high_profile_count,
    }, separators=(",", ":"))
    root["terrain_cluster_density_cv"] = round(density_cv, 4)
    root["terrain_cluster_density_contrast"] = round(density_contrast, 3)
    root["terrain_cluster_void_fraction"] = round(mean_void_fraction, 4)
    root["terrain_distribution_model"] = "weighted_anisotropic_lobes_satellites_and_void_wedges"


def add_site_grounding(materials, root, collection, rng):
    """Blend every exterior shell into its authored basin instead of floating it."""
    material_for_theme = {
        "safe_hub": "terrain_sand",
        "biolab": "terrain_silt",
        "industrial": "seafloor",
        "derelict": "terrain_sand",
        "crystal_relay": "terrain_rock",
    }
    integration = {}
    integrated_rocks = 0
    boulder_meshes = [
        bpy.data.meshes.get(f"MESH_Boulder_Strata_{index:02d}") for index in range(1, 9)
    ]
    boulder_meshes = [mesh for mesh in boulder_meshes if mesh is not None]
    for site_id, site in SITES.items():
        sx, sy = site["position"]
        z = SITE_HEIGHTS[site_id]
        profile = SITE_RELIEF[site_id]
        segments = 36
        ring_radii = (
            profile["pad_inner"] * 0.82,
            profile["pad_inner"] + 3.0,
            profile["pad_outer"] - 2.2,
        )
        vertices = []
        for ring_index, base_radius in enumerate(ring_radii):
            for segment in range(segments):
                angle = math.tau * segment / segments
                irregular = 1.0 + 0.035 * math.sin(angle * 3.0 + profile["phase"])
                radius = base_radius * irregular
                x = sx + math.cos(angle) * radius
                y = sy + math.sin(angle) * radius
                terrain_z = terrain_height(x, y)
                blend = ring_index / (len(ring_radii) - 1)
                height = z * (1.0 - blend) + terrain_z * blend + 0.045
                vertices.append((x, y, height))
        faces = []
        for ring_index in range(len(ring_radii) - 1):
            lower = ring_index * segments
            upper = (ring_index + 1) * segments
            for segment in range(segments):
                nxt = (segment + 1) % segments
                faces.append((lower + segment, lower + nxt, upper + nxt, upper + segment))
        material_key = material_for_theme[site["theme"]]
        mesh = custom_mesh(
            f"MESH_Site_Grounding_{site_id}", vertices, faces, materials[material_key]
        )
        uv_layer = mesh.uv_layers.new(name="UV_Site_Grounding")
        for polygon in mesh.polygons:
            polygon.use_smooth = True
            for loop_index in polygon.loop_indices:
                vertex = mesh.vertices[mesh.loops[loop_index].vertex_index].co
                uv_layer.data[loop_index].uv = (vertex.x / 18.0, vertex.y / 18.0)
        apron = object_from_mesh(
            mesh,
            f"SITE_INTEGRATION__{site_id.upper()}__SEDIMENT_APRON",
            (0.0, 0.0, 0.0),
            parent=root,
            collection=collection,
            semantic="site_integration",
            collision_hint="terrain_detail",
            site_id=site_id,
            embedded_foundation_m=0.55,
            apron_inner_radius_m=round(ring_radii[0], 3),
            apron_outer_radius_m=round(ring_radii[-1], 3),
            ground_material=material_key,
        )
        del apron

        # Medium boulders stitch the apron into the rear and side walls.  The
        # final route segment remains a deliberately empty entrance aperture.
        placed = 0
        for candidate in range(13):
            angle = math.radians(site["heading_deg"]) + math.radians(78.0 + candidate * 24.0)
            radius = profile["pad_inner"] + rng.uniform(4.0, 8.0)
            x = sx + math.cos(angle) * radius
            y = sy + math.sin(angle) * radius
            if near_route(x, y, 7.5):
                continue
            floor_z = terrain_height(x, y)
            _gx, _gy, slope, normal = terrain_gradient(x, y)
            if slope > 1.12 or not boulder_meshes:
                continue
            diameter = rng.uniform(4.2, 7.2)
            rock = object_from_mesh(
                rng.choice(boulder_meshes),
                f"SITE_INTEGRATION_ROCK__{site_id.upper()}__{placed + 1:02d}",
                (x, y, floor_z - 0.14),
                scale=(diameter * 0.50, diameter * rng.uniform(0.39, 0.52), diameter * rng.uniform(0.30, 0.43)),
                parent=root,
                collection=collection,
                semantic="site_integration_rock",
                collision_hint="rock",
                site_id=site_id,
                rock_diameter_m=round(diameter, 3),
            )
            align_object_to_terrain(rock, normal, rng.uniform(0.0, math.tau), influence=0.48)
            placed += 1
            integrated_rocks += 1
            if placed >= 5:
                break
        integration[site_id] = {
            "foundation_embed_m": 0.55,
            "apron_outer_radius_m": round(ring_radii[-1], 3),
            "integration_rocks": placed,
            "shelter_ring_radius_m": profile["ring_radius"],
            "entry_aperture_clear_m": 7.5,
        }
    root["site_integration_count"] = len(integration)
    root["site_integration_rock_count"] = integrated_rocks
    root["site_integration_json"] = json.dumps(integration, separators=(",", ":"))
    return integration


def heading_vector(heading_deg):
    angle = math.radians(heading_deg)
    return Vector((math.sin(angle), math.cos(angle), 0.0))


def add_portal_marker(level_id, position, heading_deg, interior_file, root, collection,
                      spawn_distance=5.0):
    forward = heading_vector(heading_deg)
    marker = new_empty(
        f"PORTAL__{level_id}__TO_INTERIOR",
        position,
        parent=root,
        collection=collection,
        kind="level_portal",
        location_id=level_id,
        target_level=interior_file,
        target_spawn=f"SPAWN__{level_id}__ENTRY",
        loading_screen=True,
        interaction_radius=3.2,
        heading_deg=heading_deg,
    )
    marker.rotation_euler.z = math.radians(heading_deg)
    spawn = Vector(position) + forward * spawn_distance
    new_empty(
        f"SPAWN__EXTERIOR_RETURN__{level_id}",
        spawn,
        parent=root,
        collection=collection,
        kind="player_spawn",
        spawn_id=f"exterior_return_{level_id}",
        heading_deg=(heading_deg + 180.0) % 360.0,
    )
    return marker


def add_shell_dome(primitives, materials, name, center, scale, root, collection, damaged=False):
    material = materials["derelict_wall"] if damaged else materials["hull"]
    dome = add_sphere(
        primitives,
        material,
        f"SHELL__{name}",
        center,
        scale,
        parent=root,
        collection=collection,
        semantic="exterior_shell",
    )
    dome["contains_interior"] = False
    return dome


def local_offset(center, dx, dy, dz, rotation_z=0.0):
    cos_a = math.cos(rotation_z)
    sin_a = math.sin(rotation_z)
    return (
        center[0] + dx * cos_a - dy * sin_a,
        center[1] + dx * sin_a + dy * cos_a,
        center[2] + dz,
    )


def add_door_frame_details(primitives, materials, name, center, width, height, rotation_z,
                           signal_key, root, collection, derelict=False):
    frame_mat = materials["derelict_wall"] if derelict else materials["hull_panel"]
    jamb_x = width * 0.5 + 0.28
    for side, dx in (("L", -jamb_x), ("R", jamb_x)):
        add_detail_box(
            primitives, frame_mat, "door_frame", f"{name}__JAMB_{side}",
            local_offset(center, dx, 0.0, 0.0, rotation_z),
            (0.46, 0.76, height + 0.55), rotation_z, root, collection,
            semantic="door_frame",
        )
        add_detail_box(
            primitives, materials[signal_key], "door_signal", f"{name}__SIGNAL_{side}",
            local_offset(center, dx, -0.42, height * 0.12, rotation_z),
            (0.12, 0.08, height * 0.62), rotation_z, root, collection,
            semantic="door_signal",
        )
    add_detail_box(
        primitives, frame_mat, "door_frame", f"{name}__HEADER",
        local_offset(center, 0.0, 0.0, height * 0.5 + 0.30, rotation_z),
        (width + 1.10, 0.82, 0.42), rotation_z, root, collection,
        semantic="door_frame",
    )
    add_detail_box(
        primitives, frame_mat, "door_frame", f"{name}__THRESHOLD",
        local_offset(center, 0.0, -0.06, -height * 0.5 + 0.12, rotation_z),
        (width + 1.20, 1.05, 0.24), rotation_z, root, collection,
        semantic="door_threshold",
    )
    add_detail_box(
        primitives, materials[signal_key], "door_signal", f"{name}__HEADER_SIGNAL",
        local_offset(center, 0.0, -0.44, height * 0.5 + 0.31, rotation_z),
        (width * 0.58, 0.08, 0.10), rotation_z, root, collection,
        semantic="door_signal",
    )


def add_dome_details(primitives, materials, name, center, scale, root, collection,
                     signal_key="cyan", damaged=False, rib_count=12):
    cx, cy, cz = center
    sx, sy, sz = scale
    rib_material = materials["derelict_wall"] if damaged else materials["hull_panel"]
    for index in range(rib_count):
        angle = math.tau * index / rib_count
        radius_x = sx * 1.01
        radius_y = sy * 1.01
        x = cx + math.cos(angle) * radius_x
        y = cy + math.sin(angle) * radius_y
        height = sz * 0.72
        add_box(
            primitives,
            rib_material,
            f"RIB__{name}__{index + 1:02d}",
            (x, y, cz - sz * 0.23),
            (0.32, 0.62, height),
            rotation_z=angle,
            parent=root,
            collection=collection,
            semantic="shell_rib",
        )
    add_torus(
        primitives,
        rib_material,
        f"RING__{name}__LOWER",
        (cx, cy, cz - sz * 0.02),
        (sx * 1.015, sy * 1.015, max(0.6, sz * 0.55)),
        parent=root,
        collection=collection,
    )
    add_torus(
        primitives,
        materials[signal_key],
        f"RING__{name}__SIGNAL",
        (cx, cy, cz + sz * 0.36),
        (sx * 0.94, sy * 0.94, 0.75),
        parent=root,
        collection=collection,
        semantic="shell_signal",
    )
    add_cylinder(
        primitives,
        rib_material,
        f"HATCH__{name}",
        (cx, cy, cz + sz * 0.94),
        max(1.2, min(sx, sy) * 0.22),
        0.30,
        vertices=16,
        parent=root,
        collection=collection,
        semantic="roof_hatch",
    )
    add_detail_torus(
        primitives, rib_material, "plinth", f"{name}__BASE",
        (cx, cy, cz - sz * 0.68),
        (sx * 1.025, sy * 1.025, max(0.45, sz * 0.22)),
        parent=root, collection=collection, semantic="shell_plinth",
    )
    add_detail_torus(
        primitives, rib_material, "belt", f"{name}__MID",
        (cx, cy, cz + sz * 0.14),
        (sx * 1.01, sy * 1.01, max(0.42, sz * 0.18)),
        parent=root, collection=collection, semantic="shell_belt",
    )
    panel_count = max(8, rib_count)
    for index in range(panel_count):
        angle = math.tau * (index + 0.5) / panel_count
        radius_x = sx * 0.96
        radius_y = sy * 0.96
        arc_width = max(1.0, math.tau * min(sx, sy) / panel_count * 0.52)
        add_detail_box(
            primitives,
            rib_material,
            "hull_panel",
            f"{name}__LOWER_{index + 1:02d}",
            (
                cx + math.cos(angle) * radius_x,
                cy + math.sin(angle) * radius_y,
                cz - sz * 0.45,
            ),
            (arc_width, 0.32, max(0.72, sz * 0.24)),
            angle + math.pi * 0.5,
            root,
            collection,
            semantic="hull_panel",
        )
    for index, angle in enumerate((0.0, math.pi * 0.5, math.pi, math.pi * 1.5)):
        start = (
            cx + math.cos(angle) * sx * 0.52,
            cy + math.sin(angle) * sy * 0.52,
            cz + sz * 0.57,
        )
        end = (
            cx + math.cos(angle) * sx * 0.76,
            cy + math.sin(angle) * sy * 0.76,
            cz + sz * 0.18,
        )
        add_detail_cylinder_between(
            primitives, rib_material, "brace", f"{name}__UPPER_{index + 1}",
            start, end, 0.13, root, collection, semantic="shell_brace",
        )


def add_hangar_details(primitives, materials, name, center, dimensions, root, collection):
    cx, cy, cz = center
    width, depth, height = dimensions
    for index, x in enumerate(
        [cx - width * 0.42, cx - width * 0.21, cx, cx + width * 0.21, cx + width * 0.42]
    ):
        add_box(
            primitives,
            materials["hull_panel"],
            f"RIB__{name}__FRONT_{index + 1}",
            (x, cy - depth * 0.505, cz),
            (0.34, 0.30, height * 0.88),
            parent=root,
            collection=collection,
            semantic="shell_rib",
        )
        add_box(
            primitives,
            materials["hull_panel"],
            f"RIB__{name}__BACK_{index + 1}",
            (x, cy + depth * 0.505, cz),
            (0.34, 0.30, height * 0.88),
            parent=root,
            collection=collection,
            semantic="shell_rib",
        )
    for index, y in enumerate((cy - depth * 0.28, cy, cy + depth * 0.28)):
        add_box(
            primitives,
            materials["hull_panel"],
            f"ROOF_PANEL__{name}__{index + 1}",
            (cx, y, cz + height * 0.51),
            (width * 0.88, depth * 0.16, 0.20),
            parent=root,
            collection=collection,
            semantic="roof_panel",
        )
    add_box(
        primitives,
        materials["amber"],
        f"SIGNAL__{name}__FRONT",
        (cx, cy - depth * 0.525, cz + height * 0.26),
        (width * 0.50, 0.14, 0.13),
        parent=root,
        collection=collection,
        semantic="shell_signal",
    )
    for side, y in (("FRONT", cy - depth * 0.515), ("BACK", cy + depth * 0.515)):
        add_detail_box(
            primitives, materials["hull_panel"], "plinth", f"{name}__{side}",
            (cx, y, cz - height * 0.42),
            (width * 0.94, 0.55, 0.48), parent=root, collection=collection,
            semantic="shell_plinth",
        )
        for index, x in enumerate((cx - width * 0.30, cx, cx + width * 0.30)):
            add_detail_box(
                primitives, materials["hull_panel"], "hull_panel",
                f"{name}__{side}_{index + 1}",
                (x, y - (0.10 if side == "FRONT" else -0.10), cz),
                (width * 0.20, 0.22, height * 0.54),
                parent=root, collection=collection, semantic="hull_panel",
            )
    for index, x in enumerate((cx - width * 0.34, cx, cx + width * 0.34)):
        add_detail_box(
            primitives, materials["hull_panel"], "roof_rail", f"{name}__ROOF_{index + 1}",
            (x, cy, cz + height * 0.555),
            (0.32, depth * 0.92, 0.30), parent=root, collection=collection,
            semantic="roof_rail",
        )
    add_detail_cylinder_between(
        primitives, materials["amber"], "conduit", f"{name}__SERVICE_LINE",
        (cx - width * 0.44, cy + depth * 0.52, cz + height * 0.20),
        (cx + width * 0.44, cy + depth * 0.52, cz + height * 0.20),
        0.12, root, collection, semantic="exterior_conduit",
    )


def add_block_shell_details(primitives, materials, name, center, dimensions, rotation_z,
                            root, collection, derelict=False, signal_key="amber"):
    width, depth, height = dimensions
    frame_mat = materials["derelict_wall"] if derelict else materials["hull_panel"]
    for side, dy in (("FRONT", -depth * 0.51), ("BACK", depth * 0.51)):
        add_detail_box(
            primitives, frame_mat, "plinth", f"{name}__{side}",
            local_offset(center, 0.0, dy, -height * 0.43, rotation_z),
            (width * 0.94, 0.48, 0.42), rotation_z, root, collection,
            semantic="shell_plinth",
        )
        for index, dx in enumerate((-width * 0.31, 0.0, width * 0.31)):
            add_detail_box(
                primitives, frame_mat, "hull_panel", f"{name}__{side}_{index + 1}",
                local_offset(center, dx, dy, 0.0, rotation_z),
                (width * 0.22, 0.24, height * 0.52), rotation_z, root, collection,
                semantic="hull_panel",
            )
    for index, dx in enumerate((-width * 0.34, 0.0, width * 0.34)):
        add_detail_box(
            primitives, frame_mat, "roof_rail", f"{name}__ROOF_{index + 1}",
            local_offset(center, dx, 0.0, height * 0.54, rotation_z),
            (0.26, depth * 0.91, 0.25), rotation_z, root, collection,
            semantic="roof_rail",
        )
    add_detail_box(
        primitives, materials[signal_key], "shell_signal", f"{name}__STATUS",
        local_offset(center, 0.0, -depth * 0.525, height * 0.27, rotation_z),
        (width * 0.38, 0.10, 0.11), rotation_z, root, collection,
        semantic="shell_signal",
    )


def build_main_base_exterior(primitives, materials, assets, root, collection):
    key = "main_base"
    x, y = SITES[key]["position"]
    z = SITE_HEIGHTS[key]
    group = new_empty("LOCATION__MAIN_BASE", (0, 0, 0), parent=root, collection=collection,
                      location_id=key, contains_interior=False)
    base_core = (x, y + 1.0, z + 3.4)
    west_pod = (x - 13.0, y + 2.0, z + 2.5)
    east_pod = (x + 13.0, y + 2.0, z + 2.5)
    add_shell_dome(primitives, materials, "MAIN_BASE_CORE", base_core, (15.0, 12.5, 5.8), group, collection)
    add_dome_details(primitives, materials, "MAIN_BASE_CORE", base_core, (15.0, 12.5, 5.8), group, collection)
    add_shell_dome(primitives, materials, "MAIN_BASE_WEST_POD", west_pod, (7.5, 6.2, 4.1), group, collection)
    add_dome_details(primitives, materials, "MAIN_BASE_WEST_POD", west_pod, (7.5, 6.2, 4.1), group, collection, rib_count=8)
    add_shell_dome(primitives, materials, "MAIN_BASE_EAST_POD", east_pod, (7.5, 6.2, 4.1), group, collection)
    add_dome_details(primitives, materials, "MAIN_BASE_EAST_POD", east_pod, (7.5, 6.2, 4.1), group, collection, rib_count=8)
    add_cylinder_between(primitives, materials["hull_panel"], "SHELL__BASE_CONNECTOR_W",
                         (x - 12.5, y + 1.8, z + 2.2), (x - 5.0, y + 1.3, z + 2.2), 2.1, group, collection)
    add_cylinder_between(primitives, materials["hull_panel"], "SHELL__BASE_CONNECTOR_E",
                         (x + 5.0, y + 1.3, z + 2.2), (x + 12.5, y + 1.8, z + 2.2), 2.1, group, collection)
    assets.place("landing_pad", (x, y + 11.0, z + 0.05), 18.0, parent=group, semantic="exterior_platform")
    assets.place("conduit", (x - 13.5, y + 8.5, z + 0.1), 8.0, rotation_z=math.radians(32), parent=group)
    assets.place("conduit", (x + 13.5, y + 8.5, z + 0.1), 8.0, rotation_z=math.radians(-32), parent=group)
    assets.place("utility_pod", (x - 17.0, y - 2.0, z + 0.05), 5.3, rotation_z=math.radians(18), parent=group)
    assets.place("utility_pod", (x + 17.0, y - 2.0, z + 0.05), 5.3, rotation_z=math.radians(-18), parent=group)
    door = (x, y - 11.0, z + 0.02)
    assets.place("teleport_ring", door, 7.0, rotation_z=0.0, parent=group, semantic="entry_frame",
                 name="DOOR_VISUAL__MAIN_BASE")
    add_box(primitives, materials["door_dark"], "DOOR_SEAL__MAIN_BASE", (x, y - 10.55, z + 3.1),
            (5.2, 0.45, 5.8), parent=group, collection=collection, semantic="sealed_exterior_door")
    add_door_frame_details(
        primitives, materials, "MAIN_BASE", (x, y - 10.55, z + 3.1),
        5.2, 5.8, 0.0, "cyan", group, collection,
    )
    add_portal_marker(key, (x, y - 12.0, z + 1.2), 180.0, INTERIOR_FILES[key], group, collection)


def build_research_exterior(primitives, materials, assets, root, collection):
    key = "research_outpost"
    x, y = SITES[key]["position"]
    z = SITE_HEIGHTS[key]
    group = new_empty("LOCATION__RESEARCH_OUTPOST", parent=root, collection=collection,
                      location_id=key, contains_interior=False)
    research_main = (x, y, z + 3.0)
    research_bio = (x - 10.5, y + 4.0, z + 2.4)
    add_shell_dome(primitives, materials, "RESEARCH_MAIN", research_main, (10.0, 8.5, 5.0), group, collection)
    add_dome_details(primitives, materials, "RESEARCH_MAIN", research_main, (10.0, 8.5, 5.0), group, collection, signal_key="green")
    add_shell_dome(primitives, materials, "RESEARCH_BIO", research_bio, (6.3, 5.5, 3.8), group, collection)
    add_dome_details(primitives, materials, "RESEARCH_BIO", research_bio, (6.3, 5.5, 3.8), group, collection, signal_key="green", rib_count=8)
    add_cylinder_between(primitives, materials["hull_panel"], "SHELL__RESEARCH_LINK",
                         (x - 9.0, y + 3.4, z + 2.2), (x - 4.5, y + 1.8, z + 2.2), 1.65, group, collection)
    assets.place("growth_capsule", (x - 12.5, y + 7.8, z + 0.03), 5.8, rotation_z=math.radians(22), parent=group)
    assets.place("aurora_drone", (x + 7.0, y + 6.0, z + 0.05), 6.5, rotation_z=math.radians(-20), parent=group)
    assets.place("crystal_cluster_b", (x - 13.5, y - 5.0, z - 0.02), 4.8, parent=group, semantic="research_sample")
    door = (x + 6.7, y - 6.2, z + 0.02)
    assets.place("portal_ring", door, 6.4, rotation_z=math.radians(45), parent=group, semantic="entry_frame",
                 name="DOOR_VISUAL__RESEARCH")
    add_box(primitives, materials["door_dark"], "DOOR_SEAL__RESEARCH", (x + 6.35, y - 5.85, z + 2.8),
            (4.6, 0.42, 5.3), rotation_z=math.radians(45), parent=group, collection=collection,
            semantic="sealed_exterior_door")
    add_door_frame_details(
        primitives, materials, "RESEARCH", (x + 6.35, y - 5.85, z + 2.8),
        4.6, 5.3, math.radians(45), "green", group, collection,
    )
    add_portal_marker(key, (x + 7.8, y - 7.3, z + 1.1), 135.0, INTERIOR_FILES[key], group, collection)


def build_service_exterior(primitives, materials, assets, root, collection):
    key = "service_depot"
    x, y = SITES[key]["position"]
    z = SITE_HEIGHTS[key]
    group = new_empty("LOCATION__SERVICE_DEPOT", parent=root, collection=collection,
                      location_id=key, contains_interior=False)
    add_box(primitives, materials["hull"], "SHELL__SERVICE_HANGAR", (x, y + 2.0, z + 3.6),
            (25.0, 15.5, 7.0), parent=group, collection=collection, semantic="exterior_shell",
            contains_interior=False)
    add_hangar_details(primitives, materials, "SERVICE_HANGAR", (x, y + 2.0, z + 3.6),
                       (25.0, 15.5, 7.0), group, collection)
    add_shell_dome(primitives, materials, "SERVICE_TANK_W", (x - 14.0, y + 5.0, z + 3.0),
                    (5.2, 5.2, 5.5), group, collection)
    add_dome_details(primitives, materials, "SERVICE_TANK_W", (x - 14.0, y + 5.0, z + 3.0),
                     (5.2, 5.2, 5.5), group, collection, signal_key="amber", rib_count=7)
    add_shell_dome(primitives, materials, "SERVICE_TANK_E", (x + 14.0, y + 5.0, z + 3.0),
                    (5.2, 5.2, 5.5), group, collection)
    add_dome_details(primitives, materials, "SERVICE_TANK_E", (x + 14.0, y + 5.0, z + 3.0),
                     (5.2, 5.2, 5.5), group, collection, signal_key="amber", rib_count=7)
    assets.place("cargo_platform", (x - 9.0, y - 8.0, z + 0.03), 9.0, rotation_z=math.radians(8), parent=group)
    assets.place("loading_module", (x + 8.0, y - 7.0, z + 0.03), 8.0, rotation_z=math.radians(-10), parent=group)
    assets.place("service_car", (x + 17.0, y - 3.5, z + 0.03), 5.5, rotation_z=math.radians(-35), parent=group)
    assets.place("tri_arm", (x - 17.0, y - 2.0, z + 0.03), 7.0, rotation_z=math.radians(28), parent=group)
    assets.place("fusion_cylinder", (x - 14.0, y + 5.0, z + 0.05), 5.0, parent=group)
    assets.place("fusion_cylinder", (x + 14.0, y + 5.0, z + 0.05), 5.0, parent=group)
    door = (x - 6.5, y - 6.0, z + 0.02)
    assets.place("teleport_ring", door, 6.8, rotation_z=math.radians(-45), parent=group,
                 semantic="entry_frame", name="DOOR_VISUAL__SERVICE")
    assets.place("pedestrian_gate", (x - 8.2, y - 8.0, z + 0.01), 7.5,
                 rotation_z=math.radians(-45), parent=group, semantic="entry_walkway")
    add_box(primitives, materials["door_dark"], "DOOR_SEAL__SERVICE", (x - 6.2, y - 5.7, z + 2.8),
            (4.8, 0.45, 5.5), rotation_z=math.radians(-45), parent=group, collection=collection,
            semantic="sealed_exterior_door")
    add_door_frame_details(
        primitives, materials, "SERVICE", (x - 6.2, y - 5.7, z + 2.8),
        4.8, 5.5, math.radians(-45), "amber", group, collection,
    )
    add_portal_marker(key, (x - 7.5, y - 7.0, z + 1.1), 225.0, INTERIOR_FILES[key], group, collection)


def build_derelict_exterior(primitives, materials, assets, root, collection):
    key = "derelict_station"
    x, y = SITES[key]["position"]
    z = SITE_HEIGHTS[key]
    group = new_empty("LOCATION__DERELICT_STATION", parent=root, collection=collection,
                      location_id=key, contains_interior=False)
    dome = add_shell_dome(primitives, materials, "DERELICT_CORE", (x, y + 1.0, z + 3.0),
                           (12.0, 10.0, 5.4), group, collection, damaged=True)
    dome.rotation_euler.y = math.radians(-5.0)
    add_dome_details(primitives, materials, "DERELICT_CORE", (x, y + 1.0, z + 3.0),
                     (12.0, 10.0, 5.4), group, collection, signal_key="amber",
                     damaged=True, rib_count=9)
    add_box(primitives, materials["derelict_wall"], "SHELL__DERELICT_WING", (x - 11.0, y + 4.0, z + 2.6),
            (11.0, 8.0, 5.4), rotation_z=math.radians(12), parent=group, collection=collection,
            semantic="exterior_shell", contains_interior=False)
    add_block_shell_details(
        primitives, materials, "DERELICT_WING", (x - 11.0, y + 4.0, z + 2.6),
        (11.0, 8.0, 5.4), math.radians(12), group, collection,
        derelict=True, signal_key="amber",
    )
    assets.place("cracked_platform", (x + 10.0, y - 4.0, z - 0.15), 9.0, rotation_z=math.radians(-22), parent=group)
    assets.place("derelict_stasis", (x - 11.0, y + 2.0, z - 0.05), 6.4, rotation_xyz=(math.radians(8), math.radians(-12), math.radians(32)), parent=group)
    assets.place("cracked_console", (x + 12.5, y + 4.0, z - 0.05), 4.7, rotation_z=math.radians(-50), parent=group)
    assets.place("coral_stone", (x - 14.0, y - 6.0, z - 0.08), 7.0, rotation_z=math.radians(24), parent=group)
    assets.place("coral_garden", (x + 13.0, y + 8.0, z - 0.08), 7.8, rotation_z=math.radians(-18), parent=group)
    door = (x + 7.3, y - 7.0, z + 0.02)
    assets.place("rusted_portal", door, 7.0, rotation_z=math.radians(-45), parent=group,
                 semantic="entry_frame", name="DOOR_VISUAL__DERELICT")
    add_box(primitives, materials["door_dark"], "DOOR_SEAL__DERELICT", (x + 7.0, y - 6.7, z + 2.8),
            (5.0, 0.48, 5.5), rotation_z=math.radians(-45), parent=group, collection=collection,
            semantic="sealed_exterior_door")
    add_door_frame_details(
        primitives, materials, "DERELICT", (x + 7.0, y - 6.7, z + 2.8),
        5.0, 5.5, math.radians(-45), "amber", group, collection, derelict=True,
    )
    add_portal_marker(key, (x + 8.5, y - 8.0, z + 1.1), 135.0, INTERIOR_FILES[key], group, collection)


def build_beacon_exterior(primitives, materials, assets, root, collection):
    key = "sonar_beacon"
    x, y = SITES[key]["position"]
    z = SITE_HEIGHTS[key]
    group = new_empty("LOCATION__SONAR_BEACON", parent=root, collection=collection,
                      location_id=key, contains_interior=False)
    add_cylinder(primitives, materials["hull"], "SHELL__BEACON_TOWER", (x, y, z),
                 5.4, 15.0, vertices=16, parent=group, collection=collection, semantic="exterior_shell",
                 contains_interior=False)
    add_cylinder(primitives, materials["hull_panel"], "SHELL__BEACON_CAP", (x, y, z + 14.7),
                 7.0, 1.2, vertices=16, parent=group, collection=collection, semantic="exterior_shell")
    for index, level in enumerate((2.5, 6.5, 10.5, 14.2)):
        add_torus(
            primitives,
            materials["cyan"] if index in (1, 3) else materials["hull_panel"],
            f"RING__BEACON_TOWER_{index + 1}",
            (x, y, z + level),
            (5.7, 5.7, 0.8),
            parent=group,
            collection=collection,
            semantic="beacon_structure",
        )
    for index, angle in enumerate([math.tau * i / 8 for i in range(8)]):
        add_box(
            primitives,
            materials["hull_panel"],
            f"RIB__BEACON_TOWER_{index + 1}",
            (x + math.cos(angle) * 5.15, y + math.sin(angle) * 5.15, z + 7.4),
            (0.32, 0.62, 13.0),
            rotation_z=angle,
            parent=group,
            collection=collection,
            semantic="beacon_structure",
        )
        add_detail_box(
            primitives,
            materials["hull_panel"],
            "hull_panel",
            f"BEACON_TOWER_{index + 1}",
            (x + math.cos(angle) * 5.28, y + math.sin(angle) * 5.28, z + 7.4),
            (2.15, 0.22, 2.40),
            angle + math.pi * 0.5,
            group,
            collection,
            semantic="hull_panel",
        )
    add_detail_torus(
        primitives, materials["hull_panel"], "plinth", "BEACON_TOWER_BASE",
        (x, y, z + 0.35), (6.2, 6.2, 0.75),
        parent=group, collection=collection, semantic="shell_plinth",
    )
    for index, angle in enumerate((0.0, math.pi * 0.5, math.pi, math.pi * 1.5)):
        add_detail_cylinder_between(
            primitives, materials["cyan"], "conduit", f"BEACON_TOWER_{index + 1}",
            (x + math.cos(angle) * 5.5, y + math.sin(angle) * 5.5, z + 1.2),
            (x + math.cos(angle) * 5.5, y + math.sin(angle) * 5.5, z + 13.8),
            0.11, group, collection, semantic="exterior_conduit",
        )
    assets.place("aurora_drone", (x, y, z + 15.6), 9.0, rotation_z=math.radians(18), parent=group,
                 semantic="relay_array")
    for index, angle in enumerate((0.0, math.pi * 0.5, math.pi, math.pi * 1.5)):
        px = x + math.cos(angle) * 10.0
        py = y + math.sin(angle) * 10.0
        assets.place("crystal_spire", (px, py, terrain_height(px, py) - 0.08), 7.0,
                     rotation_z=angle + math.radians(12), parent=group, semantic="relay_crystal")
    assets.place("stone_tower", (x + 11.0, y + 6.0, terrain_height(x + 11.0, y + 6.0) - 0.08),
                 8.0, rotation_z=math.radians(-30), parent=group)
    door = (x - 4.2, y - 4.2, z + 0.02)
    assets.place("teleport_ring", door, 6.2, rotation_z=math.radians(45), parent=group,
                 semantic="entry_frame", name="DOOR_VISUAL__BEACON")
    add_box(primitives, materials["door_dark"], "DOOR_SEAL__BEACON", (x - 3.9, y - 3.9, z + 2.7),
            (4.5, 0.45, 5.2), rotation_z=math.radians(45), parent=group, collection=collection,
            semantic="sealed_exterior_door")
    add_door_frame_details(
        primitives, materials, "BEACON", (x - 3.9, y - 3.9, z + 2.7),
        4.5, 5.2, math.radians(45), "cyan", group, collection,
    )
    add_portal_marker(key, (x - 5.2, y - 5.2, z + 1.1), 225.0, INTERIOR_FILES[key], group, collection)


def add_level_metadata(level_id, kind, root, **extras):
    root["style"] = STYLE
    root["level_id"] = level_id
    root["level_kind"] = kind
    root["unit_scale_meters"] = 1.0
    root["interiors_embedded"] = False
    for key, value in extras.items():
        root[key] = value


def build_exterior(props_dir):
    reset_scene()
    collection = ensure_collection("LEVEL_EXTERIOR")
    root = new_empty("LEVEL_ROOT__SEAFLOOR_WORLD", collection=collection)
    add_level_metadata(
        "seafloor_world", "exterior", root,
        location_count=5, map_size_x_m=520.0, map_size_y_m=460.0,
        map_area_m2=239200.0,
        route_style="hidden basin locations linked by narrow mountain-valley swim corridors",
        exploration_focus="mountainous terrain search and landmark discovery",
    )
    materials = build_materials()
    primitives = PrimitiveLibrary()
    assets = AssetLibrary(props_dir, collection, root)
    rng = random.Random(902103)
    make_terrain(materials, root, collection)
    add_ocean_environment(primitives, materials, root, collection, rng)
    add_route_beacons(primitives, materials, root, collection)
    add_rock_field(primitives, materials, root, collection, rng)
    scatter_biomes(primitives, materials, assets, root, collection, rng)
    add_site_grounding(materials, root, collection, rng)
    build_main_base_exterior(primitives, materials, assets, root, collection)
    build_research_exterior(primitives, materials, assets, root, collection)
    build_service_exterior(primitives, materials, assets, root, collection)
    build_derelict_exterior(primitives, materials, assets, root, collection)
    build_beacon_exterior(primitives, materials, assets, root, collection)
    assets.place(
        "coral_garden", (-18.0, -58.0, terrain_height(-18.0, -58.0) - 0.05),
        6.8, rotation_z=math.radians(28), parent=root, semantic="spawn_vista_biome",
        collision_hint="foliage",
    )
    assets.place(
        "kelp_garden", (20.0, -61.0, terrain_height(20.0, -61.0) - 0.05),
        7.2, rotation_z=math.radians(-18), parent=root, semantic="spawn_vista_biome",
        collision_hint="foliage",
    )
    assets.place(
        "coral_stone", (-28.0, -48.0, terrain_height(-28.0, -48.0) - 0.05),
        5.4, rotation_z=math.radians(62), parent=root, semantic="spawn_vista_biome",
        collision_hint="foliage",
    )
    start_x, start_y = 0.0, -52.0
    new_empty(
        "SPAWN__PLAYER_START",
        (start_x, start_y, terrain_height(start_x, start_y) + 0.15),
        parent=root,
        collection=collection,
        kind="player_spawn",
        spawn_id="player_start",
        heading_deg=0.0,
        safe_radius_m=7.0,
        clear_overhead=True,
        view_target="LOCATION__MAIN_BASE",
    )
    return root, assets


def add_wall_segment(primitives, material, name, a, b, height, thickness, root, collection, z=0.0,
                     semantic="interior_wall", **extras):
    a_v = Vector(a)
    b_v = Vector(b)
    center = (a_v + b_v) * 0.5
    length = (b_v - a_v).length
    angle = math.atan2((b_v - a_v).y, (b_v - a_v).x)
    return add_box(
        primitives,
        material,
        name,
        (center.x, center.y, z + height * 0.5),
        (length, thickness, height),
        rotation_z=angle,
        parent=root,
        collection=collection,
        semantic=semantic,
        **extras,
    )


def add_rect_shell(primitives, materials, root, collection, width, depth, height, door_width=4.5,
                   derelict=False):
    wall_mat = materials["derelict_wall"] if derelict else materials["wall"]
    add_box(primitives, materials["floor"], "FLOOR__MAIN", (0.0, 0.0, -0.18),
            (width, depth, 0.36), parent=root, collection=collection, semantic="walkable_floor",
            collision_hint="floor")
    ceiling = add_box(primitives, wall_mat, "CEILING__MAIN", (0.0, 0.0, height + 0.18),
                      (width, depth, 0.36), parent=root, collection=collection, semantic="ceiling",
                      preview_hide=True, collision_hint="ceiling")
    left_end = -door_width * 0.5
    right_start = door_width * 0.5
    add_wall_segment(primitives, wall_mat, "WALL__SOUTH_LEFT",
                     (-width * 0.5, -depth * 0.5), (left_end, -depth * 0.5),
                     height, 0.45, root, collection, collision_hint="wall")
    add_wall_segment(primitives, wall_mat, "WALL__SOUTH_RIGHT",
                     (right_start, -depth * 0.5), (width * 0.5, -depth * 0.5),
                     height, 0.45, root, collection, collision_hint="wall")
    add_wall_segment(primitives, wall_mat, "WALL__NORTH",
                     (-width * 0.5, depth * 0.5), (width * 0.5, depth * 0.5),
                     height, 0.45, root, collection, collision_hint="wall")
    add_wall_segment(primitives, wall_mat, "WALL__WEST",
                     (-width * 0.5, -depth * 0.5), (-width * 0.5, depth * 0.5),
                     height, 0.45, root, collection, collision_hint="wall")
    add_wall_segment(primitives, wall_mat, "WALL__EAST",
                     (width * 0.5, -depth * 0.5), (width * 0.5, depth * 0.5),
                     height, 0.45, root, collection, collision_hint="wall")
    panel_counter = 0
    for x in range(math.ceil(-width * 0.5) + 2, math.floor(width * 0.5), 4):
        panel_counter += 1
        add_box(primitives, materials["panel"], f"WALL_RIB__N_{panel_counter:02d}",
                (x, depth * 0.5 - 0.28, height * 0.5), (0.24, 0.18, height * 0.84),
                parent=root, collection=collection, semantic="wall_rib")
        add_box(primitives, materials["panel"], f"WALL_RIB__S_{panel_counter:02d}",
                (x, -depth * 0.5 + 0.28, height * 0.5), (0.24, 0.18, height * 0.84),
                parent=root, collection=collection, semantic="wall_rib")
    for y in range(math.ceil(-depth * 0.5) + 2, math.floor(depth * 0.5), 4):
        panel_counter += 1
        add_box(primitives, materials["panel"], f"WALL_RIB__W_{panel_counter:02d}",
                (-width * 0.5 + 0.28, y, height * 0.5), (0.18, 0.24, height * 0.84),
                parent=root, collection=collection, semantic="wall_rib")
        add_box(primitives, materials["panel"], f"WALL_RIB__E_{panel_counter:02d}",
                (width * 0.5 - 0.28, y, height * 0.5), (0.18, 0.24, height * 0.84),
                parent=root, collection=collection, semantic="wall_rib")
    return ceiling


def add_rect_interior_structural_pass(primitives, materials, root, collection, width, depth,
                                      height, signal_key="cyan", derelict=False):
    frame_mat = materials["derelict_wall"] if derelict else materials["panel"]
    columns = max(4, int(width // 6.0))
    rows = max(4, int(depth // 6.0))
    cell_w = (width - 1.2) / columns
    cell_d = (depth - 1.2) / rows
    plate_index = 0
    for iy in range(rows):
        for ix in range(columns):
            if derelict and (ix + iy * columns) % 11 == 6:
                continue
            plate_index += 1
            x = -width * 0.5 + 0.6 + cell_w * (ix + 0.5)
            y = -depth * 0.5 + 0.6 + cell_d * (iy + 0.5)
            rotation = 0.0
            if derelict and plate_index % 9 == 0:
                rotation = math.radians(1.8 if plate_index % 2 else -1.8)
            add_detail_box(
                primitives, materials["panel"], "floor_plate", f"{plate_index:03d}",
                (x, y, 0.028), (cell_w - 0.18, cell_d - 0.18, 0.052),
                rotation, root, collection, semantic="floor_plate",
            )

    for index, x in enumerate((-1.6, -1.2, -0.8, -0.4, 0.0, 0.4, 0.8, 1.2, 1.6)):
        add_detail_box(
            primitives, frame_mat, "floor_grate", f"ENTRY_{index + 1:02d}",
            (x, -depth * 0.16, 0.075), (0.22, 4.6, 0.07),
            parent=root, collection=collection, semantic="floor_grate",
        )

    plinth_specs = (
        ("NORTH", (0.0, depth * 0.5 - 0.30, 0.28), (width - 0.8, 0.26, 0.48), 0.0),
        ("SOUTH", (0.0, -depth * 0.5 + 0.30, 0.28), (width - 0.8, 0.26, 0.48), 0.0),
        ("WEST", (-width * 0.5 + 0.30, 0.0, 0.28), (depth - 0.8, 0.26, 0.48), math.pi * 0.5),
        ("EAST", (width * 0.5 - 0.30, 0.0, 0.28), (depth - 0.8, 0.26, 0.48), math.pi * 0.5),
    )
    for name, location, dimensions, rotation in plinth_specs:
        add_detail_box(
            primitives, frame_mat, "plinth", name, location, dimensions,
            rotation, root, collection, semantic="wall_plinth",
        )

    panel_specs = []
    for index, x in enumerate((-width * 0.34, 0.0, width * 0.34)):
        panel_specs.extend([
            (f"N_{index + 1}", (x, depth * 0.5 - 0.31, height * 0.52),
             (width * 0.22, 0.13, height * 0.42), 0.0),
            (f"S_{index + 1}", (x, -depth * 0.5 + 0.31, height * 0.52),
             (width * 0.22, 0.13, height * 0.42), 0.0),
        ])
    for index, y in enumerate((-depth * 0.28, 0.0, depth * 0.28)):
        panel_specs.extend([
            (f"W_{index + 1}", (-width * 0.5 + 0.31, y, height * 0.52),
             (depth * 0.18, 0.13, height * 0.42), math.pi * 0.5),
            (f"E_{index + 1}", (width * 0.5 - 0.31, y, height * 0.52),
             (depth * 0.18, 0.13, height * 0.42), math.pi * 0.5),
        ])
    for name, location, dimensions, rotation in panel_specs:
        add_detail_box(
            primitives, frame_mat, "wall_panel", name, location, dimensions,
            rotation, root, collection, semantic="wall_panel",
        )

    truss_count = max(4, int(depth // 6.0))
    for index in range(truss_count):
        y = -depth * 0.5 + depth * (index + 0.5) / truss_count
        add_detail_box(
            primitives, frame_mat, "ceiling_truss", f"CROSS_{index + 1:02d}",
            (0.0, y, height - 0.25), (width - 1.3, 0.34, 0.28),
            parent=root, collection=collection, semantic="ceiling_truss",
        )
        for side, x in (("W", -width * 0.5 + 0.55), ("E", width * 0.5 - 0.55)):
            add_detail_box(
                primitives, frame_mat, "truss_bracket", f"{index + 1:02d}_{side}",
                (x, y, height - 0.76), (0.36, 0.58, 1.15),
                parent=root, collection=collection, semantic="truss_bracket",
            )

    for index, y in enumerate((-depth * 0.28, 0.0, depth * 0.28)):
        add_detail_box(
            primitives, frame_mat, "light_box", f"CEILING_{index + 1}",
            (0.0, y, height - 0.43), (width * 0.74, 0.42, 0.18),
            parent=root, collection=collection, semantic="light_housing",
        )

    add_detail_cylinder_between(
        primitives, frame_mat, "pipe", "NORTH_MAIN",
        (-width * 0.42, depth * 0.5 - 0.52, 4.45),
        (width * 0.42, depth * 0.5 - 0.52, 4.45),
        0.12, root, collection, semantic="utility_pipe",
    )
    add_detail_cylinder_between(
        primitives, frame_mat, "pipe", "EAST_MAIN",
        (width * 0.5 - 0.52, -depth * 0.40, 3.95),
        (width * 0.5 - 0.52, depth * 0.40, 3.95),
        0.10, root, collection, semantic="utility_pipe",
    )
    for index, x in enumerate((-width * 0.30, 0.0, width * 0.30)):
        add_detail_cylinder_between(
            primitives, frame_mat, "pipe_drop", f"NORTH_{index + 1}",
            (x, depth * 0.5 - 0.52, 1.05),
            (x, depth * 0.5 - 0.52, 4.45),
            0.10, root, collection, semantic="utility_pipe",
        )
    add_detail_cylinder_between(
        primitives, materials[signal_key], "cable", "SOUTH_SIGNAL",
        (-width * 0.39, -depth * 0.5 + 0.50, 1.15),
        (width * 0.39, -depth * 0.5 + 0.50, 1.15),
        0.055, root, collection, semantic="signal_cable",
    )


def add_circular_interior_structural_pass(primitives, materials, root, collection, radius,
                                          height, signal_key="cyan"):
    add_detail_torus(
        primitives, materials["panel"], "floor_ring", "BEACON_OUTER",
        (0.0, 0.0, 0.08), (radius * 0.72, radius * 0.72, 0.42),
        parent=root, collection=collection, semantic="floor_grate",
    )
    add_detail_torus(
        primitives, materials["panel"], "ceiling_ring", "BEACON_OUTER",
        (0.0, 0.0, height - 0.34), (radius * 0.78, radius * 0.78, 0.48),
        parent=root, collection=collection, semantic="ceiling_truss",
    )
    add_detail_torus(
        primitives, materials[signal_key], "light_box", "BEACON_SIGNAL",
        (0.0, 0.0, height - 0.48), (radius * 0.52, radius * 0.52, 0.26),
        parent=root, collection=collection, semantic="light_housing",
    )
    for index in range(12):
        angle = math.tau * index / 12.0
        cos_a = math.cos(angle)
        sin_a = math.sin(angle)
        add_detail_box(
            primitives, materials["panel"], "floor_plate", f"BEACON_RADIAL_{index + 1:02d}",
            (cos_a * radius * 0.39, sin_a * radius * 0.39, 0.055),
            (radius * 0.58, 0.38, 0.055), angle,
            root, collection, semantic="floor_plate",
        )
        add_detail_box(
            primitives, materials["panel"], "ceiling_truss", f"BEACON_RADIAL_{index + 1:02d}",
            (cos_a * radius * 0.39, sin_a * radius * 0.39, height - 0.28),
            (radius * 0.58, 0.30, 0.24), angle,
            root, collection, semantic="ceiling_truss",
        )
        add_detail_box(
            primitives, materials["panel"], "wall_panel", f"BEACON_{index + 1:02d}",
            (cos_a * (radius - 0.34), sin_a * (radius - 0.34), height * 0.50),
            (radius * 0.32, 0.14, height * 0.38), angle + math.pi * 0.5,
            root, collection, semantic="wall_panel",
        )
    for index, angle in enumerate((0.0, math.pi * 0.5, math.pi, math.pi * 1.5)):
        x = math.cos(angle) * (radius - 0.62)
        y = math.sin(angle) * (radius - 0.62)
        add_detail_cylinder_between(
            primitives, materials["panel"], "pipe", f"BEACON_{index + 1}",
            (x, y, 0.8), (x, y, height - 0.75), 0.11,
            root, collection, semantic="utility_pipe",
        )


def add_interior_lighting(primitives, materials, root, collection, width, depth, color_key="cyan",
                          damaged=False):
    material = materials[color_key]
    for index, y in enumerate((-depth * 0.28, 0.0, depth * 0.28)):
        strip_material = materials["door_dark"] if damaged and index == 1 else material
        strip = add_box(primitives, strip_material, f"LIGHT_STRIP__CEILING_{index + 1}",
                        (0.0, y, 5.75), (width * 0.72, 0.12, 0.10),
                        parent=root, collection=collection, semantic="emissive_light")
        if damaged and index == 1:
            strip["powered"] = False
    for index, x in enumerate((-width * 0.42, width * 0.42)):
        add_box(primitives, material, f"LIGHT_STRIP__WALL_{index + 1}",
                (x, depth * 0.5 - 0.31, 3.8), (0.12, 0.10, 2.2),
                parent=root, collection=collection, semantic="emissive_light")


def add_floor_route(primitives, material, root, collection, depth, branches=()):
    add_box(primitives, material, "FLOOR_GUIDE__ENTRY", (0.0, -depth * 0.18, 0.085),
            (0.38, depth * 0.62, 0.045), parent=root, collection=collection,
            semantic="floor_marking")
    for index, (location, dimensions, rotation_z) in enumerate(branches):
        raised_location = (location[0], location[1], max(0.085, location[2]))
        add_box(primitives, material, f"FLOOR_GUIDE__BRANCH_{index + 1}",
                raised_location, dimensions, rotation_z=rotation_z, parent=root, collection=collection,
                semantic="floor_marking")


def add_interior_portal(level_id, depth, assets, primitives, materials, root, collection,
                        frame_key="teleport_ring", derelict=False, signal_key="cyan"):
    assets.place(frame_key, (0.0, -depth * 0.5 + 0.10, 0.0), 6.2, parent=root,
                 semantic="entry_frame", name=f"DOOR_VISUAL__{level_id.upper()}__EXIT")
    add_box(primitives, materials["door_dark"], f"DOOR_SEAL__{level_id.upper()}__EXIT",
            (0.0, -depth * 0.5 + 0.38, 2.65), (4.6, 0.42, 5.2),
            parent=root, collection=collection, semantic="sealed_interior_door")
    add_door_frame_details(
        primitives, materials, f"{level_id.upper()}__INTERIOR",
        (0.0, -depth * 0.5 + 0.38, 2.65),
        4.6, 5.2, 0.0, signal_key, root, collection, derelict=derelict,
    )
    marker = new_empty(
        f"PORTAL__{level_id}__TO_EXTERIOR",
        (0.0, -depth * 0.5 + 1.0, 1.0),
        parent=root,
        collection=collection,
        kind="level_portal",
        location_id=level_id,
        target_level=EXTERIOR_FILE,
        target_spawn=f"SPAWN__EXTERIOR_RETURN__{level_id}",
        loading_screen=True,
        interaction_radius=3.0,
        heading_deg=180.0,
    )
    marker.rotation_euler.z = math.pi
    new_empty(
        f"SPAWN__{level_id}__ENTRY",
        (0.0, -depth * 0.5 + 4.5, 0.15),
        parent=root,
        collection=collection,
        kind="player_spawn",
        spawn_id=f"{level_id}_entry",
        heading_deg=0.0,
    )


def add_zone_marker(name, location, root, collection, purpose):
    return new_empty(
        f"ZONE__{name.upper()}",
        location,
        parent=root,
        collection=collection,
        kind="interior_zone",
        purpose=purpose,
    )


def add_module_row(assets, key, count, start, step, size, rotation_z=0.0, parent=None, semantic="furniture"):
    for index in range(count):
        location = (
            start[0] + step[0] * index,
            start[1] + step[1] * index,
            start[2] + step[2] * index,
        )
        assets.place(key, location, size, rotation_z=rotation_z, parent=parent, semantic=semantic)


def build_main_base_interior(props_dir):
    reset_scene()
    collection = ensure_collection("LEVEL_INTERIOR_MAIN_BASE")
    root = new_empty("LEVEL_ROOT__MAIN_BASE_INTERIOR", collection=collection)
    add_level_metadata("main_base", "interior", root, exterior_level=EXTERIOR_FILE)
    materials = build_materials()
    primitives = PrimitiveLibrary()
    assets = AssetLibrary(props_dir, collection, root)
    width, depth, height = 48.0, 34.0, 6.2
    add_rect_shell(primitives, materials, root, collection, width, depth, height)
    add_rect_interior_structural_pass(
        primitives, materials, root, collection, width, depth, height, "cyan",
    )
    add_interior_lighting(primitives, materials, root, collection, width, depth, "cyan")
    add_floor_route(
        primitives, materials["cyan"], root, collection, depth,
        branches=[
            ((-11.5, 1.0, 0.025), (22.5, 0.30, 0.045), 0.0),
            ((11.5, 1.0, 0.025), (22.5, 0.30, 0.045), 0.0),
        ],
    )
    add_interior_portal("main_base", depth, assets, primitives, materials, root, collection)
    add_wall_segment(primitives, materials["wall"], "PARTITION__COMMAND_STORAGE",
                     (-7.0, 5.5), (-7.0, 16.7), height, 0.35, root, collection, collision_hint="wall")
    add_wall_segment(primitives, materials["wall"], "PARTITION__COMMAND_WORKSHOP",
                     (7.0, 5.5), (7.0, 16.7), height, 0.35, root, collection, collision_hint="wall")
    add_zone_marker("command_center", (0.0, 8.5, 0.0), root, collection, "mission control and communications")
    add_zone_marker("storage", (-15.0, 9.0, 0.0), root, collection, "oxygen, supplies and recovered modules")
    add_zone_marker("workshop", (15.0, 9.0, 0.0), root, collection, "submersible repair and upgrades")
    assets.place("holo_console", (0.0, 9.0, 0.05), 7.0, rotation_z=math.pi, parent=root)
    assets.place("tri_console", (-6.0, 11.5, 0.05), 5.5, rotation_z=math.radians(165), parent=root)
    assets.place("tri_console", (6.0, 11.5, 0.05), 5.5, rotation_z=math.radians(195), parent=root)
    assets.place("tri_bench", (0.0, 4.0, 0.05), 6.5, parent=root)
    assets.place("server", (-4.7, 15.0, 0.05), 4.6, rotation_z=math.pi, parent=root)
    add_module_row(assets, "storage_pod", 3, (-18.5, 11.8, 0.05), (4.5, 0.0, 0.0), 4.0, math.pi, root)
    add_module_row(assets, "cargo_crate", 3, (-19.0, 5.0, 0.05), (4.4, 0.0, 0.0), 3.5, 0.0, root)
    assets.place("fusion_generator", (15.5, 11.0, 0.05), 7.0, rotation_z=math.pi, parent=root)
    assets.place("cable_reel", (11.5, 5.0, 0.05), 4.0, rotation_z=math.radians(35), parent=root)
    assets.place("robot_arm", (19.0, 5.5, 0.05), 5.2, rotation_z=math.radians(-35), parent=root)
    assets.place("equipment_case", (18.5, 14.5, 0.05), 3.8, rotation_z=math.pi, parent=root)
    return root, assets


def build_research_interior(props_dir):
    reset_scene()
    collection = ensure_collection("LEVEL_INTERIOR_RESEARCH")
    root = new_empty("LEVEL_ROOT__RESEARCH_INTERIOR", collection=collection)
    add_level_metadata("research_outpost", "interior", root, exterior_level=EXTERIOR_FILE)
    materials = build_materials()
    primitives = PrimitiveLibrary()
    assets = AssetLibrary(props_dir, collection, root)
    width, depth, height = 40.0, 30.0, 6.2
    add_rect_shell(primitives, materials, root, collection, width, depth, height)
    add_rect_interior_structural_pass(
        primitives, materials, root, collection, width, depth, height, "green",
    )
    add_interior_lighting(primitives, materials, root, collection, width, depth, "green")
    add_floor_route(
        primitives, materials["green"], root, collection, depth,
        branches=[
            ((-9.0, 2.0, 0.025), (17.5, 0.30, 0.045), 0.0),
            ((9.0, 2.0, 0.025), (17.5, 0.30, 0.045), 0.0),
        ],
    )
    add_interior_portal("research_outpost", depth, assets, primitives, materials, root, collection,
                        frame_key="portal_ring", signal_key="green")
    add_wall_segment(primitives, materials["wall"], "PARTITION__BIO_LAB",
                     (0.0, 4.5), (0.0, 14.7), height, 0.35, root, collection, collision_hint="wall")
    add_zone_marker("analysis_lab", (-10.0, 8.5, 0.0), root, collection, "sample analysis and language research")
    add_zone_marker("biolab", (10.0, 8.5, 0.0), root, collection, "living specimens and cultivation")
    add_zone_marker("observation", (0.0, -3.0, 0.0), root, collection, "briefing and specimen intake")
    assets.place("microscope", (-11.0, 8.5, 0.05), 5.5, rotation_z=math.pi, parent=root)
    assets.place("research_bench", (-11.0, 13.0, 0.05), 6.5, rotation_z=math.pi, parent=root)
    assets.place("holo_table", (-3.5, 7.5, 0.05), 5.5, rotation_z=math.radians(90), parent=root)
    assets.place("growth_capsule", (8.0, 9.0, 0.05), 6.2, parent=root)
    assets.place("growth_capsule", (14.5, 9.0, 0.05), 6.2, parent=root)
    assets.place("plant_crate", (7.5, 2.5, 0.05), 5.2, parent=root)
    assets.place("cryo_cabinet", (15.5, 2.5, 0.05), 5.0, rotation_z=math.pi, parent=root)
    assets.place("stasis_pod", (15.5, 13.5, 0.05), 5.6, rotation_z=math.pi, parent=root)
    assets.place("field_console", (0.0, -3.5, 0.05), 5.0, parent=root)
    assets.place("crystal_cluster_a", (-4.5, -3.5, 0.05), 3.8, parent=root, semantic="research_sample")
    return root, assets


def build_service_interior(props_dir):
    reset_scene()
    collection = ensure_collection("LEVEL_INTERIOR_SERVICE")
    root = new_empty("LEVEL_ROOT__SERVICE_INTERIOR", collection=collection)
    add_level_metadata("service_depot", "interior", root, exterior_level=EXTERIOR_FILE)
    materials = build_materials()
    primitives = PrimitiveLibrary()
    assets = AssetLibrary(props_dir, collection, root)
    width, depth, height = 48.0, 36.0, 6.8
    add_rect_shell(primitives, materials, root, collection, width, depth, height, door_width=5.5)
    add_rect_interior_structural_pass(
        primitives, materials, root, collection, width, depth, height, "amber",
    )
    add_interior_lighting(primitives, materials, root, collection, width, depth, "amber")
    add_floor_route(
        primitives, materials["amber"], root, collection, depth,
        branches=[
            ((-11.0, 1.0, 0.025), (22.0, 0.32, 0.045), 0.0),
            ((11.0, 1.0, 0.025), (22.0, 0.32, 0.045), 0.0),
        ],
    )
    add_interior_portal("service_depot", depth, assets, primitives, materials, root, collection,
                        frame_key="pedestrian_gate", signal_key="amber")
    add_wall_segment(primitives, materials["wall"], "PARTITION__FUEL_STORE",
                     (10.0, 6.0), (10.0, 17.7), height, 0.35, root, collection, collision_hint="wall")
    add_zone_marker("repair_bay", (-9.0, 7.0, 0.0), root, collection, "submersible and manipulator repair")
    add_zone_marker("oxygen_fuel", (17.0, 10.5, 0.0), root, collection, "oxygen and energy storage")
    add_zone_marker("loading", (0.0, -4.0, 0.0), root, collection, "cargo intake and dispatch")
    assets.place("tri_arm", (-9.0, 8.5, 0.05), 9.0, rotation_z=math.pi, parent=root)
    assets.place("robot_arm", (-18.0, 11.0, 0.05), 5.8, rotation_z=math.radians(55), parent=root)
    assets.place("articulate", (-18.0, 4.0, 0.05), 5.0, rotation_z=math.radians(35), parent=root)
    assets.place("service_car", (-7.5, 1.5, 0.05), 6.8, rotation_z=math.radians(-10), parent=root)
    assets.place("cargo_platform", (3.5, -3.0, 0.05), 8.0, rotation_z=math.radians(8), parent=root)
    add_module_row(assets, "fusion_cylinder", 3, (14.0, 12.5, 0.05), (4.0, 0.0, 0.0), 4.2, math.pi, root)
    add_module_row(assets, "storage_pod", 3, (14.0, 6.5, 0.05), (4.0, 0.0, 0.0), 3.8, math.pi, root)
    add_module_row(assets, "equipment_case", 3, (13.5, 1.5, 0.05), (4.2, 0.0, 0.0), 3.2, 0.0, root)
    assets.place("cable_reel", (4.5, 11.5, 0.05), 4.4, rotation_z=math.radians(90), parent=root)
    return root, assets


def build_derelict_interior(props_dir):
    reset_scene()
    collection = ensure_collection("LEVEL_INTERIOR_DERELICT")
    root = new_empty("LEVEL_ROOT__DERELICT_INTERIOR", collection=collection)
    add_level_metadata("derelict_station", "interior", root, exterior_level=EXTERIOR_FILE, powered=False)
    materials = build_materials()
    primitives = PrimitiveLibrary()
    assets = AssetLibrary(props_dir, collection, root)
    width, depth, height = 43.0, 32.0, 6.2
    add_rect_shell(primitives, materials, root, collection, width, depth, height, derelict=True)
    add_rect_interior_structural_pass(
        primitives, materials, root, collection, width, depth, height, "red", derelict=True,
    )
    add_interior_lighting(primitives, materials, root, collection, width, depth, "red", damaged=True)
    add_floor_route(
        primitives, materials["red"], root, collection, depth,
        branches=[((-9.0, 2.0, 0.025), (18.0, 0.28, 0.045), 0.0)],
    )
    add_interior_portal("derelict_station", depth, assets, primitives, materials, root, collection,
                        frame_key="rusted_portal", derelict=True, signal_key="red")
    add_wall_segment(primitives, materials["derelict_wall"], "PARTITION__DAMAGED_CONTROL",
                     (-3.0, 5.0), (-3.0, 15.7), height, 0.35, root, collection, collision_hint="wall")
    add_wall_segment(primitives, materials["derelict_wall"], "PARTITION__BROKEN_STASIS",
                     (8.0, 4.5), (8.0, 15.7), height, 0.35, root, collection, collision_hint="wall")
    add_zone_marker("damaged_control", (-12.0, 9.0, 0.0), root, collection, "restore logs and station power")
    add_zone_marker("stasis_chamber", (14.5, 9.0, 0.0), root, collection, "abandoned stasis capsules")
    add_zone_marker("artifact_bay", (1.0, -3.0, 0.0), root, collection, "unknown recovered object")
    assets.place("cracked_console", (-12.0, 10.0, 0.05), 6.0, rotation_z=math.pi, parent=root)
    assets.place("derelict_stasis", (13.0, 10.5, 0.05), 6.0,
                 rotation_xyz=(math.radians(4), math.radians(-8), math.radians(170)), parent=root)
    assets.place("derelict_stasis", (18.0, 6.0, 0.05), 5.8,
                 rotation_xyz=(math.radians(-6), math.radians(10), math.radians(185)), parent=root)
    assets.place("cosmic_sphere", (1.0, -2.5, 0.05), 5.8, parent=root, semantic="mission_artifact")
    assets.place("cracked_platform", (1.0, 9.5, -0.10), 7.5, rotation_z=math.radians(18), parent=root)
    assets.place("cable_reel", (-16.5, 2.0, 0.05), 4.2, rotation_z=math.radians(42), parent=root)
    assets.place("storage_crate", (-10.0, 2.0, 0.05), 3.6, rotation_z=math.radians(-12), parent=root)
    assets.place("storage_cube", (17.0, 14.0, 0.05), 3.3, rotation_z=math.radians(9), parent=root)
    for index, (loc, scale, rot) in enumerate(
        [
            ((-4.0, 2.0, 0.45), (2.6, 1.0, 0.6), 0.18),
            ((6.0, 5.0, 0.35), (2.2, 0.9, 0.45), -0.32),
            ((11.5, -3.0, 0.30), (1.8, 0.8, 0.35), 0.55),
        ]
    ):
        add_box(primitives, materials["derelict_wall"], f"DEBRIS__{index + 1}",
                loc, scale, rotation_z=rot, parent=root, collection=collection, semantic="debris")
    return root, assets


def add_circular_shell(primitives, materials, root, collection, radius=15.0, height=7.0, sides=18,
                       door_half_angle=0.20):
    add_cylinder(primitives, materials["floor"], "FLOOR__BEACON", (0.0, 0.0, -0.25),
                 radius, 0.45, vertices=sides, parent=root, collection=collection,
                 semantic="walkable_floor", collision_hint="floor")
    ceiling = add_cylinder(primitives, materials["wall"], "CEILING__BEACON", (0.0, 0.0, height),
                           radius, 0.45, vertices=sides, parent=root, collection=collection,
                           semantic="ceiling", preview_hide=True, collision_hint="ceiling")
    segment_angle = math.tau / sides
    chord = 2.0 * radius * math.sin(segment_angle * 0.5)
    for index in range(sides):
        angle = index * segment_angle
        if abs(math.atan2(math.sin(angle + math.pi * 0.5), math.cos(angle + math.pi * 0.5))) < door_half_angle:
            continue
        x = math.cos(angle) * radius
        y = math.sin(angle) * radius
        add_box(primitives, materials["wall"], f"WALL__BEACON_{index + 1:02d}",
                (x, y, height * 0.5), (chord + 0.2, 0.45, height),
                rotation_z=angle + math.pi * 0.5, parent=root, collection=collection,
                semantic="interior_wall", collision_hint="wall")
    return ceiling


def build_beacon_interior(props_dir):
    reset_scene()
    collection = ensure_collection("LEVEL_INTERIOR_BEACON")
    root = new_empty("LEVEL_ROOT__BEACON_INTERIOR", collection=collection)
    add_level_metadata("sonar_beacon", "interior", root, exterior_level=EXTERIOR_FILE)
    materials = build_materials()
    primitives = PrimitiveLibrary()
    assets = AssetLibrary(props_dir, collection, root)
    radius, height = 15.0, 7.0
    add_circular_shell(primitives, materials, root, collection, radius, height)
    add_circular_interior_structural_pass(
        primitives, materials, root, collection, radius, height, "cyan",
    )
    for index, angle in enumerate((0.0, math.pi * 0.5, math.pi, math.pi * 1.5)):
        add_box(primitives, materials["cyan"], f"LIGHT_STRIP__BEACON_{index + 1}",
                (math.cos(angle) * 12.8, math.sin(angle) * 12.8, 4.2),
                (0.18, 0.18, 3.0), rotation_z=angle, parent=root, collection=collection,
                semantic="emissive_light")
    add_floor_route(primitives, materials["cyan"], root, collection, radius * 2.0)
    add_interior_portal("sonar_beacon", radius * 2.0, assets, primitives, materials, root, collection)
    add_zone_marker("relay_core", (0.0, 2.0, 0.0), root, collection, "sonar relay and navigation network")
    add_zone_marker("maintenance", (-9.0, 4.0, 0.0), root, collection, "power and signal maintenance")
    assets.place("teleport_platform", (0.0, 2.0, 0.05), 9.0, parent=root)
    assets.place("fusion_generator", (0.0, 2.0, 0.08), 6.0, parent=root, semantic="relay_core")
    assets.place("aurora_drone", (0.0, 2.0, 5.0), 7.0, rotation_z=math.radians(18), parent=root,
                 semantic="relay_array")
    assets.place("holo_console", (7.5, -2.0, 0.05), 5.5, rotation_z=math.radians(-90), parent=root)
    assets.place("server", (-9.5, 4.0, 0.05), 4.8, rotation_z=math.radians(90), parent=root)
    assets.place("fusion_cylinder", (-8.5, -3.0, 0.05), 4.5, rotation_z=math.radians(70), parent=root)
    assets.place("field_console", (8.5, 7.5, 0.05), 4.8, rotation_z=math.radians(-120), parent=root)
    for index, angle in enumerate((0.5, 2.3, 3.8, 5.4)):
        assets.place("crystal_cluster_b", (math.cos(angle) * 10.5, math.sin(angle) * 10.5, 0.05),
                     3.2, rotation_z=angle, parent=root, semantic="relay_crystal")
    return root, assets


def scene_stats():
    mesh_objects = [obj for obj in bpy.context.scene.objects if obj.type == "MESH" and not obj.hide_render]
    unique_meshes = {obj.data for obj in mesh_objects}
    detail_objects = [obj for obj in mesh_objects if obj.name.startswith("DETAIL__")]
    detail_kinds = {}
    for obj in detail_objects:
        kind = obj.get("structural_detail_kind", "unclassified")
        detail_kinds[kind] = detail_kinds.get(kind, 0) + 1
    total_triangles = 0
    unique_triangles = 0
    for obj in mesh_objects:
        obj.data.calc_loop_triangles()
        total_triangles += len(obj.data.loop_triangles)
    for mesh in unique_meshes:
        mesh.calc_loop_triangles()
        unique_triangles += len(mesh.loop_triangles)
    corners = []
    for obj in mesh_objects:
        corners.extend(obj.matrix_world @ Vector(corner) for corner in obj.bound_box)
    if corners:
        minimum = [min(corner[axis] for corner in corners) for axis in range(3)]
        maximum = [max(corner[axis] for corner in corners) for axis in range(3)]
    else:
        minimum = [0.0, 0.0, 0.0]
        maximum = [0.0, 0.0, 0.0]
    terrain = bpy.data.objects.get("TERRAIN__SEAFLOOR")
    exterior_root = bpy.data.objects.get("LEVEL_ROOT__SEAFLOOR_WORLD")
    terrain_min_z = None
    terrain_max_z = None
    terrain_range_z = None
    terrain_grid_x = None
    terrain_grid_y = None
    map_size_x_m = None
    map_size_y_m = None
    map_area_m2 = None
    terrain_height_std_m = None
    terrain_p05_z = None
    terrain_p50_z = None
    terrain_p95_z = None
    terrain_p95_p05_m = None
    terrain_slope_p50 = None
    terrain_slope_p90 = None
    terrain_slope_p95 = None
    terrain_slope_p99 = None
    terrain_slope_over_10deg_fraction = None
    terrain_slope_over_18deg_fraction = None
    route_total_length_3d_m = None
    route_slope_p95 = None
    site_shelter_min_median_rise_m = None
    site_shelter = {}
    if terrain is not None and terrain.type == "MESH":
        terrain_z = [(terrain.matrix_world @ vertex.co).z for vertex in terrain.data.vertices]
        if terrain_z:
            terrain_min_z = round(min(terrain_z), 4)
            terrain_max_z = round(max(terrain_z), 4)
            terrain_range_z = round(terrain_max_z - terrain_min_z, 4)
        terrain_grid_x = terrain.get("terrain_grid_x")
        terrain_grid_y = terrain.get("terrain_grid_y")
        map_size_x_m = terrain.get("map_size_x_m")
        map_size_y_m = terrain.get("map_size_y_m")
        map_area_m2 = terrain.get("map_area_m2")
        terrain_height_std_m = terrain.get("terrain_height_std_m")
        terrain_p05_z = terrain.get("terrain_p05_z")
        terrain_p50_z = terrain.get("terrain_p50_z")
        terrain_p95_z = terrain.get("terrain_p95_z")
        terrain_p95_p05_m = terrain.get("terrain_p95_p05_m")
        terrain_slope_p50 = terrain.get("terrain_slope_p50")
        terrain_slope_p90 = terrain.get("terrain_slope_p90")
        terrain_slope_p95 = terrain.get("terrain_slope_p95")
        terrain_slope_p99 = terrain.get("terrain_slope_p99")
        terrain_slope_over_10deg_fraction = terrain.get("terrain_slope_over_10deg_fraction")
        terrain_slope_over_18deg_fraction = terrain.get("terrain_slope_over_18deg_fraction")
        route_total_length_3d_m = terrain.get("route_total_length_3d_m")
        route_slope_p95 = terrain.get("route_slope_p95")
        site_shelter_min_median_rise_m = terrain.get("site_shelter_min_median_rise_m")
        if exterior_root is not None and exterior_root.get("site_shelter_metrics_json"):
            try:
                site_shelter = json.loads(exterior_root.get("site_shelter_metrics_json"))
            except (TypeError, json.JSONDecodeError):
                site_shelter = {}
    ocean_objects = [
        obj for obj in mesh_objects
        if obj.name.startswith("OCEAN__") or obj.name.startswith("CAUSTIC__")
    ]
    biome_semantics = {
        "coral", "coral_tip", "modular_biome", "geology_landmark",
        "coral_patch", "kelp_ribbon", "seagrass_patch", "reef_groundcover", "spawn_vista_biome",
        "seafloor_rock", "shelter_outcrop",
    }
    biome_objects = [obj for obj in mesh_objects if obj.get("semantic") in biome_semantics]
    rock_objects = [
        obj for obj in mesh_objects if obj.get("semantic") in {"seafloor_rock", "shelter_outcrop"}
    ]
    rock_diameters = [float(obj.get("rock_diameter_m", 0.0)) for obj in rock_objects]
    coral_patch_count = sum(obj.get("semantic") == "coral_patch" for obj in mesh_objects)
    kelp_ribbon_count = sum(obj.get("semantic") == "kelp_ribbon" for obj in mesh_objects)
    seagrass_patch_count = sum(obj.get("semantic") == "seagrass_patch" for obj in mesh_objects)
    reef_groundcover_count = sum(obj.get("semantic") == "reef_groundcover" for obj in mesh_objects)
    modular_biome_count = sum(obj.get("semantic") == "modular_biome" for obj in mesh_objects)
    geology_landmark_count = sum(obj.get("semantic") == "geology_landmark" for obj in mesh_objects)
    shelter_outcrop_count = sum(obj.get("semantic") == "shelter_outcrop" for obj in mesh_objects)
    fish_school_count = sum(obj.name.startswith("OCEAN__FISH_SCHOOL") for obj in mesh_objects)
    effective_fish_count = sum(
        int(obj.get("fish_count", 0)) for obj in mesh_objects
        if obj.name.startswith("OCEAN__FISH_SCHOOL")
    )
    site_distances = [
        math.dist(a["position"], b["position"])
        for index, a in enumerate(SITES.values())
        for b in list(SITES.values())[index + 1:]
    ]
    route_total_length = sum(
        math.dist(a, b)
        for points in ROUTES.values()
        for a, b in zip(points, points[1:])
    )
    return {
        "objects": len(bpy.context.scene.objects),
        "mesh_objects": len(mesh_objects),
        "unique_meshes": len(unique_meshes),
        "structural_detail_objects": len(detail_objects),
        "structural_detail_kinds": dict(sorted(detail_kinds.items())),
        "total_instance_triangles": total_triangles,
        "unique_mesh_triangles": unique_triangles,
        "materials": len(bpy.data.materials),
        "images": len(bpy.data.images),
        "bounds_min": [round(value, 3) for value in minimum],
        "bounds_max": [round(value, 3) for value in maximum],
        "terrain_min_z": terrain_min_z,
        "terrain_max_z": terrain_max_z,
        "terrain_range_z": terrain_range_z,
        "terrain_profile": terrain.get("terrain_profile") if terrain is not None else None,
        "terrain_height_std_m": terrain_height_std_m,
        "terrain_p05_z": terrain_p05_z,
        "terrain_p50_z": terrain_p50_z,
        "terrain_p95_z": terrain_p95_z,
        "terrain_p95_p05_m": terrain_p95_p05_m,
        "terrain_slope_p50": terrain_slope_p50,
        "terrain_slope_p90": terrain_slope_p90,
        "terrain_slope_p95": terrain_slope_p95,
        "terrain_slope_p99": terrain_slope_p99,
        "terrain_slope_over_10deg_fraction": terrain_slope_over_10deg_fraction,
        "terrain_slope_over_18deg_fraction": terrain_slope_over_18deg_fraction,
        "terrain_grid_x": terrain_grid_x,
        "terrain_grid_y": terrain_grid_y,
        "map_size_x_m": map_size_x_m,
        "map_size_y_m": map_size_y_m,
        "map_area_m2": map_area_m2,
        "map_diagonal_m": (
            round(math.hypot(map_size_x_m, map_size_y_m), 3)
            if map_size_x_m is not None and map_size_y_m is not None else None
        ),
        "mesh_objects_per_1000_m2": (
            round(len(mesh_objects) * 1000.0 / map_area_m2, 3) if map_area_m2 else None
        ),
        "ocean_detail_objects": len(ocean_objects),
        "biome_object_count": len(biome_objects),
        "rock_count": len(rock_objects),
        "large_rock_count": sum(diameter >= 6.0 for diameter in rock_diameters),
        "rock_diameter_p50_m": round(percentile(rock_diameters, 0.50), 3) if rock_diameters else None,
        "rock_diameter_p90_m": round(percentile(rock_diameters, 0.90), 3) if rock_diameters else None,
        "coral_patch_count": coral_patch_count,
        "kelp_ribbon_count": kelp_ribbon_count,
        "seagrass_patch_count": seagrass_patch_count,
        "reef_groundcover_count": reef_groundcover_count,
        "modular_biome_count": modular_biome_count,
        "geology_landmark_count": geology_landmark_count,
        "shelter_outcrop_count": shelter_outcrop_count,
        "fish_school_count": fish_school_count,
        "effective_fish_count": effective_fish_count,
        "location_count": len(SITES) if terrain is not None else None,
        "location_min_separation_m": round(min(site_distances), 3) if terrain is not None else None,
        "location_max_separation_m": round(max(site_distances), 3) if terrain is not None else None,
        "route_total_length_m": round(route_total_length, 3) if terrain is not None else None,
        "route_total_length_3d_m": route_total_length_3d_m,
        "route_slope_p95": route_slope_p95,
        "site_shelter_min_median_rise_m": site_shelter_min_median_rise_m,
        "site_shelter": site_shelter,
        "terrain_material_layer_count": (
            exterior_root.get("terrain_material_layer_count") if exterior_root is not None else None
        ),
        "terrain_material_projection": (
            exterior_root.get("terrain_material_projection") if exterior_root is not None else None
        ),
        "biome_cluster_count": (
            exterior_root.get("terrain_biome_cluster_count") if exterior_root is not None else None
        ),
        "clustered_instance_count": (
            exterior_root.get("terrain_clustered_instance_count") if exterior_root is not None else None
        ),
        "low_profile_count": (
            exterior_root.get("terrain_low_profile_count") if exterior_root is not None else None
        ),
        "mid_profile_count": (
            exterior_root.get("terrain_mid_profile_count") if exterior_root is not None else None
        ),
        "high_profile_count": (
            exterior_root.get("terrain_high_profile_count") if exterior_root is not None else None
        ),
        "cluster_density_cv": (
            exterior_root.get("terrain_cluster_density_cv") if exterior_root is not None else None
        ),
        "cluster_density_contrast": (
            exterior_root.get("terrain_cluster_density_contrast") if exterior_root is not None else None
        ),
        "cluster_void_fraction": (
            exterior_root.get("terrain_cluster_void_fraction") if exterior_root is not None else None
        ),
        "effective_reef_polyp_count": (
            exterior_root.get("terrain_effective_reef_polyp_count") if exterior_root is not None else None
        ),
        "kelp_cluster_count": (
            exterior_root.get("ocean_kelp_cluster_count") if exterior_root is not None else None
        ),
        "site_integration_count": (
            exterior_root.get("site_integration_count") if exterior_root is not None else None
        ),
        "site_integration_rock_count": (
            exterior_root.get("site_integration_rock_count") if exterior_root is not None else None
        ),
    }


def export_glb(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(path),
        export_format="GLB",
        export_materials="EXPORT",
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_attributes=False,
        export_cameras=False,
        export_lights=False,
        export_animations=False,
        export_skins=False,
        export_morph=False,
        export_extras=True,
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


def build_and_export(builder, props_dir, output_path):
    root, assets = builder(props_dir)
    stats = scene_stats()
    export_glb(output_path)
    stats.update(
        {
            "file": output_path.name,
            "bytes": output_path.stat().st_size,
            "sha256": sha256(output_path),
            "used_assets": assets.used_assets(),
        }
    )
    print(
        f"Exported {output_path.name}: {stats['mesh_objects']} mesh objects, "
        f"{stats['total_instance_triangles']} instance triangles, {stats['bytes']} bytes"
    )
    return stats


def build_manifest(output_dir, reports):
    locations = []
    for key, data in SITES.items():
        locations.append(
            {
                "id": key,
                "title_ru": data["title_ru"],
                "theme": data["theme"],
                "exterior_position": [data["position"][0], data["position"][1], round(SITE_HEIGHTS[key], 3)],
                "exterior_portal": f"PORTAL__{key}__TO_INTERIOR",
                "exterior_return_spawn": f"SPAWN__EXTERIOR_RETURN__{key}",
                "interior_file": INTERIOR_FILES[key],
                "interior_entry_spawn": f"SPAWN__{key}__ENTRY",
                "interior_exit_portal": f"PORTAL__{key}__TO_EXTERIOR",
                "transition": "loading_screen",
            }
        )
    manifest = {
        "version": 1,
        "style": STYLE,
        "units": "meters",
        "exterior": {
            "id": "seafloor_world",
            "file": EXTERIOR_FILE,
            "contains_interiors": False,
            "player_start": "SPAWN__PLAYER_START",
            "terrain_profile": "mountainous_ridged_bowls",
            "route_corridor_inner_m": ROUTE_CORRIDOR_INNER,
            "route_corridor_outer_m": ROUTE_CORRIDOR_OUTER,
            "exploration_focus": "bases hidden in valleys between seafloor ridges",
            "terrain_material_layers": 4,
            "terrain_material_projection": "dominant_axis_glb_safe",
            "biome_placement": "weighted_lobed_low_mid_high_clusters_with_voids",
            "silhouette_profiles": ["low", "mid", "high"],
            "site_integration": "sediment_apron_plus_basin_outcrops",
        },
        "locations": locations,
        "files": reports,
        "notes": [
            "The exterior GLB contains terrain and exterior shells only.",
            "Each interior is a separate sealed GLB and is loaded through a named portal node.",
            "Portal and spawn nodes include glTF extras exported from Blender custom properties.",
            "Repeated modular props use linked mesh data inside Blender and shared mesh references in glTF.",
            "Exterior nature is placed in authored ecological islands, preserving broad empty search corridors.",
            "Cluster weights, anisotropic lobes, satellites and internal void wedges prevent uniform distribution.",
            "Low, mid and high silhouettes reuse shared mesh prototypes for scalable rendering.",
            "Ground materials use dominant-axis UV projection so steep walls keep the same texel scale as floors.",
        ],
    }
    path = output_dir / "level_manifest.json"
    path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    return path


def main():
    args = parse_args()
    props_dir = Path(args.props_dir).resolve()
    output_dir = Path(args.output_dir).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    if not props_dir.exists():
        raise FileNotFoundError(props_dir)

    builders = [
        ("seafloor_world", build_exterior, output_dir / EXTERIOR_FILE),
        ("main_base", build_main_base_interior, output_dir / INTERIOR_FILES["main_base"]),
        ("research_outpost", build_research_interior, output_dir / INTERIOR_FILES["research_outpost"]),
        ("service_depot", build_service_interior, output_dir / INTERIOR_FILES["service_depot"]),
        ("derelict_station", build_derelict_interior, output_dir / INTERIOR_FILES["derelict_station"]),
        ("sonar_beacon", build_beacon_interior, output_dir / INTERIOR_FILES["sonar_beacon"]),
    ]
    reports = []
    for level_id, builder, path in builders:
        stats = build_and_export(builder, props_dir, path)
        stats["level_id"] = level_id
        reports.append(stats)

    manifest_path = build_manifest(output_dir, reports)
    report_path = output_dir.parent / "audit" / "level_build_report.json"
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(
        json.dumps(
            {
                "style": STYLE,
                "blender_version": bpy.app.version_string,
                "level_count": len(reports),
                "structural_detail_objects": sum(
                    report["structural_detail_objects"] for report in reports
                ),
                "terrain_min_z": reports[0]["terrain_min_z"],
                "terrain_max_z": reports[0]["terrain_max_z"],
                "terrain_range_z": reports[0]["terrain_range_z"],
                "terrain_profile": reports[0]["terrain_profile"],
                "terrain_height_std_m": reports[0]["terrain_height_std_m"],
                "terrain_p05_z": reports[0]["terrain_p05_z"],
                "terrain_p50_z": reports[0]["terrain_p50_z"],
                "terrain_p95_z": reports[0]["terrain_p95_z"],
                "terrain_p95_p05_m": reports[0]["terrain_p95_p05_m"],
                "terrain_slope_p50": reports[0]["terrain_slope_p50"],
                "terrain_slope_p90": reports[0]["terrain_slope_p90"],
                "terrain_slope_p95": reports[0]["terrain_slope_p95"],
                "terrain_slope_p99": reports[0]["terrain_slope_p99"],
                "terrain_slope_over_10deg_fraction": reports[0]["terrain_slope_over_10deg_fraction"],
                "terrain_slope_over_18deg_fraction": reports[0]["terrain_slope_over_18deg_fraction"],
                "map_size_x_m": reports[0]["map_size_x_m"],
                "map_size_y_m": reports[0]["map_size_y_m"],
                "map_area_m2": reports[0]["map_area_m2"],
                "map_diagonal_m": reports[0]["map_diagonal_m"],
                "mesh_objects_per_1000_m2": reports[0]["mesh_objects_per_1000_m2"],
                "ocean_detail_objects": reports[0]["ocean_detail_objects"],
                "biome_object_count": reports[0]["biome_object_count"],
                "rock_count": reports[0]["rock_count"],
                "large_rock_count": reports[0]["large_rock_count"],
                "rock_diameter_p90_m": reports[0]["rock_diameter_p90_m"],
                "coral_patch_count": reports[0]["coral_patch_count"],
                "kelp_ribbon_count": reports[0]["kelp_ribbon_count"],
                "seagrass_patch_count": reports[0]["seagrass_patch_count"],
                "reef_groundcover_count": reports[0]["reef_groundcover_count"],
                "modular_biome_count": reports[0]["modular_biome_count"],
                "geology_landmark_count": reports[0]["geology_landmark_count"],
                "shelter_outcrop_count": reports[0]["shelter_outcrop_count"],
                "location_min_separation_m": reports[0]["location_min_separation_m"],
                "location_max_separation_m": reports[0]["location_max_separation_m"],
                "route_total_length_m": reports[0]["route_total_length_m"],
                "route_total_length_3d_m": reports[0]["route_total_length_3d_m"],
                "route_slope_p95": reports[0]["route_slope_p95"],
                "site_shelter_min_median_rise_m": reports[0]["site_shelter_min_median_rise_m"],
                "site_shelter": reports[0]["site_shelter"],
                "terrain_material_layer_count": reports[0]["terrain_material_layer_count"],
                "terrain_material_projection": reports[0]["terrain_material_projection"],
                "biome_cluster_count": reports[0]["biome_cluster_count"],
                "clustered_instance_count": reports[0]["clustered_instance_count"],
                "low_profile_count": reports[0]["low_profile_count"],
                "mid_profile_count": reports[0]["mid_profile_count"],
                "high_profile_count": reports[0]["high_profile_count"],
                "cluster_density_cv": reports[0]["cluster_density_cv"],
                "cluster_density_contrast": reports[0]["cluster_density_contrast"],
                "cluster_void_fraction": reports[0]["cluster_void_fraction"],
                "effective_reef_polyp_count": reports[0]["effective_reef_polyp_count"],
                "kelp_cluster_count": reports[0]["kelp_cluster_count"],
                "site_integration_count": reports[0]["site_integration_count"],
                "site_integration_rock_count": reports[0]["site_integration_rock_count"],
                "levels": reports,
                "manifest": str(manifest_path),
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )
    print(f"Wrote {manifest_path}")
    print(f"Wrote {report_path}")


if __name__ == "__main__":
    main()
