var __defProp = Object.defineProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);
import { Config } from "./Config.ts";
const GameStatesConfig = {
  MENU: { timeScale: Config.TimeScale.Default },
  INIT: { timeScale: Config.TimeScale.Default },
  WAVE_COMBAT: { timeScale: Config.TimeScale.Default },
  WAVE_DRAFT: { timeScale: Config.TimeScale.Draft },
  WAVE_PREP: { timeScale: Config.TimeScale.Default },
  PAUSED: { timeScale: Config.TimeScale.Paused },
  GAME_OVER: { timeScale: Config.TimeScale.Default },
  VICTORY: { timeScale: Config.TimeScale.Default }
};
class GameState {
  constructor(initialState = Config.InitialState, runtime) {
    __publicField(this, "currentState");
    __publicField(this, "previousState", null);
    __publicField(this, "listeners", /* @__PURE__ */ new Set());
    __publicField(this, "timeScaleOverrides", /* @__PURE__ */ new Map());
    __publicField(this, "runtime");
    __publicField(this, "_gameStartedViaMenu", false);
    this.currentState = initialState;
    this.runtime = runtime;
    this.applyTimeScale(this.currentState);
  }
  get gameStartedViaMenu() {
    return this._gameStartedViaMenu;
  }
  set gameStartedViaMenu(v) {
    this._gameStartedViaMenu = v;
  }
  bindRuntime(runtime) {
    this.runtime = runtime;
    this.applyTimeScale(this.currentState);
  }
  get current() {
    return this.currentState;
  }
  get previous() {
    return this.previousState;
  }
  is(...states) {
    return states.includes(this.currentState);
  }
  set(nextState, force = false) {
    if (!force && this.currentState === nextState) {
      return;
    }
    this.previousState = this.currentState;
    this.currentState = nextState;
    this.applyTimeScale(nextState);
    const payload = {
      current: this.currentState,
      previous: this.previousState
    };
    for (const listener of this.listeners) {
      listener(payload);
    }
  }
  subscribe(listener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  /** Безопасное переопределение timeScale в рантайме без мутации конфига */
  setStateTimeScale(state, timeScale) {
    this.timeScaleOverrides.set(state, timeScale);
    if (this.currentState === state) {
      this.applyTimeScale(state);
    }
  }
  applyTimeScale(state) {
    if (!this.runtime) return;
    this.runtime.timeScale = this.timeScaleOverrides.get(state) ?? GameStatesConfig[state].timeScale;
  }
}
export {
  GameState,
  GameStatesConfig
};
