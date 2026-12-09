import { Config } from "../Core/Config.ts";
import { GameState } from "../Core/GameState.ts";
import { WaveSystem } from "../Systems/Waves.ts";

const RESTART_HOLD_TIME = 1.0; // секунд удержания R для рестарта
const LAYER_FADE_SPEED = 8;

// Прогресс-бар перезапуска (спрайт-объекты на UI_End, растёт прямо на месте текста)
const BAR_WIDTH = 280;
const BAR_HEIGHT = 14;
const BAR_CENTER_X = 427;
const BAR_CENTER_Y = 340; // центр текста VictoryRestart (227+400/2, 320+40/2)
const REVEAL_SPEED = 18;  // скорость выцветания текста / появления полосы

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

	private barBg: IWorldInstance | null = null;
	private barFill: IWorldInstance | null = null;

	private rHeld: boolean = false;
	private rHoldTime: number = 0;
	private holdProgress: number = 0; // 0..1 — насколько заполнена полоса (не сбрасывается при отпускании, чтобы полоса плавно ушла)
	private reveal: number = 0;        // 0 = текст виден/полоса скрыта, 1 = полоса видна/текст скрыт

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
		this.destroyBarSprites();
		this.reveal = 0;
		this.holdProgress = 0;
		this.hardHideLayer();
		this.layerOpacity = 0;
	}

	public update(_dt: number, realDt: number): void {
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

		// Заголовок и статистика
		this.syncTitle(isVictory);
		this.syncStats();

		// Логика удержания R: текст плавно выцветает, на его месте появляется полоса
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
		if (Math.abs(targetReveal - this.reveal) < 0.001) this.reveal = targetReveal;
		this.applyRestartVisuals();
	}

	private ensureInitialized(): void {
		if (this.initialized) return;
		this.initialized = true;

		this.titleObj = this.getTextObj("VictoryTitle");
		this.statsObj = this.getTextObj("VictoryStats");
		this.restartObj = this.getTextObj("VictoryRestart");
		this.createBarSprites();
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

	private syncTitle(isVictory: boolean): void {
		if (!this.titleObj) return;

		const text = isVictory ? "ПОБЕДА" : "ПОРАЖЕНИЕ";
		// Базовый цвет текста в layout — белый, цвет задаём тинтом (мультипликативный)
		const color = isVictory ? [0.4, 0.9, 0.4] as [number, number, number] : [0.9, 0.4, 0.4] as [number, number, number];

		if (this.titleObj.text !== text) {
			this.titleObj.text = text;
		}
		this.titleObj.colorRgb = color;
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

	private createBarSprites(): void {
		if (this.barBg || this.barFill) return;

		const cls = this.runtime.objects.DraftTimerFill as
			| { createInstance?: (layer: string, x: number, y: number) => IWorldInstance }
			| undefined;
		if (!cls || typeof cls.createInstance !== "function") {
			console.warn('[VictoryUi] Не создан прогресс-бар: отсутствует тип DraftTimerFill.');
			return;
		}

		// Фон — серый
		try {
			this.barBg = cls.createInstance(Config.Layers.UiEnd, BAR_CENTER_X, BAR_CENTER_Y);
			this.barBg.width = BAR_WIDTH;
			this.barBg.height = BAR_HEIGHT;
			this.barBg.colorRgb = [0.33, 0.33, 0.36];
			this.barBg.opacity = 0;
			this.barBg.isVisible = false;
		} catch (e) {
			console.warn("[VictoryUi] Не удалось создать фон полосы", e);
			this.barBg = null;
		}

		// Заполнение — белое
		try {
			this.barFill = cls.createInstance(Config.Layers.UiEnd, BAR_CENTER_X, BAR_CENTER_Y);
			this.barFill.width = 1;
			this.barFill.height = BAR_HEIGHT;
			this.barFill.colorRgb = [1, 1, 1];
			this.barFill.opacity = 0;
			this.barFill.isVisible = false;
		} catch (e) {
			console.warn("[VictoryUi] Не удалось создать заполнение полосы", e);
			this.barFill = null;
		}
	}

	private destroyBarSprites(): void {
		try { this.barBg?.destroy(); } catch {}
		try { this.barFill?.destroy(); } catch {}
		this.barBg = null;
		this.barFill = null;
	}

	private applyRestartVisuals(): void {
		const barVisible = this.reveal > 0.02;

		// Текст плавно выцветает, пока полоса появляется (и наоборот)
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

	private bindInput(): void {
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
				// Не сбрасываем holdProgress: полоса плавно исчезает вместе с выцветанием текста
				this.rHeld = false;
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
