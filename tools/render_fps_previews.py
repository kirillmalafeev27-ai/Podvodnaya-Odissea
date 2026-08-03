import argparse
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector


INTERIORS = {
    "main_base": {
        "target": "ZONE__COMMAND_CENTER",
        "camera_xy": (-10.0, -11.8),
    },
    "research_outpost": {
        "target": "ZONE__ANALYSIS_LAB",
        "camera_xy": (-10.0, -10.4),
    },
    "service_depot": {
        "target": "ZONE__REPAIR_BAY",
        "camera_xy": (-14.0, -12.8),
    },
    "derelict_station": {
        "target": "ZONE__DAMAGED_CONTROL",
        "camera_xy": (-12.0, -11.0),
    },
    "sonar_beacon": {
        "target": "ZONE__MAINTENANCE",
        "camera_xy": (2.0, -10.0),
    },
}


def parse_args():
    if "--" not in sys.argv:
        raise SystemExit("Pass arguments after --")
    parser = argparse.ArgumentParser()
    parser.add_argument("levels_dir")
    parser.add_argument("output_dir")
    return parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def look_at(obj, target):
    direction = Vector(target) - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def import_level(path):
    bpy.ops.import_scene.gltf(filepath=str(path), import_pack_images=False)


def setup_render():
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 1400
    scene.render.resolution_y = 900
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.image_settings.compression = 20
    scene.render.film_transparent = False
    scene.view_settings.look = "AgX - Medium High Contrast"
    world = bpy.data.worlds.new("FPS_Preview_World")
    world.use_nodes = True
    background = world.node_tree.nodes.get("Background")
    background.inputs["Color"].default_value = (0.004, 0.018, 0.028, 1.0)
    background.inputs["Strength"].default_value = 0.34
    scene.world = world


def add_camera(location, target, lens=58.0):
    data = bpy.data.cameras.new("FPS_Camera")
    data.lens = lens
    data.sensor_width = 36.0
    data.clip_start = 0.05
    data.clip_end = 500.0
    camera = bpy.data.objects.new("FPS_Camera", data)
    bpy.context.scene.collection.objects.link(camera)
    camera.location = location
    look_at(camera, target)
    bpy.context.scene.camera = camera
    return camera


def add_area(name, location, target, energy, size, color):
    data = bpy.data.lights.new(name, "AREA")
    data.energy = energy
    data.shape = "DISK"
    data.size = size
    data.color = color
    obj = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = location
    look_at(obj, target)


def add_point(name, location, energy, color, radius=2.5):
    data = bpy.data.lights.new(name, "POINT")
    data.energy = energy
    data.color = color
    data.shadow_soft_size = radius
    obj = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = location


def add_sun():
    data = bpy.data.lights.new("FPS_Underwater_Sun", "SUN")
    data.energy = 1.7
    data.color = (0.48, 0.74, 0.88)
    data.angle = math.radians(22.0)
    obj = bpy.data.objects.new("FPS_Underwater_Sun", data)
    bpy.context.scene.collection.objects.link(obj)
    obj.rotation_euler = (math.radians(32), math.radians(-22), math.radians(-40))


def world_location(obj):
    return obj.matrix_world.translation.copy()


def terrain_z(x, y):
    terrain = bpy.data.objects.get("TERRAIN__SEAFLOOR")
    if terrain is None:
        raise RuntimeError("TERRAIN__SEAFLOOR was not imported")
    inverse = terrain.matrix_world.inverted()
    origin_local = inverse @ Vector((x, y, 100.0))
    direction_local = (inverse.to_3x3() @ Vector((0.0, 0.0, -1.0))).normalized()
    hit, point, _normal, _face = terrain.ray_cast(origin_local, direction_local, distance=250.0)
    if not hit:
        raise RuntimeError(f"No terrain below ({x}, {y})")
    return (terrain.matrix_world @ point).z


def render(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    bpy.context.scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
    print(f"Rendered {path}")


def render_exterior(levels_dir, output_dir):
    reset_scene()
    import_level(levels_dir / "exterior_seafloor_all_locations.glb")
    setup_render()
    add_sun()
    # Match the authored first-person spawn and look back toward the main base.
    camera_xy = Vector((0.0, -52.0))
    target_xy = Vector((0.0, -5.0))
    camera_floor = terrain_z(camera_xy.x, camera_xy.y)
    target_floor = terrain_z(target_xy.x, target_xy.y)
    camera = (camera_xy.x, camera_xy.y, camera_floor + 1.65)
    target = (target_xy.x, target_xy.y, target_floor + 1.35)
    add_camera(camera, target, lens=54.0)
    add_area(
        "FPS_Exterior_Key",
        (camera_xy.x - 8.0, camera_xy.y - 5.0, camera_floor + 15.0),
        target,
        1550,
        13.0,
        (0.60, 0.83, 0.96),
    )
    add_point(
        "FPS_Exterior_Fill",
        (camera_xy.x + 4.0, camera_xy.y + 2.0, camera_floor + 4.5),
        480,
        (0.25, 0.60, 0.78),
        3.0,
    )
    output = output_dir / "fps_exterior_route.png"
    render(output)
    return {
        "file": output.name,
        "camera": [round(value, 3) for value in camera],
        "eye_height_m": 1.65,
        "target": [round(value, 3) for value in target],
    }


def render_interior(levels_dir, output_dir, level_id, spec):
    reset_scene()
    import_level(levels_dir / f"interior_{level_id}.glb")
    setup_render()
    spawn_name = f"SPAWN__{level_id}__ENTRY"
    target_name = spec["target"]
    spawn = bpy.data.objects.get(spawn_name)
    target_obj = bpy.data.objects.get(target_name)
    if spawn is None:
        raise RuntimeError(f"Missing {spawn_name}")
    if target_obj is None:
        raise RuntimeError(f"Missing {target_name}")
    target_location = world_location(target_obj)
    camera = (spec["camera_xy"][0], spec["camera_xy"][1], 1.65)
    target = (target_location.x, target_location.y, 1.72)
    add_camera(camera, target, lens=50.0)
    midpoint = (Vector(camera) + Vector(target)) * 0.5
    add_area(
        "FPS_Interior_Key",
        (midpoint.x - 4.0, midpoint.y - 2.0, 5.2),
        (midpoint.x, midpoint.y, 1.0),
        1250,
        7.0,
        (0.72, 0.89, 1.0),
    )
    add_point(
        "FPS_Interior_Entry",
        (camera[0], camera[1] + 1.5, 3.8),
        560,
        (0.30, 0.70, 0.88),
        2.2,
    )
    add_point(
        "FPS_Interior_Target",
        (target[0], target[1], 4.2),
        720,
        (0.76, 0.90, 1.0),
        2.8,
    )
    output = output_dir / f"fps_interior_{level_id}.png"
    render(output)
    return {
        "file": output.name,
        "level_id": level_id,
        "spawn": spawn_name,
        "camera_anchor": "manual_clear_sightline_near_entry",
        "target_zone": target_name,
        "camera": [round(value, 3) for value in camera],
        "eye_height_m": 1.65,
        "target": [round(value, 3) for value in target],
        "ceilings_visible": True,
    }


def main():
    args = parse_args()
    levels_dir = Path(args.levels_dir).resolve()
    output_dir = Path(args.output_dir).resolve()
    results = [render_exterior(levels_dir, output_dir)]
    for level_id, spec in INTERIORS.items():
        results.append(render_interior(levels_dir, output_dir, level_id, spec))
    report_path = output_dir / "fps_preview_report.json"
    report_path.write_text(
        json.dumps({"preview_count": len(results), "previews": results}, indent=2),
        encoding="utf-8",
    )
    print(f"Wrote {report_path}")


if __name__ == "__main__":
    main()
