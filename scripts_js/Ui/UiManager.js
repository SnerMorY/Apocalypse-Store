var __defProp = Object.defineProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);
import { Config } from "../Core/Config.ts";
import { MenuUi } from "./MenuUi.ts";
import { HudUi } from "./HudUi.ts";
import { DraftUi } from "./DraftUi.ts";
import { PauseUi } from "./PauseUi.ts";
import { VictoryUi } from "./VictoryUi.ts";
class UiManager {
  constructor(runtime, gameState, player, waves, draftSystem, weapon) {
    __publicField(this, "runtime");
    __publicField(this, "gameState");
    __publicField(this, "menuUi");
    __publicField(this, "hudUi");
    __publicField(this, "draftSystem");
    __publicField(this, "draftUi");
    __publicField(this, "pauseUi");
    __publicField(this, "victoryUi");
    __publicField(this, "draftLayerOpacity", 0);
    __publicField(this, "lastRealTimestamp", 0);
    this.runtime = runtime;
    this.gameState = gameState;
    this.draftSystem = draftSystem;
    this.draftUi = new DraftUi(runtime, gameState, draftSystem);
    this.menuUi = new MenuUi(runtime, gameState);
    this.hudUi = new HudUi(runtime, gameState, player, waves, weapon);
    this.pauseUi = new PauseUi(runtime, gameState);
    this.victoryUi = new VictoryUi(runtime, gameState, waves);
    this.gameState.subscribe(({ current }) => {
      this.syncGameLayers(current);
    });
  }
  reset() {
    this.draftLayerOpacity = 0;
    this.lastRealTimestamp = performance.now();
    this.hudUi.reset();
    this.draftUi.reset();
    this.pauseUi.reset();
    this.victoryUi.reset();
    this.syncGameLayers(this.gameState.current);
    const draftLayer = this.runtime.layout.getLayer(Config.Layers.UiDraft);
    if (draftLayer) {
      draftLayer.opacity = 0;
      draftLayer.isVisible = false;
      draftLayer.isInteractive = false;
    }
  }
  update(dt) {
    const now = performance.now();
    const realDt = this.lastRealTimestamp > 0 ? Math.min(0.1, (now - this.lastRealTimestamp) / 1e3) : 0;
    this.lastRealTimestamp = now;
    if (this.runtime.layout.name === Config.Layouts.Menu) {
      this.menuUi.update(dt);
      return;
    }
    if (this.runtime.layout.name === Config.Layouts.Game) {
      this.hudUi.update(dt, realDt);
      this.updateDraftDimmer(realDt);
      this.draftUi.update(realDt);
      this.pauseUi.update(dt, realDt);
      this.victoryUi.update(dt, realDt);
    }
  }
  updateDraftDimmer(realDt) {
    const draftLayer = this.runtime.layout.getLayer(Config.Layers.UiDraft);
    if (!draftLayer) return;
    const isDraft = this.gameState.is("WAVE_DRAFT");
    const isPaused = this.gameState.is("PAUSED");
    const hasCards = this.draftSystem.getOfferedCards().length > 0;
    const targetOpacity = isDraft || isPaused && hasCards ? 1 : 0;
    const fadeSpeed = 8;
    const factor = 1 - Math.exp(-fadeSpeed * realDt);
    this.draftLayerOpacity += (targetOpacity - this.draftLayerOpacity) * factor;
    if (Math.abs(targetOpacity - this.draftLayerOpacity) < 0.01) {
      this.draftLayerOpacity = targetOpacity;
    }
    draftLayer.opacity = this.draftLayerOpacity;
    draftLayer.isVisible = this.draftLayerOpacity > 0.01;
    draftLayer.isInteractive = isDraft;
  }
  syncGameLayers(state) {
    if (this.runtime.layout.name !== Config.Layouts.Game) return;
    const isPaused = state === "PAUSED";
    const showHud = isPaused || state === "WAVE_COMBAT" || state === "WAVE_PREP" || state === "WAVE_DRAFT";
    const showEnd = state === "GAME_OVER" || state === "VICTORY";
    this.setLayerState(Config.Layers.UiHud, showHud);
    this.setLayerState(Config.Layers.UiEnd, showEnd);
  }
  setLayerState(layerName, visible) {
    const layer = this.runtime.layout.getLayer(layerName);
    if (!layer) return;
    layer.isVisible = visible;
    layer.isInteractive = visible;
  }
}
export {
  UiManager
};
