import argparse
import json
import math
import re
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector


PAGE_SIZE = 12
COLS = 4
ROWS = 3


def parse_args():
    if "--" not in sys.argv:
        raise SystemExit("Pass script arguments after --")
    parser = argparse.ArgumentParser()
    parser.add_argument("report_json")
    parser.add_argument("preview_dir")
    return parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def look_at(obj, point):
    direction = Vector(point) - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def world_bounds(objects):
    corners = []
    for obj in objects:
        if obj.type != "MESH":
            continue
        corners.extend(obj.matrix_world @ Vector(corner) for corner in obj.bound_box)
    if not corners:
        return Vector((-0.5, -0.5, -0.5)), Vector((0.5, 0.5, 0.5))
    minimum = Vector(tuple(min(corner[i] for corner in corners) for i in range(3)))
    maximum = Vector(tuple(max(corner[i] for corner in corners) for i in range(3)))
    return minimum, maximum


def human_name(path):
    name = Path(path).stem
    name = re.sub(r"^Meshy_AI_", "", name)
    name = re.sub(r"_\d{10}_generate(?: \(1\))?_textured$", "", name)
    name = name.replace("_", " ")
    if len(name) > 27:
        name = name[:26].rstrip() + "…"
    return name


def add_text(body, location, size, color=(0.60, 0.82, 0.88, 1.0)):
    bpy.ops.object.text_add(location=location, rotation=(math.radians(90), 0.0, 0.0))
    obj = bpy.context.object
    obj.data.body = body
    obj.data.align_x = "CENTER"
    obj.data.align_y = "CENTER"
    obj.data.size = size
    obj.data.extrude = 0.0

    material = bpy.data.materials.get("Preview_Label")
    if material is None:
        material = bpy.data.materials.new("Preview_Label")
        material.use_nodes = True
        shader = material.node_tree.nodes.get("Principled BSDF")
        shader.inputs["Base Color"].default_value = color
        emission = shader.inputs.get("Emission Color") or shader.inputs.get("Emission")
        if emission is not None:
            emission.default_value = color
        strength = shader.inputs.get("Emission Strength")
        if strength is not None:
            strength.default_value = 0.8
        shader.inputs["Roughness"].default_value = 0.55
    obj.data.materials.append(material)
    return obj


def add_asset(path, target, category):
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=str(path), import_pack_images=False)
    imported = [obj for obj in bpy.context.scene.objects if obj not in before]
    meshes = [obj for obj in imported if obj.type == "MESH"]
    minimum, maximum = world_bounds(meshes)
    center = (minimum + maximum) * 0.5
    dims = maximum - minimum
    extent = max(dims.x, dims.z, dims.y * 0.72, 0.001)
    scale = 2.12 / extent
    transform = Matrix.Translation(Vector(target)) @ Matrix.Scale(scale, 4) @ Matrix.Translation(-center)
    for obj in imported:
        if obj.parent is None:
            obj.matrix_world = transform @ obj.matrix_world

    label_color = {
        "tech": (0.52, 0.82, 0.94, 1.0),
        "derelict": (0.92, 0.52, 0.24, 1.0),
        "geology": (0.35, 0.70, 1.00, 1.0),
        "organic": (0.35, 0.88, 0.68, 1.0),
    }[category]
    add_text(human_name(path), (target[0], -0.05, target[2] - 1.32), 0.18, label_color)


def add_area_light(name, location, energy, size, color):
    data = bpy.data.lights.new(name=name, type="AREA")
    data.energy = energy
    data.shape = "DISK"
    data.size = size
    data.color = color
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    obj.location = location
    look_at(obj, (0.0, 0.0, 0.0))
    return obj


def setup_scene(page, pages):
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 1000
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.compression = 25
    scene.render.film_transparent = False
    scene.render.use_file_extension = True
    if hasattr(scene.render, "use_high_quality_normals"):
        scene.render.use_high_quality_normals = True
    scene.render.image_settings.color_depth = "8"
    scene.view_settings.look = "AgX - Medium High Contrast"

    world = bpy.data.worlds.new("Abyssal_Background")
    world.use_nodes = True
    background = world.node_tree.nodes.get("Background")
    background.inputs["Color"].default_value = (0.006, 0.014, 0.022, 1.0)
    background.inputs["Strength"].default_value = 0.22
    scene.world = world

    camera_data = bpy.data.cameras.new("Preview_Camera")
    camera = bpy.data.objects.new("Preview_Camera", camera_data)
    bpy.context.collection.objects.link(camera)
    camera.location = (0.0, -28.0, 0.15)
    camera.rotation_euler = (math.radians(90.0), 0.0, 0.0)
    camera_data.type = "ORTHO"
    camera_data.ortho_scale = 15.8
    scene.camera = camera

    add_area_light("Key_Cyan", (-7.5, -8.0, 8.5), 1250, 7.0, (0.42, 0.72, 1.0))
    add_area_light("Fill_Teal", (8.0, -2.0, 2.5), 900, 6.0, (0.20, 0.72, 0.68))
    add_area_light("Rim_Amber", (1.5, 4.0, 8.0), 1100, 5.0, (1.0, 0.38, 0.10))

    add_text(
        f"ABYSSAL SIGNAL  •  TEXTURED PROP CATALOG  •  {page}/{pages}",
        (0.0, 0.0, 4.55),
        0.28,
        (0.68, 0.92, 1.0, 1.0),
    )

def render_page(items, page, pages, preview_dir):
    reset_scene()
    setup_scene(page, pages)
    x_positions = (-5.6, -1.9, 1.9, 5.6)
    z_positions = (3.15, 0.1, -2.95)
    for index, item in enumerate(items):
        row, col = divmod(index, COLS)
        add_asset(
            Path(item["output"]),
            (x_positions[col], 0.0, z_positions[row]),
            item["category"],
        )

    output = preview_dir / f"abyssal_signal_catalog_{page:02d}.png"
    bpy.context.scene.render.filepath = str(output)
    bpy.ops.render.render(write_still=True)
    print(f"Rendered {output}")


def main():
    args = parse_args()
    report = json.loads(Path(args.report_json).read_text(encoding="utf-8"))
    preview_dir = Path(args.preview_dir)
    preview_dir.mkdir(parents=True, exist_ok=True)
    models = sorted(report["models"], key=lambda item: (item["category"], Path(item["output"]).name))
    pages = math.ceil(len(models) / PAGE_SIZE)
    for page in range(1, pages + 1):
        start = (page - 1) * PAGE_SIZE
        render_page(models[start : start + PAGE_SIZE], page, pages, preview_dir)


if __name__ == "__main__":
    main()
