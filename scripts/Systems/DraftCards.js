import { Config } from "../Core/Config.js";
import { GameState } from "../Core/GameState.js";
import { PlayerSystem } from "./Player.js";
import { WeaponSystem } from "./Weapon.js";
import { WaveSystem } from "./Waves.js";
import { BarricadesSystem } from "./Barricades.js";

function fmt(value) {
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

export const DRAFT_CARDS_CATALOG = [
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
	constructor(runtime, gameState, player, weapon, waves, barricades) {
		this.runtime = runtime;
		this.gameState = gameState;
		this.player = player;
		this.weapon = weapon;
		this.waves = waves;
		this.barricades = barricades;

		this.offeredCards = [];
		this.takenStacks = new Map();

		this.selectionTimer = 0;
		this.lastRealTimestamp = 0;

		this.onAutoSelectCallback = undefined;
		this.onOfferChangedCallback = undefined;

		this.isDebugDraft = false;

		this.gameState.subscribe(({ current, previous }) => {
			if (current === "WAVE_DRAFT") {
				if (previous === "PAUSED") return;
				this.startDraft();
			} else if (current === "PAUSED") {
				return;
			} else {
				this.clearOffer();
			}
		});
	}

	reset() {
		this.offeredCards = [];
		this.takenStacks.clear();
		this.selectionTimer = 0;
		this.lastRealTimestamp = performance.now();
		if (this.onOfferChangedCallback) this.onOfferChangedCallback([]);
	}

	openDebugDraft() {
		if (!this.gameState.is("WAVE_COMBAT", "WAVE_PREP")) return;
		this.isDebugDraft = true;
		this.gameState.set("WAVE_DRAFT", true);
	}

	setOnOfferChanged(callback) {
		this.onOfferChangedCallback = callback;
	}

	setOnAutoSelect(callback) {
		this.onAutoSelectCallback = callback;
	}

	getOfferedCards() {
		return this.offeredCards;
	}

	getTakenStacks(cardId) {
		return this.takenStacks.get(cardId) ?? 0;
	}

	getStackLabel(card) {
		if (card.isAbility && card.maxStacks === 1) {
			return "Unlocked";
		}

		const taken = this.getTakenStacks(card.id);
		if (card.maxStacks !== undefined) {
			return `${taken}/${card.maxStacks}`;
		}

		return `${taken}/∞`;
	}

	getTimeLeft() {
		return Math.max(0, this.selectionTimer);
	}

	selectCardByIndex(index) {
		if (!this.gameState.is("WAVE_DRAFT")) return false;

		const card = this.offeredCards[index];
		if (!card) return false;

		this.applyCard(card);
		return true;
	}

	update(_dt) {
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

	startDraft() {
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

		if (this.onOfferChangedCallback) this.onOfferChangedCallback(this.offeredCards);
	}

	applyCard(card) {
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

	clearOffer() {
		if (this.offeredCards.length === 0) return;
		this.offeredCards = [];
		if (this.onOfferChangedCallback) this.onOfferChangedCallback([]);
	}

	rollCards(count) {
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

		const picked = [];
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

	getCardWeight(card) {
		return card.weight ?? Config.Draft.RarityWeights[card.rarity];
	}

	createContext() {
		return {
			runtime: this.runtime,
			player: this.player,
			weapon: this.weapon,
			barricades: this.barricades,
		};
	}
}