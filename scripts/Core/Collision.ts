import { Config } from "./Config.ts";

export type CollisionTag = (typeof Config.CollisionTags)[keyof typeof Config.CollisionTags];
type ObjectClassLike = {
	instances?: () => Iterable<unknown>;
};

const COLLISION_FAMILIES = ["TileObstacle", "SpriteObstacle"] as const;

export interface BoxBounds {
	left: number;
	right: number;
	top: number;
	bottom: number;
}

export interface SoftCollisionConfig {
	RadiusFactor: number;
	SoftPenetrationLimit: number;
	SoftPushStiffness: number;
	CollisionIterations: number;
}

export interface Velocity2D {
	x: number;
	y: number;
}

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function matchesTag(raw: unknown, tag: CollisionTag): boolean {
	const inst = raw as {
		hasTags?: (t: string) => boolean;
		tags?: Iterable<string> | Set<string>;
		objectType?: { tags?: Iterable<string> | Set<string> };
		instVars?: Record<string, unknown>;
	};
	if (!inst) return false;

	if (typeof inst.hasTags === "function") {
		try {
			if (inst.hasTags(tag)) return true;
		} catch {}
	}

	for (const col of [inst.tags, inst.objectType?.tags]) {
		if (!col) continue;
		if (typeof (col as Set<string>).has === "function" && (col as Set<string>).has(tag)) {
			return true;
		}
		if (Array.isArray(col) && col.includes(tag)) return true;
	}

	const rawTagStr = inst.instVars?.Tags ?? inst.instVars?.tags ?? inst.instVars?.CollisionTags;
	if (typeof rawTagStr === "string") {
		const list = rawTagStr.split(/[\s,;]+/).filter(Boolean);
		if (list.includes(tag)) return true;
	}

	return false;
}

export function getObstaclesByTag(runtime: IRuntime, tag: CollisionTag): IWorldInstance[] {
	const objectsMap = runtime.objects as unknown as Record<string, ObjectClassLike | undefined>;
	const mainLayer = runtime.layout?.getLayer?.(Config.Layers.Main);
	const unique = new Set<IWorldInstance>();

	const collectFromFamily = (familyName: string, requireTagMatch: boolean): void => {
		const family = objectsMap[familyName];
		if (!family || typeof family.instances !== "function") return;

		for (const raw of family.instances()) {
			const inst = raw as Partial<IWorldInstance> | undefined;
			if (!inst || typeof inst.x !== "number" || typeof inst.y !== "number") continue;
			if (mainLayer && inst.layer && inst.layer !== mainLayer) continue;

			if (!requireTagMatch || matchesTag(inst, tag)) {
				unique.add(inst as IWorldInstance);
			}
		}
	};

	// 1. Сначала собираем из семейств TileObstacle и SpriteObstacle с фильтром по тегу
	for (const familyName of COLLISION_FAMILIES) {
		collectFromFamily(familyName, true);
	}

	// 2. Если теги в рантайме не читаются, но объекты уже разложены по семействам — берём их целиком
	if (unique.size === 0) {
		for (const familyName of COLLISION_FAMILIES) {
			collectFromFamily(familyName, false);
		}
	}

	// 3. Совместимость со старым ObstacleFamilyName (если в проекте ещё используется)
	if (Config.ObstacleFamilyName && !COLLISION_FAMILIES.includes(Config.ObstacleFamilyName as never)) {
		collectFromFamily(Config.ObstacleFamilyName, true);
	}

	// 4. Баррикады для коллизии игрока
	if (tag === Config.CollisionTags.Player) {
		collectFromFamily(Config.Barricades.HitboxObjectName, false);
	}

	return Array.from(unique);
}

export function getBounds(inst: IWorldInstance): BoxBounds {
	if (typeof inst.getBoundingBox === "function") {
		const b = inst.getBoundingBox();
		return {
			left: b.left,
			right: b.right,
			top: b.top,
			bottom: b.bottom,
		};
	}

	const hw = inst.width * 0.5;
	const hh = inst.height * 0.5;
	return {
		left: inst.x - hw,
		right: inst.x + hw,
		top: inst.y - hh,
		bottom: inst.y + hh,
	};
}

/**
 * Универсальное мягкое/жёсткое разрешение коллизий круга о прямоугольники.
 * Если передать velocity, дополнительно гасит скорость в стену, сохраняя скольжение.
 */
export function resolveSoftCollisions(
	hitbox: IWorldInstance,
	obstacles: IWorldInstance[],
	cfg: SoftCollisionConfig,
	dt: number,
	velocity?: Velocity2D
): void {
	if (obstacles.length === 0) return;

	const radius = Math.min(hitbox.width, hitbox.height) * cfg.RadiusFactor;
	const softFactor = Math.min(1, cfg.SoftPushStiffness * dt);

	for (let iter = 0; iter < cfg.CollisionIterations; iter++) {
		let hadCollision = false;

		for (const obs of obstacles) {
			const box = getBounds(obs);
			const px = hitbox.x;
			const py = hitbox.y;

			const closestX = clamp(px, box.left, box.right);
			const closestY = clamp(py, box.top, box.bottom);

			const dx = px - closestX;
			const dy = py - closestY;
			const distSq = dx * dx + dy * dy;

			if (distSq >= radius * radius) continue;

			hadCollision = true;

			if (distSq > 0.0001) {
				const dist = Math.sqrt(distSq);
				const penetration = radius - dist;
				const nx = dx / dist;
				const ny = dy / dist;

				const isDeep = penetration > cfg.SoftPenetrationLimit;
				const push = isDeep ? penetration : penetration * softFactor;

				hitbox.x += nx * push;
				hitbox.y += ny * push;

				if (velocity) {
					const vn = velocity.x * nx + velocity.y * ny;
					if (vn < 0) {
						velocity.x -= nx * vn;
						velocity.y -= ny * vn;
					}
				}
			} else {
				const toLeft = px - box.left;
				const toRight = box.right - px;
				const toTop = py - box.top;
				const toBottom = box.bottom - py;
				const minDist = Math.min(toLeft, toRight, toTop, toBottom);

				if (minDist === toLeft) {
					hitbox.x = box.left - radius;
					if (velocity) velocity.x = Math.min(0, velocity.x);
				} else if (minDist === toRight) {
					hitbox.x = box.right + radius;
					if (velocity) velocity.x = Math.max(0, velocity.x);
				} else if (minDist === toTop) {
					hitbox.y = box.top - radius;
					if (velocity) velocity.y = Math.min(0, velocity.y);
				} else {
					hitbox.y = box.bottom + radius;
					if (velocity) velocity.y = Math.max(0, velocity.y);
				}
			}
		}

		if (!hadCollision) break;
	}
}