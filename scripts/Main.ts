import { Config } from "./Core/Config.ts";
import { GameState } from "./Core/GameState.ts";
import { AudioSystem } from "./Core/AudioSystem.ts";
import { PlayerSystem } from "./Systems/Player.ts";
import { ZombieSystem } from "./Systems/Zombies.ts";
import { BossSystem } from "./Systems/Boss.ts";
import { WeaponSystem } from "./Systems/Weapon.ts";
import { WaveSystem } from "./Systems/Waves.ts";
import { DraftSystem } from "./Systems/DraftCards.ts";
import { BarricadesSystem } from "./Systems/Barricades.ts";
import { UiManager } from "./Ui/UiManager.ts";

export interface IGameSystem {
	reset?(): void;
	update?(dt: number): void;
}

let gameState: GameState;
let gameSystems: IGameSystem[] = [];
let uiManager: UiManager;

runOnStartup(async (runtime) => {
	gameState = new GameState(Config.InitialState, runtime);

	runtime.addEventListener("beforeprojectstart", () => {
		onBeforeProjectStart(runtime);
	});
});

function onBeforeProjectStart(runtime: IRuntime): void {
	const audioSystem = new AudioSystem(runtime, gameState);
	const playerSystem = new PlayerSystem(runtime, gameState, audioSystem);
	const barricadesSystem = new BarricadesSystem(runtime, gameState, playerSystem, audioSystem);
	const zombieSystem = new ZombieSystem(runtime, gameState, playerSystem, barricadesSystem, audioSystem);
	const bossSystem = new BossSystem(runtime, gameState, playerSystem, barricadesSystem, audioSystem);
	const waveSystem = new WaveSystem(runtime, gameState, zombieSystem, bossSystem, audioSystem);
	const weaponSystem = new WeaponSystem(
		runtime,
		gameState,
		playerSystem,
		zombieSystem,
		barricadesSystem,
		bossSystem,
		audioSystem
	);
	const draftSystem = new DraftSystem(
		runtime,
		gameState,
		playerSystem,
		weaponSystem,
		waveSystem,
		barricadesSystem
	);
	uiManager = new UiManager(
		runtime,
		gameState,
		playerSystem,
		waveSystem,
		draftSystem,
		weaponSystem,
		bossSystem,
		audioSystem
	);

	gameSystems = [
		playerSystem,
		barricadesSystem,
		zombieSystem,
		bossSystem,
		waveSystem,
		weaponSystem,
		draftSystem,
	];

	barricadesSystem.setOnPlankNailed((x, y, radius, force) => {
		zombieSystem.pushZombiesFrom(x, y, radius, force);
	});

	gameState.subscribe(({ previous, current }) => {
		console.log(`[FSM] ${previous} -> ${current} | timeScale=${runtime.timeScale}`);

		if (current === "INIT") {
			for (const system of gameSystems) {
				system.reset?.();
			}
			uiManager.reset();
			gameState.set("WAVE_COMBAT");
		}
	});

	runtime.addEventListener("keydown", (e) => {
		if (runtime.layout.name !== Config.Layouts.Game) return;
		if (gameState.is("PAUSED")) return;

		if (e.code === "KeyC") {
			draftSystem.openDebugDraft();
			return;
		}

		const mouse = runtime.mouse;
		if (!mouse) return;

		const mx = mouse.getMouseX(Config.Layers.Main);
		const my = mouse.getMouseY(Config.Layers.Main);

		if (e.code === "KeyZ") zombieSystem.spawn("Walker", mx, my);
		if (e.code === "KeyX") zombieSystem.spawn("Runner", mx, my);
		if (e.code === "KeyP") {
			if (gameState.is("WAVE_PREP")) {
				waveSystem.skipPrep();
			} else if (gameState.is("WAVE_COMBAT")) {
				zombieSystem.killAllZombies();
				waveSystem.skipWave();
			}
		}
	});

	runtime.getLayout(Config.Layouts.Menu)?.addEventListener("beforelayoutstart", () => {
		gameState.set("MENU", true);
	});

	runtime.getLayout(Config.Layouts.Game)?.addEventListener("beforelayoutstart", () => {
		if (!gameState.gameStartedViaMenu) {
			// Game загрузился напрямую (без перехода из меню) — вернуть в меню
			runtime.goToLayout(Config.Layouts.Menu);
			return;
		}
		gameState.gameStartedViaMenu = false;
		gameState.set("INIT", true);
	});

	runtime.addEventListener("tick", () => {
		onTick(runtime);
	});
}

function onTick(runtime: IRuntime): void {
	const dt = runtime.dt;

	if (runtime.layout.name === Config.Layouts.Game) {
		for (const system of gameSystems) {
			system.update?.(dt);
		}
	}

	uiManager.update(dt);
}