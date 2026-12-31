import { Config } from "../Core/Config.ts";
import { GameState } from "../Core/GameState.ts";
import { AudioSystem } from "../Core/AudioSystem.ts";

const PARALLAX_OFFSET_X = 28; // Максимальный сдвиг камеры по X (в пикселях)
const PARALLAX_OFFSET_Y = 18; // Максимальный сдвиг камеры по Y (в пикселях)
const PARALLAX_SMOOTHNESS = 7; // Плавность догоняния курсора

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function lerp(start: number, end: number, t: number): number {
	return start + (end - start) * clamp(t, 0, 1);
}

export class MenuUi {
	private runtime: IRuntime;
	private gameState: GameState;
	private audio: AudioSystem;
	private pulseTime: number = 0;

	private baseScrollX: number | null = null;
	private baseScrollY: number | null = null;
	private pendingStart: boolean = false;
	private menuVisibleTime: number = 0;
	private static readonly START_DELAY = 0;

	constructor(runtime: IRuntime, gameState: GameState, audio: AudioSystem) {
		this.runtime = runtime;
		this.gameState = gameState;
		this.audio = audio;
		this.bindInput();
	}

	private bindInput(): void {
		this.runtime.addEventListener("pointerdown", () => {
			this.tryStartGame();
		});

		this.runtime.addEventListener("keydown", (e) => {
			if (e.repeat) return;
			this.tryStartGame();
		});
	}

	private tryStartGame(): void {
		if (this.pendingStart) return;
		if (!this.gameState.is("MENU")) return;
		if (this.runtime.layout.name !== Config.Layouts.Menu) return;
		if (this.menuVisibleTime < MenuUi.START_DELAY) return;

		this.audio.playUiClick();
		this.pendingStart = true;
	}

	public update(dt: number): void {
		const layout = this.runtime.layout;
		if (layout.name !== Config.Layouts.Menu) {
			this.baseScrollX = null;
			this.baseScrollY = null;
			this.pendingStart = false;
			this.menuVisibleTime = 0;
			return;
		}

		this.menuVisibleTime += dt;

		// Отложенный переход на Game в тике движка (вне обработчика pointerdown/keydown)
		if (this.pendingStart) {
			this.pendingStart = false;
			this.gameState.gameStartedViaMenu = true;
			this.runtime.goToLayout(Config.Layouts.Game);
			return;
		}

		// Запоминаем стартовый центр камеры на лэйауте Menu
		if (this.baseScrollX === null || this.baseScrollY === null) {
			this.baseScrollX = layout.scrollX;
			this.baseScrollY = layout.scrollY;
		}

		this.updateCameraParallax(layout, dt);
		this.updateStartTextPulse(dt);
	}

	private updateCameraParallax(layout: ILayout, dt: number): void {
		const mouse = this.runtime.mouse;
		const layer = layout.getLayer(Config.Layers.MenuMain);
		if (!mouse || !layer || this.baseScrollX === null || this.baseScrollY === null) return;

		const vw = this.runtime.viewportWidth;
		const vh = this.runtime.viewportHeight;
		if (vw <= 0 || vh <= 0) return;

		const layerRef = Config.Layers.MenuMain as unknown as number;
		const normX = clamp((mouse.getMouseX(layerRef) / vw) * 2 - 1, -1, 1);
		const normY = clamp((mouse.getMouseY(layerRef) / vh) * 2 - 1, -1, 1);

		const targetX = this.baseScrollX + normX * PARALLAX_OFFSET_X;
		const targetY = this.baseScrollY + normY * PARALLAX_OFFSET_Y;

		const factor = 1 - Math.exp(-PARALLAX_SMOOTHNESS * dt);
		const nextX = lerp(layout.scrollX, targetX, factor);
		const nextY = lerp(layout.scrollY, targetY, factor);

		layout.scrollTo(nextX, nextY);
	}

	private updateStartTextPulse(dt: number): void {
		const startText = this.runtime.objects.MenuStartText?.getFirstInstance();
		if (!startText) return;

		this.pulseTime += dt;
		startText.opacity = 0.55 + Math.sin(this.pulseTime * 3.5) * 0.45;
	}
}
