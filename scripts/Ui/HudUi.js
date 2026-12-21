import { GameState } from "../Core/GameState.js";
import { PlayerSystem } from "../Systems/Player.js";
import { WaveSystem } from "../Systems/Waves.js";
import { WeaponSystem } from "../Systems/Weapon.js";

const FADABLE_HUD_OBJECTS = [
	"HudHpText",
	"HudAmmoText",
	"HudWaveText",
	"HudZombiesText",
	"HudTimerText",
];

const HUD_FADE_SPEED = 10;

function clamp(value, min, max) {
	return Math.max(min, Math.min(max, value));
}

function lerp(start, end, t) {
	return start + (end - start) * clamp(t, 0, 1);
}

export class HudUi {
	constructor(runtime, gameState, player, waves, weapon) {
		this.runtime = runtime;
		this.gameState = gameState;
		this.player = player;
		this.waves = waves;
		this.weapon = weapon;

		this.lastHp = -1;
		this.lastAmmoText = "";
		this.lastWaveText = "";
		this.lastZombies = -1;
		this.lastTimerText = "";
		this.lastStatusText = "";
		this.fadableOpacity = 1;
		this.warnedMissing = new Set();
	}

	reset() {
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

	update(_dt, realDt = 0) {
		this.syncHp();
		this.syncAmmo();
		this.syncWave();
		this.syncZombies();
		this.syncTimer();
		this.syncStatusBanner();
		this.updateDraftFade(realDt);
	}

	getWorldObject(name) {
		const objectsMap = this.runtime.objects;
		const inst = objectsMap[name]?.getFirstInstance?.() ?? null;
		if (!inst && !this.warnedMissing.has(name)) {
			this.warnedMissing.add(name);
			console.warn(`[HudUi] Объект "${name}" не найден на лэйауте Game!`);
		}
		return inst;
	}

	getTextObject(name) {
		return this.getWorldObject(name);
	}

	updateDraftFade(realDt) {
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

	applyFadableOpacity(opacity) {
		const visible = opacity > 0.01;
		for (const name of FADABLE_HUD_OBJECTS) {
			const obj = this.getWorldObject(name);
			if (!obj) continue;
			obj.opacity = opacity;
			obj.isVisible = visible;
		}
	}

	syncHp() {
		const currentHp = this.player.getHp();
		if (currentHp === this.lastHp) return;

		const hpText = this.getTextObject("HudHpText");
		if (!hpText) return;

		this.lastHp = currentHp;
		hpText.text = `HP: ${currentHp}`;
	}

	syncAmmo() {
		const text = this.weapon.isReloading()
			? "Перезарядка..."
			: `${this.weapon.getAmmo()}/${this.weapon.getMaxAmmo()}`;

		if (text === this.lastAmmoText) return;

		const ammoText = this.getTextObject("HudAmmoText");
		if (!ammoText) return;

		this.lastAmmoText = text;
		ammoText.text = text;
	}

	syncWave() {
		const text = `Волна: ${this.waves.getCurrentWaveNumber()}/${this.waves.getTotalWaves()}`;
		if (text === this.lastWaveText) return;

		const waveText = this.getTextObject("HudWaveText");
		if (!waveText) return;

		this.lastWaveText = text;
		waveText.text = text;
	}

	syncZombies() {
		const alive = this.waves.getAliveZombies();
		if (alive === this.lastZombies) return;

		const zombiesText = this.getTextObject("HudZombiesText");
		if (!zombiesText) return;

		this.lastZombies = alive;
		zombiesText.text = `Зомби: ${alive}`;
	}

	syncTimer() {
		const formatted = this.formatRunTime(this.waves.getRunTime());
		if (formatted === this.lastTimerText) return;

		const timerText = this.getTextObject("HudTimerText");
		if (!timerText) return;

		this.lastTimerText = formatted;
		timerText.text = formatted;
	}

	syncStatusBanner() {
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
	formatRunTime(totalSeconds) {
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