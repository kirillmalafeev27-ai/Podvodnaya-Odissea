import * as THREE from "three";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { GAME_CONFIG } from "./config.js";

function ordinalName(object) {
  const name = object.name || object.type;
  if (!object.parent) return `${name}[0]`;
  let ordinal = 0;
  for (const sibling of object.parent.children) {
    if (sibling === object) break;
    if ((sibling.name || sibling.type) === name) ordinal += 1;
  }
  return `${name}[${ordinal}]`;
}

function stablePath(object, boundary) {
  const path = [];
  for (let node = object; node && node !== boundary; node = node.parent) path.push(ordinalName(node));
  return path.reverse().join("/");
}

function transformSnapshot(object) {
  return {
    position: object.position.toArray(),
    rotation: [object.rotation.x, object.rotation.y, object.rotation.z],
    scale: object.scale.toArray(),
    visible: object.visible,
  };
}

function applySnapshot(object, snapshot) {
  if (Array.isArray(snapshot?.position)) object.position.fromArray(snapshot.position);
  if (Array.isArray(snapshot?.rotation)) object.rotation.set(...snapshot.rotation);
  if (Array.isArray(snapshot?.scale)) object.scale.fromArray(snapshot.scale);
  object.visible = snapshot?.visible !== false;
  object.updateMatrixWorld(true);
}

function cloneSnapshot(snapshot) {
  return JSON.parse(JSON.stringify(snapshot));
}

function sameSnapshot(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function safeFilePart(value) {
  return String(value || "level").replace(/[^a-z0-9_-]+/gi, "-").replace(/^-+|-+$/g, "") || "level";
}

function makeRuntimeId(kind) {
  const random = globalThis.crypto?.randomUUID?.()
    ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `@${kind}-duplicate:${random}`;
}

function defaultCloneObject(source) {
  const clone = source.clone(false);
  clone.geometry = source.geometry;
  clone.material = source.material;
  clone.userData = { ...source.userData };
  return clone;
}

export class RuntimeMeshEditor {
  constructor({
    scene,
    camera,
    renderer,
    orbitControls,
    onChanged,
    onToast,
    onActiveChanged,
    onResetRequested,
    panelId = "mesh-editor",
    elementPrefix = "editor",
    storageKey = GAME_CONFIG.editorStorageKey,
    kind = "mesh",
    hotkeyLabel = "F4",
    selectable = (object) => object.isMesh && !object.userData?.runtimeInternal,
    resolveSelection = (object) => object,
    pickPriority = () => 0,
    cloneObject = defaultCloneObject,
    duplicateOffset = new THREE.Vector3(1.25, 0, 1.25),
    getExportMetadata = null,
  }) {
    this.scene = scene;
    this.camera = camera;
    this.renderer = renderer;
    this.orbitControls = orbitControls;
    this.onChanged = onChanged;
    this.onToast = onToast;
    this.onActiveChanged = onActiveChanged;
    this.onResetRequested = onResetRequested;
    this.panelId = panelId;
    this.elementPrefix = elementPrefix;
    this.storageKey = storageKey;
    this.kind = kind;
    this.hotkeyLabel = hotkeyLabel;
    this.selectable = selectable;
    this.resolveSelection = resolveSelection;
    this.pickPriority = pickPriority;
    this.cloneObject = cloneObject;
    this.duplicateOffset = duplicateOffset.clone();
    this.getExportMetadata = getExportMetadata;
    this.levelRoot = null;
    this.levelId = null;
    this.active = false;
    this.selected = null;
    this.dragBefore = null;
    this.undoStack = [];
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.store = this.loadStore();
    this.lastExport = null;

    this.controls = new TransformControls(camera, renderer.domElement);
    this.helper = this.controls.getHelper?.() ?? this.controls;
    this.helper.name = `RUNTIME_EDITOR__${kind.toUpperCase()}__TRANSFORM_CONTROLS`;
    this.helper.userData.runtimeInternal = true;
    this.helper.visible = false;
    this.scene.add(this.helper);

    this.highlight = new THREE.BoxHelper(undefined, kind === "navmesh" ? 0x4cf19e : 0xffbd64);
    this.highlight.name = `RUNTIME_EDITOR__${kind.toUpperCase()}__SELECTION`;
    this.highlight.userData.runtimeInternal = true;
    this.highlight.material.depthTest = false;
    this.highlight.material.depthWrite = false;
    this.highlight.material.transparent = true;
    this.highlight.material.opacity = 0.95;
    this.highlight.renderOrder = 1000;
    this.highlight.visible = false;
    this.scene.add(this.highlight);

    this.panel = document.getElementById(panelId);
    this.nameElement = this.element("name");
    this.pathElement = this.element("path");
    this.bindEvents();
  }

  element(suffix) {
    return document.getElementById(`${this.elementPrefix}-${suffix}`);
  }

  loadStore() {
    try {
      return JSON.parse(localStorage.getItem(this.storageKey) || "{}");
    } catch {
      return {};
    }
  }

  saveStore() {
    localStorage.setItem(this.storageKey, JSON.stringify(this.store));
  }

  isEditable(object) {
    return Boolean(object && this.selectable(object));
  }

  bindEvents() {
    this.renderer.domElement.addEventListener("pointerdown", (event) => {
      if (!this.active || event.button !== 0 || this.controls.dragging) return;
      const rect = this.renderer.domElement.getBoundingClientRect();
      this.pointer.set(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1,
      );
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const meshes = [];
      this.levelRoot?.traverse((object) => {
        if (this.isEditable(object) && object.visible !== false) meshes.push(object);
      });
      const hit = this.raycaster.intersectObjects(meshes, false)
        .sort((a, b) => (
          this.pickPriority(b.object) - this.pickPriority(a.object)
          || a.distance - b.distance
        ))[0];
      const resolved = hit ? this.resolveSelection(hit.object) : null;
      this.select(this.isEditable(resolved) ? resolved : null);
      event.preventDefault();
    });

    this.controls.addEventListener("mouseDown", () => {
      if (this.selected) this.dragBefore = cloneSnapshot(transformSnapshot(this.selected));
    });
    this.controls.addEventListener("objectChange", () => {
      if (!this.selected) return;
      this.selected.scale.set(
        Math.max(0.05, Math.abs(this.selected.scale.x)),
        Math.max(0.05, Math.abs(this.selected.scale.y)),
        Math.max(0.05, Math.abs(this.selected.scale.z)),
      );
      this.selected.updateMatrixWorld(true);
      this.highlight.setFromObject(this.selected);
      this.persistObject(this.selected);
    });
    this.controls.addEventListener("mouseUp", () => {
      if (!this.selected || !this.dragBefore) return;
      const after = transformSnapshot(this.selected);
      if (!sameSnapshot(this.dragBefore, after)) {
        this.undoStack.push({
          type: "transform",
          object: this.selected,
          before: this.dragBefore,
          after: cloneSnapshot(after),
        });
        this.onChanged?.({ type: "transform", object: this.selected });
      }
      this.dragBefore = null;
    });
    this.controls.addEventListener("dragging-changed", (event) => {
      this.orbitControls.enabled = !event.value;
    });

    this.element("close")?.addEventListener("click", () => this.setActive(false));
    this.element("translate")?.addEventListener("click", () => this.setMode("translate"));
    this.element("rotate")?.addEventListener("click", () => this.setMode("rotate"));
    this.element("scale")?.addEventListener("click", () => this.setMode("scale"));
    this.element("duplicate")?.addEventListener("click", () => this.duplicateSelected());
    this.element("delete")?.addEventListener("click", () => this.deleteSelected());
    this.element("undo")?.addEventListener("click", () => this.undo());
    this.element("save")?.addEventListener("click", () => {
      this.saveStore();
      this.onToast?.("Правки сохранены для текущего уровня.", "success");
    });
    this.element("export")?.addEventListener("click", () => this.exportJson());
    this.element("reset")?.addEventListener("click", () => this.resetLevel());

    window.addEventListener("keydown", (event) => {
      if (!this.active || event.target?.matches?.("input, textarea, select")) return;
      if (event.code === "KeyG" && !event.ctrlKey && !event.metaKey) this.setMode("translate");
      else if (event.code === "KeyR" && !event.ctrlKey && !event.metaKey) this.setMode("rotate");
      else if (event.code === "KeyS" && !event.ctrlKey && !event.metaKey) this.setMode("scale");
      else if (event.code === "KeyD" && (event.ctrlKey || event.metaKey)) this.duplicateSelected();
      else if (event.code === "Delete" || event.code === "Backspace") this.deleteSelected();
      else if (event.code === "KeyZ" && (event.ctrlKey || event.metaKey)) this.undo();
      else return;
      event.preventDefault();
    });
  }

  removeRuntimeDuplicates(root = this.levelRoot) {
    if (!root) return;
    const duplicates = [];
    root.traverse((object) => {
      if (object.userData?.runtimeDuplicate && object.userData?.runtimeEditorKind === this.kind) duplicates.push(object);
    });
    duplicates.forEach((object) => object.removeFromParent());
  }

  attachLevel(levelRoot, levelId) {
    this.select(null);
    this.removeRuntimeDuplicates(this.levelRoot);
    this.levelRoot = levelRoot;
    this.levelId = levelId;
    this.undoStack = [];
    this.removeRuntimeDuplicates(levelRoot);
    const edits = this.store[levelId] ?? {};
    const originals = new Map();

    levelRoot?.traverse((object) => {
      if (!this.isEditable(object) || object.userData?.runtimeDuplicate) return;
      const id = stablePath(object, levelRoot);
      object.userData.runtimeEditId = id;
      object.userData.runtimeEditorKind = this.kind;
      originals.set(id, object);
      const edit = edits[id];
      if (!edit || edit.duplicate) return;
      if (edit.deleted) {
        object.visible = false;
        object.userData.runtimeDeleted = true;
      } else if (edit.transform) {
        applySnapshot(object, edit.transform);
        object.userData.runtimeDeleted = false;
      }
    });

    for (const [id, edit] of Object.entries(edits)) {
      if (!edit?.duplicate) continue;
      const source = originals.get(edit.sourceId);
      if (!source?.parent) continue;
      const clone = this.cloneObject(source);
      clone.name = edit.name || `${source.name || source.type}__COPY`;
      clone.userData = {
        ...clone.userData,
        runtimeEditId: id,
        runtimeSourceId: edit.sourceId,
        runtimeDuplicate: true,
        runtimeEditorKind: this.kind,
        runtimeDeleted: Boolean(edit.deleted),
      };
      if (edit.transform) applySnapshot(clone, edit.transform);
      clone.visible = !edit.deleted && edit.transform?.visible !== false;
      source.parent.add(clone);
    }
    this.onChanged?.({ type: "attach", silent: true });
  }

  persistObject(object, deleted = false) {
    if (!object || !this.levelId) return;
    const id = object.userData.runtimeEditId;
    if (!id) return;
    this.store[this.levelId] ??= {};
    const record = {
      deleted,
      transform: transformSnapshot(object),
    };
    if (object.userData.runtimeDuplicate) {
      record.duplicate = true;
      record.sourceId = object.userData.runtimeSourceId;
      record.name = object.name;
    }
    this.store[this.levelId][id] = record;
    this.saveStore();
  }

  setActive(value) {
    const next = Boolean(value);
    if (next === this.active) return this.active;
    this.active = next;
    this.panel?.classList.toggle("hidden", !next);
    document.documentElement.classList.toggle("editor-active", next);
    document.documentElement.dataset.editorMode = next ? this.kind : "";
    this.helper.visible = next && Boolean(this.selected);
    this.highlight.visible = next && Boolean(this.selected);
    if (!next) {
      this.controls.detach();
      this.selected = null;
      this.renderSelection();
    }
    this.onActiveChanged?.(next, this);
    if (next) {
      this.onToast?.(`${this.hotkeyLabel}: выберите объект. G/R/S — трансформация, Ctrl+D — копия, Delete — удалить.`, "amber");
    }
    return this.active;
  }

  toggle() {
    return this.setActive(!this.active);
  }

  setMode(mode) {
    this.controls.setMode(mode);
    this.element("translate")?.classList.toggle("active", mode === "translate");
    this.element("rotate")?.classList.toggle("active", mode === "rotate");
    this.element("scale")?.classList.toggle("active", mode === "scale");
  }

  select(object) {
    this.selected = object;
    if (object && this.active) {
      this.controls.attach(object);
      this.helper.visible = true;
      this.highlight.setFromObject(object);
      this.highlight.visible = true;
    } else {
      this.controls.detach();
      this.helper.visible = false;
      this.highlight.visible = false;
    }
    this.renderSelection();
  }

  renderSelection() {
    if (this.nameElement) this.nameElement.textContent = this.selected?.name || "Щёлкните по объекту";
    if (this.pathElement) this.pathElement.textContent = this.selected?.userData?.runtimeEditId || "—";
  }

  duplicateSelected() {
    const source = this.selected;
    if (!source?.parent) {
      this.onToast?.("Сначала выберите объект для дублирования.", "amber");
      return null;
    }
    const sourceId = source.userData.runtimeSourceId ?? source.userData.runtimeEditId;
    if (!sourceId) return null;
    const clone = this.cloneObject(source);
    const id = makeRuntimeId(this.kind);
    clone.name = `${source.name || source.type}__COPY`;
    clone.position.copy(source.position).add(this.duplicateOffset);
    clone.rotation.copy(source.rotation);
    clone.scale.copy(source.scale);
    clone.visible = true;
    clone.userData = {
      ...clone.userData,
      runtimeEditId: id,
      runtimeSourceId: sourceId,
      runtimeDuplicate: true,
      runtimeEditorKind: this.kind,
      runtimeDeleted: false,
    };
    source.parent.add(clone);
    clone.updateMatrixWorld(true);
    this.persistObject(clone);
    this.undoStack.push({ type: "duplicate", object: clone, id });
    this.select(clone);
    this.onChanged?.({ type: "duplicate", object: clone });
    this.onToast?.(`Создана копия «${source.name || "объект"}».`, "success");
    return clone;
  }

  deleteSelected() {
    const object = this.selected;
    if (!object?.parent) return;
    this.undoStack.push({ type: "delete", object });
    object.visible = false;
    object.userData.runtimeDeleted = true;
    this.persistObject(object, true);
    this.select(null);
    this.onChanged?.({ type: "delete", object });
    this.onToast?.(`Объект «${object.name || "без имени"}» удалён. Ctrl+Z вернёт его.`, "danger");
  }

  undo() {
    const action = this.undoStack.pop();
    if (!action) {
      this.onToast?.("В истории этого сеанса больше нет действий.", "amber");
      return;
    }
    if (action.type === "transform") {
      applySnapshot(action.object, action.before);
      this.persistObject(action.object);
      this.select(action.object);
    } else if (action.type === "delete") {
      action.object.visible = true;
      action.object.userData.runtimeDeleted = false;
      this.persistObject(action.object);
      this.select(action.object);
    } else if (action.type === "duplicate") {
      action.object.removeFromParent();
      delete this.store[this.levelId]?.[action.id];
      this.saveStore();
      this.select(null);
    }
    this.onChanged?.({ type: "undo", object: action.object });
    this.onToast?.("Последнее изменение отменено.", "success");
  }

  exportJson({ download = true } = {}) {
    const levelEdits = this.store[this.levelId] ?? {};
    const payload = {
      schema: "podvodnaya-odissea-runtime-editor",
      version: 2,
      kind: this.kind,
      levelId: this.levelId,
      exportedAt: new Date().toISOString(),
      ...(this.getExportMetadata?.() ?? {}),
      edits: Object.entries(levelEdits).map(([id, edit]) => ({ id, ...cloneSnapshot(edit) })),
    };
    this.lastExport = payload;
    document.documentElement.dataset.lastEditorExport = `${this.kind}:${this.levelId}:${payload.edits.length}`;
    if (download) {
      const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${safeFilePart(this.levelId)}-${this.kind}-edits.json`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    }
    this.onToast?.(`JSON экспортирован: ${payload.edits.length} правок.`, "success");
    return payload;
  }

  resetLevel() {
    if (!this.levelId) return;
    delete this.store[this.levelId];
    this.saveStore();
    this.select(null);
    this.onToast?.("Правки уровня удалены. Восстанавливаю исходные данные…", "amber");
    this.onResetRequested?.(this);
  }

  update() {
    if (this.active && this.selected && this.selected.visible !== false) {
      this.highlight.setFromObject(this.selected);
    }
  }
}
