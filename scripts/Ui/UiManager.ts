import { Config } from "../Core/Config.ts";
import { GameState, GameStateId } from "../Core/GameState.ts";
import { PlayerSystem } from "../Systems/Player.ts";
import { WaveSystem } from "../Systems/Waves.ts";
import { WeaponSystem } from "../Systems/Weapon.ts";
import { DraftSystem } from "../Systems/DraftCards.ts";
import { BossSystem } from "../Systems/Boss.ts"
import { MenuUi } from "./MenuUi.ts";
import { HudUi } from "./HudUi.ts";
import { DraftUi } from "./DraftUi.ts";
import { PauseUi } from "./PauseUi.ts";
import { VictoryUi } from "./VictoryUi.ts";
import { BossUi } from "./BossUi.ts";
import { AudioSystem } from "../Core/AudioSystem.ts";

export class UiManager {
	private runtime: IRuntime;
	private gameState: GameState;
	private menuUi: MenuUi;
	private hudUi: HudUi;
	private draftSystem: DraftSystem;
	private draftUi: DraftUi;
	private pauseUi: PauseUi;
	private victoryUi: VictoryUi;
	private bossUi: BossUi;

	private draftLayerOpacity: number = 0;
	private lastRealTimestamp: number = 0;

	constructor(
		runtime: IRuntime,
		gameState: GameState,
		player: PlayerSystem,
		waves: WaveSystem,
		draftSystem: DraftSystem,
		weapon: WeaponSystem,
		bossSystem: BossSystem,
		audio: AudioSystem
	) {
		this.runtime = runtime;
		this.gameState = gameState;
		this.draftSystem = draftSystem;
		this.draftUi = new DraftUi(runtime, gameState, draftSystem, audio);

		this.menuUi = new MenuUi(runtime, gameState, audio);
		this.hudUi = new HudUi(runtime, gameState, player, waves, weapon);
		this.pauseUi = new PauseUi(runtime, gameState, audio);
		this.victoryUi = new VictoryUi(runtime, gameState, waves);
		this.bossUi = new BossUi(runtime, gameState, bossSystem);

		this.gameState.subscribe(({ current }) => {
			this.syncGameLayers(current);
		});
	}

	public reset(): void {
		this.draftLayerOpacity = 0;
		this.lastRealTimestamp = performance.now();
		this.hudUi.reset();
		this.draftUi.reset();
		this.pauseUi.reset();
		this.victoryUi.reset();
		this.bossUi.reset();
		this.syncGameLayers(this.gameState.current);

		const draftLayer = this.runtime.layout.getLayer(Config.Layers.UiDraft);
		if (draftLayer) {
			draftLayer.opacity = 0;
			draftLayer.isVisible = false;
			draftLayer.isInteractive = false;
		}
	}

	public update(dt: number): void {
		const now = performance.now();
		const realDt =
			this.lastRealTimestamp > 0
				? Math.min(0.1, (now - this.lastRealTimestamp) / 1000)
				: 0;
		this.lastRealTimestamp = now;

		if (this.runtime.layout.name === Config.Layouts.Menu) {
			this.menuUi.update(dt);
			return;
		}

		if (this.runtime.layout.name === Config.Layouts.Game) {
			this.hudUi.update(dt, realDt);
			this.updateDraftDimmer(realDt);
			this.draftUi.update(realDt);
			this.pauseUi.update(dt, realDt);
			this.victoryUi.update(dt, realDt);
			this.bossUi.update(dt)
		}
	}

	private updateDraftDimmer(realDt: number): void {
		const draftLayer = this.runtime.layout.getLayer(Config.Layers.UiDraft);
		if (!draftLayer) return;

		const isDraft = this.gameState.is("WAVE_DRAFT");
		const isPaused = this.gameState.is("PAUSED");
		const hasCards = this.draftSystem.getOfferedCards().length > 0;
		// При паузе во время активного драфта карточки не прячем — держим их замороженными под меню паузы
		const targetOpacity = (isDraft || (isPaused && hasCards)) ? 1 : 0;
		const fadeSpeed = 8;

		const factor = 1 - Math.exp(-fadeSpeed * realDt);
		this.draftLayerOpacity += (targetOpacity - this.draftLayerOpacity) * factor;

		if (Math.abs(targetOpacity - this.draftLayerOpacity) < 0.01) {
			this.draftLayerOpacity = targetOpacity;
		}

		draftLayer.opacity = this.draftLayerOpacity;
		draftLayer.isVisible = this.draftLayerOpacity > 0.01;
		draftLayer.isInteractive = isDraft;
	}

	private syncGameLayers(state: GameStateId): void {
		if (this.runtime.layout.name !== Config.Layouts.Game) return;

		const isPaused = state === "PAUSED";
		const showHud = isPaused || state === "WAVE_COMBAT" || state === "WAVE_PREP" || state === "WAVE_DRAFT";
		const showEnd = state === "GAME_OVER" || state === "VICTORY";

		// UI_Pause управляется самим PauseUi (fade на realDt), тут его не трогаем
		this.setLayerState(Config.Layers.UiHud, showHud);
		this.setLayerState(Config.Layers.UiEnd, showEnd);
	}

	private setLayerState(layerName: string, visible: boolean): void {
		const layer = this.runtime.layout.getLayer(layerName);
		if (!layer) return;

		layer.isVisible = visible;
		layer.isInteractive = visible;
	}
}