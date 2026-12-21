var __defProp = Object.defineProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);
const FADABLE_HUD_OBJECTS = [
  "HudHpText",
  "HudAmmoText",
  "HudWaveText",
  "HudZombiesText",
  "HudTimerText"
];
const HUD_FADE_SPEED = 10;
function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
function lerp(start, end, t) {
  return start + (end - start) * clamp(t, 0, 1);
}
class HudUi {
  constructor(runtime, gameState, player, waves, weapon) {
    __publicField(this, "runtime");
    __publicField(this, "gameState");
    __publicField(this, "player");
    __publicField(this, "waves");
    __publicField(this, "weapon");
    __publicField(this, "lastHp", -1);
    __publicField(this, "lastAmmoText", "");
    __publicField(this, "lastWaveText", "");
    __publicField(this, "lastZombies", -1);
    __publicField(this, "lastTimerText", "");
    __publicField(this, "lastStatusText", "");
    __publicField(this, "fadableOpacity", 1);
    __publicField(this, "warnedMissing", /* @__PURE__ */ new Set());
    this.runtime = runtime;
    this.gameState = gameState;
    this.player = player;
    this.waves = waves;
    this.weapon = weapon;
  }
  reset() {
    this.lastHp = -1;
    this.lastAmmoText = "";
    this.lastWaveText = "";
    this.lastZombies = -1;
    this.lastTimerText = "";
    this.lastStatusText = "";
    this.fadableOpacity = 1;
    this.warnedMissing.clear();
    this.applyFadableOpacity(1);
    this.update(0, 0);
  }
  update(_dt, realDt = 0) {
    this.syncHp();
    this.syncAmmo();
    this.syncWave();
    this.syncZombies();
    this.syncTimer();
    this.syncStatusBanner();
    this.updateDraftFade(realDt);
  }
  getWorldObject(name) {
    const objectsMap = this.runtime.objects;
    const inst = objectsMap[name]?.getFirstInstance?.() ?? null;
    if (!inst && !this.warnedMissing.has(name)) {
      this.warnedMissing.add(name);
      console.warn(`[HudUi] \u041E\u0431\u044A\u0435\u043A\u0442 "${name}" \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D \u043D\u0430 \u043B\u044D\u0439\u0430\u0443\u0442\u0435 Game!`);
    }
    return inst;
  }
  getTextObject(name) {
    return this.getWorldObject(name);
  }
  updateDraftFade(realDt) {
    const targetOpacity = this.gameState.is("WAVE_DRAFT") ? 0 : 1;
    if (realDt <= 0) {
      this.fadableOpacity = targetOpacity;
    } else {
      const factor = 1 - Math.exp(-HUD_FADE_SPEED * realDt);
      this.fadableOpacity = lerp(this.fadableOpacity, targetOpacity, factor);
      if (Math.abs(targetOpacity - this.fadableOpacity) < 0.01) {
        this.fadableOpacity = targetOpacity;
      }
    }
    this.applyFadableOpacity(this.fadableOpacity);
  }
  applyFadableOpacity(opacity) {
    const visible = opacity > 0.01;
    for (const name of FADABLE_HUD_OBJECTS) {
      const obj = this.getWorldObject(name);
      if (!obj) continue;
      obj.opacity = opacity;
      obj.isVisible = visible;
    }
  }
  syncHp() {
    const currentHp = this.player.getHp();
    if (currentHp === this.lastHp) return;
    const hpText = this.getTextObject("HudHpText");
    if (!hpText) return;
    this.lastHp = currentHp;
    hpText.text = `HP: ${currentHp}`;
  }
  syncAmmo() {
    const text = this.weapon.isReloading() ? "\u041F\u0435\u0440\u0435\u0437\u0430\u0440\u044F\u0434\u043A\u0430..." : `${this.weapon.getAmmo()}/${this.weapon.getMaxAmmo()}`;
    if (text === this.lastAmmoText) return;
    const ammoText = this.getTextObject("HudAmmoText");
    if (!ammoText) return;
    this.lastAmmoText = text;
    ammoText.text = text;
  }
  syncWave() {
    const text = `\u0412\u043E\u043B\u043D\u0430: ${this.waves.getCurrentWaveNumber()}/${this.waves.getTotalWaves()}`;
    if (text === this.lastWaveText) return;
    const waveText = this.getTextObject("HudWaveText");
    if (!waveText) return;
    this.lastWaveText = text;
    waveText.text = text;
  }
  syncZombies() {
    const alive = this.waves.getAliveZombies();
    if (alive === this.lastZombies) return;
    const zombiesText = this.getTextObject("HudZombiesText");
    if (!zombiesText) return;
    this.lastZombies = alive;
    zombiesText.text = `\u0417\u043E\u043C\u0431\u0438: ${alive}`;
  }
  syncTimer() {
    const formatted = this.formatRunTime(this.waves.getRunTime());
    if (formatted === this.lastTimerText) return;
    const timerText = this.getTextObject("HudTimerText");
    if (!timerText) return;
    this.lastTimerText = formatted;
    timerText.text = formatted;
  }
  syncStatusBanner() {
    const statusText = this.getTextObject("HudStatusText");
    if (!statusText) return;
    let nextText = "";
    let visible = false;
    if (this.gameState.is("WAVE_DRAFT")) {
      nextText = "\u0412\u044B\u0431\u043E\u0440 \u0443\u043B\u0443\u0447\u0448\u0435\u043D\u0438\u044F...";
      visible = true;
    } else if (this.gameState.is("WAVE_PREP")) {
      const seconds = Math.ceil(this.waves.getPrepTimeLeft());
      nextText = `\u041F\u0435\u0440\u0435\u0434\u044B\u0448\u043A\u0430: ${seconds} \u0441`;
      visible = true;
    }
    statusText.opacity = 1;
    statusText.isVisible = visible;
    if (visible && nextText !== this.lastStatusText) {
      this.lastStatusText = nextText;
      statusText.text = nextText;
    }
  }
  /** Формат MM:SS; при достижении 1 часа — просто количество минут */
  formatRunTime(totalSeconds) {
    const safeSeconds = Math.max(0, Math.floor(totalSeconds));
    const totalMinutes = Math.floor(safeSeconds / 60);
    if (totalMinutes >= 60) {
      return `${totalMinutes} \u043C\u0438\u043D`;
    }
    const secs = safeSeconds % 60;
    const mm = String(totalMinutes).padStart(2, "0");
    const ss = String(secs).padStart(2, "0");
    return `${mm}:${ss}`;
  }
}
export {
  HudUi
};
