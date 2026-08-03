import argparse
import math
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector


def parse_args():
    if "--" not in sys.argv:
        raise SystemExit("Pass script arguments after --")
    parser = argparse.ArgumentParser()
    parser.add_argument("model")
    parser.add_argument("output")
    parser.add_argument("--turn", type=float, default=-24.0)
    return parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])


def look_at(obj, point):
    direction = Vector(point) - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def bounds(objects):
    corners = []
    for obj in objects:
        if obj.type == "MESH":
            corners.extend(obj.matrix_world @ Vector(corner) for corner in obj.bound_box)
    minimum = Vector(tuple(min(corner[axis] for corner in corners) for axis in range(3)))
    maximum = Vector(tuple(max(corner[axis] for corner in corners) for axis in range(3)))
    return minimum, maximum


def add_area(name, location, energy, size, color):
    data = bpy.data.lights.new(name, "AREA")
    data.energy = energy
    data.shape = "DISK"
    data.size = size
    data.color = color
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    obj.location = location
    look_at(obj, (0.0, 0.0, 0.0))


def main():
    args = parse_args()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(Path(args.model)), import_pack_images=False)
    imported = list(bpy.context.scene.objects)
    meshes = [obj for obj in imported if obj.type == "MESH"]
    minimum, maximum = bounds(meshes)
    center = (minimum + maximum) * 0.5
    extent = max((maximum - minimum).x, (maximum - minimum).y, (maximum - minimum).z, 1e-6)
    transform = (
        Matrix.Rotation(math.radians(args.turn), 4, "Z")
        @ Matrix.Scale(4.5 / extent, 4)
        @ Matrix.Translation(-center)
    )
    for obj in imported:
        if obj.parent is None:
            obj.matrix_world = transform @ obj.matrix_world

    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 1000
    scene.render.resolution_y = 1000
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.compression = 20
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.render.film_transparent = False

    world = bpy.data.worlds.new("Neutral_World")
    world.use_nodes = True
    background = world.node_tree.nodes.get("Background")
    background.inputs["Color"].default_value = (0.009, 0.014, 0.017, 1.0)
    background.inputs["Strength"].default_value = 0.30
    scene.world = world

    camera_data = bpy.data.cameras.new("Preview_Camera")
    camera = bpy.data.objects.new("Preview_Camera", camera_data)
    bpy.context.collection.objects.link(camera)
    camera.location = (0.0, -10.0, 1.0)
    camera_data.type = "ORTHO"
    camera_data.ortho_scale = 6.4
    look_at(camera, (0.0, 0.0, 0.0))
    scene.camera = camera

    add_area("Neutral_Key", (-4.5, -5.0, 6.0), 1150, 5.5, (1.0, 0.98, 0.94))
    add_area("Neutral_Fill", (4.5, -2.5, 2.0), 720, 5.0, (0.82, 0.90, 1.0))
    add_area("Neutral_Rim", (0.0, 4.5, 5.0), 850, 4.0, (0.95, 0.98, 1.0))

    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(output)
    bpy.ops.render.render(write_still=True)
    print(f"Rendered {output}")


if __name__ == "__main__":
    main()
