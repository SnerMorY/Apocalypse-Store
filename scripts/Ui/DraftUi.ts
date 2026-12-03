import { Config } from "../Core/Config.ts";
import { GameState } from "../Core/GameState.ts";
import { DraftCardDefinition, DraftSystem } from "../Systems/DraftCards.ts";

interface CardTemplate {
	baseY: number;
	bgWidth: number;
	bgHeight: number;
	hasTitle: boolean;
	titleOffsetX: number;
	titleOffsetY: number;
	titleWidth: number;
	titleHeight: number;
	hasDesc: boolean;
	descOffsetX: number;
	descOffsetY: number;
	descWidth: number;
	descHeight: number;
}

interface CardSlot {
	bg: IWorldInstance;
	title: ITextInstance | null;
	desc: ITextInstance | null;

	baseY: number;
	baseTitleY: number;
	baseDescY: number;
	baseWidth: number;
	baseHeight: number;

	currentScale: number;
	currentOffsetY: number;
	wasHovered: boolean;
}

const CARD_GAP = 40; // Отступ между карточками в пикселях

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

	private template: CardTemplate | null = null;
	private slots: CardSlot[] = [];
	private timerFill: IWorldInstance | null = null;
	private timerBaseWidth: number = 0;

    private isConfirming: boolean = false;
	private confirmTimer: number = 0;
	private pendingSelectIndex: number = -1;

	private appearElapsed: number = 0;
	private isBound: boolean = false;

	constructor(runtime: IRuntime, gameState: GameState, draftSystem: DraftSystem) {
		this.runtime = runtime;
		this.gameState = gameState;
		this.draftSystem = draftSystem;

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

	private captureTemplateAndCleanup(): void {
		const bg = this.runtime.objects.DraftCardBg?.getFirstInstance();
		if (!bg) {
			console.warn('[DraftUi] Не найден шаблон "DraftCardBg" на слое UI_Draft!');
			this.destroyTemplateInstances();
			return;
		}

		// Запоминаем шаблон только при первом запуске
		if (!this.template) {
			const title = this.runtime.objects.DraftCardTitle?.getFirstInstance() ?? null;
			const desc = this.runtime.objects.DraftCardDesc?.getFirstInstance() ?? null;

			this.template = {
				baseY: bg.y,
				bgWidth: bg.width,
				bgHeight: bg.height,
				hasTitle: Boolean(title),
				titleOffsetX: title ? title.x - bg.x : 0,
				titleOffsetY: title ? title.y - bg.y : -40,
				titleWidth: title ? title.width : bg.width * 0.85,
				titleHeight: title ? title.height : 40,
				hasDesc: Boolean(desc),
				descOffsetX: desc ? desc.x - bg.x : 0,
				descOffsetY: desc ? desc.y - bg.y : 20,
				descWidth: desc ? desc.width : bg.width * 0.85,
				descHeight: desc ? desc.height : 80,
			};
		}

		// Всегда удаляем шаблонные экземпляры (при возврате из Menu они пересоздаются)
		this.destroyTemplateInstances();
	}

	private destroyTemplateInstances(): void {
		for (const inst of Array.from(this.runtime.objects.DraftCardBg?.instances() ?? [])) {
			try { inst.destroy(); } catch {}
		}
		for (const inst of Array.from(this.runtime.objects.DraftCardTitle?.instances() ?? [])) {
			try { inst.destroy(); } catch {}
		}
		for (const inst of Array.from(this.runtime.objects.DraftCardDesc?.instances() ?? [])) {
			try { inst.destroy(); } catch {}
		}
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
			const x = startX + i * (tpl.bgWidth + CARD_GAP);
			const y = tpl.baseY;

			const bg = this.runtime.objects.DraftCardBg.createInstance(Config.Layers.UiDraft, x, y);
			bg.width = tpl.bgWidth;
			bg.height = tpl.bgHeight;

			let title: ITextInstance | null = null;
			if (tpl.hasTitle && this.runtime.objects.DraftCardTitle) {
				title = this.runtime.objects.DraftCardTitle.createInstance(
					Config.Layers.UiDraft,
					x + tpl.titleOffsetX,
					y + tpl.titleOffsetY
				);
				title.width = tpl.titleWidth;
				title.height = tpl.titleHeight;
				title.text = card.title;
			}

			let desc: ITextInstance | null = null;
			if (tpl.hasDesc && this.runtime.objects.DraftCardDesc) {
				desc = this.runtime.objects.DraftCardDesc.createInstance(
					Config.Layers.UiDraft,
					x + tpl.descOffsetX,
					y + tpl.descOffsetY
				);
				desc.width = tpl.descWidth;
				desc.height = tpl.descHeight;
				desc.text = card.description;
			}

			const slot: CardSlot = {
				bg,
				title,
				desc,
				baseY: y,
				baseTitleY: y + tpl.titleOffsetY,
				baseDescY: y + tpl.descOffsetY,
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

	private clearSlots(): void {
		for (const slot of this.slots) {
			try { slot.bg.destroy(); } catch {}
			try { slot.title?.destroy(); } catch {}
			try { slot.desc?.destroy(); } catch {}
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
		this.confirmTimer = 0.22; // 220 мс, чтобы игрок чётко увидел выбранную карточку

		// Резкий импульс выбранной карточки
		slot.currentScale = 1.18;
		slot.currentOffsetY = -18;
		this.applySlotTransform(slot);

		// TODO: звук выбора карточки (например, audio.play("card_select"))
	}

	// --- Анимации и таймер ---

	private onDraftOpened(cards: DraftCardDefinition[]): void {
		this.appearElapsed = 0;
		this.isConfirming = false;
		this.confirmTimer = 0;
		this.pendingSelectIndex = -1;
		this.spawnSlotsForCards(cards);
		// TODO: звук открытия драфта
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
	}

	private updateCardAnimations(realDt: number, isDraft: boolean): void {
		const hoveredIndex = isDraft ? this.getHoveredSlotIndex() : -1;
		const animSpeed = 14;
		const factor = 1 - Math.exp(-animSpeed * realDt);

		for (let i = 0; i < this.slots.length; i++) {
			const slot = this.slots[i];

			// Если карточка уже выбрана (в том числе по таймеру) — удерживаем акцент и подсветку
			if (this.isConfirming) {
				const isPicked = i === this.pendingSelectIndex;
				const targetScale = isPicked ? 1.14 : 0.92;
				const targetOffsetY = isPicked ? -16 : 16;
				const targetOpacity = isPicked ? 1 : 0.35;

				slot.currentScale = lerp(slot.currentScale, targetScale, factor);
				slot.currentOffsetY = lerp(slot.currentOffsetY, targetOffsetY, factor);

				slot.bg.opacity = targetOpacity;
				slot.bg.colorRgb = isPicked ? [0.75, 1, 0.75] : [1, 1, 1];
				if (slot.title) slot.title.opacity = targetOpacity;
				if (slot.desc) slot.desc.opacity = targetOpacity;

				this.applySlotTransform(slot);
				continue;
			}

			// Возвращаем нормальный вид, если драфт закрылся
			slot.bg.opacity = 1;
			slot.bg.colorRgb = [1, 1, 1];
			if (slot.title) slot.title.opacity = 1;
			if (slot.desc) slot.desc.opacity = 1;

			const appearDelay = i * 0.06;
			if (isDraft && this.appearElapsed < appearDelay) {
				this.applySlotTransform(slot);
				continue;
			}

			const isHovered = i === hoveredIndex;
			if (isHovered && !slot.wasHovered) {
				// TODO: звук наведения на карточку (например, audio.play("card_hover"))
			}
			slot.wasHovered = isHovered;

			const targetScale = isHovered ? 1.07 : 1.0;
			const targetOffsetY = isHovered ? -12 : 0;

			slot.currentScale = lerp(slot.currentScale, targetScale, factor);
			slot.currentOffsetY = lerp(slot.currentOffsetY, targetOffsetY, factor);

			this.applySlotTransform(slot);
		}
	}

	private applySlotTransform(slot: CardSlot): void {
		slot.bg.width = slot.baseWidth * slot.currentScale;
		slot.bg.height = slot.baseHeight * slot.currentScale;
		slot.bg.y = slot.baseY + slot.currentOffsetY;

		if (slot.title) slot.title.y = slot.baseTitleY + slot.currentOffsetY;
		if (slot.desc) slot.desc.y = slot.baseDescY + slot.currentOffsetY;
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
}