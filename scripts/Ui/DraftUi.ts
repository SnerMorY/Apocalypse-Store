import { Config } from "../Core/Config.ts";
import { GameState } from "../Core/GameState.ts";
import { AudioSystem } from "../Core/AudioSystem.ts";
import { DraftCardDefinition, DraftSystem } from "../Systems/DraftCards.ts";

interface TextTemplate {
	exists: boolean;
	offsetX: number;
	offsetY: number;
	width: number;
	height: number;
}

interface CardTemplate {
	baseY: number;
	bgWidth: number;
	bgHeight: number;
	title: TextTemplate;
	desc: TextTemplate;
	rarity: TextTemplate;
	category: TextTemplate;
	stacks: TextTemplate;
}

interface CardSlot {
	bg: IWorldInstance;
	title: ITextInstance | null;
	desc: ITextInstance | null;
	rarity: ITextInstance | null;
	category: ITextInstance | null;
	stacks: ITextInstance | null;

	rarityColor: [number, number, number];

	baseY: number;
	baseTitleY: number;
	baseDescY: number;
	baseRarityY: number;
	baseCategoryY: number;
	baseStacksY: number;
	baseWidth: number;
	baseHeight: number;

	currentScale: number;
	currentOffsetY: number;
	wasHovered: boolean;
}

const CARD_GAP = 40;

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function lerp(start: number, end: number, t: number): number {
	return start + (end - start) * clamp(t, 0, 1);
}

export class DraftUi {
	private runtime: IRuntime;
	private gameState: GameState;
	private draftSystem: DraftSystem;
	private audio: AudioSystem;

	private lastTickSecond: number = -1;

	private template: CardTemplate | null = null;
	private slots: CardSlot[] = [];
	private timerFill: IWorldInstance | null = null;
	private timerBaseWidth: number = 0;

	private isConfirming: boolean = false;
	private confirmTimer: number = 0;
	private pendingSelectIndex: number = -1;

	private appearElapsed: number = 0;
	private isBound: boolean = false;

	constructor(
		runtime: IRuntime,
		gameState: GameState,
		draftSystem: DraftSystem,
		audio: AudioSystem
	) {
		this.runtime = runtime;
		this.gameState = gameState;
		this.draftSystem = draftSystem;
		this.audio = audio;

		this.bindInput();

		this.draftSystem.setOnOfferChanged((cards) => {
			if (cards.length > 0) {
				this.onDraftOpened(cards);
			}
		});

		this.draftSystem.setOnAutoSelect((index) => {
			this.triggerSelect(index);
		});
	}

	/** Считывает 1 карточку-шаблон, запоминает её вёрстку и очищает сцену */
	public reset(): void {
		this.clearSlots();
		this.appearElapsed = 0;
		this.isConfirming = false;
		this.confirmTimer = 0;
		this.pendingSelectIndex = -1;

		this.cacheTimerBar();
		this.captureTemplateAndCleanup();
	}

	public update(realDt: number): void {
		if (this.slots.length === 0) return;

		if (this.isConfirming) {
			this.confirmTimer -= realDt;
			this.updateCardAnimations(realDt, false);

			if (this.confirmTimer <= 0) {
				const idx = this.pendingSelectIndex;
				this.isConfirming = false;
				this.pendingSelectIndex = -1;
				this.draftSystem.selectCardByIndex(idx);
			}
			return;
		}

		const isDraft = this.gameState.is("WAVE_DRAFT");
		if (isDraft) {
			this.appearElapsed += realDt;
			this.updateTimerBar();
		}

		this.updateCardAnimations(realDt, isDraft);
	}

	// --- Инициализация шаблона и спавн карточек ---

	private cacheTimerBar(): void {
		const fill = this.runtime.objects.DraftTimerFill?.getFirstInstance() ?? null;
		this.timerFill = fill;

		if (fill) {
			this.timerBaseWidth = fill.width;
			fill.colorRgb = [1, 1, 1];
		}
	}

	private captureTextTemplate(
		bg: IWorldInstance,
		objectName: string,
		fallbackOffsetY: number,
		fallbackHeight: number
	): TextTemplate {
		const inst = this.getFirstTextInstance(objectName);
		return {
			exists: Boolean(inst),
			offsetX: inst ? inst.x - bg.x : 0,
			offsetY: inst ? inst.y - bg.y : fallbackOffsetY,
			width: inst ? inst.width : bg.width * 0.85,
			height: inst ? inst.height : fallbackHeight,
		};
	}

	private captureTemplateAndCleanup(): void {
		const bg = this.runtime.objects.DraftCardBg?.getFirstInstance();
		if (!bg) {
			console.warn('[DraftUi] Не найден шаблон "DraftCardBg" на слое UI_Draft!');
			this.destroyTemplateInstances();
			return;
		}

		// Запоминаем шаблон только при первом запуске
		if (!this.template) {
			this.template = {
				baseY: bg.y,
				bgWidth: bg.width,
				bgHeight: bg.height,
				title: this.captureTextTemplate(bg, "DraftCardTitle", -40, 40),
				desc: this.captureTextTemplate(bg, "DraftCardDesc", 20, 80),
				rarity: this.captureTextTemplate(bg, "DraftCardRarity", -85, 28),
				category: this.captureTextTemplate(bg, "DraftCardCategory", 85, 28),
				stacks: this.captureTextTemplate(bg, "DraftCardStacks", 110, 24),
			};
		}

		// Всегда удаляем шаблонные экземпляры (при возврате из Menu они пересоздаются)
		this.destroyTemplateInstances();
	}

	private destroyTemplateInstances(): void {
		this.destroyAllInstances("DraftCardBg");
		this.destroyAllInstances("DraftCardTitle");
		this.destroyAllInstances("DraftCardDesc");
		this.destroyAllInstances("DraftCardRarity");
		this.destroyAllInstances("DraftCardCategory");
		this.destroyAllInstances("DraftCardStacks");
	}

	private spawnSlotsForCards(cards: DraftCardDefinition[]): void {
		this.clearSlots();
		if (!this.template || cards.length === 0) return;

		const tpl = this.template;
		const count = cards.length;
		const totalWidth = count * tpl.bgWidth + (count - 1) * CARD_GAP;
		const startX = (this.runtime.viewportWidth - totalWidth) * 0.5 + tpl.bgWidth * 0.5;

		for (let i = 0; i < count; i++) {
			const card = cards[i];
			const rarityCfg = Config.Draft.Rarities[card.rarity];
			const categoryCfg = Config.Draft.Categories[card.category];
			const rarityColor: [number, number, number] = [...rarityCfg.colorRgb];
			const stackLabel = this.draftSystem.getStackLabel(card);

			const x = startX + i * (tpl.bgWidth + CARD_GAP);
			const y = tpl.baseY;

			const bg = this.runtime.objects.DraftCardBg.createInstance(Config.Layers.UiDraft, x, y);
			bg.width = tpl.bgWidth;
			bg.height = tpl.bgHeight;
			bg.colorRgb = rarityColor;

			const title = this.spawnTextField("DraftCardTitle", tpl.title, x, y, card.title);
			const desc = this.spawnTextField("DraftCardDesc", tpl.desc, x, y, card.description);
			const rarity = this.spawnTextField("DraftCardRarity", tpl.rarity, x, y, rarityCfg.label);
			const category = this.spawnTextField("DraftCardCategory", tpl.category, x, y, categoryCfg.label);
			const stacks = this.spawnTextField("DraftCardStacks", tpl.stacks, x, y, stackLabel);

			if (rarity) {
				rarity.colorRgb = rarityColor;
			}

			const slot: CardSlot = {
				bg,
				title,
				desc,
				rarity,
				category,
				stacks,
				rarityColor,
				baseY: y,
				baseTitleY: y + tpl.title.offsetY,
				baseDescY: y + tpl.desc.offsetY,
				baseRarityY: y + tpl.rarity.offsetY,
				baseCategoryY: y + tpl.category.offsetY,
				baseStacksY: y + tpl.stacks.offsetY,
				baseWidth: tpl.bgWidth,
				baseHeight: tpl.bgHeight,
				currentScale: 0.85,
				currentOffsetY: 45,
				wasHovered: false,
			};

			this.applySlotTransform(slot);
			this.slots.push(slot);
		}
	}

	private spawnTextField(
		objectName: string,
		tpl: TextTemplate,
		cardX: number,
		cardY: number,
		text: string
	): ITextInstance | null {
		if (!tpl.exists) return null;
		const cls = this.getObjectClass(objectName);
		if (!cls || typeof cls.createInstance !== "function") return null;

		const inst = cls.createInstance(
			Config.Layers.UiDraft,
			cardX + tpl.offsetX,
			cardY + tpl.offsetY
		) as ITextInstance;
		inst.width = tpl.width;
		inst.height = tpl.height;
		inst.text = text;
		return inst;
	}

	private clearSlots(): void {
		for (const slot of this.slots) {
			try { slot.bg.destroy(); } catch {}
			try { slot.title?.destroy(); } catch {}
			try { slot.desc?.destroy(); } catch {}
			try { slot.rarity?.destroy(); } catch {}
			try { slot.category?.destroy(); } catch {}
			try { slot.stacks?.destroy(); } catch {}
		}
		this.slots = [];
	}

	// --- Ввод ---

	private bindInput(): void {
		if (this.isBound) return;
		this.isBound = true;

		this.runtime.addEventListener("pointerdown", (e) => {
			if (e.button !== 0 || !this.gameState.is("WAVE_DRAFT") || this.isConfirming) return;

			const hoveredIndex = this.getHoveredSlotIndex();
			if (hoveredIndex !== -1) {
				this.triggerSelect(hoveredIndex);
			}
		});

		this.runtime.addEventListener("keydown", (e) => {
			if (!this.gameState.is("WAVE_DRAFT") || this.isConfirming) return;
			if (e.code === "Digit1") this.triggerSelect(0);
			if (e.code === "Digit2") this.triggerSelect(1);
			if (e.code === "Digit3") this.triggerSelect(2);
		});
	}

	public triggerSelect(index: number): void {
		if (this.isConfirming) return;

		const slot = this.slots[index];
		if (!slot) return;

		this.isConfirming = true;
		this.pendingSelectIndex = index;
		this.confirmTimer = 0.22;

		this.audio.playCardPick();

		slot.currentScale = 1.18;
		slot.currentOffsetY = -18;
		this.applySlotTransform(slot);
	}

	// --- Анимации и таймер ---

	private onDraftOpened(cards: DraftCardDefinition[]): void {
		this.lastTickSecond = -1
		this.appearElapsed = 0;
		this.isConfirming = false;
		this.confirmTimer = 0;
		this.pendingSelectIndex = -1;
		this.spawnSlotsForCards(cards);
	}

	private updateTimerBar(): void {
		if (!this.timerFill || this.timerBaseWidth <= 0) return;

		const total = Config.Draft.SelectionTime;
		const progress = total > 0 ? clamp(this.draftSystem.getTimeLeft() / total, 0, 1) : 0;

		this.timerFill.width = this.timerBaseWidth * progress;

		const redThreshold = 0.4;
		if (progress >= redThreshold) {
			this.timerFill.colorRgb = [1, 1, 1];
		} else {
			const t = 1 - progress / redThreshold;
			const gb = lerp(1, 0.15, t);
			this.timerFill.colorRgb = [1, gb, gb];
		}

		const timeLeft = this.draftSystem.getTimeLeft();
		const sec = Math.ceil(timeLeft);
		if (timeLeft > 0 && sec <= 3 && sec !== this.lastTickSecond) {
			this.lastTickSecond = sec;
			this.audio.playTimerTick();
		}
	}

	private updateCardAnimations(realDt: number, isDraft: boolean): void {
		const hoveredIndex = isDraft ? this.getHoveredSlotIndex() : -1;
		const animSpeed = 14;
		const factor = 1 - Math.exp(-animSpeed * realDt);

		for (let i = 0; i < this.slots.length; i++) {
			const slot = this.slots[i];

			if (this.isConfirming) {
				const isPicked = i === this.pendingSelectIndex;
				const targetScale = isPicked ? 1.14 : 0.92;
				const targetOffsetY = isPicked ? -16 : 16;
				const targetOpacity = isPicked ? 1 : 0.35;

				slot.currentScale = lerp(slot.currentScale, targetScale, factor);
				slot.currentOffsetY = lerp(slot.currentOffsetY, targetOffsetY, factor);

				this.setSlotOpacity(slot, targetOpacity);
				slot.bg.colorRgb = isPicked ? [0.75, 1, 0.75] : slot.rarityColor;

				this.applySlotTransform(slot);
				continue;
			}

			this.setSlotOpacity(slot, 1);
			slot.bg.colorRgb = slot.rarityColor;

			const appearDelay = i * 0.06;
			if (isDraft && this.appearElapsed < appearDelay) {
				this.applySlotTransform(slot);
				continue;
			}

			const isHovered = i === hoveredIndex;
			if (isHovered && !slot.wasHovered) {
				if (isHovered && !slot.wasHovered) {
					this.audio.playUiHover();
				}
			}
			slot.wasHovered = isHovered;

			const targetScale = isHovered ? 1.07 : 1.0;
			const targetOffsetY = isHovered ? -12 : 0;

			slot.currentScale = lerp(slot.currentScale, targetScale, factor);
			slot.currentOffsetY = lerp(slot.currentOffsetY, targetOffsetY, factor);

			this.applySlotTransform(slot);
		}
	}

	private setSlotOpacity(slot: CardSlot, opacity: number): void {
		slot.bg.opacity = opacity;
		if (slot.title) slot.title.opacity = opacity;
		if (slot.desc) slot.desc.opacity = opacity;
		if (slot.rarity) slot.rarity.opacity = opacity;
		if (slot.category) slot.category.opacity = opacity;
		if (slot.stacks) slot.stacks.opacity = opacity;
	}

	private applySlotTransform(slot: CardSlot): void {
		slot.bg.width = slot.baseWidth * slot.currentScale;
		slot.bg.height = slot.baseHeight * slot.currentScale;
		slot.bg.y = slot.baseY + slot.currentOffsetY;

		if (slot.title) slot.title.y = slot.baseTitleY + slot.currentOffsetY;
		if (slot.desc) slot.desc.y = slot.baseDescY + slot.currentOffsetY;
		if (slot.rarity) slot.rarity.y = slot.baseRarityY + slot.currentOffsetY;
		if (slot.category) slot.category.y = slot.baseCategoryY + slot.currentOffsetY;
		if (slot.stacks) slot.stacks.y = slot.baseStacksY + slot.currentOffsetY;
	}

	private getHoveredSlotIndex(): number {
		const mouse = this.runtime.mouse;
		if (!mouse) return -1;

		const mx = mouse.getMouseX(Config.Layers.UiDraft);
		const my = mouse.getMouseY(Config.Layers.UiDraft);

		for (let i = 0; i < this.slots.length; i++) {
			if (this.slots[i].bg.containsPoint(mx, my)) {
				return i;
			}
		}

		return -1;
	}

	// --- Хелперы для безопасной работы с опциональными объектами ---

	private getObjectClass(name: string): {
		createInstance?: (layer: string, x: number, y: number) => IWorldInstance;
		instances?: () => Iterable<IWorldInstance>;
		getFirstInstance?: () => IWorldInstance | null;
	} | null {
		const map = this.runtime.objects as unknown as Record<string, unknown>;
		const cls = map[name];
		return cls && typeof cls === "object"
			? (cls as {
					createInstance?: (layer: string, x: number, y: number) => IWorldInstance;
					instances?: () => Iterable<IWorldInstance>;
					getFirstInstance?: () => IWorldInstance | null;
			  })
			: null;
	}

	private getFirstTextInstance(name: string): ITextInstance | null {
		const cls = this.getObjectClass(name);
		if (!cls || typeof cls.getFirstInstance !== "function") return null;
		return cls.getFirstInstance() as ITextInstance | null;
	}

	private destroyAllInstances(name: string): void {
		const cls = this.getObjectClass(name);
		if (!cls || typeof cls.instances !== "function") return;
		for (const inst of Array.from(cls.instances())) {
			try { inst.destroy(); } catch {}
		}
	}
}