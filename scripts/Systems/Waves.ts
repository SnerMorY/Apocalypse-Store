import { Config } from "../Core/Config.ts";
import { GameState } from "../Core/GameState.ts";
import { AudioSystem } from "../Core/AudioSystem.ts";
import { ZombieSystem, ZombieTypeId } from "./Zombies.ts";
import { BossSystem } from "./Boss.ts";

interface WaveDefinition {
	spawnInterval: number;
	isBossWave?: boolean;
	enemies: Partial<Record<ZombieTypeId, number>>;
}

export class WaveSystem {
	private runtime: IRuntime;
	private gameState: GameState;
	private zombieSystem: ZombieSystem;
	private bossSystem: BossSystem;
	private audio: AudioSystem;

	private currentWaveIndex: number = 0;
	private spawnQueue: ZombieTypeId[] = [];
	private spawnTimer: number = 0;

	private prepTimer: number = 0;
	private runTime: number = 0;
	private combatTime: number = 0;
	private delayDraftTimestamp: number = 0;
	private lastRealTimestamp: number = 0;
	private zombiesKilled: number = 0;

	private isTimerPaused: boolean = false;
	private timerScale: number = 1;

	constructor(
		runtime: IRuntime,
		gameState: GameState,
		zombieSystem: ZombieSystem,
		bossSystem: BossSystem,
		audio: AudioSystem
	) {
		this.runtime = runtime;
		this.gameState = gameState;
		this.zombieSystem = zombieSystem;
		this.bossSystem = bossSystem;
		this.audio = audio;

		this.zombieSystem.setOnZombieKilled((_type: ZombieTypeId) => {
			this.zombiesKilled++;
		});
	}

	public reset(): void {
		this.currentWaveIndex = 0;
		this.spawnQueue = [];
		this.spawnTimer = 0;
		this.prepTimer = 0;
		this.runTime = 0;
		this.combatTime = 0;
		this.delayDraftTimestamp = 0;
		this.zombiesKilled = 0;
		this.isTimerPaused = false;
		this.timerScale = 1;
		this.lastRealTimestamp = performance.now();

		this.startWave(0);
	}

	/** Принудительно поставить таймер на паузу или снять с неё */
	public setTimerPaused(paused: boolean): void {
		this.isTimerPaused = paused;
	}

	/** Задать свой множитель скорости таймера (1 — обычно, 0.5 — в 2 раза медленнее) */
	public setTimerScale(scale: number): void {
		this.timerScale = Math.max(0, scale);
	}

	/** Чит: очистить очередь спавна, чтобы волна закончилась после убийства всех зомби */
	public skipWave(): void {
		this.spawnQueue = [];
	}

	/** Чит: мгновенно завершить фазу отдыха и начать следующую волну */
	public skipPrep(): void {
		this.prepTimer = 0;
	}

	/** Вызов из DraftCards.ts, когда игрок выбрал карточку */
	public completeDraft(): void {
		if (!this.gameState.is("WAVE_DRAFT")) return;

		this.prepTimer = Config.PrepTime ?? 5;
		this.gameState.set("WAVE_PREP");
	}

	public update(dt: number): void {
		const now = performance.now();
		const realDt =
			this.lastRealTimestamp > 0
				? Math.min(0.1, (now - this.lastRealTimestamp) / 1000)
				: 0;
		this.lastRealTimestamp = now;

		if (this.gameState.is("MENU", "GAME_OVER", "VICTORY", "PAUSED")) return;

		this.updateRunTimer(dt, realDt);

		if (this.gameState.is("WAVE_COMBAT")) {
			this.updateCombat(dt);
		} else if (this.gameState.is("WAVE_PREP")) {
			this.updatePrep(realDt);
		}
	}

	private updateRunTimer(dt: number, realDt: number): void {
		if (this.isTimerPaused || this.timerScale <= 0) return;

		const mode = Config.RunTimer.ModeByState[this.gameState.current];
		if (mode === "paused") return;

		// dt в Construct 3 уже умножен на runtime.timeScale
		const delta = mode === "scaled" ? dt : realDt;
		this.runTime += delta * this.timerScale;
	}

	// --- Геттеры для HudUi.ts ---

	public getCurrentWaveNumber(): number {
		return this.currentWaveIndex + 1;
	}

	public getTotalWaves(): number {
		return Config.Waves.length;
	}

	/** Используется в HudUi.ts, чтобы скрыть плашку «Зомби: кол-во» на волне босса */
	public isBossWave(): boolean {
		const wave = Config.Waves[this.currentWaveIndex] as WaveDefinition | undefined;
		return Boolean(wave?.isBossWave) || this.currentWaveIndex >= Config.Waves.length - 1;
	}

	/** Только живые зомби на карте (без спойлеров очереди спавна) */
	public getAliveZombies(): number {
		return this.zombieSystem.getAliveCount();
	}

	public getPrepTimeLeft(): number {
		return Math.max(0, this.prepTimer);
	}

	public getRunTime(): number {
		return this.runTime;
	}

	public getZombiesKilled(): number {
		return this.zombiesKilled;
	}

	// --- Внутренняя логика волн ---

	private startWave(waveIndex: number): void {
		this.currentWaveIndex = waveIndex;
		const wave = Config.Waves[waveIndex] as WaveDefinition | undefined;
		if (!wave) return;

		this.combatTime = 0;
		this.delayDraftTimestamp = 0;
		this.audio.playWaveStart(this.isBossWave());

		if (this.isBossWave()) {
			const bossSpawners = this.getSpawnerInstances(Config.Boss.SpawnerName);
			const fallback =
				bossSpawners.length > 0
					? bossSpawners
					: this.getSpawnerInstances("ZombieSpawner");

			if (fallback.length > 0) {
				const chosen = fallback[0];
				this.bossSystem.spawn(chosen.x, chosen.y);
			} else {
				console.warn(
					`[WaveSystem] Не найдено ни одного спавнера "${Config.Boss.SpawnerName}" для босса!`
				);
			}

			this.spawnQueue = [];
			this.spawnTimer = Config.Boss.EndlessSpawnInterval;
			return;
		}

		this.spawnQueue = this.buildShuffledQueue(wave.enemies);
		this.spawnTimer = 0;
	}

	private updateCombat(dt: number): void {
		const wave = Config.Waves[this.currentWaveIndex] as WaveDefinition | undefined;
		if (!wave) return;

		this.combatTime += dt;

		// Финальная волна босса: бесконечный спавн зомби, пока босс жив
		if (this.isBossWave()) {
			if (this.bossSystem.isAlive()) {
				this.spawnTimer -= dt;
				if (
					this.spawnTimer <= 0 &&
					this.zombieSystem.getAliveCount() < Config.Boss.MaxAliveZombiesWithBoss
				) {
					const nextType: ZombieTypeId = Math.random() < 0.7 ? "Walker" : "Runner";
					this.spawnEnemyAtRandomSpawner(nextType);
					this.spawnTimer = Config.Boss.EndlessSpawnInterval;
				}
			} else if (this.zombieSystem.getAliveCount() === 0) {
				// Босс убит и все оставшиеся зомби добиты -> Победа
				this.gameState.set("VICTORY");
			}
			return;
		}

		// Обычные волны
		if (this.spawnQueue.length > 0) {
			this.spawnTimer -= dt;
			if (this.spawnTimer <= 0) {
				const nextType = this.spawnQueue.pop()!;
				this.spawnEnemyAtRandomSpawner(nextType);
				this.spawnTimer = wave.spawnInterval;
			}
		}

		if (this.spawnQueue.length === 0 && this.zombieSystem.getAliveCount() === 0) {
			if (this.delayDraftTimestamp !== 0 && this.combatTime >= this.delayDraftTimestamp) {
				this.gameState.set("WAVE_DRAFT");
				this.delayDraftTimestamp = 0;
			} else if (this.delayDraftTimestamp === 0) {
				this.delayDraftTimestamp = this.combatTime + 0.5;
			}
		}
	}

	private updatePrep(realDt: number): void {
		this.prepTimer -= realDt;
		if (this.prepTimer <= 0) {
			this.startWave(this.currentWaveIndex + 1);
			this.gameState.set("WAVE_COMBAT");
		}
	}

	private spawnEnemyAtRandomSpawner(type: ZombieTypeId): void {
		const spawnerName = Config.Zombies[type].spawnerName;
		let spawners = this.getSpawnerInstances(spawnerName);

		if (spawners.length === 0 && spawnerName !== "ZombieSpawner") {
			spawners = this.getSpawnerInstances("ZombieSpawner");
		}

		if (spawners.length === 0) {
			console.warn(`[WaveSystem] Не найдено ни одного спавнера "${spawnerName}" на макете!`);
			return;
		}

		const chosen = spawners[Math.floor(Math.random() * spawners.length)];
		this.zombieSystem.spawn(type, chosen.x, chosen.y);
	}

	private getSpawnerInstances(objectName: string): IWorldInstance[] {
		const objectsMap = this.runtime.objects as unknown as Record<
			string,
			{ instances?: () => Iterable<IWorldInstance> } | undefined
		>;
		const objClass = objectsMap[objectName];
		if (!objClass || typeof objClass.instances !== "function") return [];

		return Array.from(objClass.instances());
	}

	private buildShuffledQueue(enemies: Partial<Record<ZombieTypeId, number>>): ZombieTypeId[] {
		const queue: ZombieTypeId[] = [];

		for (const [type, count] of Object.entries(enemies)) {
			const amount = count ?? 0;
			for (let i = 0; i < amount; i++) {
				queue.push(type as ZombieTypeId);
			}
		}

		for (let i = queue.length - 1; i > 0; i--) {
			const j = Math.floor(Math.random() * (i + 1));
			[queue[i], queue[j]] = [queue[j], queue[i]];
		}

		return queue;
	}
}