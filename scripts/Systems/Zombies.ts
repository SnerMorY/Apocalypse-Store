import { Config } from "../Core/Config.ts";
import { GameState } from "../Core/GameState.ts";
import { getObstaclesByTag, resolveSoftCollisions } from "../Core/Collision.ts";
import { PlayerSystem } from "./Player.ts";
import { BarricadesSystem } from "./Barricades.ts";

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
	maxLife: number;
	rotSpeed: number;
}

interface ZombieEntity {
	id: number;
	type: ZombieTypeId;
	instance: ISpriteInstance;
	baseWidth: number;
	baseHeight: number;
	hp: number;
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

	// HP-бар
	hpBar: IWorldInstance | null;
	hpBarFullWidth: number;
	maxHp: number;
}

export class ZombieSystem {
	private runtime: IRuntime;
	private gameState: GameState;
	private playerSystem: PlayerSystem;
	private barricadesSystem: BarricadesSystem;

	private zombies: Map<IWorldInstance, ZombieEntity> = new Map();
	private obstacleMapRegenerated: boolean = false;
	private zombieIdCounter: number = 0;
	private onZombieKilledCallback?: (type: ZombieTypeId) => void;

	// Частицы крови
	private bloodParticles: BloodParticle[] = [];
	private bloodSpriteClass: {
		createInstance?: (layer: string, x: number, y: number) => IWorldInstance;
	} | null = null;

	constructor(
		runtime: IRuntime,
		gameState: GameState,
		playerSystem: PlayerSystem,
		barricadesSystem: BarricadesSystem
	) {
		this.runtime = runtime;
		this.gameState = gameState;
		this.playerSystem = playerSystem;
		this.barricadesSystem = barricadesSystem;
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

		const entity: ZombieEntity = {
			id,
			type,
			instance,
			baseWidth: instance.width,
			baseHeight: instance.height,
			hp: stats.hp,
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

			hpBar: null,
			hpBarFullWidth: 32,
			maxHp: stats.hp,
		};

		// Создаём HP-бар над зомби
		let hpBar: IWorldInstance | null = null;
		let hpBarFullWidth = 32;
		const barClass = objectsMap[Config.Barricades.RepairBarObjectName];
		if (barClass && typeof barClass.createInstance === "function") {
			hpBar = barClass.createInstance(Config.Layers.Main, x, y - entity.baseHeight * 0.5 - 8);
			hpBarFullWidth = hpBar.width;
			hpBar.height = Math.max(2, hpBar.height * 0.12);
			hpBar.width = hpBarFullWidth;
			hpBar.colorRgb = [0.2, 0.9, 0.2];
		}

		entity.hpBar = hpBar;
		entity.hpBarFullWidth = hpBarFullWidth;
		entity.maxHp = stats.hp;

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

		entity.knockVx += Math.cos(hitAngle) * knockback * 10;
		entity.knockVy += Math.sin(hitAngle) * knockback * 10;

		this.playerSystem.shakeCamera(
			Config.CameraShake.ZombieHit.magnitude,
			Config.CameraShake.ZombieHit.duration
		);

		// Спавним кровь в точке попадания
		this.spawnBlood(instance.x, instance.y, hitAngle);

		if (entity.hp <= 0) {
			this.killZombie(entity);
		}

		return true;
	}

	public update(dt: number): void {
		// Частицы крови обновляем всегда (чтобы дозатухли даже после смерти всех зомби)
		this.updateBlood(dt);

		if (!this.gameState.is("WAVE_COMBAT", "WAVE_DRAFT", "WAVE_PREP")) return;
		if (this.zombies.size === 0) return;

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

				// 1. Инерция поворота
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

				// 2. Пошатывание и «хромота»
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

		// 3. Импульс отбрасывания
		moveX += entity.knockVx * dt;
		moveY += entity.knockVy * dt;

		const decay = Math.exp(-motion.KnockbackDecay * dt);
		entity.knockVx *= decay;
		entity.knockVy *= decay;

		z.x += moveX;
		z.y += moveY;

		// 4. Мягкие/жёсткие коллизии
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

	private updateVisuals(entity: ZombieEntity, target: PathNodePoint | null, dt: number): void {
		const z = entity.instance;

		// Обновляем HP-бар: позиция над зомби + ширина по HP
		if (entity.hpBar) {
			entity.hpBar.x = z.x;
			entity.hpBar.y = z.y - entity.baseHeight * 0.5 - 8;
			const hpRatio = Math.max(0, entity.hp / entity.maxHp);
			entity.hpBar.width = Math.max(2, entity.hpBarFullWidth * hpRatio);
			if (hpRatio > 0.6) {
				entity.hpBar.colorRgb = [0.2, 0.9, 0.2];
			} else if (hpRatio > 0.3) {
				entity.hpBar.colorRgb = [1, 0.8, 0.1];
			} else {
				entity.hpBar.colorRgb = [1, 0.2, 0.2];
			}
		}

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

			// Лёгкое сжатие/импульс при попадании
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
		if (entity.hpBar) {
			try { entity.hpBar.destroy(); } catch {}
			entity.hpBar = null;
		}
		try { entity.instance.destroy(); } catch {}
		this.onZombieKilledCallback?.(entity.type);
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

		// Регистрируем Family "Obstacle" как препятствие для Pathfinding (если Obstacles = Custom)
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

	// --- Эффект крови ---

	private spawnBlood(x: number, y: number, hitAngle: number): void {
		if (!this.bloodSpriteClass) {
			const map = this.runtime.objects as unknown as Record<string, unknown>;
			const cls = map["ShellCasing"] as {
				createInstance?: (layer: string, x: number, y: number) => IWorldInstance;
			} | undefined;
			if (cls && typeof cls.createInstance === "function") {
				this.bloodSpriteClass = cls;
			} else {
				return;
			}
		}

		const cfg = Config.Blood;
		const count = cfg.ParticlesPerHit;

		for (let i = 0; i < count; i++) {
			const inst = this.bloodSpriteClass.createInstance!(Config.Layers.Main, x, y);

			// Кровь летит назад от направления выстрела (отражение) + случайный разброс
			const randomAngle = hitAngle + Math.PI + (Math.random() - 0.5) * cfg.SpreadRad;
			const speed = cfg.MinSpeed + Math.random() * (cfg.MaxSpeed - cfg.MinSpeed);

			const life = cfg.MinLife + Math.random() * (cfg.MaxLife - cfg.MinLife);
			const size = cfg.BaseSize * (0.6 + Math.random() * 0.8);

			inst.width = size;
			inst.height = size * (0.5 + Math.random() * 0.5);
			inst.angle = Math.random() * Math.PI * 2;
			inst.colorRgb = [0.75 + Math.random() * 0.25, 0.02 + Math.random() * 0.06, 0.02 + Math.random() * 0.04];
			inst.opacity = 1;

			this.bloodParticles.push({
				instance: inst,
				vx: Math.cos(randomAngle) * speed,
				vy: Math.sin(randomAngle) * speed - 30,
				life,
				maxLife: life,
				rotSpeed: (Math.random() - 0.5) * 12,
			});
		}
	}

	private updateBlood(dt: number): void {
		if (this.bloodParticles.length === 0) return;

		const cfg = Config.Blood;
		const drag = Math.exp(-cfg.Drag * dt);

		for (let i = this.bloodParticles.length - 1; i >= 0; i--) {
			const p = this.bloodParticles[i];
			p.life -= dt;

			if (p.life <= 0) {
				try { p.instance.destroy(); } catch {}
				this.bloodParticles.splice(i, 1);
				continue;
			}

			// Гравитация + затухание скорости
			p.vy += cfg.Gravity * dt;
			p.vx *= drag;
			p.vy *= drag;

			p.instance.x += p.vx * dt;
			p.instance.y += p.vy * dt;
			p.instance.angle += p.rotSpeed * dt;

			// Затухание: плавное исчезновение в последние 40% жизни
			const fadeStart = 0.4;
			const ratio = p.life / p.maxLife;
			p.instance.opacity = ratio < fadeStart ? ratio / fadeStart : 1;
		}
	}

	private clearBlood(): void {
		for (const p of this.bloodParticles) {
			try { p.instance.destroy(); } catch {}
		}
		this.bloodParticles = [];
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