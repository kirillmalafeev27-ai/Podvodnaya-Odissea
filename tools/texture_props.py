import argparse
import csv
import hashlib
import json
import math
import os
import re
import statistics
import sys
from pathlib import Path

import bpy


STYLE_NAME = "Abyssal Signal"
ATLAS_SIZE = 64

PALETTES = {
    "tech": [
        (0.025, 0.055, 0.075),
        (0.050, 0.100, 0.125),
        (0.085, 0.155, 0.175),
        (0.130, 0.230, 0.240),
        (0.055, 0.255, 0.285),
        (0.075, 0.390, 0.430),
        (0.300, 0.465, 0.475),
        (0.800, 0.360, 0.075),
    ],
    "derelict": [
        (0.028, 0.045, 0.050),
        (0.070, 0.095, 0.095),
        (0.100, 0.145, 0.140),
        (0.080, 0.225, 0.210),
        (0.160, 0.255, 0.235),
        (0.250, 0.125, 0.060),
        (0.430, 0.190, 0.075),
        (0.735, 0.335, 0.070),
    ],
    "geology": [
        (0.022, 0.035, 0.045),
        (0.045, 0.075, 0.085),
        (0.070, 0.115, 0.125),
        (0.075, 0.185, 0.195),
        (0.060, 0.280, 0.315),
        (0.055, 0.435, 0.510),
        (0.090, 0.650, 0.760),
        (0.280, 0.820, 0.900),
    ],
    "organic": [
        (0.018, 0.045, 0.052),
        (0.030, 0.090, 0.085),
        (0.045, 0.160, 0.130),
        (0.075, 0.260, 0.190),
        (0.160, 0.400, 0.285),
        (0.460, 0.220, 0.185),
        (0.650, 0.305, 0.255),
        (0.140, 0.650, 0.690),
    ],
}

GLOW_COLORS = {
    "tech": (0.015, 0.590, 0.920, 1.0),
    "derelict": (0.900, 0.300, 0.040, 1.0),
    "geology": (0.050, 0.630, 1.000, 1.0),
    "organic": (0.040, 0.760, 0.620, 1.0),
}

ORGANIC_TOKENS = ("coral", "kelp", "plant", "growth", "biome")
GEOLOGY_TOKENS = ("stone", "basalt", "crystal", "lava", "shard")
DERELICT_TOKENS = ("rust", "cracked", "derelict", "industrial", "rugged")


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
        return "organic"
    if any(token in lower for token in GEOLOGY_TOKENS):
        return "geology"
    if any(token in lower for token in DERELICT_TOKENS):
        return "derelict"
    return "tech"


def linear_to_srgb(value):
    if value <= 0.0031308:
        return 12.92 * value
    return 1.055 * (value ** (1.0 / 2.4)) - 0.055


def adjusted(color, factor):
    return tuple(max(0.0, min(1.0, channel * factor)) for channel in color)


def create_palette_image(category):
    image = bpy.data.images.new(
        name=f"AS_{category}_Palette_64",
        width=ATLAS_SIZE,
        height=ATLAS_SIZE,
        alpha=True,
        float_buffer=False,
    )
    image.colorspace_settings.name = "sRGB"
    palette = PALETTES[category]
    pixels = [0.0] * (ATLAS_SIZE * ATLAS_SIZE * 4)

    for y in range(ATLAS_SIZE):
        row = y // 8
        for x in range(ATLAS_SIZE):
            band = x // 8
            color = palette[band]
            factor = (0.78, 0.90, 1.00, 1.10, 1.04, 0.94, 0.84, 0.74)[row]

            # Crisp panel seams and a narrow, repeatable identification stripe.
            if x % 8 in (0, 7) or y % 8 == 0:
                factor *= 0.78
            if band in (5, 6) and (y % 16) in (7, 8):
                factor *= 1.15
            color = adjusted(color, factor)

            index = (y * ATLAS_SIZE + x) * 4
            pixels[index : index + 4] = [
                linear_to_srgb(color[0]),
                linear_to_srgb(color[1]),
                linear_to_srgb(color[2]),
                1.0,
            ]

    image.pixels.foreach_set(pixels)
    image.pack()
    return image


def principled_input(node, *names):
    for name in names:
        socket = node.inputs.get(name)
        if socket is not None:
            return socket
    return None


def create_materials(category, image):
    base = bpy.data.materials.new(f"AS_{category}_Base")
    base.use_nodes = True
    base.diffuse_color = (*PALETTES[category][2], 1.0)
    base_nodes = base.node_tree.nodes
    base_links = base.node_tree.links
    base_nodes.clear()
    output = base_nodes.new("ShaderNodeOutputMaterial")
    shader = base_nodes.new("ShaderNodeBsdfPrincipled")
    texture = base_nodes.new("ShaderNodeTexImage")
    texture.image = image
    texture.interpolation = "Closest"
    texture.extension = "REPEAT"
    base_links.new(texture.outputs["Color"], principled_input(shader, "Base Color"))
    base_links.new(shader.outputs["BSDF"], output.inputs["Surface"])
    principled_input(shader, "Metallic").default_value = 0.58 if category in ("tech", "derelict") else 0.10
    principled_input(shader, "Roughness").default_value = 0.54 if category == "tech" else 0.74

    glow = bpy.data.materials.new(f"AS_{category}_Signal")
    glow.use_nodes = True
    glow.diffuse_color = GLOW_COLORS[category]
    glow_nodes = glow.node_tree.nodes
    glow_links = glow.node_tree.links
    glow_nodes.clear()
    glow_output = glow_nodes.new("ShaderNodeOutputMaterial")
    glow_shader = glow_nodes.new("ShaderNodeBsdfPrincipled")
    principled_input(glow_shader, "Base Color").default_value = GLOW_COLORS[category]
    principled_input(glow_shader, "Metallic").default_value = 0.10
    principled_input(glow_shader, "Roughness").default_value = 0.28
    emission = principled_input(glow_shader, "Emission Color", "Emission")
    if emission is not None:
        emission.default_value = GLOW_COLORS[category]
    strength = principled_input(glow_shader, "Emission Strength")
    if strength is not None:
        strength.default_value = 2.2
    glow_links.new(glow_shader.outputs["BSDF"], glow_output.inputs["Surface"])

    return base, glow


def object_bounds(mesh):
    if not mesh.vertices:
        return (0.0, 0.0, 0.0), (1.0, 1.0, 1.0)
    xs = [vert.co.x for vert in mesh.vertices]
    ys = [vert.co.y for vert in mesh.vertices]
    zs = [vert.co.z for vert in mesh.vertices]
    minimum = (min(xs), min(ys), min(zs))
    maximum = (max(xs), max(ys), max(zs))
    return minimum, maximum


def normalized(value, minimum, maximum):
    span = maximum - minimum
    if abs(span) < 1e-8:
        return 0.5
    return (value - minimum) / span


def make_uv(mesh):
    if mesh.uv_layers:
        while mesh.uv_layers:
            mesh.uv_layers.remove(mesh.uv_layers[0])
    uv_layer = mesh.uv_layers.new(name="UV_AbyssalSignal")

    minimum, maximum = object_bounds(mesh)
    dims = [maximum[i] - minimum[i] for i in range(3)]
    smallest_axis = dims.index(min(dims))
    tallest_axis = dims.index(max(dims))
    use_cylindrical_z = tallest_axis == 2 and dims[2] > max(dims[0], dims[1]) * 1.15

    vertex_uv = []
    for vert in mesh.vertices:
        x, y, z = vert.co
        if use_cylindrical_z:
            u = (math.atan2(y, x) / (2.0 * math.pi)) + 0.5
            v = normalized(z, minimum[2], maximum[2])
        elif smallest_axis == 2:
            u = normalized(x, minimum[0], maximum[0])
            v = normalized(y, minimum[1], maximum[1])
        elif smallest_axis == 1:
            u = normalized(x, minimum[0], maximum[0])
            v = normalized(z, minimum[2], maximum[2])
        else:
            u = normalized(y, minimum[1], maximum[1])
            v = normalized(z, minimum[2], maximum[2])
        vertex_uv.append((u, v))

    for loop in mesh.loops:
        loop_uv = vertex_uv[loop.vertex_index]
        uv_layer.data[loop.index].uv = loop_uv

    mesh.uv_layers.active = uv_layer
    uv_layer.active_render = True
    return "cylindrical_z" if use_cylindrical_z else f"planar_axis_{smallest_axis}"


def assign_materials(obj, category, base, glow):
    mesh = obj.data
    mesh.materials.clear()
    mesh.materials.append(base)
    mesh.materials.append(glow)

    minimum, maximum = object_bounds(mesh)
    areas = [poly.area for poly in mesh.polygons if poly.area > 0]
    median_area = statistics.median(areas) if areas else 0.0
    name_seed = int(hashlib.sha1(obj.name.encode("utf-8")).hexdigest()[:8], 16)
    glow_count = 0

    for poly in mesh.polygons:
        z = normalized(poly.center.z, minimum[2], maximum[2])
        hashed = (poly.index * 2654435761 + name_seed) & 0xFFFFFFFF
        small_detail = median_area <= 0.0 or poly.area <= median_area * 1.9
        if category in ("geology", "organic"):
            signal = z > 0.42 and small_detail and hashed % 13 == 0
        elif category == "derelict":
            signal = z > 0.30 and small_detail and hashed % 43 == 0
        else:
            signal = z > 0.28 and small_detail and hashed % 31 == 0
        poly.material_index = 1 if signal else 0
        glow_count += int(signal)

    if mesh.polygons and glow_count == 0:
        mesh.polygons[max(range(len(mesh.polygons)), key=lambda i: mesh.polygons[i].center.z)].material_index = 1
        glow_count = 1
    return glow_count


def output_name(source):
    return f"{source.stem}_textured.glb"


def export_glb(path, compression_level=10):
    bpy.ops.export_scene.gltf(
        filepath=str(path),
        export_format="GLB",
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
        export_yup=True,
        export_image_format="AUTO",
        export_image_add_webp=False,
        export_unused_images=False,
        export_unused_textures=False,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=compression_level,
        export_draco_position_quantization=14,
        export_draco_normal_quantization=10,
        export_draco_texcoord_quantization=10,
        export_draco_color_quantization=8,
        export_draco_generic_quantization=12,
    )


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def process_model(source, output_dir):
    reset_scene()
    bpy.ops.import_scene.gltf(filepath=str(source), import_pack_images=False)
    category = classify_model(source.name)
    image = create_palette_image(category)
    base, glow = create_materials(category, image)

    mesh_objects = [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]
    uv_modes = []
    vertices = 0
    triangles = 0
    glow_faces = 0
    for obj in mesh_objects:
        mesh = obj.data
        uv_modes.append(make_uv(mesh))
        glow_faces += assign_materials(obj, category, base, glow)
        vertices += len(mesh.vertices)
        triangles += sum(max(0, len(poly.vertices) - 2) for poly in mesh.polygons)

    output = output_dir / output_name(source)
    export_glb(output)
    source_bytes = source.stat().st_size
    output_bytes = output.stat().st_size
    ratio = output_bytes / source_bytes if source_bytes else None

    return {
        "source": str(source),
        "output": str(output),
        "category": category,
        "mesh_objects": len(mesh_objects),
        "vertices": vertices,
        "triangles": triangles,
        "uv_map": "UV_AbyssalSignal",
        "uv_projection_modes": sorted(set(uv_modes)),
        "atlas": f"{ATLAS_SIZE}x{ATLAS_SIZE} embedded PNG",
        "materials": [base.name, glow.name],
        "glow_faces": glow_faces,
        "source_bytes": source_bytes,
        "output_bytes": output_bytes,
        "size_ratio": round(ratio, 4) if ratio is not None else None,
        "within_2x": ratio is not None and ratio <= 2.0,
        "sha256": sha256(output),
    }


def write_csv(report, path):
    fields = [
        "source",
        "output",
        "category",
        "vertices",
        "triangles",
        "uv_map",
        "atlas",
        "source_bytes",
        "output_bytes",
        "size_ratio",
        "within_2x",
        "sha256",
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

    for index, source in enumerate(sources, 1):
        print(f"[{index}/{len(sources)}] Texturing {source.name}")
        try:
            result = process_model(source, output_dir)
            print(
                f"  -> {Path(result['output']).name}: "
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
