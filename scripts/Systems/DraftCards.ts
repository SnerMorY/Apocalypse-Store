import { Config } from "../Core/Config.ts";
import { GameState } from "../Core/GameState.ts";
import { PlayerSystem } from "./Player.ts";
import { WeaponSystem } from "./Weapon.ts";
import { WaveSystem } from "./Waves.ts";

export type CardRarity = keyof typeof Config.Draft.RarityWeights;
export type CardCategory = "stat" | "weapon" | "ability";

/** Контекст, который получает каждая карточка при проверке и применении */
export interface DraftContext {
	runtime: IRuntime;
	player: PlayerSystem;
	weapon: WeaponSystem;
}

export interface DraftCardDefinition {
	id: string;
	title: string;
	description: string;
	category: CardCategory;
	rarity: CardRarity;
	/** Ручной вес шанса выпадения (если не указан — берётся из Config.Draft.RarityWeights) */
	weight?: number;
	/** Сколько раз за забег можно взять эту карточку (undefined = бесконечно) */
	maxStacks?: number;
	/** Условие появления карточки в пуле (например, наличие нужной абилки) */
	canOffer?: (ctx: DraftContext) => boolean;
	/** Эффект при выборе карточки */
	apply: (ctx: DraftContext) => void;
}

/** Каталог всех карточек игры */
export const DRAFT_CARDS_CATALOG: DraftCardDefinition[] = [
	{
		id: "stat_firerate",
		title: "Ловкие пальцы",
		description: "+0.8 к скорострельности",
		category: "stat",
		rarity: "common",
		apply: ({ weapon }) => {
			weapon.addFireRate(0.8);
		},
	},
	{
		id: "stat_hp",
		title: "Аптечка",
		description: "+1 к макс. HP и лечение на 2 HP",
		category: "stat",
		rarity: "common",
		apply: ({ player }) => {
			player.addMaxHp(1, 2);
		},
	},
	{
		id: "stat_movespeed",
		title: "Кроссовки",
		description: "+45 к скорости передвижения",
		category: "stat",
		rarity: "common",
		apply: ({ player }) => {
			player.addSpeed(45);
		},
	},

	/* --- Примеры на будущее (оружие и абилки) ---
	{
		id: "weapon_shotgun",
		title: "Дробовик",
		description: "Открывает дробовик (5 дробин за выстрел)",
		category: "weapon",
		rarity: "epic",
		weight: 10, // можно переопределить шанс вручную
		maxStacks: 1,
		apply: ({ weapon }) => {
			weapon.setWeapon("Shotgun");
		},
	},
	{
		id: "ability_dash",
		title: "Рывок",
		description: "Открывает рывок на LeftShift с неуязвимостью",
		category: "ability",
		rarity: "rare",
		maxStacks: 1,
		apply: ({ player }) => {
			// player.unlockAbility("dash");
		},
	},
	*/
];

export class DraftSystem {
	private runtime: IRuntime;
	private gameState: GameState;
	private player: PlayerSystem;
	private weapon: WeaponSystem;
	private waves: WaveSystem;

	private offeredCards: DraftCardDefinition[] = [];
	private takenStacks: Map<string, number> = new Map();

	private selectionTimer: number = 0;
	private lastRealTimestamp: number = 0;


	private onAutoSelectCallback?: (index: number) => void;
	private onOfferChangedCallback?: (cards: DraftCardDefinition[]) => void;

	constructor(
		runtime: IRuntime,
		gameState: GameState,
		player: PlayerSystem,
		weapon: WeaponSystem,
		waves: WaveSystem
	) {
		this.runtime = runtime;
		this.gameState = gameState;
		this.player = player;
		this.weapon = weapon;
		this.waves = waves;

		this.gameState.subscribe(({ current }) => {
			if (current === "WAVE_DRAFT") {
				this.startDraft();
			} else {
				this.clearOffer();
			}
		});
	}

	public reset(): void {
		this.offeredCards = [];
		this.takenStacks.clear();
		this.selectionTimer = 0;
		this.lastRealTimestamp = performance.now();
		this.onOfferChangedCallback?.([]);
	}

	public setOnOfferChanged(callback: (cards: DraftCardDefinition[]) => void): void {
		this.onOfferChangedCallback = callback;
	}

	public setOnAutoSelect(callback: (index: number) => void): void {
		this.onAutoSelectCallback = callback;
	}

	// --- Геттеры для будущего DraftUi.ts / HudUi.ts ---

	public getOfferedCards(): readonly DraftCardDefinition[] {
		return this.offeredCards;
	}

	public getTimeLeft(): number {
		return Math.max(0, this.selectionTimer);
	}

	/** Выбор карточки по индексу (0, 1 или 2) — вызывается из UI или хоткеев */
	public selectCardByIndex(index: number): boolean {
		if (!this.gameState.is("WAVE_DRAFT")) return false;

		const card = this.offeredCards[index];
		if (!card) return false;

		this.applyCard(card);
		return true;
	}

	public update(_dt: number): void {
		const now = performance.now();
		const realDt =
			this.lastRealTimestamp > 0
				? Math.min(0.1, (now - this.lastRealTimestamp) / 1000)
				: 0;
		this.lastRealTimestamp = now;

		if (!this.gameState.is("WAVE_DRAFT") || this.offeredCards.length === 0) return;

		this.selectionTimer -= realDt;
		if (this.selectionTimer <= 0) {
			const randomIndex = Math.floor(Math.random() * this.offeredCards.length);
			console.log(`[Draft] Время вышло! Автовыбор карточки #${randomIndex + 1}`);

			if (this.onAutoSelectCallback) {
				this.onAutoSelectCallback(randomIndex);
			} else {
				this.selectCardByIndex(randomIndex);
			}
		}
	}

	// --- Внутренняя логика ---

	private startDraft(): void {
		this.lastRealTimestamp = performance.now();
		this.selectionTimer = Config.Draft.SelectionTime;
		this.offeredCards = this.rollCards(Config.Draft.CardsCount);

		if (this.offeredCards.length === 0) {
			// Если доступных карточек не осталось — сразу переходим в передышку
			this.waves.completeDraft();
			return;
		}

		console.log(
			"[Draft] Выберите карточку (клавиши 1 / 2 / 3):",
			this.offeredCards.map((c, i) => `[${i + 1}] ${c.title} (${c.description})`)
		);

		this.onOfferChangedCallback?.(this.offeredCards);
	}

	private applyCard(card: DraftCardDefinition): void {
		const ctx = this.createContext();
		card.apply(ctx);

		const prevStacks = this.takenStacks.get(card.id) ?? 0;
		this.takenStacks.set(card.id, prevStacks + 1);

		console.log(`[Draft] Применена карточка: "${card.title}"`);

		this.clearOffer();
		this.waves.completeDraft();
	}

	private clearOffer(): void {
		if (this.offeredCards.length === 0) return;
		this.offeredCards = [];
		this.onOfferChangedCallback?.([]);
	}

	/** Взвешенный рандом без повторов в рамках одного драфта */
	private rollCards(count: number): DraftCardDefinition[] {
		const ctx = this.createContext();

		// 1. Фильтруем доступный пул с учётом maxStacks и canOffer
		const pool = DRAFT_CARDS_CATALOG.filter((card) => {
			if (card.maxStacks !== undefined) {
				const taken = this.takenStacks.get(card.id) ?? 0;
				if (taken >= card.maxStacks) return false;
			}
			if (card.canOffer && !card.canOffer(ctx)) {
				return false;
			}
			return this.getCardWeight(card) > 0;
		});

		// 2. Вытягиваем N карточек с учётом весов
		const picked: DraftCardDefinition[] = [];
		const remaining = [...pool];

		while (picked.length < count && remaining.length > 0) {
			const totalWeight = remaining.reduce((sum, c) => sum + this.getCardWeight(c), 0);
			let roll = Math.random() * totalWeight;

			let chosenIdx = remaining.length - 1;
			for (let i = 0; i < remaining.length; i++) {
				roll -= this.getCardWeight(remaining[i]);
				if (roll <= 0) {
					chosenIdx = i;
					break;
				}
			}

			picked.push(remaining[chosenIdx]);
			remaining.splice(chosenIdx, 1);
		}

		// 3. Перемешиваем порядок отображения
		for (let i = picked.length - 1; i > 0; i--) {
			const j = Math.floor(Math.random() * (i + 1));
			[picked[i], picked[j]] = [picked[j], picked[i]];
		}

		return picked;
	}

	private getCardWeight(card: DraftCardDefinition): number {
		return card.weight ?? Config.Draft.RarityWeights[card.rarity];
	}

	private createContext(): DraftContext {
		return {
			runtime: this.runtime,
			player: this.player,
			weapon: this.weapon,
		};
	}
}