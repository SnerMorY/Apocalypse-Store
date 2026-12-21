import { Config } from "../Core/Config.js";
import { GameState } from "../Core/GameState.js";

const PARALLAX_OFFSET_X = 28; // Максимальный сдвиг камеры по X (в пикселях)
const PARALLAX_OFFSET_Y = 18; // Максимальный сдвиг камеры по Y (в пикселях)
const PARALLAX_SMOOTHNESS = 7; // Плавность догоняния курсора

function clamp(value, min, max) {
	return Math.max(min, Math.min(max, value));
}

function lerp(start, end, t) {
	return start + (end - start) * clamp(t, 0, 1);
}

export class MenuUi {
	constructor(runtime, gameState) {
		this.runtime = runtime;
		this.gameState = gameState;
		this.pulseTime = 0;
		this.baseScrollX = null;
		this.baseScrollY = null;
		this.pendingStart = false;
		this.menuVisibleTime = 0;

		this.bindInput();
	}

	static START_DELAY = 0.5; // Секунд, пока меню «не готово» к старту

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
		if (this.menuVisibleTime < MenuUi.START_DELAY) return;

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

	updateCameraParallax(layout, dt) {
		const mouse = this.runtime.mouse;
		const layer = layout.getLayer(Config.Layers.MenuMain);
		if (!mouse || !layer || this.baseScrollX === null || this.baseScrollY === null) return;

		const vw = this.runtime.viewportWidth;
		const vh = this.runtime.viewportHeight;
		if (vw <= 0 || vh <= 0) return;

		const layerRef = Config.Layers.MenuMain;
		const normX = clamp((mouse.getMouseX(layerRef) / vw) * 2 - 1, -1, 1);
		const normY = clamp((mouse.getMouseY(layerRef) / vh) * 2 - 1, -1, 1);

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
}