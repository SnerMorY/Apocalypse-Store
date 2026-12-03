import { GameState } from "../Core/GameState.ts";
import { PlayerSystem } from "../Systems/Player.ts";
import { WaveSystem } from "../Systems/Waves.ts";
import { WeaponSystem } from "../Systems/Weapon.ts";

const FADABLE_HUD_OBJECTS = [
	"HudHpText",
	"HudAmmoText",
	"HudWaveText",
	"HudZombiesText",
	"HudTimerText",
] as const;

const HUD_FADE_SPEED = 10;

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function lerp(start: number, end: number, t: number): number {
	return start + (end - start) * clamp(t, 0, 1);
}

export class HudUi {
	private runtime: IRuntime;
	private gameState: GameState;
	private player: PlayerSystem;
	private waves: WaveSystem;
	private weapon: WeaponSystem;

	private lastHp: number = -1;
	private lastAmmoText: string = "";
	private lastWaveText: string = "";
	private lastZombies: number = -1;
	private lastTimerText: string = "";
	private lastStatusText: string = "";
	private fadableOpacity: number = 1;
	private warnedMissing: Set<string> = new Set();

	constructor(
		runtime: IRuntime,
		gameState: GameState,
		player: PlayerSystem,
		waves: WaveSystem,
		weapon: WeaponSystem
	) {
		this.runtime = runtime;
		this.gameState = gameState;
		this.player = player;
		this.waves = waves;
		this.weapon = weapon;
	}

	public reset(): void {
		this.lastHp = -1;
		this.lastAmmoText = "";
		this.lastWaveText = "";
		this.lastZombies = -1;
		this.lastTimerText = "";
		this.lastStatusText = "";
		this.fadableOpacity = 1;
		this.warnedMissing.clear();
		this.applyFadableOpacity(1);
		this.update(0, 0);
	}

	public update(_dt: number, realDt: number = 0): void {
		this.syncHp();
		this.syncAmmo();
		this.syncWave();
		this.syncZombies();
		this.syncTimer();
		this.syncStatusBanner();
		this.updateDraftFade(realDt);
	}

	private getWorldObject(name: string): IWorldInstance | null {
		const objectsMap = this.runtime.objects as unknown as Record<
			string,
			{ getFirstInstance?: () => IWorldInstance | null } | undefined
		>;
		const inst = objectsMap[name]?.getFirstInstance?.() ?? null;
		if (!inst && !this.warnedMissing.has(name)) {
			this.warnedMissing.add(name);
			console.warn(`[HudUi] Объект "${name}" не найден на лэйауте Game!`);
		}
		return inst;
	}

	private getTextObject(name: string): ITextInstance | null {
		return this.getWorldObject(name) as ITextInstance | null;
	}

	private updateDraftFade(realDt: number): void {
		const targetOpacity = this.gameState.is("WAVE_DRAFT") ? 0 : 1;

		if (realDt <= 0) {
			this.fadableOpacity = targetOpacity;
		} else {
			const factor = 1 - Math.exp(-HUD_FADE_SPEED * realDt);
			this.fadableOpacity = lerp(this.fadableOpacity, targetOpacity, factor);
			if (Math.abs(targetOpacity - this.fadableOpacity) < 0.01) {
				this.fadableOpacity = targetOpacity;
			}
		}

		this.applyFadableOpacity(this.fadableOpacity);
	}

	private applyFadableOpacity(opacity: number): void {
		const visible = opacity > 0.01;
		for (const name of FADABLE_HUD_OBJECTS) {
			const obj = this.getWorldObject(name);
			if (!obj) continue;
			obj.opacity = opacity;
			obj.isVisible = visible;
		}
	}

	private syncHp(): void {
		const currentHp = this.player.getHp();
		if (currentHp === this.lastHp) return;

		const hpText = this.getTextObject("HudHpText");
		if (!hpText) return;

		this.lastHp = currentHp;
		hpText.text = `HP: ${currentHp}`;
	}

	private syncAmmo(): void {
		const text = this.weapon.isReloading()
			? "Перезарядка..."
			: `${this.weapon.getAmmo()}/${this.weapon.getMaxAmmo()}`;

		if (text === this.lastAmmoText) return;

		const ammoText = this.getTextObject("HudAmmoText");
		if (!ammoText) return;

		this.lastAmmoText = text;
		ammoText.text = text;
	}

	private syncWave(): void {
		const text = `Волна: ${this.waves.getCurrentWaveNumber()}/${this.waves.getTotalWaves()}`;
		if (text === this.lastWaveText) return;

		const waveText = this.getTextObject("HudWaveText");
		if (!waveText) return;

		this.lastWaveText = text;
		waveText.text = text;
	}

	private syncZombies(): void {
		const alive = this.waves.getAliveZombies();
		if (alive === this.lastZombies) return;

		const zombiesText = this.getTextObject("HudZombiesText");
		if (!zombiesText) return;

		this.lastZombies = alive;
		zombiesText.text = `Зомби: ${alive}`;
	}

	private syncTimer(): void {
		const formatted = this.formatRunTime(this.waves.getRunTime());
		if (formatted === this.lastTimerText) return;

		const timerText = this.getTextObject("HudTimerText");
		if (!timerText) return;

		this.lastTimerText = formatted;
		timerText.text = formatted;
	}

	private syncStatusBanner(): void {
		const statusText = this.getTextObject("HudStatusText");
		if (!statusText) return;

		let nextText = "";
		let visible = false;

		if (this.gameState.is("WAVE_DRAFT")) {
			nextText = "Выбор улучшения...";
			visible = true;
		} else if (this.gameState.is("WAVE_PREP")) {
			const seconds = Math.ceil(this.waves.getPrepTimeLeft());
			nextText = `Передышка: ${seconds} с`;
			visible = true;
		}

		statusText.opacity = 1;
		statusText.isVisible = visible;
		if (visible && nextText !== this.lastStatusText) {
			this.lastStatusText = nextText;
			statusText.text = nextText;
		}
	}

	/** Формат MM:SS; при достижении 1 часа — просто количество минут */
	private formatRunTime(totalSeconds: number): string {
		const safeSeconds = Math.max(0, Math.floor(totalSeconds));
		const totalMinutes = Math.floor(safeSeconds / 60);

		if (totalMinutes >= 60) {
			return `${totalMinutes} мин`;
		}

		const secs = safeSeconds % 60;
		const mm = String(totalMinutes).padStart(2, "0");
		const ss = String(secs).padStart(2, "0");
		return `${mm}:${ss}`;
	}
}