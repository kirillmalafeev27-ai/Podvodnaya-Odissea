export class MobileControls {
  constructor({
    root,
    onMoveStart,
    onMoveEnd,
    onLook,
    onInteract,
    onSonar,
  }) {
    this.root = root;
    this.onMoveStart = onMoveStart;
    this.onMoveEnd = onMoveEnd;
    this.onLook = onLook;
    this.activePointers = new Map();
    this.activeMoveCodes = new Map();
    this.lookPointer = null;
    this.lookPosition = null;

    for (const button of root?.querySelectorAll?.("[data-move-code]") ?? []) {
      const code = button.dataset.moveCode;
      button.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        if (this.activePointers.has(event.pointerId)) return;
        button.setPointerCapture?.(event.pointerId);
        this.activePointers.set(event.pointerId, { code, button });
        const activeCount = (this.activeMoveCodes.get(code) ?? 0) + 1;
        this.activeMoveCodes.set(code, activeCount);
        button.classList.add("pressed");
        if (activeCount === 1) this.onMoveStart?.(code);
      });
      const release = (event) => this.releaseMove(event.pointerId);
      button.addEventListener("pointerup", release);
      button.addEventListener("pointercancel", release);
      button.addEventListener("lostpointercapture", release);
    }

    const lookPad = root?.querySelector?.("[data-look-pad]");
    lookPad?.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      if (this.lookPointer !== null) return;
      lookPad.setPointerCapture?.(event.pointerId);
      this.lookPointer = event.pointerId;
      this.lookPosition = { x: event.clientX, y: event.clientY };
      lookPad.classList.add("pressed");
    });
    lookPad?.addEventListener("pointermove", (event) => {
      if (this.lookPointer !== event.pointerId || !this.lookPosition) return;
      event.preventDefault();
      const dx = event.clientX - this.lookPosition.x;
      const dy = event.clientY - this.lookPosition.y;
      this.lookPosition = { x: event.clientX, y: event.clientY };
      this.onLook?.(dx, dy);
    });
    const releaseLook = (event) => {
      if (this.lookPointer !== event.pointerId) return;
      this.lookPointer = null;
      this.lookPosition = null;
      lookPad.classList.remove("pressed");
    };
    lookPad?.addEventListener("pointerup", releaseLook);
    lookPad?.addEventListener("pointercancel", releaseLook);
    lookPad?.addEventListener("lostpointercapture", releaseLook);

    root?.querySelector?.("[data-mobile-interact]")?.addEventListener("click", (event) => {
      event.preventDefault();
      onInteract?.();
    });
    root?.querySelector?.("[data-mobile-sonar]")?.addEventListener("click", (event) => {
      event.preventDefault();
      onSonar?.();
    });
    root?.addEventListener?.("contextmenu", (event) => event.preventDefault());
  }

  releaseMove(pointerId) {
    const active = this.activePointers.get(pointerId);
    if (!active) return;
    active.button.classList.remove("pressed");
    this.activePointers.delete(pointerId);
    const activeCount = Math.max(0, (this.activeMoveCodes.get(active.code) ?? 1) - 1);
    if (activeCount > 0) {
      this.activeMoveCodes.set(active.code, activeCount);
      active.button.classList.add("pressed");
      return;
    }
    this.activeMoveCodes.delete(active.code);
    this.onMoveEnd?.(active.code);
  }

  releaseAll() {
    for (const [pointerId] of this.activePointers) this.releaseMove(pointerId);
    this.activeMoveCodes.clear();
    this.lookPointer = null;
    this.lookPosition = null;
    this.root?.querySelector?.("[data-look-pad]")?.classList.remove("pressed");
  }

  setInteraction({ available = false, label = "Взаимодействовать" } = {}) {
    const button = this.root?.querySelector?.("[data-mobile-interact]");
    if (!button) return;
    button.disabled = !available;
    button.classList.toggle("available", available);
    button.setAttribute("aria-label", label);
    const text = button.querySelector("span");
    if (text) text.textContent = available ? label : "Нет действия";
  }
}
