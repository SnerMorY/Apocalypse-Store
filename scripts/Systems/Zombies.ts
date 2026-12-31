import { Config } from "../Core/Config.ts";
import { GameState } from "../Core/GameState.ts";
import { getObstaclesByTag, resolveSoftCollisions } from "../Core/Collision.ts";
import { PlayerSystem } from "./Player.ts";
import { BarricadesSystem } from "./Barricades.ts";
import { AudioSystem } from "../Core/AudioSystem.ts";

export type ZombieTypeId = keyof typeof Config.Zombies;
export type ZombieTargetType = (typeof Config.Zombies)[ZombieTypeId]["targetType"];

interface IPathfindingBehavior {
	maxSpeed?: number;
	nodeCount?: number;
	findPath(targetX: number, targetY: number): Promise<void>;
	getNodeCount?(): number;
	getNodeX?(index: number): number;
	getNodeY?(index: number): number;
	getNodeXAt?(index: number): number;
	getNodeYAt?(index: number): number;
	getAllNodes?(): Array<[number, number] | { x: number; y: number }>;
	addObstacle?(objectClass: unknown): void;
	regenerateMap?(): Promise<void>;
	regenerateObstacleMap?(): Promise<void>;
}

interface PathNodePoint {
	x: number;
	y: number;
}

interface BloodParticle {
	instance: IWorldInstance;
	vx: number;
	vy: number;
	life: number;
	fadeDuration: number;
	baseOpacity: number;
	settled: boolean;
}

interface ZombieEntity {
	id: number;
	type: ZombieTypeId;
	instance: ISpriteInstance;
	baseWidth: number;
	baseHeight: number;
	hp: number;
	maxHp: number;
	speed: number;
	damage: number;
	targetType: ZombieTargetType;

	// Состояние «живого» движения
	dirX: number;
	dirY: number;
	wobblePhase: number;
	wobbleFreq: number;
	speedMult: number;

	// Отбрасывание и вспышка при уроне
	knockVx: number;
	knockVy: number;
	hitFlashTimer: number;

	// Атака баррикад
	barricadeHitTimer: number;

	// Навигация
	repathTimer: number;
	isFindingPath: boolean;
	pathNodes: PathNodePoint[];
	pathIndex: number;

	// Кастомный HP-бар
	hpBarBg: IWorldInstance | null;
	hpBarFill: IWorldInstance | null;
	hpBarWidth: number;
	hpBarHeight: number;
	hpBarFillWidth: number;
	hpBarFillHeight: number;
	hpBarDisplayRatio: number;
	hpBarShowTimer: number;
	hpBarOpacity: number;
}

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function lerp(start: number, end: number, t: number): number {
	return start + (end - start) * clamp(t, 0, 1);
}

export class ZombieSystem {
	private runtime: IRuntime;
	private gameState: GameState;
	private playerSystem: PlayerSystem;
	private barricadesSystem: BarricadesSystem;
	private audio: AudioSystem;

	private zombies: Map<IWorldInstance, ZombieEntity> = new Map();
	private obstacleMapRegenerated: boolean = false;
	private zombieIdCounter: number = 0;
	private onZombieKilledCallback?: (type: ZombieTypeId) => void;

	// Пятна крови на полу
	private bloodParticles: BloodParticle[] = [];
	private bloodSpriteClass: {
		createInstance?: (layer: string, x: number, y: number) => IWorldInstance;
	} | null = null;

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

	public setOnZombieKilled(callback: (type: ZombieTypeId) => void): void {
		this.onZombieKilledCallback = callback;
	}

	public getAliveCount(): number {
		return this.zombies.size;
	}

	/** Чит: убить всех зомби сразу */
	public killAllZombies(): void {
		for (const entity of Array.from(this.zombies.values())) {
			this.killZombie(entity);
		}
	}

	/** Возвращает инстансы зомби для проверки попаданий из Weapon.ts */
	public getHitboxes(): IterableIterator<IWorldInstance> {
		return this.zombies.keys();
	}

	public reset(): void {
		for (const entity of this.zombies.values()) {
			this.destroyHpBar(entity);
			try {
				entity.instance.destroy();
			} catch {
				// Инстанс уже уничтожен движком при смене лэйаута
			}
		}
		this.zombies.clear();
		this.obstacleMapRegenerated = false;
		this.zombieIdCounter = 0;
		this.clearBlood();
	}

	/** Спавн зомби по имени единого спрайта из Config.Zombies */
	public spawn(type: ZombieTypeId, x: number, y: number): void {
		const stats = Config.Zombies[type];
		const objectsMap = this.runtime.objects as unknown as Record<
			string,
			{ createInstance?: (layer: string, x: number, y: number) => ISpriteInstance } | undefined
		>;

		const spriteClass = objectsMap[stats.objectName];
		if (!spriteClass || typeof spriteClass.createInstance !== "function") {
			console.error(`[ZombieSystem] Объект "${stats.objectName}" не найден в проекте!`);
			return;
		}

		const instance = spriteClass.createInstance(Config.Layers.Main, x, y);
		const id = ++this.zombieIdCounter;

		const hpCfg = Config.ZombieHpBar;
		const isBoss = type === "Boss";
		const barWidth = isBoss ? hpCfg.BossWidth : hpCfg.Width;
		const barHeight = isBoss ? hpCfg.BossHeight : hpCfg.Height;
		const fillWidth = Math.max(2, barWidth - hpCfg.InnerPaddingX * 2);
		const fillHeight = Math.max(1, barHeight - hpCfg.InnerPaddingY * 2);

		const entity: ZombieEntity = {
			id,
			type,
			instance,
			baseWidth: instance.width,
			baseHeight: instance.height,
			hp: stats.hp,
			maxHp: stats.hp,
			speed: stats.speed,
			damage: stats.damage,
			targetType: stats.targetType,

			dirX: 0,
			dirY: 0,
			wobblePhase: Math.random() * Math.PI * 2,
			wobbleFreq: 2.8 + Math.random() * 1.4,
			speedMult: 0.9 + Math.random() * 0.2,

			knockVx: 0,
			knockVy: 0,
			hitFlashTimer: 0,
			barricadeHitTimer: 0,

			repathTimer: Config.ZombieMotion.RepathInterval,
			isFindingPath: false,
			pathNodes: [],
			pathIndex: 0,

			hpBarBg: null,
			hpBarFill: null,
			hpBarWidth: barWidth,
			hpBarHeight: barHeight,
			hpBarFillWidth: fillWidth,
			hpBarFillHeight: fillHeight,
			hpBarDisplayRatio: 1,
			hpBarShowTimer: 0,
			hpBarOpacity: isBoss ? hpCfg.MaxOpacity : 0,
		};

		this.createHpBar(entity, x, y);
		this.zombies.set(instance, entity);

		if (Config.ZombieMotion.Debug) {
			const pf = this.getPathfinding(instance);
			console.log(
				`[Zombie #${id}] Спавн (${type}) в (${Math.round(x)}, ${Math.round(y)}). Pathfinding найден:`,
				Boolean(pf)
			);
		}

		this.requestPath(entity);
	}

	public damageZombie(
		instance: IWorldInstance,
		damage: number,
		knockback: number,
		hitAngle: number
	): boolean {
		const entity = this.zombies.get(instance);
		if (!entity) return false;

		entity.hp -= damage;
		entity.hitFlashTimer = Config.ZombieMotion.HitFlashDuration;
		entity.hpBarShowTimer = Config.ZombieHpBar.ShowDuration;

		entity.knockVx += Math.cos(hitAngle) * knockback * 10;
		entity.knockVy += Math.sin(hitAngle) * knockback * 10;

		this.playerSystem.shakeCamera(
			Config.CameraShake.ZombieHit.magnitude,
			Config.CameraShake.ZombieHit.duration
		);

		this.spawnBlood(instance.x, instance.y, hitAngle);
		this.audio.playZombieHit();

		if (entity.hp <= 0) {
			this.killZombie(entity);
		}

		return true;
	}

	public update(dt: number): void {
		this.updateBlood(dt);

		if (!this.gameState.is("WAVE_COMBAT", "WAVE_DRAFT", "WAVE_PREP")) return;
		if (this.zombies.size === 0) return;

		if (Math.random() < 0.005) {
			this.audio.playZombieGrowl(false);
		}

		const obstacles = getObstaclesByTag(this.runtime, Config.CollisionTags.Zombie);
		const intactBarricades = this.barricadesSystem.getIntactBarricades();
		const zombieObstacles = [
			...obstacles,
			...intactBarricades.map((b) => b.hitbox),
		];
		const playerHitbox = this.runtime.objects.PlayerHitbox.getFirstInstance();

		for (const entity of Array.from(this.zombies.values())) {
			const target = this.resolveTargetPosition(entity, playerHitbox);

			entity.repathTimer += dt;
			if (entity.repathTimer >= Config.ZombieMotion.RepathInterval) {
				entity.repathTimer = 0;
				this.requestPath(entity, target);
			}

			this.updateMovement(entity, target, zombieObstacles, dt);
			this.handleBarricadeAttack(entity, intactBarricades, dt);
			this.updateVisuals(entity, target, dt);

			if (playerHitbox && entity.instance.testOverlap(playerHitbox)) {
				this.handlePlayerContact(entity, playerHitbox);
			}
		}
	}

	// --- Кастомный HP-бар ---

	private createHpBar(entity: ZombieEntity, x: number, y: number): void {
		const cfg = Config.ZombieHpBar;
		const objectsMap = this.runtime.objects as unknown as Record<
			string,
			{ createInstance?: (layer: string, x: number, y: number) => IWorldInstance } | undefined
		>;

		const bgClass = objectsMap[cfg.BgObjectName];
		const fillClass = objectsMap[cfg.FillObjectName];
		if (
			!bgClass ||
			typeof bgClass.createInstance !== "function" ||
			!fillClass ||
			typeof fillClass.createInstance !== "function"
		) {
			return;
		}

		const barY = y - entity.baseHeight * 0.5 - cfg.OffsetY;
		const fillLeftX = x - entity.hpBarFillWidth * 0.5;

		// Подложка (Origin: центр)
		const bg = bgClass.createInstance(Config.Layers.Main, x, barY);
		bg.width = entity.hpBarWidth;
		bg.height = entity.hpBarHeight;
		bg.opacity = entity.hpBarOpacity;

		// Заполнитель (Origin: слева по центру)
		const fill = fillClass.createInstance(Config.Layers.Main, fillLeftX, barY);
		fill.width = entity.hpBarFillWidth;
		fill.height = entity.hpBarFillHeight;
		fill.opacity = entity.hpBarOpacity;

		if (cfg.TintFillByHp) {
			fill.colorRgb = [0.28, 0.88, 0.38];
		}

		const visible = entity.hpBarOpacity > 0.01;
		bg.isVisible = visible;
		fill.isVisible = visible;

		entity.hpBarBg = bg;
		entity.hpBarFill = fill;
	}

	private updateHpBar(entity: ZombieEntity, dt: number): void {
		if (!entity.hpBarBg || !entity.hpBarFill) return;

		const cfg = Config.ZombieHpBar;
		const isBoss = entity.type === "Boss";

		// Таймер видимости после последнего попадания (у Босса виден всегда)
		let targetOpacity = 0;
		if (isBoss) {
			targetOpacity = cfg.MaxOpacity;
		} else if (entity.hpBarShowTimer > 0) {
			entity.hpBarShowTimer = Math.max(0, entity.hpBarShowTimer - dt);
			targetOpacity = cfg.MaxOpacity;
		}

		// Плавное появление (быстрое) и затухание (по FadeDuration)
		if (targetOpacity > entity.hpBarOpacity) {
			entity.hpBarOpacity = lerp(entity.hpBarOpacity, targetOpacity, 1 - Math.exp(-20 * dt));
		} else if (targetOpacity < entity.hpBarOpacity) {
			const fadeStep = cfg.FadeDuration > 0 ? (cfg.MaxOpacity / cfg.FadeDuration) * dt : cfg.MaxOpacity;
			entity.hpBarOpacity = Math.max(targetOpacity, entity.hpBarOpacity - fadeStep);
		}

		const isVisible = entity.hpBarOpacity > 0.01;
		entity.hpBarBg.isVisible = isVisible;
		entity.hpBarFill.isVisible = isVisible;
		if (!isVisible) return;

		// Плавное уменьшение полоски HP
		const actualRatio = clamp(entity.hp / entity.maxHp, 0, 1);
		entity.hpBarDisplayRatio = lerp(
			entity.hpBarDisplayRatio,
			actualRatio,
			1 - Math.exp(-16 * dt)
		);

		const z = entity.instance;
		const barY = z.y - entity.baseHeight * 0.5 - cfg.OffsetY;
		const fillLeftX = z.x - entity.hpBarFillWidth * 0.5;

		entity.hpBarBg.x = z.x;
		entity.hpBarBg.y = barY;
		entity.hpBarBg.opacity = entity.hpBarOpacity;

		entity.hpBarFill.x = fillLeftX;
		entity.hpBarFill.y = barY;
		entity.hpBarFill.width = Math.max(0.5, entity.hpBarFillWidth * entity.hpBarDisplayRatio);
		entity.hpBarFill.opacity = entity.hpBarOpacity;

		if (cfg.TintFillByHp) {
			if (actualRatio > 0.55) {
				entity.hpBarFill.colorRgb = [0.28, 0.88, 0.38];
			} else if (actualRatio > 0.25) {
				entity.hpBarFill.colorRgb = [1, 0.78, 0.15];
			} else {
				entity.hpBarFill.colorRgb = [1, 0.22, 0.22];
			}
		}
	}

	private destroyHpBar(entity: ZombieEntity): void {
		if (entity.hpBarBg) {
			try { entity.hpBarBg.destroy(); } catch {}
			entity.hpBarBg = null;
		}
		if (entity.hpBarFill) {
			try { entity.hpBarFill.destroy(); } catch {}
			entity.hpBarFill = null;
		}
	}

	// --- Движение и бой ---

	private resolveTargetPosition(
		entity: ZombieEntity,
		playerHitbox: IWorldInstance | null
	): PathNodePoint | null {
		if (entity.targetType === "player" && playerHitbox) {
			return { x: playerHitbox.x, y: playerHitbox.y };
		}
		return null;
	}

	private updateMovement(
		entity: ZombieEntity,
		target: PathNodePoint | null,
		obstacles: IWorldInstance[],
		dt: number
	): void {
		const motion = Config.ZombieMotion;
		const z = entity.instance;

		let moveX = 0;
		let moveY = 0;

		if (target) {
			let nextX = target.x;
			let nextY = target.y;

			if (entity.pathIndex < entity.pathNodes.length) {
				let node = entity.pathNodes[entity.pathIndex];
				let distToNode = Math.hypot(node.x - z.x, node.y - z.y);

				while (
					distToNode <= motion.NodeReachRadius &&
					entity.pathIndex + 1 < entity.pathNodes.length
				) {
					entity.pathIndex++;
					node = entity.pathNodes[entity.pathIndex];
					distToNode = Math.hypot(node.x - z.x, node.y - z.y);
				}

				nextX = node.x;
				nextY = node.y;
			}

			const dx = nextX - z.x;
			const dy = nextY - z.y;
			const dist = Math.hypot(dx, dy);

			if (dist > 0.001) {
				const desiredX = dx / dist;
				const desiredY = dy / dist;

				if (entity.dirX === 0 && entity.dirY === 0) {
					entity.dirX = desiredX;
					entity.dirY = desiredY;
				} else {
					const blend = Math.min(1, motion.TurnRate * dt);
					entity.dirX += (desiredX - entity.dirX) * blend;
					entity.dirY += (desiredY - entity.dirY) * blend;

					const len = Math.hypot(entity.dirX, entity.dirY);
					if (len > 0) {
						entity.dirX /= len;
						entity.dirY /= len;
					}
				}

				entity.wobblePhase += entity.wobbleFreq * dt;
				const wobble = Math.sin(entity.wobblePhase) * motion.WobbleStrength;
				const speedPulse = 1 + Math.sin(entity.wobblePhase * 2) * motion.SpeedPulseStrength;

				const perpX = -entity.dirY;
				const perpY = entity.dirX;

				let finalDirX = entity.dirX + perpX * wobble;
				let finalDirY = entity.dirY + perpY * wobble;
				const finalLen = Math.hypot(finalDirX, finalDirY);
				if (finalLen > 0) {
					finalDirX /= finalLen;
					finalDirY /= finalLen;
				}

				const step = entity.speed * entity.speedMult * speedPulse * dt;
				moveX += finalDirX * step;
				moveY += finalDirY * step;
			}
		}

		moveX += entity.knockVx * dt;
		moveY += entity.knockVy * dt;

		const decay = Math.exp(-motion.KnockbackDecay * dt);
		entity.knockVx *= decay;
		entity.knockVy *= decay;

		z.x += moveX;
		z.y += moveY;

		resolveSoftCollisions(z, obstacles, motion, dt);
	}

	private handleBarricadeAttack(
		entity: ZombieEntity,
		intactBarricades: ReturnType<BarricadesSystem["getIntactBarricades"]>,
		dt: number
	): void {
		if (entity.barricadeHitTimer > 0) {
			entity.barricadeHitTimer = Math.max(0, entity.barricadeHitTimer - dt);
			return;
		}

		const z = entity.instance;
		const reach = Math.max(z.width, z.height) * 0.6 + 8;

		for (const b of intactBarricades) {
			const hb = b.hitbox;
			const dx = Math.max(Math.abs(z.x - hb.x) - hb.width * 0.5, 0);
			const dy = Math.max(Math.abs(z.y - hb.y) - hb.height * 0.5, 0);

			if (Math.hypot(dx, dy) <= reach) {
				const dmg = entity.type === "Boss" ? b.maxHp : Config.Barricades.ZombieHitDamage;
				this.barricadesSystem.damageBarricade(b.id, dmg);
				entity.barricadeHitTimer = Config.Barricades.ZombieHitCooldown;
				break;
			}
		}
	}

	/** Отбрасывает всех зомби в радиусе от точки (при прибитии доски баррикады) */
	public pushZombiesFrom(x: number, y: number, radius: number, force: number): void {
		for (const entity of this.zombies.values()) {
			const dx = entity.instance.x - x;
			const dy = entity.instance.y - y;
			const dist = Math.hypot(dx, dy);
			if (dist > radius) continue;

			const angle = dist > 0.001 ? Math.atan2(dy, dx) : Math.random() * Math.PI * 2;
			const falloff = 1 - (dist / radius) * 0.4;
			entity.knockVx += Math.cos(angle) * force * falloff;
			entity.knockVy += Math.sin(angle) * force * falloff;
		}
	}

	private updateVisuals(entity: ZombieEntity, target: PathNodePoint | null, dt: number): void {
		const z = entity.instance;

		this.updateHpBar(entity, dt);

		if (entity.dirX !== 0 || entity.dirY !== 0) {
			z.angle = Math.atan2(entity.dirY, entity.dirX);
		} else if (target) {
			z.angle = Math.atan2(target.y - z.y, target.x - z.x);
		}

		if (entity.hitFlashTimer > 0) {
			entity.hitFlashTimer = Math.max(0, entity.hitFlashTimer - dt);
			const flashRatio =
				Config.ZombieMotion.HitFlashDuration > 0
					? entity.hitFlashTimer / Config.ZombieMotion.HitFlashDuration
					: 0;

			z.colorRgb = [1, 0.3, 0.3];
			z.opacity = 0.85;
			z.width = entity.baseWidth * (1 - flashRatio * 0.12);
			z.height = entity.baseHeight * (1 + flashRatio * 0.14);
		} else {
			z.colorRgb = [1, 1, 1];
			z.opacity = 1;
			z.width = entity.baseWidth;
			z.height = entity.baseHeight;
		}
	}

	private handlePlayerContact(entity: ZombieEntity, playerHitbox: IWorldInstance): void {
		const didDamage = this.playerSystem.takeDamage(entity.damage);
		if (!didDamage) return;

		const angle = Math.atan2(entity.instance.y - playerHitbox.y, entity.instance.x - playerHitbox.x);
		entity.knockVx = Math.cos(angle) * Config.ZombieMotion.ContactPushback;
		entity.knockVy = Math.sin(angle) * Config.ZombieMotion.ContactPushback;
	}

	private killZombie(entity: ZombieEntity): void {
		this.zombies.delete(entity.instance);
		this.destroyHpBar(entity);
		try { entity.instance.destroy(); } catch {}
		this.onZombieKilledCallback?.(entity.type);
	}

	// --- Эффект крови (брызги + пятна на полу) ---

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
				x + (Math.random() - 0.5) * 6,
				y + (Math.random() - 0.5) * 6
			);

			const angle = hitAngle + (Math.random() - 0.5) * cfg.SpreadRad;
			const speed = cfg.MinSpeed + Math.random() * (cfg.MaxSpeed - cfg.MinSpeed);
			const stayTime = cfg.StayMin + Math.random() * (cfg.StayMax - cfg.StayMin);
			const size = cfg.BaseSize * (0.65 + Math.random() * 0.85);
			const baseOpacity = 0.72 + Math.random() * 0.2;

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

	// --- Работа с Pathfinding ---

	private requestPath(entity: ZombieEntity, target?: PathNodePoint | null): void {
		const pf = this.getPathfinding(entity.instance);
		if (!pf) {
			if (Config.ZombieMotion.Debug) {
				console.warn(`[Zombie #${entity.id}] Нет поведения Pathfinding на спрайте!`);
			}
			return;
		}
		if (entity.isFindingPath) return;

		const resolvedTarget =
			target ?? this.resolveTargetPosition(entity, this.runtime.objects.PlayerHitbox.getFirstInstance());
		if (!resolvedTarget) return;

		if (typeof pf.maxSpeed === "number") {
			pf.maxSpeed = entity.speed;
		}

		entity.isFindingPath = true;

		const objectsMap = this.runtime.objects as unknown as Record<string, unknown>;
		const obstacleClass = objectsMap[Config.ObstacleFamilyName];

		if (!this.obstacleMapRegenerated && obstacleClass && typeof pf.addObstacle === "function") {
			pf.addObstacle(obstacleClass);
			if (Config.ZombieMotion.Debug) {
				console.log(`[ZombieSystem] Зарегистрировано препятствие "${Config.ObstacleFamilyName}" для Pathfinding`);
			}
		}

		const regenFn =
			typeof pf.regenerateMap === "function"
				? () => pf.regenerateMap!()
				: typeof pf.regenerateObstacleMap === "function"
					? () => pf.regenerateObstacleMap!()
					: null;

		const mapPromise =
			!this.obstacleMapRegenerated && regenFn
				? regenFn()
						.then(() => {
							this.obstacleMapRegenerated = true;
							if (Config.ZombieMotion.Debug) {
								console.log("[ZombieSystem] Карта препятствий Pathfinding успешно пересобрана");
							}
						})
						.catch((err) => {
							console.error("[ZombieSystem] Ошибка regenerateMap:", err);
						})
				: Promise.resolve();

		mapPromise
			.then(() => pf.findPath(resolvedTarget.x, resolvedTarget.y))
			.then(() => {
				if (!this.zombies.has(entity.instance)) return;
				const nodes = this.extractPathNodes(pf);

				if (Config.ZombieMotion.Debug) {
					console.log(
						`[Zombie #${entity.id}] Путь найден: ${nodes.length} узлов`,
						nodes.length > 0
							? nodes.map((n) => `(${Math.round(n.x)},${Math.round(n.y)})`).join(" -> ")
							: "ПУСТО (идёт напрямую!)"
					);
				}

				let startIndex = 0;
				if (nodes.length > 1) {
					const distFirst = Math.hypot(nodes[0].x - entity.instance.x, nodes[0].y - entity.instance.y);
					if (distFirst <= Config.ZombieMotion.NodeReachRadius) {
						startIndex = 1;
					}
				}

				entity.pathNodes = nodes;
				entity.pathIndex = startIndex;
			})
			.catch((err) => {
				if (Config.ZombieMotion.Debug) {
					console.error(`[Zombie #${entity.id}] Ошибка findPath:`, err);
				}
			})
			.finally(() => {
				entity.isFindingPath = false;
			});
	}

	private getPathfinding(instance: IWorldInstance): IPathfindingBehavior | null {
		const behaviors = (instance as unknown as { behaviors?: Record<string, unknown> }).behaviors;
		if (!behaviors) return null;

		const proto = Object.getPrototypeOf(behaviors);
		const keys = new Set<string>([
			"Pathfinding",
			"ПоискПути",
			...Object.keys(behaviors),
			...Object.getOwnPropertyNames(behaviors),
			...(proto ? Object.getOwnPropertyNames(proto) : []),
		]);

		for (const key of keys) {
			if (key === "constructor") continue;
			const raw = behaviors[key] as Partial<IPathfindingBehavior> | undefined;
			if (raw && typeof raw.findPath === "function") {
				return raw as IPathfindingBehavior;
			}
		}

		return null;
	}

	private extractPathNodes(pf: IPathfindingBehavior): PathNodePoint[] {
		const nodes: PathNodePoint[] = [];

		if (typeof pf.getAllNodes === "function") {
			const all = pf.getAllNodes();
			if (Array.isArray(all)) {
				for (const item of all) {
					if (Array.isArray(item) && item.length >= 2) {
						nodes.push({ x: item[0], y: item[1] });
					} else if (item && typeof item === "object" && "x" in item && "y" in item) {
						nodes.push({ x: item.x, y: item.y });
					}
				}
				if (nodes.length > 0) return nodes;
			}
		}

		const count =
			typeof pf.nodeCount === "number"
				? pf.nodeCount
				: typeof pf.getNodeCount === "function"
					? pf.getNodeCount()
					: 0;

		const getX =
			typeof pf.getNodeX === "function"
				? (i: number) => pf.getNodeX!(i)
				: typeof pf.getNodeXAt === "function"
					? (i: number) => pf.getNodeXAt!(i)
					: null;

		const getY =
			typeof pf.getNodeY === "function"
				? (i: number) => pf.getNodeY!(i)
				: typeof pf.getNodeYAt === "function"
					? (i: number) => pf.getNodeYAt!(i)
					: null;

		if (getX && getY) {
			for (let i = 0; i < count; i++) {
				nodes.push({ x: getX(i), y: getY(i) });
			}
		}

		return nodes;
	}
}