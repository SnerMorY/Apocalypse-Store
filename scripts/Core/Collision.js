import { Config } from "./Config.js";

function clamp(value, min, max) {
	return Math.max(min, Math.min(max, value));
}

/**
 * Возвращает все инстансы, у которых есть нужный тег.
 * Если в проекте есть Family "Obstacle" — берёт из него (быстрее),
 * иначе сканирует слой Main.
 */
export function getObstaclesByTag(runtime, tag) {
	const objectsMap = runtime.objects;

	// Быстрый путь: если в проекте создано Family "Obstacle"
	const obstacleFamily = objectsMap[Config.ObstacleFamilyName];
	if (obstacleFamily && typeof obstacleFamily.instances === "function") {
		const result = [];
		for (const raw of obstacleFamily.instances()) {
			const inst = raw;
			if (typeof inst.hasTags === "function" && inst.hasTags(tag)) {
				result.push(inst);
			}
		}
		if (tag === Config.CollisionTags.Player) {
			const barricades = objectsMap[Config.Barricades.HitboxObjectName];
			if (barricades && typeof barricades.instances === "function") {
				for (const raw of barricades.instances()) {
					result.push(raw);
				}
			}
		}
		return result;
	}

	// Фоллбэк: если Family нет, перебираем объекты на слое Main
	const mainLayer = runtime.layout.getLayer(Config.Layers.Main);
	const unique = new Set();

	for (const objClass of Object.values(objectsMap)) {
		if (!objClass || typeof objClass.instances !== "function") continue;

		for (const raw of objClass.instances()) {
			const inst = raw;
			if (
				inst &&
				typeof inst.hasTags === "function" &&
				inst.layer === mainLayer &&
				inst.hasTags(tag)
			) {
				unique.add(inst);
			}
		}
	}

	return Array.from(unique);
}

export function getBounds(inst) {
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
	hitbox,
	obstacles,
	cfg,
	dt,
	velocity
) {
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