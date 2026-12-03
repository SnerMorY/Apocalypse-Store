import { Config } from "../Core/Config.ts";
import { GameState } from "../Core/GameState.ts";
import { getBounds } from "../Core/Collision.ts";
import { PlayerSystem } from "./Player.ts";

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

export interface BarricadeEntry {
	id: number;
	hitbox: IWorldInstance;
	planks: PlankVisual[];
	hp: number;
	maxHp: number;
	repairElapsed: number;
	lastHammerStep: number;
	shakeTimer: number;
}

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

export class BarricadesSystem {
	private runtime: IRuntime;
	private gameState: GameState;
	private playerSystem: PlayerSystem;

	private barricades: BarricadeEntry[] = [];
	private repairBar: IWorldInstance | null = null;
	private repairBarFullWidth: number = 64;
	private promptInstance: IWorldInstance | null = null;
	private promptCurrentOpacity: number = 0;
	private promptTargetOpacity: number = 0;
	private repairingId: number | null = null;
	private repairSpeedMultiplier: number = 1;

	constructor(runtime: IRuntime, gameState: GameState, playerSystem: PlayerSystem) {
		this.runtime = runtime;
		this.gameState = gameState;
		this.playerSystem = playerSystem;
	}

	public reset(): void {
		this.destroyPlanks();
		this.repairingId = null;
		this.repairSpeedMultiplier = 1;
		this.promptCurrentOpacity = 0;
		this.promptTargetOpacity = 0;

		const cfg = Config.Barricades;
		const hitboxes = this.getInstances(cfg.HitboxObjectName);

		this.repairBar = this.getFirstInstance(cfg.RepairBarObjectName);
		if (this.repairBar) {
			this.repairBarFullWidth = Math.max(1, this.repairBar.width);
			this.repairBar.isVisible = false;
		}

		this.promptInstance = this.getFirstInstance(cfg.PromptObjectName);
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
		const playerHitbox = this.runtime.objects.PlayerHitbox.getFirstInstance();
		if (!playerHitbox || this.barricades.length === 0) {
			this.hidePrompt();
			this.updatePromptVisual(dt);
			return;
		}

		if (!this.gameState.is("WAVE_COMBAT", "WAVE_PREP")) {
			this.cancelRepair();
			this.hidePrompt();
			for (const b of this.barricades) {
				this.updateBarricadeVisuals(b, dt);
			}
			this.updatePromptVisual(dt);
			return;
		}

		this.updateRepair(playerHitbox, dt);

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
		}

		if (entry.hp <= 0 && this.repairingId === id) {
			this.cancelRepair();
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

	private getEffectiveRepairTime(): number {
		return Config.Barricades.RepairTimePerPlank / this.repairSpeedMultiplier;
	}

	// --- Ремонт игроком и подсказка [E] ---

	private updateRepair(playerHitbox: IWorldInstance, dt: number): void {
		const cfg = Config.Barricades;
		const target = this.findNearestDamagedBarricade(
			playerHitbox.x,
			playerHitbox.y,
			cfg.RepairRadius
		);

		if (!target) {
			this.cancelRepair();
			this.promptTargetOpacity = 0;
			return;
		}

		const kb = this.runtime.keyboard;
		const isHoldingRepair =
			Boolean(kb) && (kb.isKeyDown(Config.Controls.Repair) || kb.isKeyDown("Space"));

		this.positionPrompt(target, isHoldingRepair);

		if (!isHoldingRepair) {
			this.cancelRepair();
			this.promptTargetOpacity = 0.8;
			return;
		}

		// Во время удержания кнопка не пропадает, а становится полупрозрачной
		this.promptTargetOpacity = 0.35;

		if (this.repairingId !== null && this.repairingId !== target.id) {
			const prev = this.barricades[this.repairingId];
			if (prev) {
				prev.repairElapsed = 0;
				prev.lastHammerStep = 0;
			}
		}
		this.repairingId = target.id;

		const repairTime = this.getEffectiveRepairTime();
		target.repairElapsed += dt;
		const progress = clamp(target.repairElapsed / repairTime, 0, 1);

		// Ритмичные «удары молотком» по призраку доски на 33% и 66%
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
			target.repairElapsed = 0;
			target.lastHammerStep = 0;

			const currentPlanks = this.getVisiblePlanksCount(target);
			const nextPlanks = Math.min(cfg.PlanksCount, currentPlanks + 1);
			const hpPerPlank = target.maxHp / cfg.PlanksCount;

			target.hp =
				nextPlanks >= cfg.PlanksCount
					? target.maxHp
					: Math.min(target.maxHp, Math.ceil(nextPlanks * hpPerPlank));

			const nailedPlank = target.planks[nextPlanks - 1];
			if (nailedPlank) {
				nailedPlank.popDuration = cfg.NailPopDuration;
				nailedPlank.popTimer = cfg.NailPopDuration;
				nailedPlank.popScale = cfg.NailPopScale;
			}

			if (target.hp >= target.maxHp) {
				this.cancelRepair();
				this.promptTargetOpacity = 0;
				return;
			}
		}

		if (this.repairBar) {
			const box = getBounds(target.hitbox);
			this.repairBar.isVisible = true;
			this.repairBar.x = target.hitbox.x;
			this.repairBar.y = box.top - 14;
			this.repairBar.width = Math.max(2, this.repairBarFullWidth * progress);
		}
	}

	private cancelRepair(): void {
		for (const b of this.barricades) {
			b.repairElapsed = 0;
			b.lastHammerStep = 0;
		}
		this.repairingId = null;
		if (this.repairBar) {
			this.repairBar.isVisible = false;
		}
	}

	private positionPrompt(entry: BarricadeEntry, isHolding: boolean): void {
		if (!this.promptInstance) return;
		const box = getBounds(entry.hitbox);
		this.promptInstance.x = entry.hitbox.x;
		this.promptInstance.y = box.top - (isHolding ? 28 : 20);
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
		const isBeingRepaired = this.repairingId === entry.id && entry.repairElapsed > 0;
		const repairProgress = clamp(entry.repairElapsed / this.getEffectiveRepairTime(), 0, 1);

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

	/**
	 * Раскладывает доски параллельно поперёк толщины проёма:
	 * для вертикальных окон -> ||| (в ряд по горизонтали),
	 * для горизонтальных окон -> ≡ (в ряд по вертикали).
	 */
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