var __defProp = Object.defineProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);
import { Config } from "../Core/Config.ts";
const RESTART_HOLD_TIME = 1;
const LAYER_FADE_SPEED = 8;
const BAR_WIDTH = 280;
const BAR_HEIGHT = 14;
const BAR_CENTER_X = 427;
const BAR_CENTER_Y = 340;
const REVEAL_SPEED = 18;
function lerp(start, end, t) {
  return start + (end - start) * Math.min(1, Math.max(0, t));
}
class VictoryUi {
  // 0 = текст виден/полоса скрыта, 1 = полоса видна/текст скрыт
  constructor(runtime, gameState, waves) {
    __publicField(this, "runtime");
    __publicField(this, "gameState");
    __publicField(this, "waves");
    __publicField(this, "layerOpacity", 0);
    __publicField(this, "initialized", false);
    __publicField(this, "isBound", false);
    __publicField(this, "titleObj", null);
    __publicField(this, "statsObj", null);
    __publicField(this, "restartObj", null);
    __publicField(this, "barBg", null);
    __publicField(this, "barFill", null);
    __publicField(this, "rHeld", false);
    __publicField(this, "rHoldTime", 0);
    __publicField(this, "holdProgress", 0);
    // 0..1 — насколько заполнена полоса (не сбрасывается при отпускании, чтобы полоса плавно ушла)
    __publicField(this, "reveal", 0);
    this.runtime = runtime;
    this.gameState = gameState;
    this.waves = waves;
    this.bindInput();
  }
  reset() {
    this.rHeld = false;
    this.rHoldTime = 0;
    this.initialized = false;
    this.titleObj = null;
    this.statsObj = null;
    this.restartObj = null;
    this.destroyBarSprites();
    this.reveal = 0;
    this.holdProgress = 0;
    this.hardHideLayer();
    this.layerOpacity = 0;
  }
  update(_dt, realDt) {
    this.ensureInitialized();
    const isVictory = this.gameState.is("VICTORY");
    const isDefeat = this.gameState.is("GAME_OVER");
    const isEnd = isVictory || isDefeat;
    const targetOpacity = isEnd ? 1 : 0;
    if (realDt <= 0) {
      this.layerOpacity = targetOpacity;
    } else {
      const factor = 1 - Math.exp(-LAYER_FADE_SPEED * realDt);
      this.layerOpacity = lerp(this.layerOpacity, targetOpacity, factor);
    }
    const layer = this.runtime.layout.getLayer(Config.Layers.UiEnd);
    if (layer) {
      layer.opacity = this.layerOpacity;
      layer.isVisible = this.layerOpacity > 0.01;
      layer.isInteractive = isEnd;
    }
    if (!isEnd) return;
    this.syncTitle(isVictory);
    this.syncStats();
    if (this.rHeld) {
      this.rHoldTime += realDt;
      this.holdProgress = Math.min(1, this.rHoldTime / RESTART_HOLD_TIME);
      if (this.rHoldTime >= RESTART_HOLD_TIME) {
        this.restartGame();
        return;
      }
    }
    const targetReveal = this.rHeld ? 1 : 0;
    const rf = 1 - Math.exp(-REVEAL_SPEED * realDt);
    this.reveal = lerp(this.reveal, targetReveal, rf);
    if (Math.abs(targetReveal - this.reveal) < 1e-3) this.reveal = targetReveal;
    this.applyRestartVisuals();
  }
  ensureInitialized() {
    if (this.initialized) return;
    this.initialized = true;
    this.titleObj = this.getTextObj("VictoryTitle");
    this.statsObj = this.getTextObj("VictoryStats");
    this.restartObj = this.getTextObj("VictoryRestart");
    this.createBarSprites();
  }
  getTextObj(name) {
    const objectsMap = this.runtime.objects;
    const inst = objectsMap[name]?.getFirstInstance?.() ?? null;
    if (!inst) {
      console.warn(`[VictoryUi] \u041D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D \u0438\u043D\u0441\u0442\u0430\u043D\u0441 "${name}" \u043D\u0430 \u043B\u044D\u0439\u0430\u0443\u0442\u0435 Game!`);
      return null;
    }
    return inst;
  }
  syncTitle(isVictory) {
    if (!this.titleObj) return;
    const text = isVictory ? "\u041F\u041E\u0411\u0415\u0414\u0410" : "\u041F\u041E\u0420\u0410\u0416\u0415\u041D\u0418\u0415";
    const color = isVictory ? [0.4, 0.9, 0.4] : [0.9, 0.4, 0.4];
    if (this.titleObj.text !== text) {
      this.titleObj.text = text;
    }
    this.titleObj.colorRgb = color;
  }
  syncStats() {
    if (!this.statsObj) return;
    const time = this.formatTime(this.waves.getRunTime());
    const killed = this.waves.getZombiesKilled();
    const wave = `${this.waves.getCurrentWaveNumber()}/${this.waves.getTotalWaves()}`;
    const text = `\u0412\u0440\u0435\u043C\u044F: ${time}
\u0423\u0431\u0438\u0442\u043E \u0437\u043E\u043C\u0431\u0438: ${killed}
\u0412\u043E\u043B\u043D\u0430: ${wave}`;
    if (this.statsObj.text !== text) {
      this.statsObj.text = text;
    }
  }
  formatTime(totalSeconds) {
    const safe = Math.max(0, Math.floor(totalSeconds));
    const m = Math.floor(safe / 60);
    const s = safe % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  createBarSprites() {
    if (this.barBg || this.barFill) return;
    const cls = this.runtime.objects.DraftTimerFill;
    if (!cls || typeof cls.createInstance !== "function") {
      console.warn("[VictoryUi] \u041D\u0435 \u0441\u043E\u0437\u0434\u0430\u043D \u043F\u0440\u043E\u0433\u0440\u0435\u0441\u0441-\u0431\u0430\u0440: \u043E\u0442\u0441\u0443\u0442\u0441\u0442\u0432\u0443\u0435\u0442 \u0442\u0438\u043F DraftTimerFill.");
      return;
    }
    try {
      this.barBg = cls.createInstance(Config.Layers.UiEnd, BAR_CENTER_X, BAR_CENTER_Y);
      this.barBg.width = BAR_WIDTH;
      this.barBg.height = BAR_HEIGHT;
      this.barBg.colorRgb = [0.33, 0.33, 0.36];
      this.barBg.opacity = 0;
      this.barBg.isVisible = false;
    } catch (e) {
      console.warn("[VictoryUi] \u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0441\u043E\u0437\u0434\u0430\u0442\u044C \u0444\u043E\u043D \u043F\u043E\u043B\u043E\u0441\u044B", e);
      this.barBg = null;
    }
    try {
      this.barFill = cls.createInstance(Config.Layers.UiEnd, BAR_CENTER_X, BAR_CENTER_Y);
      this.barFill.width = 1;
      this.barFill.height = BAR_HEIGHT;
      this.barFill.colorRgb = [1, 1, 1];
      this.barFill.opacity = 0;
      this.barFill.isVisible = false;
    } catch (e) {
      console.warn("[VictoryUi] \u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0441\u043E\u0437\u0434\u0430\u0442\u044C \u0437\u0430\u043F\u043E\u043B\u043D\u0435\u043D\u0438\u0435 \u043F\u043E\u043B\u043E\u0441\u044B", e);
      this.barFill = null;
    }
  }
  destroyBarSprites() {
    try {
      this.barBg?.destroy();
    } catch {
    }
    try {
      this.barFill?.destroy();
    } catch {
    }
    this.barBg = null;
    this.barFill = null;
  }
  applyRestartVisuals() {
    const barVisible = this.reveal > 0.02;
    if (this.restartObj) this.restartObj.opacity = 1 - this.reveal;
    if (this.barBg) {
      this.barBg.opacity = this.reveal;
      this.barBg.isVisible = barVisible;
    }
    if (this.barFill) {
      const w = Math.max(1, BAR_WIDTH * this.holdProgress);
      this.barFill.width = w;
      this.barFill.x = BAR_CENTER_X - BAR_WIDTH / 2 + w / 2;
      this.barFill.opacity = this.reveal;
      this.barFill.isVisible = barVisible;
    }
  }
  // --- Ввод ---
  bindInput() {
    if (this.isBound) return;
    this.isBound = true;
    this.runtime.addEventListener("keydown", (e) => {
      if (this.runtime.layout.name !== Config.Layouts.Game) return;
      if (!this.gameState.is("VICTORY", "GAME_OVER")) return;
      if (e.code === "KeyR") {
        this.rHeld = true;
        this.rHoldTime = 0;
        this.holdProgress = 0;
      }
    });
    this.runtime.addEventListener("keyup", (e) => {
      if (e.code === "KeyR") {
        this.rHeld = false;
      }
    });
  }
  restartGame() {
    this.hardHideLayer();
    this.initialized = false;
    this.gameState.set("INIT");
  }
  hardHideLayer() {
    const layer = this.runtime.layout?.getLayer(Config.Layers.UiEnd);
    if (!layer) return;
    layer.opacity = 0;
    layer.isVisible = false;
    layer.isInteractive = false;
  }
}
export {
  VictoryUi
};
