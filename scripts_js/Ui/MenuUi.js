var __defProp = Object.defineProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);
import { Config } from "../Core/Config.ts";
const PARALLAX_OFFSET_X = 28;
const PARALLAX_OFFSET_Y = 18;
const PARALLAX_SMOOTHNESS = 7;
function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
function lerp(start, end, t) {
  return start + (end - start) * clamp(t, 0, 1);
}
const _MenuUi = class _MenuUi {
  // Секунд, пока меню «не готово» к старту
  constructor(runtime, gameState) {
    __publicField(this, "runtime");
    __publicField(this, "gameState");
    __publicField(this, "pulseTime", 0);
    __publicField(this, "baseScrollX", null);
    __publicField(this, "baseScrollY", null);
    __publicField(this, "pendingStart", false);
    __publicField(this, "menuVisibleTime", 0);
    this.runtime = runtime;
    this.gameState = gameState;
    this.bindInput();
  }
  bindInput() {
    this.runtime.addEventListener("pointerdown", () => {
      this.tryStartGame();
    });
    this.runtime.addEventListener("keydown", (e) => {
      if (e.repeat) return;
      this.tryStartGame();
    });
  }
  tryStartGame() {
    if (this.pendingStart) return;
    if (!this.gameState.is("MENU")) return;
    if (this.runtime.layout.name !== Config.Layouts.Menu) return;
    if (this.menuVisibleTime < _MenuUi.START_DELAY) return;
    this.pendingStart = true;
  }
  update(dt) {
    const layout = this.runtime.layout;
    if (layout.name !== Config.Layouts.Menu) {
      this.baseScrollX = null;
      this.baseScrollY = null;
      this.pendingStart = false;
      this.menuVisibleTime = 0;
      return;
    }
    this.menuVisibleTime += dt;
    if (this.pendingStart) {
      this.pendingStart = false;
      this.gameState.gameStartedViaMenu = true;
      this.runtime.goToLayout(Config.Layouts.Game);
      return;
    }
    if (this.baseScrollX === null || this.baseScrollY === null) {
      this.baseScrollX = layout.scrollX;
      this.baseScrollY = layout.scrollY;
    }
    this.updateCameraParallax(layout, dt);
    this.updateStartTextPulse(dt);
  }
  updateCameraParallax(layout, dt) {
    const mouse = this.runtime.mouse;
    const layer = layout.getLayer(Config.Layers.MenuMain);
    if (!mouse || !layer || this.baseScrollX === null || this.baseScrollY === null) return;
    const vw = this.runtime.viewportWidth;
    const vh = this.runtime.viewportHeight;
    if (vw <= 0 || vh <= 0) return;
    const layerRef = Config.Layers.MenuMain;
    const normX = clamp(mouse.getMouseX(layerRef) / vw * 2 - 1, -1, 1);
    const normY = clamp(mouse.getMouseY(layerRef) / vh * 2 - 1, -1, 1);
    const targetX = this.baseScrollX + normX * PARALLAX_OFFSET_X;
    const targetY = this.baseScrollY + normY * PARALLAX_OFFSET_Y;
    const factor = 1 - Math.exp(-PARALLAX_SMOOTHNESS * dt);
    const nextX = lerp(layout.scrollX, targetX, factor);
    const nextY = lerp(layout.scrollY, targetY, factor);
    layout.scrollTo(nextX, nextY);
  }
  updateStartTextPulse(dt) {
    const startText = this.runtime.objects.MenuStartText?.getFirstInstance();
    if (!startText) return;
    this.pulseTime += dt;
    startText.opacity = 0.55 + Math.sin(this.pulseTime * 3.5) * 0.45;
  }
};
__publicField(_MenuUi, "START_DELAY", 0.5);
let MenuUi = _MenuUi;
export {
  MenuUi
};
