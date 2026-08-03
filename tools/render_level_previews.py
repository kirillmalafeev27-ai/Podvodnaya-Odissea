import argparse
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector


SITES = {
    "main_base": (0.0, 0.0),
    "research_outpost": (-198.0, 142.0),
    "service_depot": (172.0, 128.0),
    "derelict_station": (-215.0, -172.0),
    "sonar_beacon": (148.0, -198.0),
}


def parse_args():
    if "--" not in sys.argv:
        raise SystemExit("Pass arguments after --")
    parser = argparse.ArgumentParser()
    parser.add_argument("levels_dir")
    parser.add_argument("output_dir")
    parser.add_argument("--exterior-only", action="store_true")
    return parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def look_at(obj, point):
    direction = Vector(point) - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def add_area(name, location, energy, size, color, target):
    data = bpy.data.lights.new(name, "AREA")
    data.energy = energy
    data.shape = "DISK"
    data.size = size
    data.color = color
    obj = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = location
    look_at(obj, target)


def add_sun():
    data = bpy.data.lights.new("Underwater_Sun", "SUN")
    data.energy = 2.0
    data.color = (0.52, 0.74, 0.88)
    data.angle = math.radians(18)
    obj = bpy.data.objects.new("Underwater_Sun", data)
    bpy.context.scene.collection.objects.link(obj)
    obj.rotation_euler = (math.radians(28), math.radians(-18), math.radians(-35))


def setup_render(resolution=(1400, 900)):
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = resolution[0]
    scene.render.resolution_y = resolution[1]
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.image_settings.compression = 22
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.render.film_transparent = False
    world = bpy.data.worlds.new("Preview_Underwater_World")
    world.use_nodes = True
    background = world.node_tree.nodes.get("Background")
    background.inputs["Color"].default_value = (0.006, 0.025, 0.036, 1.0)
    background.inputs["Strength"].default_value = 0.42
    scene.world = world
    add_sun()


def add_camera(location, target, lens=52.0, ortho_scale=None):
    data = bpy.data.cameras.new("Preview_Camera")
    camera = bpy.data.objects.new("Preview_Camera", data)
    bpy.context.scene.collection.objects.link(camera)
    camera.location = location
    if ortho_scale is not None:
        data.type = "ORTHO"
        data.ortho_scale = ortho_scale
    else:
        data.lens = lens
    look_at(camera, target)
    bpy.context.scene.camera = camera
    return camera


def import_level(path, hide_ceiling=False):
    bpy.ops.import_scene.gltf(filepath=str(path), import_pack_images=False)
    if hide_ceiling:
        for obj in bpy.context.scene.objects:
            if (
                obj.name.startswith("CEILING__")
                or obj.name.startswith("LIGHT_STRIP__CEILING")
                or obj.get("preview_hide") is True
            ):
                obj.hide_render = True
                obj.hide_viewport = True


def object_bounds(obj):
    corners = [obj.matrix_world @ Vector(corner) for corner in obj.bound_box]
    minimum = Vector(tuple(min(corner[axis] for corner in corners) for axis in range(3)))
    maximum = Vector(tuple(max(corner[axis] for corner in corners) for axis in range(3)))
    return minimum, maximum


def find_seafloor_terrain():
    candidates = [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]
    terrain = next(
        (obj for obj in candidates if obj.get("semantic") == "walkable_terrain"),
        None,
    )
    if terrain is None:
        terrain = next(
            (obj for obj in candidates if obj.name.startswith("TERRAIN__SEAFLOOR")),
            None,
        )
    if terrain is None:
        raise RuntimeError("Exterior GLB does not contain the seafloor terrain mesh")
    return terrain


def terrain_surface_z(terrain, x, y):
    """Raycast only the terrain mesh, so roofs and props cannot alter site height."""
    minimum, maximum = object_bounds(terrain)
    ray_origin_world = Vector((x, y, maximum.z + 20.0))
    ray_direction_world = Vector((0.0, 0.0, -1.0))
    inverse = terrain.matrix_world.inverted_safe()
    ray_origin_local = inverse @ ray_origin_world
    ray_direction_local = (inverse.to_3x3() @ ray_direction_world).normalized()
    hit, location, _normal, _face_index = terrain.ray_cast(
        ray_origin_local,
        ray_direction_local,
    )
    if hit:
        return (terrain.matrix_world @ location).z

    # This should only be needed for a point just beyond the terrain boundary.
    # A nearest-vertex fallback keeps preview generation actionable and still
    # derives the height from the imported GLB rather than stale source values.
    nearest = min(
        (terrain.matrix_world @ vertex.co for vertex in terrain.data.vertices),
        key=lambda point: (point.x - x) ** 2 + (point.y - y) ** 2,
    )
    print(
        f"Warning: terrain ray missed at ({x:.2f}, {y:.2f}); "
        f"using nearest terrain vertex at z={nearest.z:.2f}"
    )
    return nearest.z


def choose_closeup_camera(terrain, x, y, floor_z, target):
    """Choose a raised approach view that clears the surrounding seabed ridges."""
    distance = 78.0
    preferred_angle = math.atan2(-62.0, 48.0)
    angle_offsets = (0, 30, -30, 60, -60, 90, -90, 120, -120, 150, -150, 180)
    minimum, maximum = object_bounds(terrain)
    candidates = []

    for offset in angle_offsets:
        angle = preferred_angle + math.radians(offset)
        camera_x = x + math.cos(angle) * distance
        camera_y = y + math.sin(angle) * distance
        if not (
            minimum.x + 4.0 <= camera_x <= maximum.x - 4.0
            and minimum.y + 4.0 <= camera_y <= maximum.y - 4.0
        ):
            continue
        camera_floor_z = terrain_surface_z(terrain, camera_x, camera_y)
        camera_z = max(floor_z + 34.0, camera_floor_z + 11.0)

        # Lift the camera enough for the entire sightline to pass over the
        # actual terrain. This exposes a base inside its bowl without erasing
        # the visual impression that ridges conceal it during gameplay.
        for step in range(2, 15):
            t = step / 15.0
            sample_x = x + (camera_x - x) * t
            sample_y = y + (camera_y - y) * t
            sample_z = terrain_surface_z(terrain, sample_x, sample_y)
            required_camera_z = target[2] + (sample_z + 2.5 - target[2]) / t
            camera_z = max(camera_z, required_camera_z)

        # Prefer the original art-directed angle when two openings require
        # nearly the same lift, while still selecting the clearest valley.
        score = camera_z + abs(offset) * 0.003
        candidates.append((score, (camera_x, camera_y, camera_z)))

    if not candidates:
        raise RuntimeError(f"No valid terrain-backed preview camera found for site at ({x}, {y})")
    return min(candidates, key=lambda item: item[0])[1]


def terrain_clear_light_position(terrain, x, y, requested_z, clearance=8.0):
    return (x, y, max(requested_z, terrain_surface_z(terrain, x, y) + clearance))


def render(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    bpy.context.scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
    print(f"Rendered {path}")


def render_exterior_overview(levels_dir, output_dir):
    reset_scene()
    import_level(levels_dir / "exterior_seafloor_all_locations.glb")
    setup_render((1600, 1050))
    terrain = find_seafloor_terrain()
    minimum, maximum = object_bounds(terrain)
    center = (minimum + maximum) * 0.5
    span = max(maximum.x - minimum.x, maximum.y - minimum.y)
    target_z = terrain_surface_z(terrain, center.x, center.y)
    add_camera(
        (center.x, center.y - span * 0.98, maximum.z + span * 0.86),
        (center.x, center.y, target_z),
        ortho_scale=span * 1.20,
    )
    add_area("Overview_Key", (-150.0, -170.0, 260.0), 7800, 145.0, (0.72, 0.88, 1.0), (0, 0, 0))
    add_area("Overview_Fill", (170.0, 50.0, 210.0), 6500, 135.0, (0.55, 0.78, 0.92), (0, 0, 0))
    render(output_dir / "exterior_overview.png")


def render_exterior_closeup(levels_dir, output_dir, location_id, position):
    reset_scene()
    import_level(levels_dir / "exterior_seafloor_all_locations.glb")
    setup_render((1200, 900))
    terrain = find_seafloor_terrain()
    x, y = position
    floor_z = terrain_surface_z(terrain, x, y)
    target_height = 9.0 if location_id == "sonar_beacon" else 4.8
    target = (x, y, floor_z + target_height)
    camera = choose_closeup_camera(terrain, x, y, floor_z, target)
    add_camera(camera, target, lens=62.0)
    add_area(
        "Close_Key",
        terrain_clear_light_position(terrain, x - 16.0, y - 20.0, floor_z + 30.0),
        1650,
        16.0,
        (0.82, 0.92, 1.0),
        target,
    )
    add_area(
        "Close_Fill",
        terrain_clear_light_position(terrain, x + 22.0, y + 10.0, floor_z + 18.0),
        1200,
        14.0,
        (0.54, 0.82, 0.88),
        target,
    )
    add_area(
        "Close_Rim",
        terrain_clear_light_position(terrain, x - 5.0, y + 22.0, floor_z + 22.0),
        950,
        12.0,
        (0.38, 0.66, 0.86),
        target,
    )
    render(output_dir / f"exterior_{location_id}.png")


def bounds():
    corners = []
    for obj in bpy.context.scene.objects:
        if obj.type == "MESH" and not obj.hide_render:
            corners.extend(obj.matrix_world @ Vector(corner) for corner in obj.bound_box)
    minimum = Vector(tuple(min(corner[axis] for corner in corners) for axis in range(3)))
    maximum = Vector(tuple(max(corner[axis] for corner in corners) for axis in range(3)))
    return minimum, maximum


def render_interior(levels_dir, output_dir, location_id):
    reset_scene()
    import_level(levels_dir / f"interior_{location_id}.glb", hide_ceiling=True)
    setup_render((1300, 950))
    minimum, maximum = bounds()
    center = (minimum + maximum) * 0.5
    dims = maximum - minimum
    extent = max(dims.x, dims.y)
    add_camera(
        (center.x + extent * 0.58, center.y - extent * 0.72, max(27.0, extent * 0.82)),
        (center.x, center.y, 1.4),
        lens=56.0,
    )
    add_area(
        "Interior_Key",
        (center.x - extent * 0.35, center.y - extent * 0.35, 19.0),
        1850,
        16.0,
        (0.86, 0.94, 1.0),
        (center.x, center.y, 0.0),
    )
    add_area(
        "Interior_Fill",
        (center.x + extent * 0.40, center.y + extent * 0.15, 15.0),
        1350,
        14.0,
        (0.54, 0.78, 0.90),
        (center.x, center.y, 0.0),
    )
    add_area(
        "Interior_Rim",
        (center.x - extent * 0.15, center.y + extent * 0.45, 13.0),
        1050,
        12.0,
        (0.40, 0.67, 0.83),
        (center.x, center.y, 0.0),
    )
    render(output_dir / f"interior_{location_id}.png")


def main():
    args = parse_args()
    levels_dir = Path(args.levels_dir).resolve()
    output_dir = Path(args.output_dir).resolve()
    render_exterior_overview(levels_dir, output_dir)
    for location_id, position in SITES.items():
        render_exterior_closeup(levels_dir, output_dir, location_id, position)
    if args.exterior_only:
        return
    for location_id in SITES:
        render_interior(levels_dir, output_dir, location_id)


if __name__ == "__main__":
    main()
