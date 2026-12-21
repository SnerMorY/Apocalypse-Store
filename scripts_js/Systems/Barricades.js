var __defProp = Object.defineProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);
import { Config } from "../Core/Config.ts";
import { getBounds } from "../Core/Collision.ts";
function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
function lerp(start, end, t) {
  return start + (end - start) * clamp(t, 0, 1);
}
class BarricadesSystem {
  constructor(runtime, gameState, playerSystem) {
    __publicField(this, "runtime");
    __publicField(this, "gameState");
    __publicField(this, "playerSystem");
    __publicField(this, "barricades", []);
    __publicField(this, "repairBar", null);
    __publicField(this, "repairBg", null);
    __publicField(this, "skillPrompt", null);
    // Кэш базовых размеров полоски и подложки
    __publicField(this, "uiSizesCached", false);
    __publicField(this, "bgBaseWidth", 68);
    __publicField(this, "bgBaseHeight", 10);
    __publicField(this, "fillFullWidth", 62);
    __publicField(this, "fillBaseHeight", 6);
    // Плавный цвет и высота заполнителя
    __publicField(this, "currentBarColor", [1, 1, 1]);
    __publicField(this, "currentBarHeightScale", 1);
    __publicField(this, "promptInstance", null);
    __publicField(this, "promptCurrentOpacity", 0);
    __publicField(this, "promptTargetOpacity", 0);
    __publicField(this, "repairingId", null);
    __publicField(this, "repairSpeedMultiplier", 1);
    __publicField(this, "pulseTime", 0);
    __publicField(this, "isBound", false);
    __publicField(this, "onPlankNailedCallback");
    this.runtime = runtime;
    this.gameState = gameState;
    this.playerSystem = playerSystem;
    this.bindSkillCheckInput();
  }
  setOnPlankNailed(callback) {
    this.onPlankNailedCallback = callback;
  }
  reset() {
    this.destroyPlanks();
    this.repairingId = null;
    this.repairSpeedMultiplier = 1;
    this.promptCurrentOpacity = 0;
    this.promptTargetOpacity = 0;
    this.pulseTime = 0;
    this.currentBarColor = [1, 1, 1];
    this.currentBarHeightScale = 1;
    const cfg = Config.Barricades;
    const hitboxes = this.getInstances(cfg.HitboxObjectName);
    this.repairBg = this.getFirstInstance(cfg.RepairBgObjectName);
    this.repairBar = this.getFirstInstance(cfg.RepairBarObjectName);
    this.skillPrompt = this.getFirstInstance(cfg.SkillPromptObjectName);
    this.promptInstance = this.getFirstInstance(cfg.PromptObjectName);
    if (!this.uiSizesCached) {
      if (this.repairBg) {
        this.bgBaseWidth = Math.max(8, this.repairBg.width);
        this.bgBaseHeight = Math.max(4, this.repairBg.height);
        this.fillFullWidth = Math.max(4, this.bgBaseWidth - cfg.RepairBarPaddingX * 2);
        this.fillBaseHeight = Math.max(2, this.bgBaseHeight - cfg.RepairBarPaddingY * 2);
        this.uiSizesCached = true;
      } else if (this.repairBar) {
        this.fillFullWidth = Math.max(4, this.repairBar.width);
        this.fillBaseHeight = Math.max(2, this.repairBar.height);
        this.uiSizesCached = true;
      }
    }
    if (this.repairBg) {
      this.repairBg.width = this.bgBaseWidth;
      this.repairBg.height = this.bgBaseHeight;
      this.repairBg.isVisible = false;
    }
    if (this.repairBar) {
      this.repairBar.width = this.fillFullWidth;
      this.repairBar.height = this.fillBaseHeight;
      this.repairBar.colorRgb = [1, 1, 1];
      this.repairBar.isVisible = false;
    }
    if (this.skillPrompt) {
      this.skillPrompt.isVisible = false;
    }
    if (this.promptInstance) {
      this.promptInstance.isVisible = false;
      this.promptInstance.opacity = 0;
    }
    this.barricades = hitboxes.map((hitbox, index) => {
      hitbox.isVisible = false;
      const planks = this.spawnPlanks(hitbox, cfg.PlanksCount);
      const entry = {
        id: index,
        hitbox,
        planks,
        hp: cfg.MaxHp,
        maxHp: cfg.MaxHp,
        repairElapsed: 0,
        lastHammerStep: 0,
        shakeTimer: 0,
        skillTriggerProgress: this.rollSkillTriggerProgress(),
        skillState: "waiting",
        skillWindowTimer: 0,
        missFlashTimer: 0,
        streakCount: 0,
        streakTimer: 0
      };
      this.updateBarricadeVisuals(entry, 0);
      return entry;
    });
  }
  /** Проверяется из Weapon.ts для блокировки стрельбы во время ремонта */
  isRepairing() {
    return this.repairingId !== null;
  }
  update(dt) {
    this.pulseTime += dt;
    const playerHitbox = this.runtime.objects.PlayerHitbox.getFirstInstance();
    if (!playerHitbox || this.barricades.length === 0) {
      this.hidePrompt();
      this.hideRepairUi();
      this.updatePromptVisual(dt);
      return;
    }
    if (!this.gameState.is("WAVE_COMBAT", "WAVE_PREP")) {
      this.repairingId = null;
      this.hidePrompt();
      this.hideRepairUi();
      for (const b of this.barricades) {
        this.updateBarricadeVisuals(b, dt);
      }
      this.updatePromptVisual(dt);
      return;
    }
    this.updateRepair(playerHitbox, dt);
    this.updateDecayAndStreaks(dt);
    for (const b of this.barricades) {
      this.updateBarricadeVisuals(b, dt);
    }
    this.updatePromptVisual(dt);
  }
  // --- API для Zombies.ts ---
  getIntactBarricades() {
    return this.barricades.filter((b) => b.hp > 0);
  }
  damageBarricade(id, amount) {
    const entry = this.barricades[id];
    if (!entry || entry.hp <= 0 || amount <= 0) return false;
    const prevPlanks = this.getVisiblePlanksCount(entry);
    entry.hp = Math.max(0, entry.hp - amount);
    entry.shakeTimer = Config.Barricades.HitShakeDuration;
    const nextPlanks = this.getVisiblePlanksCount(entry);
    this.spawnSplinters(entry.hitbox);
    if (nextPlanks < prevPlanks) {
      this.playerSystem.shakeCamera(
        Config.Barricades.BreakCameraShake.magnitude,
        Config.Barricades.BreakCameraShake.duration
      );
    }
    return entry.hp <= 0;
  }
  // --- Методы для карточек (DraftCards.ts) ---
  addMaxHpBonus(bonusHp) {
    for (const b of this.barricades) {
      b.maxHp += bonusHp;
      if (b.hp > 0) {
        b.hp = Math.min(b.maxHp, b.hp + bonusHp);
      }
    }
  }
  addRepairSpeedPercent(percent) {
    this.repairSpeedMultiplier = Math.max(0.2, this.repairSpeedMultiplier + percent);
  }
  getEffectiveRepairTime(entry) {
    const steps = Config.Barricades.ComboSpeedSteps;
    const comboIdx = clamp(entry.streakCount, 0, steps.length - 1);
    const comboMult = steps[comboIdx];
    return Config.Barricades.RepairTimePerPlank / (this.repairSpeedMultiplier * comboMult);
  }
  rollSkillTriggerProgress() {
    const cfg = Config.Barricades;
    return cfg.SkillMinProgress + Math.random() * (cfg.SkillMaxProgress - cfg.SkillMinProgress);
  }
  // --- Скилл-чек на Space ---
  bindSkillCheckInput() {
    if (this.isBound) return;
    this.isBound = true;
    this.runtime.addEventListener("keydown", (e) => {
      if (e.code !== "Space" || e.repeat) return;
      if (!this.gameState.is("WAVE_COMBAT", "WAVE_PREP")) return;
      if (this.repairingId === null) return;
      const entry = this.barricades[this.repairingId];
      if (!entry) return;
      if (entry.skillState === "active") {
        this.completePlank(entry, true);
      } else if (entry.skillState === "waiting") {
        entry.skillState = "missed";
        entry.missFlashTimer = 0.22;
      }
    });
  }
  // --- Ремонт игроком, серия и плавное остывание ---
  updateRepair(playerHitbox, dt) {
    const cfg = Config.Barricades;
    const target = this.findNearestDamagedBarricade(
      playerHitbox.x,
      playerHitbox.y,
      cfg.RepairRadius
    );
    if (!target) {
      this.repairingId = null;
      this.promptTargetOpacity = 0;
      this.hideRepairUi();
      return;
    }
    this.positionPrompt(target);
    const kb = this.runtime.keyboard;
    const isHoldingRepair = Boolean(kb) && kb.isKeyDown(Config.Controls.Repair);
    if (!isHoldingRepair) {
      this.repairingId = null;
      this.promptTargetOpacity = 0.85;
      if (target.repairElapsed > 0.01) {
        const progress2 = clamp(target.repairElapsed / this.getEffectiveRepairTime(target), 0, 1);
        this.renderRepairUi(target, progress2, false, dt);
      } else {
        this.hideRepairUi();
      }
      return;
    }
    this.promptTargetOpacity = 0;
    this.repairingId = target.id;
    const repairTime = this.getEffectiveRepairTime(target);
    target.repairElapsed += dt;
    const progress = clamp(target.repairElapsed / repairTime, 0, 1);
    if (target.skillState === "waiting" && progress >= target.skillTriggerProgress) {
      target.skillState = "active";
      target.skillWindowTimer = cfg.SkillWindowDuration;
    } else if (target.skillState === "active") {
      target.skillWindowTimer -= dt;
      if (target.skillWindowTimer <= 0) {
        target.skillWindowTimer = 0;
        target.skillState = "expired";
      }
    }
    if (target.missFlashTimer > 0) {
      target.missFlashTimer = Math.max(0, target.missFlashTimer - dt);
    }
    const hammerStep = Math.floor(progress * 3);
    if (hammerStep > target.lastHammerStep && hammerStep < 3) {
      target.lastHammerStep = hammerStep;
      const ghostIdx = this.getVisiblePlanksCount(target);
      const ghost = target.planks[ghostIdx];
      if (ghost) {
        ghost.popDuration = 0.09;
        ghost.popTimer = 0.09;
        ghost.popScale = 1.14;
      }
    }
    if (target.repairElapsed >= repairTime) {
      this.completePlank(target, false);
      return;
    }
    this.renderRepairUi(target, progress, true, dt);
  }
  completePlank(entry, isPerfectSkillCheck) {
    const cfg = Config.Barricades;
    entry.repairElapsed = 0;
    entry.lastHammerStep = 0;
    entry.skillState = "waiting";
    entry.skillWindowTimer = 0;
    entry.missFlashTimer = 0;
    entry.skillTriggerProgress = this.rollSkillTriggerProgress();
    entry.streakCount = Math.min(cfg.ComboSpeedSteps.length - 1, entry.streakCount + 1);
    entry.streakTimer = cfg.ComboWindow;
    const currentPlanks = this.getVisiblePlanksCount(entry);
    const nextPlanks = Math.min(cfg.PlanksCount, currentPlanks + 1);
    const hpPerPlank = entry.maxHp / cfg.PlanksCount;
    const bonusHp = isPerfectSkillCheck ? Math.round(hpPerPlank * cfg.SkillBonusHpFactor) : 0;
    entry.hp = nextPlanks >= cfg.PlanksCount ? entry.maxHp : Math.min(entry.maxHp, Math.ceil(nextPlanks * hpPerPlank) + bonusHp);
    const nailedPlank = entry.planks[nextPlanks - 1];
    if (nailedPlank) {
      nailedPlank.popDuration = cfg.NailPopDuration;
      nailedPlank.popTimer = cfg.NailPopDuration;
      nailedPlank.popScale = isPerfectSkillCheck ? cfg.NailPopScale * 1.15 : cfg.NailPopScale;
    }
    const pushForce = isPerfectSkillCheck ? cfg.SkillPushForce : cfg.NailPushForce;
    this.onPlankNailedCallback?.(entry.hitbox.x, entry.hitbox.y, cfg.NailPushRadius, pushForce);
    if (isPerfectSkillCheck) {
      this.playerSystem.shakeCamera(4, 0.09);
    }
    if (entry.hp >= entry.maxHp) {
      this.repairingId = null;
      this.promptTargetOpacity = 0;
      this.hideRepairUi();
    }
  }
  updateDecayAndStreaks(dt) {
    const cfg = Config.Barricades;
    for (const b of this.barricades) {
      if (b.streakTimer > 0) {
        b.streakTimer = Math.max(0, b.streakTimer - dt);
        if (b.streakTimer <= 0) {
          b.streakCount = 0;
        }
      }
      if (b.missFlashTimer > 0 && b.id !== this.repairingId) {
        b.missFlashTimer = Math.max(0, b.missFlashTimer - dt);
      }
      if (b.id !== this.repairingId && b.repairElapsed > 0) {
        const repairTime = this.getEffectiveRepairTime(b);
        const decayRate = repairTime / Math.max(0.2, cfg.RepairDecayDuration);
        b.repairElapsed = Math.max(0, b.repairElapsed - decayRate * dt);
        if (b.skillState === "active") {
          b.skillState = "expired";
          b.skillWindowTimer = 0;
        }
        if (b.repairElapsed <= 0) {
          b.lastHammerStep = 0;
          b.skillState = "waiting";
          b.skillTriggerProgress = this.rollSkillTriggerProgress();
        }
      }
    }
  }
  // --- Отрисовка полоски и подсказки [SPACE!] ---
  renderRepairUi(entry, progress, isActive, dt) {
    const box = getBounds(entry.hitbox);
    const barY = box.top - 22;
    const centerX = entry.hitbox.x;
    const fillLeftX = centerX - this.fillFullWidth * 0.5;
    const isSkillActive = isActive && entry.skillState === "active";
    const isMissFlash = entry.missFlashTimer > 0;
    const targetColor = isSkillActive ? [0.3, 1, 0.45] : isMissFlash ? [1, 0.35, 0.35] : [1, 1, 1];
    const colorSpeed = isSkillActive || isMissFlash ? 26 : 10;
    const colorFactor = 1 - Math.exp(-colorSpeed * dt);
    this.currentBarColor[0] = lerp(this.currentBarColor[0], targetColor[0], colorFactor);
    this.currentBarColor[1] = lerp(this.currentBarColor[1], targetColor[1], colorFactor);
    this.currentBarColor[2] = lerp(this.currentBarColor[2], targetColor[2], colorFactor);
    const targetHeightScale = isSkillActive ? 1.2 + Math.sin(this.pulseTime * 28) * 0.12 : 1;
    this.currentBarHeightScale = lerp(
      this.currentBarHeightScale,
      targetHeightScale,
      1 - Math.exp(-20 * dt)
    );
    if (this.repairBg) {
      this.repairBg.isVisible = true;
      this.repairBg.width = this.bgBaseWidth;
      this.repairBg.height = this.bgBaseHeight * (isSkillActive ? 1.12 : 1);
      this.repairBg.x = centerX;
      this.repairBg.y = barY;
      const bgBounds = getBounds(this.repairBg);
      const bgCurrentCenterX = (bgBounds.left + bgBounds.right) * 0.5;
      this.repairBg.x += centerX - bgCurrentCenterX;
      this.repairBg.opacity = isActive ? 0.85 : 0.45;
    }
    if (this.repairBar) {
      const currentWidth = Math.max(2, this.fillFullWidth * progress);
      this.repairBar.isVisible = true;
      this.repairBar.width = currentWidth;
      this.repairBar.height = this.fillBaseHeight * this.currentBarHeightScale;
      this.repairBar.x = fillLeftX;
      this.repairBar.y = barY;
      const barBounds = getBounds(this.repairBar);
      this.repairBar.x += fillLeftX - barBounds.left;
      this.repairBar.opacity = isActive ? 1 : 0.55;
      this.repairBar.colorRgb = [...this.currentBarColor];
    }
    if (this.skillPrompt) {
      this.skillPrompt.isVisible = isSkillActive;
      if (isSkillActive) {
        this.skillPrompt.x = centerX;
        this.skillPrompt.y = barY - 18 + Math.sin(this.pulseTime * 24) * 2;
      }
    }
  }
  hideRepairUi() {
    if (this.repairBar) this.repairBar.isVisible = false;
    if (this.repairBg) this.repairBg.isVisible = false;
    if (this.skillPrompt) this.skillPrompt.isVisible = false;
  }
  positionPrompt(entry) {
    if (!this.promptInstance) return;
    const box = getBounds(entry.hitbox);
    this.promptInstance.x = entry.hitbox.x;
    this.promptInstance.y = box.top - 8;
  }
  hidePrompt() {
    this.promptTargetOpacity = 0;
  }
  updatePromptVisual(dt) {
    if (!this.promptInstance) return;
    const factor = 1 - Math.exp(-14 * dt);
    this.promptCurrentOpacity += (this.promptTargetOpacity - this.promptCurrentOpacity) * factor;
    if (this.promptCurrentOpacity < 0.02) {
      this.promptInstance.isVisible = false;
      this.promptInstance.opacity = 0;
    } else {
      this.promptInstance.isVisible = true;
      this.promptInstance.opacity = this.promptCurrentOpacity;
    }
  }
  findNearestDamagedBarricade(px, py, maxDist) {
    let best = null;
    let bestDist = maxDist;
    for (const b of this.barricades) {
      if (b.hp >= b.maxHp) continue;
      const box = getBounds(b.hitbox);
      const closestX = clamp(px, box.left, box.right);
      const closestY = clamp(py, box.top, box.bottom);
      const dist = Math.hypot(px - closestX, py - closestY);
      if (dist <= bestDist) {
        bestDist = dist;
        best = b;
      }
    }
    return best;
  }
  // --- Визуал, тряска, призрак и износ досок ---
  getVisiblePlanksCount(entry) {
    const total = Config.Barricades.PlanksCount;
    if (entry.hp <= 0) return 0;
    return clamp(Math.ceil(entry.hp / entry.maxHp * total), 0, total);
  }
  updateBarricadeVisuals(entry, dt) {
    const cfg = Config.Barricades;
    const visibleCount = this.getVisiblePlanksCount(entry);
    const isBeingRepaired = entry.repairElapsed > 0;
    const repairProgress = clamp(entry.repairElapsed / this.getEffectiveRepairTime(entry), 0, 1);
    let shakeX = 0;
    let shakeY = 0;
    let isHitFlashing = false;
    if (entry.shakeTimer > 0) {
      entry.shakeTimer = Math.max(0, entry.shakeTimer - dt);
      const intensity = entry.shakeTimer / cfg.HitShakeDuration;
      shakeX = (Math.random() - 0.5) * 2 * cfg.HitShakeMagnitude * intensity;
      shakeY = (Math.random() - 0.5) * 2 * cfg.HitShakeMagnitude * intensity;
      isHitFlashing = entry.shakeTimer > cfg.HitShakeDuration * 0.45;
    }
    const hpPerPlank = entry.maxHp / cfg.PlanksCount;
    const topPlankHp = entry.hp - (visibleCount - 1) * hpPerPlank;
    const topPlankDamaged = visibleCount > 0 && topPlankHp < hpPerPlank * 0.55;
    for (let i = 0; i < entry.planks.length; i++) {
      const p = entry.planks[i];
      const inst = p.instance;
      if (p.popTimer > 0) {
        p.popTimer = Math.max(0, p.popTimer - dt);
      }
      const popFactor = p.popDuration > 0 ? p.popTimer / p.popDuration : 0;
      const scale = 1 + (p.popScale - 1) * popFactor * popFactor;
      const isSolidPlank = i < visibleCount;
      const isGhostPlank = isBeingRepaired && i === visibleCount;
      if (!isSolidPlank && !isGhostPlank) {
        inst.isVisible = false;
        continue;
      }
      inst.isVisible = true;
      inst.width = p.baseWidth * scale;
      inst.height = p.baseHeight * scale;
      if (isGhostPlank) {
        inst.x = p.baseX;
        inst.y = p.baseY;
        inst.angle = p.baseAngle;
        inst.opacity = 0.25 + repairProgress * 0.4;
      } else {
        const isOuterDamaged = i === visibleCount - 1 && topPlankDamaged;
        inst.x = p.baseX + shakeX;
        inst.y = p.baseY + shakeY;
        inst.angle = p.baseAngle + (isOuterDamaged ? 0.09 : 0);
        inst.opacity = isHitFlashing ? 0.6 : isOuterDamaged ? 0.78 : 1;
      }
    }
  }
  spawnPlanks(hitbox, count) {
    const plankClass = this.getObjectClass(Config.Barricades.PlankObjectName);
    if (!plankClass || typeof plankClass.createInstance !== "function") {
      console.warn(`[BarricadesSystem] \u041E\u0431\u044A\u0435\u043A\u0442 "${Config.Barricades.PlankObjectName}" \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D!`);
      return [];
    }
    const layerName = hitbox.layer.name;
    const isHorizontalWindow = hitbox.width >= hitbox.height;
    const maxTiltRad = Config.Barricades.PlankMaxTiltDeg * Math.PI / 180;
    const planks = [];
    const stackSpan = isHorizontalWindow ? hitbox.height : hitbox.width;
    const plankLength = isHorizontalWindow ? hitbox.width : hitbox.height;
    const step = stackSpan / Math.max(1, count);
    for (let i = 0; i < count; i++) {
      const offset = -stackSpan * 0.5 + step * (i + 0.5);
      const baseX = isHorizontalWindow ? hitbox.x : hitbox.x + offset;
      const baseY = isHorizontalWindow ? hitbox.y + offset : hitbox.y;
      const randomTilt = (Math.random() - 0.5) * 2 * maxTiltRad;
      const baseAngle = (isHorizontalWindow ? 0 : Math.PI * 0.5) + randomTilt;
      const baseWidth = Math.max(12, plankLength * 0.95);
      const baseHeight = Math.max(6, step * 0.72);
      const inst = plankClass.createInstance(layerName, baseX, baseY);
      inst.angle = baseAngle;
      inst.width = baseWidth;
      inst.height = baseHeight;
      planks.push({
        instance: inst,
        baseX,
        baseY,
        baseWidth,
        baseHeight,
        baseAngle,
        popTimer: 0,
        popDuration: 0,
        popScale: 1
      });
    }
    return planks;
  }
  spawnSplinters(hitbox) {
    const cls = this.getObjectClass(Config.Barricades.SplintersObjectName);
    if (!cls || typeof cls.createInstance !== "function") return;
    cls.createInstance(hitbox.layer.name, hitbox.x, hitbox.y);
  }
  destroyPlanks() {
    for (const entry of this.barricades) {
      for (const plank of entry.planks) {
        if (plank) {
          try {
            plank.destroy?.();
            plank.instance?.destroy?.();
            plank.sprite?.destroy?.();
          } catch {
          }
        }
      }
      entry.planks = [];
    }
    this.barricades = [];
  }
  getObjectClass(name) {
    const map = this.runtime.objects;
    const cls = map[name];
    return cls && typeof cls === "object" ? cls : null;
  }
  getInstances(name) {
    const cls = this.getObjectClass(name);
    if (!cls || typeof cls.instances !== "function") return [];
    return Array.from(cls.instances());
  }
  getFirstInstance(name) {
    const cls = this.getObjectClass(name);
    if (!cls || typeof cls.getFirstInstance !== "function") return null;
    return cls.getFirstInstance();
  }
}
export {
  BarricadesSystem
};
