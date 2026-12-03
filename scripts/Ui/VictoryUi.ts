import { Config } from "../Core/Config.ts";
import { GameState } from "../Core/GameState.ts";
import { WaveSystem } from "../Systems/Waves.ts";

const RESTART_HOLD_TIME = 1.0; // секунд удержания R для рестарта
const LAYER_FADE_SPEED = 8;

function lerp(start: number, end: number, t: number): number {
	return start + (end - start) * Math.min(1, Math.max(0, t));
}

export class VictoryUi {
	private runtime: IRuntime;
	private gameState: GameState;
	private waves: WaveSystem;

	private layerOpacity: number = 0;
	private initialized: boolean = false;
	private isBound: boolean = false;

	private titleObj: ITextInstance | null = null;
	private statsObj: ITextInstance | null = null;
	private restartObj: ITextInstance | null = null;

	private rHeld: boolean = false;
	private rHoldTime: number = 0;

	constructor(runtime: IRuntime, gameState: GameState, waves: WaveSystem) {
		this.runtime = runtime;
		this.gameState = gameState;
		this.waves = waves;
		this.bindInput();
	}

	public reset(): void {
		this.rHeld = false;
		this.rHoldTime = 0;
		this.initialized = false;
		this.titleObj = null;
		this.statsObj = null;
		this.restartObj = null;
		this.hardHideLayer();
		this.layerOpacity = 0;
	}

	public update(_dt: number, realDt: number): void {
		this.ensureInitialized();

		const isVictory = this.gameState.is("VICTORY");
		const targetOpacity = isVictory ? 1 : 0;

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
			layer.isInteractive = isVictory;
		}

		if (!isVictory) return;

		// Обновляем статистику
		this.syncStats();

		// Логика удержания R
		if (this.rHeld) {
			this.rHoldTime += realDt;
			if (this.rHoldTime >= RESTART_HOLD_TIME) {
				this.restartGame();
			}
		}
	}

	private ensureInitialized(): void {
		if (this.initialized) return;
		this.initialized = true;

		this.titleObj = this.getTextObj("VictoryTitle");
		this.statsObj = this.getTextObj("VictoryStats");
		this.restartObj = this.getTextObj("VictoryRestart");
	}

	private getTextObj(name: string): ITextInstance | null {
		const objectsMap = this.runtime.objects as unknown as Record<
			string,
			{ getFirstInstance?: () => IWorldInstance | null } | undefined
		>;
		const inst = objectsMap[name]?.getFirstInstance?.() ?? null;
		if (!inst) {
			console.warn(`[VictoryUi] Не найден инстанс "${name}" на лэйауте Game!`);
			return null;
		}
		return inst as ITextInstance;
	}

	private syncStats(): void {
		if (!this.statsObj) return;

		const time = this.formatTime(this.waves.getRunTime());
		const killed = this.waves.getZombiesKilled();
		const wave = `${this.waves.getCurrentWaveNumber()}/${this.waves.getTotalWaves()}`;

		const text = `Время: ${time}\nУбито зомби: ${killed}\nВолна: ${wave}`;
		if (this.statsObj.text !== text) {
			this.statsObj.text = text;
		}
	}

	private formatTime(totalSeconds: number): string {
		const safe = Math.max(0, Math.floor(totalSeconds));
		const m = Math.floor(safe / 60);
		const s = safe % 60;
		return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
	}

	// --- Ввод ---

	private bindInput(): void {
		if (this.isBound) return;
		this.isBound = true;

		this.runtime.addEventListener("keydown", (e) => {
			if (this.runtime.layout.name !== Config.Layouts.Game) return;
			if (!this.gameState.is("VICTORY")) return;

			if (e.code === "KeyR") {
				this.rHeld = true;
				this.rHoldTime = 0;
			}
		});

		this.runtime.addEventListener("keyup", (e) => {
			if (e.code === "KeyR") {
				this.rHeld = false;
				this.rHoldTime = 0;
			}
		});
	}

	private restartGame(): void {
		this.hardHideLayer();
		this.initialized = false;
		this.gameState.set("INIT");
	}

	private hardHideLayer(): void {
		const layer = this.runtime.layout?.getLayer(Config.Layers.UiEnd);
		if (!layer) return;
		layer.opacity = 0;
		layer.isVisible = false;
		layer.isInteractive = false;
	}
}
