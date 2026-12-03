import { Config } from "./Config.ts";

export const GameStatesConfig = {
	MENU: { timeScale: Config.TimeScale.Default },
	INIT: { timeScale: Config.TimeScale.Default },
	WAVE_COMBAT: { timeScale: Config.TimeScale.Default },
	WAVE_DRAFT: { timeScale: Config.TimeScale.Draft },
	WAVE_PREP: { timeScale: Config.TimeScale.Default },
	PAUSED: { timeScale: Config.TimeScale.Paused },
	GAME_OVER: { timeScale: Config.TimeScale.Default },
	VICTORY: { timeScale: Config.TimeScale.Default },
} as const;

export type GameStateId = keyof typeof GameStatesConfig;

export interface StateChangeContext {
	current: GameStateId;
	previous: GameStateId | null;
}

export type StateChangeListener = (ctx: StateChangeContext) => void;

export class GameState {
	private currentState: GameStateId;
	private previousState: GameStateId | null = null;
	private listeners: Set<StateChangeListener> = new Set();
	private timeScaleOverrides: Map<GameStateId, number> = new Map();
	private runtime?: IRuntime;
	private _gameStartedViaMenu: boolean = false;

	public get gameStartedViaMenu(): boolean { return this._gameStartedViaMenu; }
	public set gameStartedViaMenu(v: boolean) { this._gameStartedViaMenu = v; }

	constructor(initialState: GameStateId = Config.InitialState, runtime?: IRuntime) {
		this.currentState = initialState;
		this.runtime = runtime;
		this.applyTimeScale(this.currentState);
	}

	public bindRuntime(runtime: IRuntime): void {
		this.runtime = runtime;
		this.applyTimeScale(this.currentState);
	}

	public get current(): GameStateId {
		return this.currentState;
	}

	public get previous(): GameStateId | null {
		return this.previousState;
	}

	public is(...states: GameStateId[]): boolean {
		return states.includes(this.currentState);
	}

	public set(nextState: GameStateId, force = false): void {
		if (!force && this.currentState === nextState) {
			return;
		}

		this.previousState = this.currentState;
		this.currentState = nextState;

		this.applyTimeScale(nextState);

		const payload: StateChangeContext = {
			current: this.currentState,
			previous: this.previousState,
		};

		for (const listener of this.listeners) {
			listener(payload);
		}
	}

	public subscribe(listener: StateChangeListener): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	/** Безопасное переопределение timeScale в рантайме без мутации конфига */
	public setStateTimeScale(state: GameStateId, timeScale: number): void {
		this.timeScaleOverrides.set(state, timeScale);
		if (this.currentState === state) {
			this.applyTimeScale(state);
		}
	}

	private applyTimeScale(state: GameStateId): void {
		if (!this.runtime) return;
		this.runtime.timeScale =
			this.timeScaleOverrides.get(state) ?? GameStatesConfig[state].timeScale;
	}
}