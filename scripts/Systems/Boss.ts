import { Config } from "../Core/Config.ts";
import { GameState } from "../Core/GameState.ts";
import { getBounds, getObstaclesByTag, resolveSoftCollisions } from "../Core/Collision.ts";
import {
	createEnemyMoveState,
	EnemyMoveState,
	stepEnemyMovement,
} from "../Core/EnemyMovement.ts";
import { PlayerSystem } from "./Player.ts";
import { BarricadesSystem } from "./Barricades.ts";
import { AudioSystem } from "../Core/AudioSystem.ts";

type BossState =
	| "chase"
	| "windup"
	| "attack"
	| "recover"
	| "charge_windup"
	| "charge"
	| "stunned"
	| "throw_windup"
	| "leap_windup"
	| "leap_air";

interface BloodParticle {
	instance: IWorldInstance;
	vx: number;
	vy: number;
	life: number;
	fadeDuration: number;
	baseOpacity: number;
	settled: boolean;
}

function clamp(v: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
	return a + (b - a) * clamp(t, 0, 1);
}

function angleDiff(a: number, b: number): number {
	let d = b - a;
	while (d > Math.PI) d -= Math.PI * 2;
	while (d < -Math.PI) d += Math.PI * 2;
	return d;
}

export class BossSystem {
	private runtime: IRuntime;
	private gameState: GameState;
	private playerSystem: PlayerSystem;
	private barricadesSystem: BarricadesSystem;
	private audio: AudioSystem;

	private boss: ISpriteInstance | null = null;
	private cleaver: ISpriteInstance | null = null;
	private chargeLine: IWorldInstance | null = null;
	private jumpTarget: IWorldInstance | null = null;
	private moveState: EnemyMoveState = createEnemyMoveState(2.2, 3.0);

	private hp: number = 0;
	private maxHp: number = 0;
	private isEnraged: boolean = false;

	private state: BossState = "chase";
	private stateTimer: number = 0;
	private stateDuration: number = 0.01;
	private hitDealt: boolean = false;
	private hitFlashTimer: number = 0;

	// Мили-атака
	private attackAngle: number = 0;

	// Рывок (2-я фаза)
	private chargeCooldown: number = 3;
	private chargeDirX: number = 0;
	private chargeDirY: number = 0;
	private chargeTraveled: number = 0;
	private chargeAnchorX: number = 0;
	private chargeAnchorY: number = 0;

	// Бросок тесака-бумеранга (1-я и 2-я фаза)
	private throwCooldown: number = 4.5;
	private cleaverFlying: boolean = false;
	private cleaverReturning: boolean = false;
	private cleaverDirX: number = 0;
	private cleaverDirY: number = 0;
	private cleaverTraveled: number = 0;
	private cleaverHitPlayer: boolean = false;

	// Прыжок с приземлением (только 2-я фаза)
	private leapCooldown: number = 5.0;
	private leapStartX: number = 0;
	private leapStartY: number = 0;
	private leapTargetX: number = 0;
	private leapTargetY: number = 0;
	private leapHeightScale: number = 1;

	// Визуал
	private baseWidth: number = 48;
	private baseHeight: number = 48;
	private cleaverBaseW: number = 32;
	private cleaverBaseH: number = 32;
	private time: number = 0;
	private cleaverOffset: number = 0;
	private cleaverSwingBoost: number = 0;
	private cleaverOrbitBlend: number = 0;

	// Кровь (как у обычных зомби)
	private bloodParticles: BloodParticle[] = [];
	private bloodSpriteClass: {
		createInstance?: (layer: string, x: number, y: number) => IWorldInstance;
	} | null = null;

	private onBossKilledCallback?: () => void;

	constructor(
		runtime: IRuntime,
		gameState: GameState,
		playerSystem: PlayerSystem,
		barricadesSystem: BarricadesSystem,
		audio: AudioSystem
	) {
		this.runtime = runtime;
		this.gameState = gameState;
		this.playerSystem = playerSystem;
		this.barricadesSystem = barricadesSystem;
		this.audio = audio;
	}

	public setOnBossKilled(cb: () => void): void {
		this.onBossKilledCallback = cb;
	}

	public isAlive(): boolean {
		return this.boss !== null && this.hp > 0;
	}

	public getHitbox(): IWorldInstance | null {
		// В воздухе во время прыжка босса нельзя подстрелить
		if (!this.isAlive() || this.state === "leap_air") return null;
		return this.boss;
	}

	public getHpRatio(): number {
		return this.maxHp > 0 ? clamp(this.hp / this.maxHp, 0, 1) : 0;
	}

	public isEnragedPhase(): boolean {
		return this.isEnraged;
	}

	public reset(): void {
		this.destroyBossEntities();
		this.clearBlood();
		this.hp = 0;
		this.maxHp = 0;
		this.isEnraged = false;
		this.state = "chase";
		this.stateTimer = 0;
		this.stateDuration = 0.01;
		this.hitFlashTimer = 0;

		this.chargeCooldown = 3;
		this.throwCooldown = 4.5;
		this.leapCooldown = 5.0;
		this.cleaverFlying = false;
		this.cleaverReturning = false;
		this.leapHeightScale = 1;

		this.time = 0;
		this.cleaverOffset = 0;
		this.cleaverSwingBoost = 0;
		this.cleaverOrbitBlend = 0;
		this.moveState = createEnemyMoveState(2.2, 3.0);

		this.chargeLine = this.getFirstObject("BossChargeLine");
		this.jumpTarget = this.getFirstObject("BossJumpTarget");
		this.renderChargeLine(false);
		this.renderJumpTarget(false);
	}

	public spawn(x: number, y: number): void {
		this.destroyBossEntities();
		const cfg = Config.Boss;

		const bossCls = this.getObjectClass(cfg.ObjectName);
		if (!bossCls || typeof bossCls.createInstance !== "function") {
			console.error(`[BossSystem] Объект "${cfg.ObjectName}" не найден!`);
			return;
		}

		this.boss = bossCls.createInstance(Config.Layers.Main, x, y) as ISpriteInstance;
		this.baseWidth = this.boss.width;
		this.baseHeight = this.boss.height;
		this.moveState = createEnemyMoveState(2.2, 3.0);

		const cleaverCls =
			this.getObjectClass(cfg.CleaverObjectName) ?? this.getObjectClass("Cleaver");
		if (cleaverCls && typeof cleaverCls.createInstance === "function") {
			this.cleaver = cleaverCls.createInstance(Config.Layers.Main, x, y) as ISpriteInstance;
			this.cleaverBaseW = this.cleaver.width;
			this.cleaverBaseH = this.cleaver.height;
			this.cleaver.isVisible = true;
			this.cleaver.opacity = 1;
			(this.cleaver as unknown as { moveToTop?: () => void }).moveToTop?.();
		}

		this.maxHp = cfg.MaxHp;
		this.hp = cfg.MaxHp;
		this.isEnraged = false;
		this.state = "chase";
		this.stateTimer = 0;
		this.chargeCooldown = 4;
		this.throwCooldown = 4.0;
		this.leapCooldown = 4.5;
		this.cleaverFlying = false;
		this.cleaverReturning = false;
		this.leapHeightScale = 1;

		this.playerSystem.shakeCamera(8, 0.25);
	}

	public takeDamage(amount: number, hitAngle: number = Math.random() * Math.PI * 2): boolean {
		if (!this.isAlive() || !this.boss || this.state === "leap_air") return false;

		this.hp = Math.max(0, this.hp - amount);
		this.hitFlashTimer = Config.ZombieMotion.HitFlashDuration;

		this.playerSystem.shakeCamera(
			Config.CameraShake.ZombieHit.magnitude,
			Config.CameraShake.ZombieHit.duration
		);
		this.spawnBlood(this.boss.x, this.boss.y, hitAngle);
		this.audio.playZombieHit();

		// Переход во 2-ю фазу (Ярость) на 50% HP
		if (!this.isEnraged && this.hp > 0 && this.hp <= this.maxHp * 0.5) {
			this.isEnraged = true;
			this.chargeCooldown = Math.min(this.chargeCooldown, 1.5);
			this.leapCooldown = 2.0;
			this.throwCooldown = Math.min(this.throwCooldown, 2.5);
			this.playerSystem.shakeCamera(10, 0.28);
			this.audio.playZombieGrowl(true);
		}

		if (this.hp <= 0) {
			this.kill();
			return true;
		}
		return false;
	}

	public update(dt: number): void {
		this.updateBlood(dt);

		if (!this.isAlive() || !this.boss) return;
		if (!this.gameState.is("WAVE_COMBAT", "WAVE_DRAFT", "WAVE_PREP")) return;

		this.time += dt;
		if (this.chargeCooldown > 0) this.chargeCooldown = Math.max(0, this.chargeCooldown - dt);
		if (this.throwCooldown > 0) this.throwCooldown = Math.max(0, this.throwCooldown - dt);
		if (this.leapCooldown > 0) this.leapCooldown = Math.max(0, this.leapCooldown - dt);

		const player = this.runtime.objects.PlayerHitbox.getFirstInstance();
		if (!player) return;

		const cfg = Config.Boss;
		const cdMult = this.isEnraged ? cfg.Phase2CooldownMult : 1.0;
		const windupMult = this.isEnraged ? 0.8 : 1.0;
		const recoverMult = this.isEnraged ? 0.75 : 1.0;

		const dx = player.x - this.boss.x;
		const dy = player.y - this.boss.y;
		const dist = Math.hypot(dx, dy);
		const angleToPlayer = Math.atan2(dy, dx);

		const obstacles = getObstaclesByTag(this.runtime, Config.CollisionTags.Zombie);
		if (this.state !== "leap_air") {
			this.breakNearbyBarricades();
		}

		// Обновляем летящий тесак независимо от состояния босса
		if (this.cleaverFlying) {
			this.updateFlyingCleaver(player, obstacles, dt);
		}

		this.cleaverSwingBoost = 0;
		this.leapHeightScale = 1;

		switch (this.state) {
			case "chase": {
				const speed = this.isEnraged ? cfg.SpeedPhase2 : cfg.SpeedPhase1;
				stepEnemyMovement(
					this.runtime,
					this.boss,
					this.moveState,
					{ x: player.x, y: player.y },
					speed,
					obstacles,
					dt,
					0.85
				);

				if (this.moveState.dirX !== 0 || this.moveState.dirY !== 0) {
					this.boss.angle = Math.atan2(this.moveState.dirY, this.moveState.dirX);
				} else {
					this.boss.angle = angleToPlayer;
				}
				this.cleaverOffset = lerp(
					this.cleaverOffset,
					Math.sin(this.time * 8) * 0.25,
					1 - Math.exp(-10 * dt)
				);

				const hasLos = this.hasLineOfSight(
					this.boss.x,
					this.boss.y,
					player.x,
					player.y,
					obstacles
				);

				// 1. Прыжок (только 2-я фаза — перепрыгивает стеллажи!)
				if (this.isEnraged && this.leapCooldown <= 0 && dist > 130 && dist < 460) {
					this.state = "leap_windup";
					this.stateDuration = cfg.LeapWindup * windupMult;
					this.stateTimer = this.stateDuration;
					this.leapStartX = this.boss.x;
					this.leapStartY = this.boss.y;
					this.leapTargetX = player.x;
					this.leapTargetY = player.y;
					this.boss.angle = angleToPlayer;
					break;
				}

				// 2. Рывок (только 2-я фаза, только по прямой видимости)
				if (
					this.isEnraged &&
					this.chargeCooldown <= 0 &&
					dist > 125 &&
					dist < 430 &&
					hasLos
				) {
					this.state = "charge_windup";
					this.stateDuration = cfg.ChargeWindup * windupMult;
					this.stateTimer = this.stateDuration;
					this.chargeDirX = dx / dist;
					this.chargeDirY = dy / dist;
					this.chargeAnchorX = this.boss.x;
					this.chargeAnchorY = this.boss.y;
					this.boss.angle = angleToPlayer;
					break;
				}

				// 3. Бросок тесака-бумеранга (обе фазы, если тесак в руке и игрок виден)
				if (
					!this.cleaverFlying &&
					this.cleaver &&
					this.throwCooldown <= 0 &&
					dist > 150 &&
					dist < 420 &&
					hasLos
				) {
					this.state = "throw_windup";
					this.stateDuration = cfg.ThrowWindup * windupMult;
					this.stateTimer = this.stateDuration;
					this.attackAngle = angleToPlayer;
					this.boss.angle = angleToPlayer;
					break;
				}

				// 4. Широкий рубящий удар тесаком (обе фазы, если тесак в руке)
				const inFrontToStart = Math.abs(angleDiff(this.boss.angle, angleToPlayer)) <= 1.25;
				if (!this.cleaverFlying && dist <= 105 && inFrontToStart) {
					this.state = "windup";
					this.stateDuration = cfg.AttackWindup * windupMult;
					this.stateTimer = this.stateDuration;
					this.attackAngle = angleToPlayer;
				}
				break;
			}

			case "windup": {
				this.stateTimer -= dt;
				const t = 1 - clamp(this.stateTimer / this.stateDuration, 0, 1);
				this.attackAngle = angleToPlayer;
				this.boss.angle = this.attackAngle;
				this.cleaverOffset = lerp(0, -2.1, 1 - Math.pow(1 - t, 2));

				if (this.stateTimer <= 0) {
					this.state = "attack";
					this.stateDuration = 0.22;
					this.stateTimer = this.stateDuration;
					this.hitDealt = false;
					this.playerSystem.shakeCamera(5, 0.1);
					this.audio.playDash();
				}
				break;
			}

			case "attack": {
				this.stateTimer -= dt;
				const t = 1 - clamp(this.stateTimer / this.stateDuration, 0, 1);
				const ease = 1 - Math.pow(1 - t, 3);

				this.boss.x += Math.cos(this.attackAngle) * 180 * (1 - t) * dt;
				this.boss.y += Math.sin(this.attackAngle) * 180 * (1 - t) * dt;
				resolveSoftCollisions(this.boss, obstacles, Config.ZombieMotion, dt);

				this.cleaverOffset = lerp(-2.1, 2.1, ease);
				this.cleaverSwingBoost = Math.sin(t * Math.PI);

				if (!this.hitDealt && t >= 0.18 && t <= 0.85) {
					const hitDist = Math.hypot(player.x - this.boss.x, player.y - this.boss.y);
					const hitAngle = Math.atan2(player.y - this.boss.y, player.x - this.boss.x);
					const inFrontCone = Math.abs(angleDiff(this.attackAngle, hitAngle)) <= 1.31;

					if (hitDist <= 118 && inFrontCone) {
						this.hitDealt = true;
						this.playerSystem.takeDamage(cfg.Damage);
					}
				}

				if (this.stateTimer <= 0) {
					this.state = "recover";
					this.stateDuration = cfg.AttackRecover * recoverMult;
					this.stateTimer = this.stateDuration;
				}
				break;
			}

			case "throw_windup": {
				this.stateTimer -= dt;
				const t = 1 - clamp(this.stateTimer / this.stateDuration, 0, 1);
				this.attackAngle = angleToPlayer;
				this.boss.angle = this.attackAngle;
				this.cleaverOffset = lerp(0, -2.2, t);

				if (this.stateTimer <= 0) {
					this.cleaverFlying = true;
					this.cleaverReturning = false;
					this.cleaverDirX = Math.cos(this.attackAngle);
					this.cleaverDirY = Math.sin(this.attackAngle);
					this.cleaverTraveled = 0;
					this.cleaverHitPlayer = false;
					this.throwCooldown = cfg.ThrowCooldown * cdMult;

					this.playerSystem.shakeCamera(4, 0.08);
					this.audio.playDash();
					this.state = "chase";
				}
				break;
			}

			case "leap_windup": {
				this.stateTimer -= dt;
				// Фиксируем точку приземления и показываем красный круг
				this.renderJumpTarget(true);
				this.cleaverOffset = -1.8;

				if (this.stateTimer <= 0) {
					this.state = "leap_air";
					this.stateDuration = cfg.LeapDuration;
					this.stateTimer = this.stateDuration;
					this.leapCooldown = cfg.LeapCooldown * cdMult;
					this.playerSystem.shakeCamera(5, 0.1);
				}
				break;
			}

			case "leap_air": {
				this.stateTimer -= dt;
				const t = 1 - clamp(this.stateTimer / this.stateDuration, 0, 1);
				this.renderJumpTarget(true);

				// Полёт по прямой к точке (сквозь стеллажи) + парабола масштаба
				this.boss.x = lerp(this.leapStartX, this.leapTargetX, t);
				this.boss.y = lerp(this.leapStartY, this.leapTargetY, t);
				this.leapHeightScale = 1 + Math.sin(t * Math.PI) * 0.55;
				this.cleaverOffset = lerp(-1.8, 1.5, t);

				if (this.stateTimer <= 0) {
					this.renderJumpTarget(false);
					// Выталкиваем, если приземлился краем в стену/стеллаж
					resolveSoftCollisions(this.boss, obstacles, Config.ZombieMotion, dt);
					this.playerSystem.shakeCamera(11, 0.25);

					// Брызги/ударная волна и AoE урон
					for (let i = 0; i < 3; i++) {
						this.spawnBlood(this.boss.x, this.boss.y, Math.random() * Math.PI * 2);
					}
					const landDist = Math.hypot(player.x - this.boss.x, player.y - this.boss.y);
					if (landDist <= cfg.LeapRadius) {
						this.playerSystem.takeDamage(cfg.Damage);
					}

					this.state = "recover";
					this.stateDuration = 0.45 * recoverMult;
					this.stateTimer = this.stateDuration;
				}
				break;
			}

			case "recover": {
				this.stateTimer -= dt;
				this.cleaverOffset = lerp(this.cleaverOffset, 0, 1 - Math.exp(-12 * dt));
				if (this.stateTimer <= 0) this.state = "chase";
				break;
			}

			case "charge_windup": {
				this.stateTimer -= dt;
				const t = 1 - clamp(this.stateTimer / this.stateDuration, 0, 1);

				const shakeAmp = 2 + t * 5;
				this.boss.x = this.chargeAnchorX + (Math.random() - 0.5) * 2 * shakeAmp;
				this.boss.y = this.chargeAnchorY + (Math.random() - 0.5) * 2 * shakeAmp;
				this.cleaverOffset = -1.7 + (Math.random() - 0.5) * 0.25;
				this.renderChargeLine(true);

				if (this.stateTimer <= 0) {
					this.boss.x = this.chargeAnchorX;
					this.boss.y = this.chargeAnchorY;
					this.renderChargeLine(false);
					this.state = "charge";
					this.chargeTraveled = 0;
					this.chargeCooldown = cfg.ChargeCooldown * cdMult;
					this.hitDealt = false;
					this.playerSystem.shakeCamera(6, 0.14);
					this.audio.playZombieGrowl(true);
				}
				break;
			}

			case "charge": {
				const prevX = this.boss.x;
				const prevY = this.boss.y;
				const step = cfg.ChargeSpeed * dt;

				this.boss.x += this.chargeDirX * step;
				this.boss.y += this.chargeDirY * step;
				this.chargeTraveled += step;
				this.cleaverOffset = -1.4 + Math.sin(this.time * 45) * 0.2;

				const beforeColX = this.boss.x;
				const beforeColY = this.boss.y;
				resolveSoftCollisions(this.boss, obstacles, Config.ZombieMotion, dt);

				const pushedBack = Math.hypot(this.boss.x - beforeColX, this.boss.y - beforeColY);
				if (pushedBack > 2.5) {
					this.state = "stunned";
					this.stateDuration = cfg.StunDuration;
					this.stateTimer = cfg.StunDuration;
					this.playerSystem.shakeCamera(7, 0.2);
					break;
				}

				if (!this.hitDealt && dist <= 68) {
					this.hitDealt = true;
					this.playerSystem.takeDamage(cfg.Damage);
				}

				if (
					this.chargeTraveled >= cfg.ChargeDistance ||
					Math.hypot(this.boss.x - prevX, this.boss.y - prevY) < 0.5
				) {
					this.state = "recover";
					this.stateDuration = 0.4 * recoverMult;
					this.stateTimer = this.stateDuration;
				}
				break;
			}

			case "stunned": {
				this.stateTimer -= dt;
				this.cleaverOffset = 0.6;
				if (this.stateTimer <= 0) this.state = "chase";
				break;
			}
		}

		this.updateVisuals(dt);
	}

	/** Полёт и возврат тесака-бумеранга */
	private updateFlyingCleaver(
		player: IWorldInstance,
		obstacles: IWorldInstance[],
		dt: number
	): void {
		if (!this.cleaver || !this.boss) {
			this.cleaverFlying = false;
			return;
		}

		const cfg = Config.Boss;
		this.cleaver.angle += 22 * dt; // Быстрое вращение в полёте

		if (!this.cleaverReturning) {
			const step = cfg.ThrowSpeed * dt;
			this.cleaver.x += this.cleaverDirX * step;
			this.cleaver.y += this.cleaverDirY * step;
			this.cleaverTraveled += step;

			// Отскок обратно при достижении дистанции или ударе о стену/стеллаж
			let hitWall = false;
			for (const obs of obstacles) {
				if (this.cleaver.testOverlap(obs)) {
					hitWall = true;
					break;
				}
			}

			if (hitWall || this.cleaverTraveled >= cfg.ThrowDistance) {
				this.cleaverReturning = true;
			}
		} else {
			const toBossX = this.boss.x - this.cleaver.x;
			const toBossY = this.boss.y - this.cleaver.y;
			const distToBoss = Math.hypot(toBossX, toBossY);
			const returnSpeed = cfg.ThrowSpeed * 1.15;

			if (distToBoss <= 34) {
				this.cleaverFlying = false;
				this.cleaverReturning = false;
				return;
			}

			this.cleaver.x += (toBossX / distToBoss) * returnSpeed * dt;
			this.cleaver.y += (toBossY / distToBoss) * returnSpeed * dt;
		}

		// Урон игроку при попадании тесака (1 раз за бросок)
		if (!this.cleaverHitPlayer && this.cleaver.testOverlap(player)) {
			this.cleaverHitPlayer = true;
			this.playerSystem.takeDamage(cfg.Damage);
		}
	}

	private hasLineOfSight(
		x1: number,
		y1: number,
		x2: number,
		y2: number,
		obstacles: IWorldInstance[]
	): boolean {
		const dist = Math.hypot(x2 - x1, y2 - y1);
		if (dist < 32) return true;

		const stepSize = 20;
		const steps = Math.floor(dist / stepSize);
		const pad = 12;

		for (let i = 1; i < steps; i++) {
			const t = i / steps;
			const px = x1 + (x2 - x1) * t;
			const py = y1 + (y2 - y1) * t;

			for (const obs of obstacles) {
				const b = getBounds(obs);
				if (
					px >= b.left - pad &&
					px <= b.right + pad &&
					py >= b.top - pad &&
					py <= b.bottom + pad
				) {
					return false;
				}
			}
		}
		return true;
	}

	private breakNearbyBarricades(): void {
		if (!this.boss) return;
		const reach = Math.max(this.boss.width, this.boss.height) * 0.6 + 10;

		for (const b of this.barricadesSystem.getIntactBarricades()) {
			const hb = b.hitbox;
			const dx = Math.max(Math.abs(this.boss.x - hb.x) - hb.width * 0.5, 0);
			const dy = Math.max(Math.abs(this.boss.y - hb.y) - hb.height * 0.5, 0);
			if (Math.hypot(dx, dy) <= reach) {
				this.barricadesSystem.damageBarricade(b.id, b.maxHp);
				this.playerSystem.shakeCamera(8, 0.15);
				this.audio.playWoodBreak(true);
			}
		}
	}

	private updateVisuals(dt: number): void {
		if (!this.boss) return;

		const enragedScale = this.isEnraged ? 1.1 : 1.0;
		let scaleX = enragedScale * this.leapHeightScale;
		let scaleY = enragedScale * this.leapHeightScale;

		if (this.hitFlashTimer > 0) {
			this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
			const flashRatio =
				Config.ZombieMotion.HitFlashDuration > 0
					? this.hitFlashTimer / Config.ZombieMotion.HitFlashDuration
					: 0;

			this.boss.colorRgb = [1, 0.3, 0.3];
			this.boss.opacity = 0.85;
			scaleX *= 1 - flashRatio * 0.12;
			scaleY *= 1 + flashRatio * 0.14;
		} else if (
			this.state === "windup" ||
			this.state === "charge_windup" ||
			this.state === "throw_windup" ||
			this.state === "leap_windup"
		) {
			this.boss.colorRgb = [1, 0.25, 0.25];
			this.boss.opacity = 1;
			if (this.state === "charge_windup" || this.state === "leap_windup") {
				scaleX *= 1.08;
				scaleY *= 0.86; // Приседание перед рывком / прыжком
			}
		} else if (this.state === "charge" || this.state === "leap_air") {
			this.boss.colorRgb = [1, 0.45, 0.45];
			this.boss.opacity = 1;
			if (this.state === "charge") {
				scaleX *= 1.12;
				scaleY *= 0.9;
			}
		} else if (this.state === "stunned") {
			this.boss.colorRgb = [0.65, 0.65, 0.7];
			this.boss.opacity = 1;
			scaleX *= 1.08;
			scaleY *= 0.9;
		} else {
			this.boss.colorRgb = this.isEnraged ? [1, 0.65, 0.65] : [1, 1, 1];
			this.boss.opacity = 1;
		}

		this.boss.width = this.baseWidth * scaleX;
		this.boss.height = this.baseHeight * scaleY;

		// Если тесак в полёте — не привязываем его к руке
		if (this.cleaver && !this.cleaverFlying) {
			const ipX = this.boss.getImagePointX(1);
			const ipY = this.boss.getImagePointY(1);
			const hasCustomIp = Math.hypot(ipX - this.boss.x, ipY - this.boss.y) > 1;

			let handX = ipX;
			let handY = ipY;
			if (!hasCustomIp) {
				const handDist = this.boss.width * 0.42;
				const handAngle = this.boss.angle + 0.55;
				handX = this.boss.x + Math.cos(handAngle) * handDist;
				handY = this.boss.y + Math.sin(handAngle) * handDist;
			}

			const isSwinging = this.state === "windup" || this.state === "attack";
			const targetOrbit = isSwinging ? 1 : 0;
			const blendSpeed = isSwinging ? 22 : 12;
			this.cleaverOrbitBlend = lerp(
				this.cleaverOrbitBlend,
				targetOrbit,
				1 - Math.exp(-blendSpeed * dt)
			);

			const baseSwingAngle = isSwinging ? this.attackAngle : this.boss.angle;
			const arcAngle = baseSwingAngle + this.cleaverOffset;

			const orbitRadius = (58 + this.cleaverSwingBoost * 30) * enragedScale;
			const arcX = this.boss.x + Math.cos(arcAngle) * orbitRadius;
			const arcY = this.boss.y + Math.sin(arcAngle) * orbitRadius;

			this.cleaver.x = lerp(handX, arcX, this.cleaverOrbitBlend);
			this.cleaver.y = lerp(handY, arcY, this.cleaverOrbitBlend);
			this.cleaver.angle = arcAngle;

			const cleaverScale = enragedScale * this.leapHeightScale * (1 + this.cleaverSwingBoost * 0.28);
			this.cleaver.width = this.cleaverBaseW * cleaverScale;
			this.cleaver.height = this.cleaverBaseH * cleaverScale;
			this.cleaver.isVisible = true;
			this.cleaver.opacity = 1;
		}
	}

	private renderChargeLine(visible: boolean): void {
		if (!this.chargeLine || !this.boss) return;
		this.chargeLine.isVisible = visible;
		if (!visible) return;

		this.chargeLine.x = this.chargeAnchorX;
		this.chargeLine.y = this.chargeAnchorY;
		this.chargeLine.width = Config.Boss.ChargeDistance;
		this.chargeLine.angle = Math.atan2(this.chargeDirY, this.chargeDirX);
		this.chargeLine.opacity = 0.25 + Math.sin(this.time * 30) * 0.1;
	}

	private renderJumpTarget(visible: boolean): void {
		if (!this.jumpTarget) return;
		this.jumpTarget.isVisible = visible;
		if (!visible) return;

		const diameter = Config.Boss.LeapRadius * 2;
		this.jumpTarget.x = this.leapTargetX;
		this.jumpTarget.y = this.leapTargetY;
		this.jumpTarget.width = diameter;
		this.jumpTarget.height = diameter;
		this.jumpTarget.opacity = 0.22 + Math.sin(this.time * 24) * 0.08;
	}

	// --- Кровь при попаданиях ---

	private spawnBlood(x: number, y: number, hitAngle: number): void {
		const cfg = Config.Blood;

		if (!this.bloodSpriteClass) {
			const map = this.runtime.objects as unknown as Record<string, unknown>;
			const cls = (map[cfg.ObjectName] ?? map["ShellCasing"]) as
				| { createInstance?: (layer: string, x: number, y: number) => IWorldInstance }
				| undefined;
			if (cls && typeof cls.createInstance === "function") {
				this.bloodSpriteClass = cls;
			} else {
				return;
			}
		}

		for (let i = 0; i < cfg.ParticlesPerHit; i++) {
			if (this.bloodParticles.length >= cfg.MaxParticles) {
				const oldest = this.bloodParticles.shift();
				if (oldest) {
					try { oldest.instance.destroy(); } catch {}
				}
			}

			const inst = this.bloodSpriteClass.createInstance!(
				Config.Layers.Main,
				x + (Math.random() - 0.5) * 10,
				y + (Math.random() - 0.5) * 10
			);

			const angle = hitAngle + (Math.random() - 0.5) * cfg.SpreadRad;
			const speed = cfg.MinSpeed + Math.random() * (cfg.MaxSpeed - cfg.MinSpeed);
			const stayTime = cfg.StayMin + Math.random() * (cfg.StayMax - cfg.StayMin);
			const size = cfg.BaseSize * (0.85 + Math.random() * 0.9);
			const baseOpacity = 0.75 + Math.random() * 0.2;

			inst.width = size * (0.9 + Math.random() * 0.5);
			inst.height = size * (0.65 + Math.random() * 0.4);
			inst.angle = angle;
			inst.colorRgb = [
				0.55 + Math.random() * 0.25,
				0.02 + Math.random() * 0.04,
				0.02 + Math.random() * 0.04,
			];
			inst.opacity = baseOpacity;
			inst.zElevation = -1;

			this.bloodParticles.push({
				instance: inst,
				vx: Math.cos(angle) * speed,
				vy: Math.sin(angle) * speed,
				life: stayTime + cfg.FadeDuration,
				fadeDuration: cfg.FadeDuration,
				baseOpacity,
				settled: false,
			});
		}
	}

	private updateBlood(dt: number): void {
		if (this.bloodParticles.length === 0) return;

		const drag = Math.exp(-Config.Blood.Drag * dt);
		for (let i = this.bloodParticles.length - 1; i >= 0; i--) {
			const p = this.bloodParticles[i];
			p.life -= dt;

			if (p.life <= 0) {
				try { p.instance.destroy(); } catch {}
				this.bloodParticles.splice(i, 1);
				continue;
			}

			if (!p.settled) {
				p.vx *= drag;
				p.vy *= drag;
				p.instance.x += p.vx * dt;
				p.instance.y += p.vy * dt;

				if (Math.hypot(p.vx, p.vy) < 8) {
					p.vx = 0;
					p.vy = 0;
					p.settled = true;
				}
			}

			if (p.life < p.fadeDuration) {
				p.instance.opacity = (p.life / p.fadeDuration) * p.baseOpacity;
			}
		}
	}

	private clearBlood(): void {
		for (const p of this.bloodParticles) {
			try { p.instance.destroy(); } catch {}
		}
		this.bloodParticles = [];
	}

	private kill(): void {
		if (this.boss) {
			for (let i = 0; i < 3; i++) {
				this.spawnBlood(this.boss.x, this.boss.y, Math.random() * Math.PI * 2);
			}
		}
		this.playerSystem.shakeCamera(12, 0.35);
		this.destroyBossEntities();
		this.onBossKilledCallback?.();
	}

	private destroyBossEntities(): void {
		if (this.boss) {
			try { this.boss.destroy(); } catch {}
			this.boss = null;
		}
		if (this.cleaver) {
			try { this.cleaver.destroy(); } catch {}
			this.cleaver = null;
		}
		this.cleaverFlying = false;
		this.cleaverReturning = false;
		this.renderChargeLine(false);
		this.renderJumpTarget(false);
	}

	private getObjectClass(name: string): {
		createInstance?: (layer: string, x: number, y: number) => IWorldInstance;
		getFirstInstance?: () => IWorldInstance | null;
	} | null {
		const map = this.runtime.objects as unknown as Record<string, unknown>;
		const cls = map[name];
		return cls && typeof cls === "object"
			? (cls as {
					createInstance?: (layer: string, x: number, y: number) => IWorldInstance;
					getFirstInstance?: () => IWorldInstance | null;
			  })
			: null;
	}

	private getFirstObject(name: string): IWorldInstance | null {
		const cls = this.getObjectClass(name);
		if (!cls || typeof cls.getFirstInstance !== "function") return null;
		return cls.getFirstInstance();
	}
}