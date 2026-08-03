import bpy
import json
import os
import sys
from pathlib import Path


def script_args():
    if "--" not in sys.argv:
        return []
    return sys.argv[sys.argv.index("--") + 1 :]


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def audit_model(path):
    reset_scene()
    bpy.ops.import_scene.gltf(filepath=str(path), import_pack_images=False)

    meshes = [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]
    mesh_data = []
    total_vertices = 0
    total_triangles = 0
    uv_meshes = 0

    for obj in meshes:
        mesh = obj.data
        total_vertices += len(mesh.vertices)
        triangles = sum(max(0, len(poly.vertices) - 2) for poly in mesh.polygons)
        total_triangles += triangles
        if mesh.uv_layers:
            uv_meshes += 1
        mesh_data.append(
            {
                "object": obj.name,
                "vertices": len(mesh.vertices),
                "polygons": len(mesh.polygons),
                "triangles": triangles,
                "uv_layers": [layer.name for layer in mesh.uv_layers],
                "materials": [slot.material.name if slot.material else None for slot in obj.material_slots],
            }
        )

    images = []
    for image in bpy.data.images:
        packed = image.packed_file is not None
        images.append(
            {
                "name": image.name,
                "size": list(image.size),
                "packed": packed,
                "filepath": image.filepath,
            }
        )

    return {
        "source": str(path),
        "source_bytes": path.stat().st_size,
        "objects": len(bpy.context.scene.objects),
        "mesh_objects": len(meshes),
        "vertices": total_vertices,
        "triangles": total_triangles,
        "meshes_with_uv": uv_meshes,
        "material_count": len(bpy.data.materials),
        "image_count": len(bpy.data.images),
        "images": images,
        "mesh_data": mesh_data,
    }


def main():
    args = script_args()
    if len(args) != 2:
        raise SystemExit("Usage: blender -b --python audit_glb.py -- <source_dir> <output_json>")

    source_dir = Path(args[0])
    output_json = Path(args[1])
    paths = sorted(
        p
        for p in source_dir.glob("Meshy_AI_*.glb")
        if p.stat().st_mtime >= 1785434400
    )

    report = {
        "blender_version": bpy.app.version_string,
        "source_dir": str(source_dir),
        "model_count": len(paths),
        "models": [],
    }

    for index, path in enumerate(paths, 1):
        print(f"[{index}/{len(paths)}] Auditing {path.name}")
        try:
            report["models"].append(audit_model(path))
        except Exception as exc:
            report["models"].append(
                {
                    "source": str(path),
                    "source_bytes": path.stat().st_size,
                    "error": f"{type(exc).__name__}: {exc}",
                }
            )

    output_json.parent.mkdir(parents=True, exist_ok=True)
    output_json.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Wrote {output_json}")


if __name__ == "__main__":
    main()
