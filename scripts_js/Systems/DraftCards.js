var __defProp = Object.defineProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);
import { Config } from "../Core/Config.ts";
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
const DRAFT_CARDS_CATALOG = [
  {
    id: "combat_heavy_caliber",
    title: "\u041C\u043E\u0449\u043D\u044B\u0435 \u043F\u0443\u043B\u0438",
    description: `+${DMG_ADD} \u0443\u0440\u043E\u043D\u0430, +${KB_ADD} \u043E\u0442\u0431\u0440\u043E\u0441\u0430`,
    category: "combat",
    rarity: "rare",
    maxStacks: 3,
    apply: ({ weapon }) => {
      weapon.addDamagePercent(0.35);
      weapon.addKnockbackPercent(0.5);
    }
  },
  {
    id: "defense_reinforced_timber",
    title: "\u041A\u0440\u0435\u043F\u043A\u0438\u0435 \u0434\u043E\u0441\u043A\u0438",
    description: `+${BARRICADE_HP_ADD} HP \u043E\u043A\u043D\u0430\u043C, -${REPAIR_SUB} \u0441 \u043A \u043F\u043E\u0447\u0438\u043D\u043A\u0435`,
    category: "defense",
    rarity: "rare",
    maxStacks: 2,
    apply: ({ barricades }) => {
      barricades.addMaxHpBonus(BARRICADE_HP_ADD);
      barricades.addRepairSpeedPercent(0.25);
    }
  },
  {
    id: "mobility_light_sole",
    title: "\u0411\u044B\u0441\u0442\u0440\u044B\u0439 \u0448\u0430\u0433",
    description: `+${SPEED_ADD} \u043A \u0441\u043A\u043E\u0440\u043E\u0441\u0442\u0438 \u0431\u0435\u0433\u0430`,
    category: "mobility",
    rarity: "common",
    maxStacks: 2,
    apply: ({ player }) => {
      player.addSpeed(SPEED_ADD);
    }
  },
  {
    id: "combat_drum_mag",
    title: "\u0421\u043A\u043E\u0440\u043E\u0441\u0442\u0440\u0435\u043B",
    description: `+${FR_ADD} \u0432\u044B\u0441\u0442\u0440/\u0441, +${MAG_ADD} \u043F\u0430\u0442\u0440\u043E\u043D\u043E\u0432`,
    category: "combat",
    rarity: "epic",
    maxStacks: 2,
    apply: ({ weapon }) => {
      weapon.addFireRatePercent(0.35);
      weapon.addMagSizePercent(0.5);
    }
  },
  {
    id: "combat_fast_hands",
    title: "\u0411\u044B\u0441\u0442\u0440\u0430\u044F \u043F\u0435\u0440\u0435\u0437\u0430\u0440\u044F\u0434\u043A\u0430",
    description: `-${RELOAD_SUB} \u0441 \u043A\u043E \u0432\u0440\u0435\u043C\u0435\u043D\u0438 \u043F\u0435\u0440\u0435\u0437\u0430\u0440\u044F\u0434\u043A\u0438`,
    category: "combat",
    rarity: "common",
    maxStacks: 2,
    apply: ({ weapon }) => {
      weapon.reduceReloadTimePercent(0.25);
    }
  },
  {
    id: "defense_medkit",
    title: "\u0410\u043F\u0442\u0435\u0447\u043A\u0430",
    description: "+2 HP (\u043F\u0440\u0438 \u043F\u043E\u043B\u043D\u043E\u043C: +1 \u043C\u0430\u043A\u0441. HP, \u0434\u043E 7)",
    category: "defense",
    rarity: "common",
    apply: ({ player }) => {
      player.applyMedkit(2, 7);
    }
  },
  {
    id: "utility_flashlight",
    title: "\u042F\u0440\u043A\u0438\u0439 \u0444\u043E\u043D\u0430\u0440\u044C",
    description: "\u0423\u0432\u0435\u043B\u0438\u0447\u0438\u0432\u0430\u0435\u0442 \u0437\u043E\u043D\u0443 \u0441\u0432\u0435\u0442\u0430 \u0432\u043E\u043A\u0440\u0443\u0433 \u0438\u0433\u0440\u043E\u043A\u0430",
    category: "utility",
    rarity: "rare",
    maxStacks: 2,
    apply: ({ player }) => {
      player.addLightScalePercent(0.25);
    }
  },
  {
    id: "special_dash",
    title: "\u0420\u044B\u0432\u043E\u043A",
    description: "\u0420\u044B\u0432\u043E\u043A \u043D\u0430 Shift \u0441 \u043A\u0440\u0430\u0442\u043A\u043E\u0439 \u043D\u0435\u0443\u044F\u0437\u0432\u0438\u043C\u043E\u0441\u0442\u044C\u044E",
    category: "mobility",
    rarity: "legendary",
    isAbility: true,
    maxStacks: 1,
    canOffer: ({ player }) => !player.isDashUnlocked(),
    apply: ({ player }) => {
      player.unlockDash();
    }
  }
];
class DraftSystem {
  constructor(runtime, gameState, player, weapon, waves, barricades) {
    __publicField(this, "runtime");
    __publicField(this, "gameState");
    __publicField(this, "player");
    __publicField(this, "weapon");
    __publicField(this, "waves");
    __publicField(this, "barricades");
    __publicField(this, "offeredCards", []);
    __publicField(this, "takenStacks", /* @__PURE__ */ new Map());
    __publicField(this, "selectionTimer", 0);
    __publicField(this, "lastRealTimestamp", 0);
    __publicField(this, "onAutoSelectCallback");
    __publicField(this, "onOfferChangedCallback");
    __publicField(this, "isDebugDraft", false);
    this.runtime = runtime;
    this.gameState = gameState;
    this.player = player;
    this.weapon = weapon;
    this.waves = waves;
    this.barricades = barricades;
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
    this.onOfferChangedCallback?.([]);
  }
  /** Тестовый вызов драфта без перехода на следующую волну */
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
  /** Текст счётчика стаков для отображения на карточке */
  getStackLabel(card) {
    if (card.isAbility && card.maxStacks === 1) {
      return "Unlocked";
    }
    const taken = this.getTakenStacks(card.id);
    if (card.maxStacks !== void 0) {
      return `${taken}/${card.maxStacks}`;
    }
    return `${taken}/\u221E`;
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
    const realDt = this.lastRealTimestamp > 0 ? Math.min(0.1, (now - this.lastRealTimestamp) / 1e3) : 0;
    this.lastRealTimestamp = now;
    if (!this.gameState.is("WAVE_DRAFT") || this.offeredCards.length === 0) return;
    this.selectionTimer -= realDt;
    if (this.selectionTimer <= 0) {
      const randomIndex = Math.floor(Math.random() * this.offeredCards.length);
      console.log(`[Draft] \u0412\u0440\u0435\u043C\u044F \u0432\u044B\u0448\u043B\u043E! \u0410\u0432\u0442\u043E\u0432\u044B\u0431\u043E\u0440 \u043A\u0430\u0440\u0442\u043E\u0447\u043A\u0438 #${randomIndex + 1}`);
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
      "[Draft] \u0412\u044B\u0431\u0435\u0440\u0438\u0442\u0435 \u043A\u0430\u0440\u0442\u043E\u0447\u043A\u0443 (\u043A\u043B\u0430\u0432\u0438\u0448\u0438 1 / 2 / 3):",
      this.offeredCards.map((c, i) => {
        const rarity = Config.Draft.Rarities[c.rarity].label;
        const category = Config.Draft.Categories[c.category].label;
        const stacks = this.getStackLabel(c);
        return `[${i + 1}] ${c.title} (${rarity} | ${category} | ${stacks}) \u2014 ${c.description}`;
      })
    );
    this.onOfferChangedCallback?.(this.offeredCards);
  }
  applyCard(card) {
    const ctx = this.createContext();
    card.apply(ctx);
    const prevStacks = this.takenStacks.get(card.id) ?? 0;
    this.takenStacks.set(card.id, prevStacks + 1);
    console.log(`[Draft] \u041F\u0440\u0438\u043C\u0435\u043D\u0435\u043D\u0430 \u043A\u0430\u0440\u0442\u043E\u0447\u043A\u0430: "${card.title}"`);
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
    this.onOfferChangedCallback?.([]);
  }
  rollCards(count) {
    const ctx = this.createContext();
    const pool = DRAFT_CARDS_CATALOG.filter((card) => {
      if (card.maxStacks !== void 0) {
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
      barricades: this.barricades
    };
  }
}
export {
  DRAFT_CARDS_CATALOG,
  DraftSystem
};
