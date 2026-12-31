import { GameState } from "../Core/GameState.ts";
import { getBounds } from "../Core/Collision.ts";
import { BossSystem } from "../Systems/Boss.ts";

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function lerp(start: number, end: number, t: number): number {
	return start + (end - start) * clamp(t, 0, 1);
}

/** Плавный переход: 1.0 (лёгкий красный) -> 0.0 (сильный насыщенный красный) */
function getBossHpColor(ratio: number): [number, number, number] {
	const r = clamp(ratio, 0, 1);
	const lightRed: [number, number, number] = [1.0, 0.52, 0.52];
	const deepRed: [number, number, number] = [0.85, 0.05, 0.05];

	return [
		lerp(deepRed[0], lightRed[0], r),
		lerp(deepRed[1], lightRed[1], r),
		lerp(deepRed[2], lightRed[2], r),
	];
}

export class BossUi {
	private runtime: IRuntime;
	private gameState: GameState;
	private bossSystem: BossSystem;

	private hpBg: IWorldInstance | null = null;
	private hpBar: IWorldInstance | null = null;
	private nameText: ITextInstance | null = null;

	private readonly barHeight: number = 15;
	private displayRatio: number = 1;
	private currentOpacity: number = 0;

	constructor(runtime: IRuntime, gameState: GameState, bossSystem: BossSystem) {
		this.runtime = runtime;
		this.gameState = gameState;
		this.bossSystem = bossSystem;
	}

	public reset(): void {
		this.displayRatio = 1;
		this.currentOpacity = 0;

		this.hpBg = this.getFirstObject("BossHpBg");
		this.hpBar = this.getFirstObject("BossHpBar");
		this.nameText = this.getFirstObject("BossNameText") as ITextInstance | null;

		if (this.nameText) {
			this.nameText.text = "МЯСНИК";
		}

		this.applyVisibility(false);
	}

	public update(dt: number): void {
		const isVisibleState =
			this.bossSystem.isAlive() &&
			this.gameState.is("WAVE_COMBAT", "WAVE_DRAFT", "WAVE_PREP");

		const targetOpacity = isVisibleState
			? this.gameState.is("WAVE_DRAFT")
				? 0.3
				: 1
			: 0;

		const safeDt = dt > 0 ? dt : 0.016;
		this.currentOpacity = lerp(
			this.currentOpacity,
			targetOpacity,
			1 - Math.exp(-12 * safeDt)
		);

		if (this.currentOpacity < 0.02) {
			this.applyVisibility(false);
			return;
		}

		this.applyVisibility(true);

		const actualRatio = this.bossSystem.getHpRatio();
		this.displayRatio = lerp(
			this.displayRatio,
			actualRatio,
			1 - Math.exp(-14 * safeDt)
		);

		const vw = this.runtime.viewportWidth;
		const vh = this.runtime.viewportHeight;
		const centerX = vw * 0.5;
		// Прижимаем в самый низ экрана (нижний край ровно на vh)
		const barCenterY = vh - this.barHeight * 0.5;

		if (this.hpBg) {
			this.hpBg.width = vw;
			this.hpBg.height = this.barHeight;
			this.alignCenter(this.hpBg, centerX, barCenterY);
			this.hpBg.opacity = this.currentOpacity * 0.75;
		}

		if (this.hpBar) {
			const currentWidth = vw * this.displayRatio;
			this.hpBar.isVisible = currentWidth > 1;
			if (this.hpBar.isVisible) {
				this.hpBar.width = currentWidth;
				this.hpBar.height = this.barHeight;
				this.alignCenter(this.hpBar, centerX, barCenterY);
				this.hpBar.opacity = this.currentOpacity;
				this.hpBar.colorRgb = getBossHpColor(this.displayRatio);
			}
		}

		if (this.nameText) {
			this.nameText.text = this.bossSystem.isEnragedPhase()
				? "МЯСНИК — ЯРОСТЬ"
				: "МЯСНИК";
			const textCenterY = vh - this.barHeight - 16;
			this.alignCenter(this.nameText, centerX, textCenterY);
			this.nameText.opacity = this.currentOpacity;
		}
	}

	private alignCenter(inst: IWorldInstance, targetX: number, targetY: number): void {
		const b = getBounds(inst);
		const cx = (b.left + b.right) * 0.5;
		const cy = (b.top + b.bottom) * 0.5;
		inst.x += targetX - cx;
		inst.y += targetY - cy;
	}

	private applyVisibility(visible: boolean): void {
		if (this.hpBg) this.hpBg.isVisible = visible;
		if (this.hpBar) this.hpBar.isVisible = visible;
		if (this.nameText) this.nameText.isVisible = visible;
	}

	private getFirstObject(name: string): IWorldInstance | null {
		const map = this.runtime.objects as unknown as Record<
			string,
			{ getFirstInstance?: () => IWorldInstance | null } | undefined
		>;
		return map[name]?.getFirstInstance?.() ?? null;
	}
}