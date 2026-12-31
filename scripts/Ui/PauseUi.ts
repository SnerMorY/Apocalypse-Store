import { Config } from "../Core/Config.ts";
import { GameState, GameStateId } from "../Core/GameState.ts";
import { AudioSystem } from "../Core/AudioSystem.ts";

// Состояния, из которых вообще можно поставить игру на паузу
const PAUSABLE_STATES: GameStateId[] = ["WAVE_COMBAT", "WAVE_PREP", "WAVE_DRAFT"];

const MENU_FADE_SPEED = 10;   // Скорость затухания/появления меню
const ITEM_HOVER_SPEED = 14;  // Скорость анимации наведения
const ITEM_HOVER_SCALE = 1.06;

const ITEM_BASE_COLOR: [number, number, number] = [0.85, 0.85, 0.85];
const ITEM_HOVER_COLOR: [number, number, number] = [1, 1, 1];

interface PauseItemSlot {
	objectName: string;
	instance: ITextInstance;
	baseX: number;
	baseY: number;
	baseWidth: number;
	baseHeight: number;
	currentScale: number;
	isHovered: boolean;
}

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function lerp(start: number, end: number, t: number): number {
	return start + (end - start) * clamp(t, 0, 1);
}

/**
 * Меню паузы (ESC / P).
 *
 * Отдельные состояния игры (WAVE_COMBAT / WAVE_PREP / WAVE_DRAFT) переводит
 * в PAUSED (timeScale = 0 — мир замирает), показывает слой UI_Pause
 * и анимирует меню на реальном времени (realDt), как это делает DraftUi.
 */
export class PauseUi {
	private runtime: IRuntime;
	private gameState: GameState;
	private audio: AudioSystem;

	private layerOpacity: number = 0;
	private initialized: boolean = false;
	private isBound: boolean = false;
	private pendingLayout: string | null = null;

	private resumeItem: PauseItemSlot | null = null;
	private restartItem: PauseItemSlot | null = null;
	private menuItem: PauseItemSlot | null = null;

	constructor(runtime: IRuntime, gameState: GameState, audio: AudioSystem) {
		this.runtime = runtime;
		this.gameState = gameState;
		this.audio = audio;
		this.bindInput();
	}

	public reset(): void {
		this.hardHideLayer();
		this.layerOpacity = 0;
		this.initialized = false;
		this.resumeItem = null;
		this.restartItem = null;
		this.menuItem = null;
	}

	public update(_dt: number, realDt: number): void {
		if (this.pendingLayout) {
			const target = this.pendingLayout;
			this.pendingLayout = null;
			this.runtime.goToLayout(target);
			if (target === Config.Layouts.Menu) {
				this.gameState.set("MENU");
			}
			return;
		}

		// Отложенная смена лэйаута (чтобы текущее pointerdown-событие завершилось до перехода)
		if (this.pendingLayout) {
			const target = this.pendingLayout;
			this.pendingLayout = null;
			this.runtime.goToLayout(target);
			return;
		}

		this.ensureInitialized();

		const isPaused = this.gameState.is("PAUSED");
		const targetOpacity = isPaused ? 1 : 0;

		// Плавное появление/скрытие всего меню через opacity слоя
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

		// Hover-анимация пунктов меню
		const hoverFactor = 1 - Math.exp(-ITEM_HOVER_SPEED * Math.max(realDt, 0));
		for (const item of this.activeItems()) {
			const hovered = isPaused && this.isPointerOver(item);
			if (hovered && !item.isHovered) {
				this.audio.playUiHover();
			}
			item.isHovered = hovered;
			item.currentScale = lerp(item.currentScale, hovered ? ITEM_HOVER_SCALE : 1, hoverFactor);
			item.instance.colorRgb = hovered ? ITEM_HOVER_COLOR : ITEM_BASE_COLOR;
			this.applyItemTransform(item);
		}
	}

	// --- Инициализация инстансов с лэйаута ---

	private ensureInitialized(): void {
		if (this.initialized) return;
		this.initialized = true;

		this.resumeItem = this.resolveItem("PauseResume");
		this.restartItem = this.resolveItem("PauseRestart");
		this.menuItem = this.resolveItem("PauseMenu");
	}

	private resolveItem(objectName: string): PauseItemSlot | null {
		const objectsMap = this.runtime.objects as unknown as Record<
			string,
			{ getFirstInstance?: () => IWorldInstance | null } | undefined
		>;
		const inst = objectsMap[objectName]?.getFirstInstance?.() ?? null;
		if (!inst) {
			console.warn(`[PauseUi] Не найден инстанс "${objectName}" на лэйауте Game!`);
			return null;
		}

		return {
			objectName,
			instance: inst as ITextInstance,
			baseX: inst.x,
			baseY: inst.y,
			baseWidth: inst.width,
			baseHeight: inst.height,
			currentScale: 1,
			isHovered: false,
		};
	}

	private activeItems(): PauseItemSlot[] {
		return [this.resumeItem, this.restartItem, this.menuItem].filter(
			(item): item is PauseItemSlot => item !== null
		);
	}

	private applyItemTransform(item: PauseItemSlot): void {
		item.instance.width = item.baseWidth * item.currentScale;
		item.instance.height = item.baseHeight * item.currentScale;

		// Масштабирование относительно центра
		const cx = item.baseX + item.baseWidth / 2;
		const cy = item.baseY + item.baseHeight / 2;
		item.instance.x = cx - item.instance.width / 2;
		item.instance.y = cy - item.instance.height / 2;
	}

	// --- Ввод ---

	private bindInput(): void {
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
				this.audio.playUiClick();
				this.goToMainMenu();
			} else if (this.restartItem && this.isPointerOver(this.restartItem)) {
				this.audio.playUiClick();
				this.restartGame();
			} else if (this.resumeItem && this.isPointerOver(this.resumeItem)) {
				this.audio.playUiClick();
				this.resume();
			}
		});
	}

	private isPointerOver(item: PauseItemSlot): boolean {
		const mouse = this.runtime.mouse;
		if (!mouse) return false;

		const mx = mouse.getMouseX(Config.Layers.UiPause);
		const my = mouse.getMouseY(Config.Layers.UiPause);
		return item.instance.containsPoint(mx, my);
	}

	// --- Действия ---

	private togglePause(): void {
		if (this.gameState.is("PAUSED")) {
			this.resume();
		} else if (PAUSABLE_STATES.includes(this.gameState.current)) {
			this.gameState.set("PAUSED");
		}
	}

	private resume(): void {
		const previous = this.gameState.previous;
		const target: GameStateId =
			previous && PAUSABLE_STATES.includes(previous) ? previous : "WAVE_COMBAT";
		this.gameState.set(target);
	}

	/** Перезапуск забега через штатную цепочку INIT -> reset систем -> WAVE_COMBAT */
	private restartGame(): void {
		this.hardHideLayer();
		this.initialized = false;
		this.gameState.set("INIT");
	}

		private goToMainMenu(): void {
		this.hardHideLayer();
		this.initialized = false;
		this.pendingLayout = Config.Layouts.Menu;
	}

	private hardHideLayer(): void {
		const layer = this.runtime.layout?.getLayer(Config.Layers.UiPause);
		if (!layer) return;

		layer.opacity = 0;
		layer.isVisible = false;
		layer.isInteractive = false;
	}
}
