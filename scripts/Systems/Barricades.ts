import { Config } from "../Core/Config.ts";
import { GameState } from "../Core/GameState.ts";
import { getBounds } from "../Core/Collision.ts";
import { PlayerSystem } from "./Player.ts";
import { AudioSystem } from "../Core/AudioSystem.ts";

interface PlankVisual {
	instance: IWorldInstance;
	baseX: number;
	baseY: number;
	baseWidth: number;
	baseHeight: number;
	baseAngle: number;
	popTimer: number;
	popDuration: number;
	popScale: number;
}

type SkillCheckState = "waiting" | "active" | "missed" | "expired";

export interface BarricadeEntry {
	id: number;
	hitbox: IWorldInstance;
	planks: PlankVisual[];
	hp: number;
	maxHp: number;
	repairElapsed: number;
	lastHammerStep: number;
	shakeTimer: number;

	// Рандомный скилл-чек
	skillTriggerProgress: number;
	skillState: SkillCheckState;
	skillWindowTimer: number;
	missFlashTimer: number;

	// Серия починок
	streakCount: number;
	streakTimer: number;
}

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function lerp(start: number, end: number, t: number): number {
	return start + (end - start) * clamp(t, 0, 1);
}

export class BarricadesSystem {
	private runtime: IRuntime;
	private gameState: GameState;
	private playerSystem: PlayerSystem;
	private audio: AudioSystem;

	private barricades: BarricadeEntry[] = [];
	private repairBar: IWorldInstance | null = null;
	private repairBg: IWorldInstance | null = null;
	private skillPrompt: IWorldInstance | null = null;

	// Кэш базовых размеров полоски и подложки
	private uiSizesCached: boolean = false;
	private bgBaseWidth: number = 68;
	private bgBaseHeight: number = 10;
	private fillFullWidth: number = 62;
	private fillBaseHeight: number = 6;

	// Плавный цвет и высота заполнителя
	private currentBarColor: [number, number, number] = [1, 1, 1];
	private currentBarHeightScale: number = 1;

	private promptInstance: IWorldInstance | null = null;
	private promptCurrentOpacity: number = 0;
	private promptTargetOpacity: number = 0;

	private repairingId: number | null = null;
	private repairSpeedMultiplier: number = 1;
	private pulseTime: number = 0;
	private isBound: boolean = false;

	private onPlankNailedCallback?: (x: number, y: number, radius: number, force: number) => void;

	constructor(
		runtime: IRuntime,
		gameState: GameState,
		playerSystem: PlayerSystem,
		audio: AudioSystem
	) {
		this.runtime = runtime;
		this.gameState = gameState;
		this.playerSystem = playerSystem;
		this.audio = audio;

		this.bindSkillCheckInput();
	}

	public setOnPlankNailed(
		callback: (x: number, y: number, radius: number, force: number) => void
	): void {
		this.onPlankNailedCallback = callback;
	}

	public reset(): void {
		this.destroyPlanks();
		this.repairingId = null;
		this.repairSpeedMultiplier = 1;
		this.promptCurrentOpacity = 0;
		this.promptTargetOpacity = 0;
		this.pulseTime = 0;
		this.currentBarColor = [1, 1, 1];
		this.currentBarHeightScale = 1;

		const cfg = Config.Barricades;
		const hitboxes = this.getInstances(cfg.HitboxObjectName);

		this.repairBg = this.getFirstInstance(cfg.RepairBgObjectName);
		this.repairBar = this.getFirstInstance(cfg.RepairBarObjectName);
		this.skillPrompt = this.getFirstInstance(cfg.SkillPromptObjectName);
		this.promptInstance = this.getFirstInstance(cfg.PromptObjectName);

		if (!this.uiSizesCached) {
			if (this.repairBg) {
				this.bgBaseWidth = Math.max(8, this.repairBg.width);
				this.bgBaseHeight = Math.max(4, this.repairBg.height);
				this.fillFullWidth = Math.max(4, this.bgBaseWidth - cfg.RepairBarPaddingX * 2);
				this.fillBaseHeight = Math.max(2, this.bgBaseHeight - cfg.RepairBarPaddingY * 2);
				this.uiSizesCached = true;
			} else if (this.repairBar) {
				this.fillFullWidth = Math.max(4, this.repairBar.width);
				this.fillBaseHeight = Math.max(2, this.repairBar.height);
				this.uiSizesCached = true;
			}
		}

		if (this.repairBg) {
			this.repairBg.width = this.bgBaseWidth;
			this.repairBg.height = this.bgBaseHeight;
			this.repairBg.isVisible = false;
		}

		if (this.repairBar) {
			this.repairBar.width = this.fillFullWidth;
			this.repairBar.height = this.fillBaseHeight;
			this.repairBar.colorRgb = [1, 1, 1];
			this.repairBar.isVisible = false;
		}

		if (this.skillPrompt) {
			this.skillPrompt.isVisible = false;
		}

		if (this.promptInstance) {
			this.promptInstance.isVisible = false;
			this.promptInstance.opacity = 0;
		}

		this.barricades = hitboxes.map((hitbox, index) => {
			hitbox.isVisible = false;
			const planks = this.spawnPlanks(hitbox, cfg.PlanksCount);
			const entry: BarricadeEntry = {
				id: index,
				hitbox,
				planks,
				hp: cfg.MaxHp,
				maxHp: cfg.MaxHp,
				repairElapsed: 0,
				lastHammerStep: 0,
				shakeTimer: 0,
				skillTriggerProgress: this.rollSkillTriggerProgress(),
				skillState: "waiting",
				skillWindowTimer: 0,
				missFlashTimer: 0,
				streakCount: 0,
				streakTimer: 0,
			};
			this.updateBarricadeVisuals(entry, 0);
			return entry;
		});
	}

	/** Проверяется из Weapon.ts для блокировки стрельбы во время ремонта */
	public isRepairing(): boolean {
		return this.repairingId !== null;
	}

	public update(dt: number): void {
		this.pulseTime += dt;

		const playerHitbox = this.runtime.objects.PlayerHitbox.getFirstInstance();
		if (!playerHitbox || this.barricades.length === 0) {
			this.hidePrompt();
			this.hideRepairUi();
			this.updatePromptVisual(dt);
			return;
		}

		if (!this.gameState.is("WAVE_COMBAT", "WAVE_PREP")) {
			this.repairingId = null;
			this.hidePrompt();
			this.hideRepairUi();
			for (const b of this.barricades) {
				this.updateBarricadeVisuals(b, dt);
			}
			this.updatePromptVisual(dt);
			return;
		}

		this.updateRepair(playerHitbox, dt);
		this.updateDecayAndStreaks(dt);

		for (const b of this.barricades) {
			this.updateBarricadeVisuals(b, dt);
		}

		this.updatePromptVisual(dt);
	}

	// --- API для Zombies.ts ---

	public getIntactBarricades(): BarricadeEntry[] {
		return this.barricades.filter((b) => b.hp > 0);
	}

	public damageBarricade(id: number, amount: number): boolean {
		const entry = this.barricades[id];
		if (!entry || entry.hp <= 0 || amount <= 0) return false;

		const prevPlanks = this.getVisiblePlanksCount(entry);
		entry.hp = Math.max(0, entry.hp - amount);
		entry.shakeTimer = Config.Barricades.HitShakeDuration;

		const nextPlanks = this.getVisiblePlanksCount(entry);
		this.spawnSplinters(entry.hitbox);

		if (nextPlanks < prevPlanks) {
			this.playerSystem.shakeCamera(
				Config.Barricades.BreakCameraShake.magnitude,
				Config.Barricades.BreakCameraShake.duration
			);
			this.audio.playWoodBreak(false, entry.hitbox.x, entry.hitbox.y);
		}

		return entry.hp <= 0;
	}

	// --- Методы для карточек (DraftCards.ts) ---

	public addMaxHpBonus(bonusHp: number): void {
		for (const b of this.barricades) {
			b.maxHp += bonusHp;
			if (b.hp > 0) {
				b.hp = Math.min(b.maxHp, b.hp + bonusHp);
			}
		}
	}

	public addRepairSpeedPercent(percent: number): void {
		this.repairSpeedMultiplier = Math.max(0.2, this.repairSpeedMultiplier + percent);
	}

	private getEffectiveRepairTime(entry: BarricadeEntry): number {
		const steps = Config.Barricades.ComboSpeedSteps;
		const comboIdx = clamp(entry.streakCount, 0, steps.length - 1);
		const comboMult = steps[comboIdx];
		return Config.Barricades.RepairTimePerPlank / (this.repairSpeedMultiplier * comboMult);
	}

	private rollSkillTriggerProgress(): number {
		const cfg = Config.Barricades;
		return cfg.SkillMinProgress + Math.random() * (cfg.SkillMaxProgress - cfg.SkillMinProgress);
	}

	// --- Скилл-чек на Space ---

	private bindSkillCheckInput(): void {
		if (this.isBound) return;
		this.isBound = true;

		this.runtime.addEventListener("keydown", (e) => {
			if (e.code !== "Space" || e.repeat) return;
			if (!this.gameState.is("WAVE_COMBAT", "WAVE_PREP")) return;
			if (this.repairingId === null) return;

			const entry = this.barricades[this.repairingId];
			if (!entry) return;

			if (entry.skillState === "active") {
				this.completePlank(entry, true);
			} else if (entry.skillState === "waiting") {
				entry.skillState = "missed";
				entry.missFlashTimer = 0.22;
			}
		});
	}

	// --- Ремонт игроком, серия и плавное остывание ---

	private updateRepair(playerHitbox: IWorldInstance, dt: number): void {
		const cfg = Config.Barricades;
		const target = this.findNearestDamagedBarricade(
			playerHitbox.x,
			playerHitbox.y,
			cfg.RepairRadius
		);

		if (!target) {
			this.repairingId = null;
			this.promptTargetOpacity = 0;
			this.hideRepairUi();
			return;
		}

		// Промпт [E] всегда стоит в одном фиксированном месте пониже
		this.positionPrompt(target);

		const kb = this.runtime.keyboard;
		const isHoldingRepair = Boolean(kb) && kb.isKeyDown(Config.Controls.Repair);

		if (!isHoldingRepair) {
			this.repairingId = null;
			this.promptTargetOpacity = 0.85;

			if (target.repairElapsed > 0.01) {
				const progress = clamp(target.repairElapsed / this.getEffectiveRepairTime(target), 0, 1);
				this.renderRepairUi(target, progress, false, dt);
			} else {
				this.hideRepairUi();
			}
			return;
		}

		// Пока держим E — скрываем подсказку [E], чтобы не пересекалась с полоской
		this.promptTargetOpacity = 0;
		this.repairingId = target.id;

		const repairTime = this.getEffectiveRepairTime(target);
		target.repairElapsed += dt;
		const progress = clamp(target.repairElapsed / repairTime, 0, 1);

		if (target.skillState === "waiting" && progress >= target.skillTriggerProgress) {
			target.skillState = "active";
			target.skillWindowTimer = cfg.SkillWindowDuration;
		} else if (target.skillState === "active") {
			target.skillWindowTimer -= dt;
			if (target.skillWindowTimer <= 0) {
				target.skillWindowTimer = 0;
				target.skillState = "expired";
			}
		}

		if (target.missFlashTimer > 0) {
			target.missFlashTimer = Math.max(0, target.missFlashTimer - dt);
		}

		// Ритмичные «удары молотком» по призраку доски
		const hammerStep = Math.floor(progress * 3);
		if (hammerStep > target.lastHammerStep && hammerStep < 3) {
			target.lastHammerStep = hammerStep;
			const ghostIdx = this.getVisiblePlanksCount(target);
			const ghost = target.planks[ghostIdx];
			if (ghost) {
				ghost.popDuration = 0.09;
				ghost.popTimer = 0.09;
				ghost.popScale = 1.14;
			}
		}

		if (target.repairElapsed >= repairTime) {
			this.completePlank(target, false);
			return;
		}

		this.renderRepairUi(target, progress, true, dt);
	}

	private completePlank(entry: BarricadeEntry, isPerfectSkillCheck: boolean): void {
		const cfg = Config.Barricades;

		entry.repairElapsed = 0;
		entry.lastHammerStep = 0;
		entry.skillState = "waiting";
		entry.skillWindowTimer = 0;
		entry.missFlashTimer = 0;
		entry.skillTriggerProgress = this.rollSkillTriggerProgress();
		entry.streakCount = Math.min(cfg.ComboSpeedSteps.length - 1, entry.streakCount + 1);
		entry.streakTimer = cfg.ComboWindow;

		const currentPlanks = this.getVisiblePlanksCount(entry);
		const nextPlanks = Math.min(cfg.PlanksCount, currentPlanks + 1);
		const hpPerPlank = entry.maxHp / cfg.PlanksCount;
		const bonusHp = isPerfectSkillCheck ? Math.round(hpPerPlank * cfg.SkillBonusHpFactor) : 0;

		entry.hp =
			nextPlanks >= cfg.PlanksCount
				? entry.maxHp
				: Math.min(entry.maxHp, Math.ceil(nextPlanks * hpPerPlank) + bonusHp);

		const nailedPlank = entry.planks[nextPlanks - 1];
		if (nailedPlank) {
			nailedPlank.popDuration = cfg.NailPopDuration;
			nailedPlank.popTimer = cfg.NailPopDuration;
			nailedPlank.popScale = isPerfectSkillCheck ? cfg.NailPopScale * 1.15 : cfg.NailPopScale;
		}

		const pushForce = isPerfectSkillCheck ? cfg.SkillPushForce : cfg.NailPushForce;
		this.onPlankNailedCallback?.(entry.hitbox.x, entry.hitbox.y, cfg.NailPushRadius, pushForce);
		this.audio.playWoodRepair(isPerfectSkillCheck);

		if (isPerfectSkillCheck) {
			this.playerSystem.shakeCamera(4, 0.09);
		}

		if (entry.hp >= entry.maxHp) {
			this.repairingId = null;
			this.promptTargetOpacity = 0;
			this.hideRepairUi();
		}
	}

	private updateDecayAndStreaks(dt: number): void {
		const cfg = Config.Barricades;

		for (const b of this.barricades) {
			if (b.streakTimer > 0) {
				b.streakTimer = Math.max(0, b.streakTimer - dt);
				if (b.streakTimer <= 0) {
					b.streakCount = 0;
				}
			}

			if (b.missFlashTimer > 0 && b.id !== this.repairingId) {
				b.missFlashTimer = Math.max(0, b.missFlashTimer - dt);
			}

			if (b.id !== this.repairingId && b.repairElapsed > 0) {
				const repairTime = this.getEffectiveRepairTime(b);
				const decayRate = repairTime / Math.max(0.2, cfg.RepairDecayDuration);
				b.repairElapsed = Math.max(0, b.repairElapsed - decayRate * dt);

				if (b.skillState === "active") {
					b.skillState = "expired";
					b.skillWindowTimer = 0;
				}

				if (b.repairElapsed <= 0) {
					b.lastHammerStep = 0;
					b.skillState = "waiting";
					b.skillTriggerProgress = this.rollSkillTriggerProgress();
				}
			}
		}
	}

	// --- Отрисовка полоски и подсказки [SPACE!] ---

	private renderRepairUi(
		entry: BarricadeEntry,
		progress: number,
		isActive: boolean,
		dt: number
	): void {
		const box = getBounds(entry.hitbox);
		// Полоска располагается выше фиксированного промпта [E] (box.top - 8)
		const barY = box.top - 22;
		const centerX = entry.hitbox.x;
		const fillLeftX = centerX - this.fillFullWidth * 0.5;

		const isSkillActive = isActive && entry.skillState === "active";
		const isMissFlash = entry.missFlashTimer > 0;

		const targetColor: [number, number, number] = isSkillActive
			? [0.3, 1.0, 0.45]
			: isMissFlash
				? [1.0, 0.35, 0.35]
				: [1, 1, 1];

		const colorSpeed = isSkillActive || isMissFlash ? 26 : 10;
		const colorFactor = 1 - Math.exp(-colorSpeed * dt);
		this.currentBarColor[0] = lerp(this.currentBarColor[0], targetColor[0], colorFactor);
		this.currentBarColor[1] = lerp(this.currentBarColor[1], targetColor[1], colorFactor);
		this.currentBarColor[2] = lerp(this.currentBarColor[2], targetColor[2], colorFactor);

		const targetHeightScale = isSkillActive ? 1.2 + Math.sin(this.pulseTime * 28) * 0.12 : 1.0;
		this.currentBarHeightScale = lerp(
			this.currentBarHeightScale,
			targetHeightScale,
			1 - Math.exp(-20 * dt)
		);

		// Подложка — центрируем по centerX независимо от Origin спрайта в редакторе
		if (this.repairBg) {
			this.repairBg.isVisible = true;
			this.repairBg.width = this.bgBaseWidth;
			this.repairBg.height = this.bgBaseHeight * (isSkillActive ? 1.12 : 1);
			this.repairBg.x = centerX;
			this.repairBg.y = barY;

			const bgBounds = getBounds(this.repairBg);
			const bgCurrentCenterX = (bgBounds.left + bgBounds.right) * 0.5;
			this.repairBg.x += centerX - bgCurrentCenterX;
			this.repairBg.opacity = isActive ? 0.85 : 0.45;
		}

		// Заполнитель — левый край жёстко фиксируем на fillLeftX, чтобы рос строго вправо
		if (this.repairBar) {
			const currentWidth = Math.max(2, this.fillFullWidth * progress);
			this.repairBar.isVisible = true;
			this.repairBar.width = currentWidth;
			this.repairBar.height = this.fillBaseHeight * this.currentBarHeightScale;
			this.repairBar.x = fillLeftX;
			this.repairBar.y = barY;

			const barBounds = getBounds(this.repairBar);
			this.repairBar.x += fillLeftX - barBounds.left;

			this.repairBar.opacity = isActive ? 1 : 0.55;
			this.repairBar.colorRgb = [...this.currentBarColor];
		}

		// Надпись [SPACE!] появляется строго во время активного окна
		if (this.skillPrompt) {
			this.skillPrompt.isVisible = isSkillActive;
			if (isSkillActive) {
				this.skillPrompt.x = centerX;
				this.skillPrompt.y = barY - 18 + Math.sin(this.pulseTime * 24) * 2;
			}
		}
	}

	private hideRepairUi(): void {
		if (this.repairBar) this.repairBar.isVisible = false;
		if (this.repairBg) this.repairBg.isVisible = false;
		if (this.skillPrompt) this.skillPrompt.isVisible = false;
	}

	private positionPrompt(entry: BarricadeEntry): void {
		if (!this.promptInstance) return;
		const box = getBounds(entry.hitbox);
		this.promptInstance.x = entry.hitbox.x;
		this.promptInstance.y = box.top - 8;
	}

	private hidePrompt(): void {
		this.promptTargetOpacity = 0;
	}

	private updatePromptVisual(dt: number): void {
		if (!this.promptInstance) return;

		const factor = 1 - Math.exp(-14 * dt);
		this.promptCurrentOpacity += (this.promptTargetOpacity - this.promptCurrentOpacity) * factor;

		if (this.promptCurrentOpacity < 0.02) {
			this.promptInstance.isVisible = false;
			this.promptInstance.opacity = 0;
		} else {
			this.promptInstance.isVisible = true;
			this.promptInstance.opacity = this.promptCurrentOpacity;
		}
	}

	private findNearestDamagedBarricade(
		px: number,
		py: number,
		maxDist: number
	): BarricadeEntry | null {
		let best: BarricadeEntry | null = null;
		let bestDist = maxDist;

		for (const b of this.barricades) {
			if (b.hp >= b.maxHp) continue;

			const box = getBounds(b.hitbox);
			const closestX = clamp(px, box.left, box.right);
			const closestY = clamp(py, box.top, box.bottom);
			const dist = Math.hypot(px - closestX, py - closestY);

			if (dist <= bestDist) {
				bestDist = dist;
				best = b;
			}
		}

		return best;
	}

	// --- Визуал, тряска, призрак и износ досок ---

	private getVisiblePlanksCount(entry: BarricadeEntry): number {
		const total = Config.Barricades.PlanksCount;
		if (entry.hp <= 0) return 0;
		return clamp(Math.ceil((entry.hp / entry.maxHp) * total), 0, total);
	}

	private updateBarricadeVisuals(entry: BarricadeEntry, dt: number): void {
		const cfg = Config.Barricades;
		const visibleCount = this.getVisiblePlanksCount(entry);
		const isBeingRepaired = entry.repairElapsed > 0;
		const repairProgress = clamp(entry.repairElapsed / this.getEffectiveRepairTime(entry), 0, 1);

		let shakeX = 0;
		let shakeY = 0;
		let isHitFlashing = false;

		if (entry.shakeTimer > 0) {
			entry.shakeTimer = Math.max(0, entry.shakeTimer - dt);
			const intensity = entry.shakeTimer / cfg.HitShakeDuration;
			shakeX = (Math.random() - 0.5) * 2 * cfg.HitShakeMagnitude * intensity;
			shakeY = (Math.random() - 0.5) * 2 * cfg.HitShakeMagnitude * intensity;
			isHitFlashing = entry.shakeTimer > cfg.HitShakeDuration * 0.45;
		}

		const hpPerPlank = entry.maxHp / cfg.PlanksCount;
		const topPlankHp = entry.hp - (visibleCount - 1) * hpPerPlank;
		const topPlankDamaged = visibleCount > 0 && topPlankHp < hpPerPlank * 0.55;

		for (let i = 0; i < entry.planks.length; i++) {
			const p = entry.planks[i];
			const inst = p.instance;

			if (p.popTimer > 0) {
				p.popTimer = Math.max(0, p.popTimer - dt);
			}

			const popFactor = p.popDuration > 0 ? p.popTimer / p.popDuration : 0;
			const scale = 1 + (p.popScale - 1) * popFactor * popFactor;

			const isSolidPlank = i < visibleCount;
			const isGhostPlank = isBeingRepaired && i === visibleCount;

			if (!isSolidPlank && !isGhostPlank) {
				inst.isVisible = false;
				continue;
			}

			inst.isVisible = true;
			inst.width = p.baseWidth * scale;
			inst.height = p.baseHeight * scale;

			if (isGhostPlank) {
				inst.x = p.baseX;
				inst.y = p.baseY;
				inst.angle = p.baseAngle;
				inst.opacity = 0.25 + repairProgress * 0.4;
			} else {
				const isOuterDamaged = i === visibleCount - 1 && topPlankDamaged;
				inst.x = p.baseX + shakeX;
				inst.y = p.baseY + shakeY;
				inst.angle = p.baseAngle + (isOuterDamaged ? 0.09 : 0);
				inst.opacity = isHitFlashing ? 0.6 : isOuterDamaged ? 0.78 : 1;
			}
		}
	}

	private spawnPlanks(hitbox: IWorldInstance, count: number): PlankVisual[] {
		const plankClass = this.getObjectClass(Config.Barricades.PlankObjectName);
		if (!plankClass || typeof plankClass.createInstance !== "function") {
			console.warn(`[BarricadesSystem] Объект "${Config.Barricades.PlankObjectName}" не найден!`);
			return [];
		}

		const layerName = hitbox.layer.name;
		const isHorizontalWindow = hitbox.width >= hitbox.height;
		const maxTiltRad = (Config.Barricades.PlankMaxTiltDeg * Math.PI) / 180;
		const planks: PlankVisual[] = [];

		const stackSpan = isHorizontalWindow ? hitbox.height : hitbox.width;
		const plankLength = isHorizontalWindow ? hitbox.width : hitbox.height;
		const step = stackSpan / Math.max(1, count);

		for (let i = 0; i < count; i++) {
			const offset = -stackSpan * 0.5 + step * (i + 0.5);
			const baseX = isHorizontalWindow ? hitbox.x : hitbox.x + offset;
			const baseY = isHorizontalWindow ? hitbox.y + offset : hitbox.y;
			const randomTilt = (Math.random() - 0.5) * 2 * maxTiltRad;
			const baseAngle = (isHorizontalWindow ? 0 : Math.PI * 0.5) + randomTilt;

			const baseWidth = Math.max(12, plankLength * 0.95);
			const baseHeight = Math.max(6, step * 0.72);

			const inst = plankClass.createInstance(layerName, baseX, baseY);
			inst.angle = baseAngle;
			inst.width = baseWidth;
			inst.height = baseHeight;

			planks.push({
				instance: inst,
				baseX,
				baseY,
				baseWidth,
				baseHeight,
				baseAngle,
				popTimer: 0,
				popDuration: 0,
				popScale: 1,
			});
		}

		return planks;
	}

	private spawnSplinters(hitbox: IWorldInstance): void {
		const cls = this.getObjectClass(Config.Barricades.SplintersObjectName);
		if (!cls || typeof cls.createInstance !== "function") return;
		cls.createInstance(hitbox.layer.name, hitbox.x, hitbox.y);
	}

	private destroyPlanks(): void {
		for (const entry of this.barricades) {
			for (const plank of entry.planks) {
				if (plank) {
					try {
						(plank as unknown as { destroy?: () => void }).destroy?.();
						(plank as unknown as { instance?: { destroy?: () => void } }).instance?.destroy?.();
						(plank as unknown as { sprite?: { destroy?: () => void } }).sprite?.destroy?.();
					} catch {
						// Инстанс уже уничтожен движком при смене лэйаута
					}
				}
			}
			entry.planks = [];
		}
		this.barricades = [];
	}

	private getObjectClass(name: string): {
		createInstance?: (layer: string, x: number, y: number) => IWorldInstance;
		instances?: () => Iterable<IWorldInstance>;
		getFirstInstance?: () => IWorldInstance | null;
	} | null {
		const map = this.runtime.objects as unknown as Record<string, unknown>;
		const cls = map[name];
		return cls && typeof cls === "object"
			? (cls as {
					createInstance?: (layer: string, x: number, y: number) => IWorldInstance;
					instances?: () => Iterable<IWorldInstance>;
					getFirstInstance?: () => IWorldInstance | null;
			  })
			: null;
	}

	private getInstances(name: string): IWorldInstance[] {
		const cls = this.getObjectClass(name);
		if (!cls || typeof cls.instances !== "function") return [];
		return Array.from(cls.instances());
	}

	private getFirstInstance(name: string): IWorldInstance | null {
		const cls = this.getObjectClass(name);
		if (!cls || typeof cls.getFirstInstance !== "function") return null;
		return cls.getFirstInstance();
	}
}