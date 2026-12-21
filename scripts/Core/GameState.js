import { Config } from "./Config.js";

export const GameStatesConfig = {
	MENU: { timeScale: Config.TimeScale.Default },
	INIT: { timeScale: Config.TimeScale.Default },
	WAVE_COMBAT: { timeScale: Config.TimeScale.Default },
	WAVE_DRAFT: { timeScale: Config.TimeScale.Draft },
	WAVE_PREP: { timeScale: Config.TimeScale.Default },
	PAUSED: { timeScale: Config.TimeScale.Paused },
	GAME_OVER: { timeScale: Config.TimeScale.Default },
	VICTORY: { timeScale: Config.TimeScale.Default },
};

export class GameState {
	constructor(initialState = Config.InitialState, runtime) {
		this.currentState = initialState;
		this.previousState = null;
		this.listeners = new Set();
		this.timeScaleOverrides = new Map();
		this.runtime = runtime;
		this._gameStartedViaMenu = false;
		this.applyTimeScale(this.currentState);
	}

	get gameStartedViaMenu() { return this._gameStartedViaMenu; }
	set gameStartedViaMenu(v) { this._gameStartedViaMenu = v; }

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
			previous: this.previousState,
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
		this.runtime.timeScale =
			this.timeScaleOverrides.get(state) ?? GameStatesConfig[state].timeScale;
	}
}