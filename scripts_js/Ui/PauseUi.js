var __defProp = Object.defineProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);
import { Config } from "../Core/Config.ts";
const PAUSABLE_STATES = ["WAVE_COMBAT", "WAVE_PREP", "WAVE_DRAFT"];
const MENU_FADE_SPEED = 10;
const ITEM_HOVER_SPEED = 14;
const ITEM_HOVER_SCALE = 1.06;
const ITEM_BASE_COLOR = [0.85, 0.85, 0.85];
const ITEM_HOVER_COLOR = [1, 1, 1];
function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
function lerp(start, end, t) {
  return start + (end - start) * clamp(t, 0, 1);
}
class PauseUi {
  constructor(runtime, gameState) {
    __publicField(this, "runtime");
    __publicField(this, "gameState");
    __publicField(this, "layerOpacity", 0);
    __publicField(this, "initialized", false);
    __publicField(this, "isBound", false);
    __publicField(this, "pendingLayout", null);
    __publicField(this, "resumeItem", null);
    __publicField(this, "restartItem", null);
    __publicField(this, "menuItem", null);
    this.runtime = runtime;
    this.gameState = gameState;
    this.bindInput();
  }
  reset() {
    this.hardHideLayer();
    this.layerOpacity = 0;
    this.initialized = false;
    this.resumeItem = null;
    this.restartItem = null;
    this.menuItem = null;
  }
  update(_dt, realDt) {
    if (this.pendingLayout) {
      const target = this.pendingLayout;
      this.pendingLayout = null;
      this.runtime.goToLayout(target);
      if (target === Config.Layouts.Menu) {
        this.gameState.set("MENU");
      }
      return;
    }
    if (this.pendingLayout) {
      const target = this.pendingLayout;
      this.pendingLayout = null;
      this.runtime.goToLayout(target);
      return;
    }
    this.ensureInitialized();
    const isPaused = this.gameState.is("PAUSED");
    const targetOpacity = isPaused ? 1 : 0;
    if (realDt <= 0) {
      this.layerOpacity = targetOpacity;
    } else {
      const factor = 1 - Math.exp(-MENU_FADE_SPEED * realDt);
      this.layerOpacity = lerp(this.layerOpacity, targetOpacity, factor);
    }
    const layer = this.runtime.layout.getLayer(Config.Layers.UiPause);
    if (layer) {
      layer.opacity = this.layerOpacity;
      layer.isVisible = this.layerOpacity > 0.01;
      layer.isInteractive = isPaused;
    }
    const hoverFactor = 1 - Math.exp(-ITEM_HOVER_SPEED * Math.max(realDt, 0));
    for (const item of this.activeItems()) {
      const hovered = isPaused && this.isPointerOver(item);
      item.isHovered = hovered;
      item.currentScale = lerp(item.currentScale, hovered ? ITEM_HOVER_SCALE : 1, hoverFactor);
      item.instance.colorRgb = hovered ? ITEM_HOVER_COLOR : ITEM_BASE_COLOR;
      this.applyItemTransform(item);
    }
  }
  // --- Инициализация инстансов с лэйаута ---
  ensureInitialized() {
    if (this.initialized) return;
    this.initialized = true;
    this.resumeItem = this.resolveItem("PauseResume");
    this.restartItem = this.resolveItem("PauseRestart");
    this.menuItem = this.resolveItem("PauseMenu");
  }
  resolveItem(objectName) {
    const objectsMap = this.runtime.objects;
    const inst = objectsMap[objectName]?.getFirstInstance?.() ?? null;
    if (!inst) {
      console.warn(`[PauseUi] \u041D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D \u0438\u043D\u0441\u0442\u0430\u043D\u0441 "${objectName}" \u043D\u0430 \u043B\u044D\u0439\u0430\u0443\u0442\u0435 Game!`);
      return null;
    }
    return {
      objectName,
      instance: inst,
      baseX: inst.x,
      baseY: inst.y,
      baseWidth: inst.width,
      baseHeight: inst.height,
      currentScale: 1,
      isHovered: false
    };
  }
  activeItems() {
    return [this.resumeItem, this.restartItem, this.menuItem].filter(
      (item) => item !== null
    );
  }
  applyItemTransform(item) {
    item.instance.width = item.baseWidth * item.currentScale;
    item.instance.height = item.baseHeight * item.currentScale;
    const cx = item.baseX + item.baseWidth / 2;
    const cy = item.baseY + item.baseHeight / 2;
    item.instance.x = cx - item.instance.width / 2;
    item.instance.y = cy - item.instance.height / 2;
  }
  // --- Ввод ---
  bindInput() {
    if (this.isBound) return;
    this.isBound = true;
    this.runtime.addEventListener("keydown", (e) => {
      if (this.runtime.layout.name !== Config.Layouts.Game) return;
      if (e.code === "Escape") {
        this.togglePause();
      } else if (e.code === "Enter" && this.gameState.is("PAUSED")) {
        this.resume();
      }
    });
    this.runtime.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      if (this.runtime.layout.name !== Config.Layouts.Game) return;
      if (!this.gameState.is("PAUSED")) return;
      this.ensureInitialized();
      if (this.menuItem && this.isPointerOver(this.menuItem)) {
        this.goToMainMenu();
      } else if (this.restartItem && this.isPointerOver(this.restartItem)) {
        this.restartGame();
      } else if (this.resumeItem && this.isPointerOver(this.resumeItem)) {
        this.resume();
      }
    });
  }
  isPointerOver(item) {
    const mouse = this.runtime.mouse;
    if (!mouse) return false;
    const mx = mouse.getMouseX(Config.Layers.UiPause);
    const my = mouse.getMouseY(Config.Layers.UiPause);
    return item.instance.containsPoint(mx, my);
  }
  // --- Действия ---
  togglePause() {
    if (this.gameState.is("PAUSED")) {
      this.resume();
    } else if (PAUSABLE_STATES.includes(this.gameState.current)) {
      this.gameState.set("PAUSED");
    }
  }
  resume() {
    const previous = this.gameState.previous;
    const target = previous && PAUSABLE_STATES.includes(previous) ? previous : "WAVE_COMBAT";
    this.gameState.set(target);
  }
  /** Перезапуск забега через штатную цепочку INIT -> reset систем -> WAVE_COMBAT */
  restartGame() {
    this.hardHideLayer();
    this.initialized = false;
    this.gameState.set("INIT");
  }
  goToMainMenu() {
    this.hardHideLayer();
    this.initialized = false;
    this.pendingLayout = Config.Layouts.Menu;
  }
  hardHideLayer() {
    const layer = this.runtime.layout?.getLayer(Config.Layers.UiPause);
    if (!layer) return;
    layer.opacity = 0;
    layer.isVisible = false;
    layer.isInteractive = false;
  }
}
export {
  PauseUi
};
