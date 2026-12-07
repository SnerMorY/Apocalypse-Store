import { Config } from "../Core/Config.ts";
import { GameState } from "../Core/GameState.ts";
import { PlayerSystem } from "./Player.ts";
import { WeaponSystem } from "./Weapon.ts";
import { WaveSystem } from "./Waves.ts";
import { BarricadesSystem } from "./Barricades.ts";

export type CardRarity = keyof typeof Config.Draft.RarityWeights;
export type CardCategory = keyof typeof Config.Draft.Categories;

export interface DraftContext {
	runtime: IRuntime;
	player: PlayerSystem;
	weapon: WeaponSystem;
	barricades: BarricadesSystem;
}

export interface DraftCardDefinition {
	id: string;
	title: string;
	description: string;
	category: CardCategory;
	rarity: CardRarity;
	isAbility?: boolean;
	weight?: number;
	maxStacks?: number;
	canOffer?: (ctx: DraftContext) => boolean;
	apply: (ctx: DraftContext) => void;
}

function fmt(value: number): string {
	return Number(value.toFixed(2)).toString();
}

const PISTOL = Config.Weapons.Pistol;
const DMG_ADD = fmt(PISTOL.damage * 0.35);
const KB_ADD = fmt(PISTOL.knockback * 0.5);
const FR_ADD = fmt(PISTOL.fireRate * 0.35);
const MAG_ADD = Math.max(1, Math.round(PISTOL.magSize * 0.5));
const RELOAD_SUB = fmt(PISTOL.reloadTime * 0.25);
const SPEED_ADD = Math.round(Config.PlayerSpeed * 0.15);
const BARRICADE_HP_ADD = Math.round(Config.Barricades.MaxHp * 0.5);
const REPAIR_SUB = fmt(Config.Barricades.RepairTimePerPlank - Config.Barricades.RepairTimePerPlank / 1.25);

export const DRAFT_CARDS_CATALOG: DraftCardDefinition[] = [
	{
		id: "combat_heavy_caliber",
		title: "Мощные пули",
		description: `+${DMG_ADD} урона, +${KB_ADD} отброса`,
		category: "combat",
		rarity: "rare",
		maxStacks: 3,
		apply: ({ weapon }) => {
			weapon.addDamagePercent(0.35);
			weapon.addKnockbackPercent(0.5);
		},
	},
	{
		id: "defense_reinforced_timber",
		title: "Крепкие доски",
		description: `+${BARRICADE_HP_ADD} HP окнам, -${REPAIR_SUB} с к починке`,
		category: "defense",
		rarity: "rare",
		maxStacks: 2,
		apply: ({ barricades }) => {
			barricades.addMaxHpBonus(BARRICADE_HP_ADD);
			barricades.addRepairSpeedPercent(0.25);
		},
	},
	{
		id: "mobility_light_sole",
		title: "Быстрый шаг",
		description: `+${SPEED_ADD} к скорости бега`,
		category: "mobility",
		rarity: "common",
		maxStacks: 2,
		apply: ({ player }) => {
			player.addSpeed(SPEED_ADD);
		},
	},
	{
		id: "combat_drum_mag",
		title: "Скорострел",
		description: `+${FR_ADD} выстр/с, +${MAG_ADD} патронов`,
		category: "combat",
		rarity: "epic",
		maxStacks: 2,
		apply: ({ weapon }) => {
			weapon.addFireRatePercent(0.35);
			weapon.addMagSizePercent(0.5);
		},
	},
	{
		id: "combat_fast_hands",
		title: "Быстрая перезарядка",
		description: `-${RELOAD_SUB} с ко времени перезарядки`,
		category: "combat",
		rarity: "common",
		maxStacks: 2,
		apply: ({ weapon }) => {
			weapon.reduceReloadTimePercent(0.25);
		},
	},
	{
		id: "defense_medkit",
		title: "Аптечка",
		description: "+2 HP (при полном: +1 макс. HP, до 7)",
		category: "defense",
		rarity: "common",
		apply: ({ player }) => {
			player.applyMedkit(2, 7);
		},
	},
	{
		id: "utility_flashlight",
		title: "Яркий фонарь",
		description: "Увеличивает зону света вокруг игрока",
		category: "utility",
		rarity: "rare",
		maxStacks: 2,
		apply: ({ player }) => {
			player.addLightScalePercent(0.25);
		},
	},
	{
		id: "special_dash",
		title: "Рывок",
		description: "Рывок на Shift с краткой неуязвимостью",
		category: "mobility",
		rarity: "legendary",
		isAbility: true,
		maxStacks: 1,
		canOffer: ({ player }) => !player.isDashUnlocked(),
		apply: ({ player }) => {
			player.unlockDash();
		},
	},
];

export class DraftSystem {
	private runtime: IRuntime;
	private gameState: GameState;
	private player: PlayerSystem;
	private weapon: WeaponSystem;
	private waves: WaveSystem;
	private barricades: BarricadesSystem;

	private offeredCards: DraftCardDefinition[] = [];
	private takenStacks: Map<string, number> = new Map();

	private selectionTimer: number = 0;
	private lastRealTimestamp: number = 0;

	private onAutoSelectCallback?: (index: number) => void;
	private onOfferChangedCallback?: (cards: DraftCardDefinition[]) => void;

	private isDebugDraft: boolean = false;

	constructor(
		runtime: IRuntime,
		gameState: GameState,
		player: PlayerSystem,
		weapon: WeaponSystem,
		waves: WaveSystem,
		barricades: BarricadesSystem
	) {
		this.runtime = runtime;
		this.gameState = gameState;
		this.player = player;
		this.weapon = weapon;
		this.waves = waves;
		this.barricades = barricades;

		this.gameState.subscribe(({ current, previous }) => {
			if (current === "WAVE_DRAFT") {
				// Возврат из паузы: карточки и таймер уже сохранились — не перекатываем
				if (previous === "PAUSED") return;
				this.startDraft();
			} else if (current === "PAUSED") {
				// Пауза: сохраняем текущие выпавшие карточки и таймер, ничего не чистим
				return;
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

	/** Тестовый вызов драфта без перехода на следующую волну */
	public openDebugDraft(): void {
		if (!this.gameState.is("WAVE_COMBAT", "WAVE_PREP")) return;
		this.isDebugDraft = true;
		this.gameState.set("WAVE_DRAFT", true);
	}

	public setOnOfferChanged(callback: (cards: DraftCardDefinition[]) => void): void {
		this.onOfferChangedCallback = callback;
	}

	public setOnAutoSelect(callback: (index: number) => void): void {
		this.onAutoSelectCallback = callback;
	}

	public getOfferedCards(): readonly DraftCardDefinition[] {
		return this.offeredCards;
	}

	public getTakenStacks(cardId: string): number {
		return this.takenStacks.get(cardId) ?? 0;
	}

	/** Текст счётчика стаков для отображения на карточке */
	public getStackLabel(card: DraftCardDefinition): string {
		if (card.isAbility && card.maxStacks === 1) {
			return "Unlocked";
		}

		const taken = this.getTakenStacks(card.id);
		if (card.maxStacks !== undefined) {
			return `${taken}/${card.maxStacks}`;
		}

		return `${taken}/∞`;
	}

	public getTimeLeft(): number {
		return Math.max(0, this.selectionTimer);
	}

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

	private startDraft(): void {
		this.lastRealTimestamp = performance.now();
		this.selectionTimer = Config.Draft.SelectionTime;
		this.offeredCards = this.rollCards(Config.Draft.CardsCount);

		if (this.offeredCards.length === 0) {
			this.waves.completeDraft();
			return;
		}

		console.log(
			"[Draft] Выберите карточку (клавиши 1 / 2 / 3):",
			this.offeredCards.map((c, i) => {
				const rarity = Config.Draft.Rarities[c.rarity].label;
				const category = Config.Draft.Categories[c.category].label;
				const stacks = this.getStackLabel(c);
				return `[${i + 1}] ${c.title} (${rarity} | ${category} | ${stacks}) — ${c.description}`;
			})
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

		if (this.isDebugDraft) {
			this.isDebugDraft = false;
			this.gameState.set("WAVE_COMBAT");
		} else {
			this.waves.completeDraft();
		}
	}

	private clearOffer(): void {
		if (this.offeredCards.length === 0) return;
		this.offeredCards = [];
		this.onOfferChangedCallback?.([]);
	}

	private rollCards(count: number): DraftCardDefinition[] {
		const ctx = this.createContext();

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
			barricades: this.barricades,
		};
	}
}