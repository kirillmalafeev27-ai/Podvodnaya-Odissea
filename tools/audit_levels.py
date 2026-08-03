import json
import sys
from pathlib import Path

import bpy


def parse_args():
    if "--" not in sys.argv:
        raise SystemExit("Pass arguments after --")
    args = sys.argv[sys.argv.index("--") + 1 :]
    if len(args) != 2:
        raise SystemExit("Usage: blender -b --python audit_levels.py -- <levels_dir> <report_json>")
    return Path(args[0]), Path(args[1])


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def audit(path):
    reset_scene()
    bpy.ops.import_scene.gltf(filepath=str(path), import_pack_images=False)
    meshes = [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]
    empties = [obj for obj in bpy.context.scene.objects if obj.type == "EMPTY"]
    triangles = 0
    meshes_with_uv = 0
    bad_scales = []
    for obj in meshes:
        obj.data.calc_loop_triangles()
        triangles += len(obj.data.loop_triangles)
        if obj.data.uv_layers:
            meshes_with_uv += 1
        if min(obj.scale) <= 0.0:
            bad_scales.append(obj.name)
    portals = [obj for obj in empties if obj.get("kind") == "level_portal"]
    spawns = [obj for obj in empties if obj.get("kind") == "player_spawn"]
    roots = [obj for obj in empties if obj.name.startswith("LEVEL_ROOT__")]
    return {
        "file": path.name,
        "bytes": path.stat().st_size,
        "objects": len(bpy.context.scene.objects),
        "mesh_objects": len(meshes),
        "empty_objects": len(empties),
        "triangles": triangles,
        "meshes_with_uv": meshes_with_uv,
        "materials": len(bpy.data.materials),
        "images": len(bpy.data.images),
        "portals": [
            {
                "name": obj.name,
                "target_level": obj.get("target_level"),
                "target_spawn": obj.get("target_spawn"),
                "loading_screen": obj.get("loading_screen"),
            }
            for obj in portals
        ],
        "spawns": [obj.name for obj in spawns],
        "level_roots": [
            {
                "name": obj.name,
                "level_id": obj.get("level_id"),
                "level_kind": obj.get("level_kind"),
                "interiors_embedded": obj.get("interiors_embedded"),
            }
            for obj in roots
        ],
        "bad_scales": bad_scales,
    }


def main():
    levels_dir, report_path = parse_args()
    results = []
    for path in sorted(levels_dir.glob("*.glb")):
        print(f"Auditing {path.name}")
        try:
            results.append(audit(path))
        except Exception as exc:
            results.append({"file": path.name, "error": f"{type(exc).__name__}: {exc}"})
    report = {
        "blender_version": bpy.app.version_string,
        "level_count": len(results),
        "error_count": sum(1 for result in results if "error" in result),
        "levels": results,
    }
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Wrote {report_path}")


if __name__ == "__main__":
    main()
