import { Config } from "./Config.ts";
import { resolveSoftCollisions } from "./Collision.ts";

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

export interface PathPoint {
	x: number;
	y: number;
}

export interface EnemyMoveState {
	dirX: number;
	dirY: number;
	wobblePhase: number;
	wobbleFreq: number;
	speedMult: number;
	knockVx: number;
	knockVy: number;
	repathTimer: number;
	isFindingPath: boolean;
	pathNodes: PathPoint[];
	pathIndex: number;
}

let obstacleMapRegenerated = false;

const PATHFINDING_FAMILIES = ["TileObstacle", "SpriteObstacle"] as const;

let obstacleMapRegenPromise: Promise<void> | null = null;
const configuredBehaviors = new WeakSet<IPathfindingBehavior>();

export function resetNavigationCache(): void {
	obstacleMapRegenPromise = null;
}

export function createEnemyMoveState(wobbleFreqMin = 2.8, wobbleFreqMax = 4.2): EnemyMoveState {
	return {
		dirX: 0,
		dirY: 0,
		wobblePhase: Math.random() * Math.PI * 2,
		wobbleFreq: wobbleFreqMin + Math.random() * (wobbleFreqMax - wobbleFreqMin),
		speedMult: 0.92 + Math.random() * 0.16,
		knockVx: 0,
		knockVy: 0,
		repathTimer: Config.ZombieMotion.RepathInterval,
		isFindingPath: false,
		pathNodes: [],
		pathIndex: 0,
	};
}

/** Обновляет путь через Pathfinding (если поведение висит на спрайте) и двигает врага «живо» */
export function stepEnemyMovement(
	runtime: IRuntime,
	inst: IWorldInstance,
	state: EnemyMoveState,
	target: PathPoint | null,
	speed: number,
	obstacles: IWorldInstance[],
	dt: number,
	wobbleScale = 1.0
): void {
	const motion = Config.ZombieMotion;

	if (target) {
		state.repathTimer += dt;
		if (state.repathTimer >= motion.RepathInterval) {
			state.repathTimer = 0;
			requestPath(runtime, inst, state, target, speed);
		}
	}

	let moveX = 0;
	let moveY = 0;

	if (target) {
		let nextX = target.x;
		let nextY = target.y;

		if (state.pathIndex < state.pathNodes.length) {
			let node = state.pathNodes[state.pathIndex];
			let distToNode = Math.hypot(node.x - inst.x, node.y - inst.y);

			while (
				distToNode <= motion.NodeReachRadius &&
				state.pathIndex + 1 < state.pathNodes.length
			) {
				state.pathIndex++;
				node = state.pathNodes[state.pathIndex];
				distToNode = Math.hypot(node.x - inst.x, node.y - inst.y);
			}

			nextX = node.x;
			nextY = node.y;
		}

		const dx = nextX - inst.x;
		const dy = nextY - inst.y;
		const dist = Math.hypot(dx, dy);

		if (dist > 0.001) {
			const desiredX = dx / dist;
			const desiredY = dy / dist;

			if (state.dirX === 0 && state.dirY === 0) {
				state.dirX = desiredX;
				state.dirY = desiredY;
			} else {
				const blend = Math.min(1, motion.TurnRate * dt);
				state.dirX += (desiredX - state.dirX) * blend;
				state.dirY += (desiredY - state.dirY) * blend;

				const len = Math.hypot(state.dirX, state.dirY);
				if (len > 0) {
					state.dirX /= len;
					state.dirY /= len;
				}
			}

			state.wobblePhase += state.wobbleFreq * dt;
			const wobble = Math.sin(state.wobblePhase) * motion.WobbleStrength * wobbleScale;
			const speedPulse = 1 + Math.sin(state.wobblePhase * 2) * motion.SpeedPulseStrength * wobbleScale;

			const perpX = -state.dirY;
			const perpY = state.dirX;

			let finalDirX = state.dirX + perpX * wobble;
			let finalDirY = state.dirY + perpY * wobble;
			const finalLen = Math.hypot(finalDirX, finalDirY);
			if (finalLen > 0) {
				finalDirX /= finalLen;
				finalDirY /= finalLen;
			}

			const step = speed * state.speedMult * speedPulse * dt;
			moveX += finalDirX * step;
			moveY += finalDirY * step;
		}
	}

	moveX += state.knockVx * dt;
	moveY += state.knockVy * dt;

	const decay = Math.exp(-motion.KnockbackDecay * dt);
	state.knockVx *= decay;
	state.knockVy *= decay;

	inst.x += moveX;
	inst.y += moveY;

	resolveSoftCollisions(inst, obstacles, motion, dt);
}

function requestPath(
	runtime: IRuntime,
	inst: IWorldInstance,
	state: EnemyMoveState,
	target: PathPoint,
	speed: number
): void {
	const pf = getPathfinding(inst);
	if (!pf || state.isFindingPath) return;

	if (typeof pf.maxSpeed === "number") {
		pf.maxSpeed = speed;
	}

	state.isFindingPath = true;
	registerPathfindingObstacles(runtime, pf);

	ensureObstacleMap(pf)
		.then(() => pf.findPath(target.x, target.y))
		.then(() => {
			const nodes = extractPathNodes(pf);
			if (nodes.length === 0) return;

			let startIndex = 0;
			if (nodes.length > 1) {
				const distFirst = Math.hypot(nodes[0].x - inst.x, nodes[0].y - inst.y);
				if (distFirst <= Config.ZombieMotion.NodeReachRadius) {
					startIndex = 1;
				}
			}
			state.pathNodes = nodes;
			state.pathIndex = startIndex;
		})
		.catch(() => {})
		.finally(() => {
			state.isFindingPath = false;
		});
}

function getPathfinding(instance: IWorldInstance): IPathfindingBehavior | null {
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

function extractPathNodes(pf: IPathfindingBehavior): PathPoint[] {
	const nodes: PathPoint[] = [];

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

function registerPathfindingObstacles(runtime: IRuntime, pf: IPathfindingBehavior): void {
	if (configuredBehaviors.has(pf)) return;
	configuredBehaviors.add(pf);

	if (typeof pf.addObstacle !== "function") return;

	const objectsMap = runtime.objects as unknown as Record<string, unknown>;
	const familyNames = new Set<string>(PATHFINDING_FAMILIES);

	if (Config.ObstacleFamilyName) {
		familyNames.add(Config.ObstacleFamilyName);
	}

	for (const name of familyNames) {
		const obstacleClass = objectsMap[name];
		if (obstacleClass) {
			pf.addObstacle(obstacleClass);
		}
	}
}


function ensureObstacleMap(pf: IPathfindingBehavior): Promise<void> {
	if (obstacleMapRegenPromise) return obstacleMapRegenPromise;

	const regenFn =
		typeof pf.regenerateMap === "function"
			? () => pf.regenerateMap!()
			: typeof pf.regenerateObstacleMap === "function"
				? () => pf.regenerateObstacleMap!()
				: null;

	obstacleMapRegenPromise = regenFn
		? regenFn().catch(() => {
				obstacleMapRegenPromise = null;
			})
		: Promise.resolve();

	return obstacleMapRegenPromise;
}