var __defProp = Object.defineProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);
import { Config } from "../Core/Config.ts";
class WaveSystem {
  constructor(runtime, gameState, zombieSystem) {
    __publicField(this, "runtime");
    __publicField(this, "gameState");
    __publicField(this, "zombieSystem");
    __publicField(this, "currentWaveIndex", 0);
    __publicField(this, "spawnQueue", []);
    __publicField(this, "spawnTimer", 0);
    __publicField(this, "prepTimer", 0);
    __publicField(this, "runTime", 0);
    __publicField(this, "lastRealTimestamp", 0);
    __publicField(this, "zombiesKilled", 0);
    __publicField(this, "isTimerPaused", false);
    __publicField(this, "timerScale", 1);
    this.runtime = runtime;
    this.gameState = gameState;
    this.zombieSystem = zombieSystem;
    this.zombieSystem.setOnZombieKilled((_type) => {
      this.zombiesKilled++;
    });
  }
  reset() {
    this.currentWaveIndex = 0;
    this.spawnQueue = [];
    this.spawnTimer = 0;
    this.prepTimer = 0;
    this.runTime = 0;
    this.zombiesKilled = 0;
    this.isTimerPaused = false;
    this.timerScale = 1;
    this.lastRealTimestamp = performance.now();
    this.startWave(0);
  }
  /** Принудительно поставить таймер на паузу или снять с неё */
  setTimerPaused(paused) {
    this.isTimerPaused = paused;
  }
  /** Задать свой множитель скорости таймера (1 — обычно, 0.5 — в 2 раза медленнее) */
  setTimerScale(scale) {
    this.timerScale = Math.max(0, scale);
  }
  /** Чит: очистить очередь спавна, чтобы волна закончилась после убийства всех зомби */
  skipWave() {
    this.spawnQueue = [];
  }
  /** Чит: мгновенно завершить фазу отдыха и начать следующую волну */
  skipPrep() {
    this.prepTimer = 0;
  }
  /** Вызов из будущего DraftCards.ts, когда игрок выбрал карточку */
  completeDraft() {
    if (!this.gameState.is("WAVE_DRAFT")) return;
    this.prepTimer = Config.PrepTime ?? 5;
    this.gameState.set("WAVE_PREP");
  }
  update(dt) {
    const now = performance.now();
    const realDt = this.lastRealTimestamp > 0 ? Math.min(0.1, (now - this.lastRealTimestamp) / 1e3) : 0;
    this.lastRealTimestamp = now;
    if (this.gameState.is("MENU", "GAME_OVER", "VICTORY", "PAUSED")) return;
    this.updateRunTimer(dt, realDt);
    if (this.gameState.is("WAVE_COMBAT")) {
      this.updateCombat(dt);
    } else if (this.gameState.is("WAVE_PREP")) {
      this.updatePrep(realDt);
    }
  }
  updateRunTimer(dt, realDt) {
    if (this.isTimerPaused || this.timerScale <= 0) return;
    const mode = Config.RunTimer.ModeByState[this.gameState.current];
    if (mode === "paused") return;
    const delta = mode === "scaled" ? dt : realDt;
    this.runTime += delta * this.timerScale;
  }
  // --- Геттеры для HudUi.ts ---
  getCurrentWaveNumber() {
    return this.currentWaveIndex + 1;
  }
  getTotalWaves() {
    return Config.Waves.length;
  }
  /** Только живые зомби на карте (без спойлеров очереди спавна) */
  getAliveZombies() {
    return this.zombieSystem.getAliveCount();
  }
  getPrepTimeLeft() {
    return Math.max(0, this.prepTimer);
  }
  getRunTime() {
    return this.runTime;
  }
  getZombiesKilled() {
    return this.zombiesKilled;
  }
  // --- Внутренняя логика волн ---
  startWave(waveIndex) {
    this.currentWaveIndex = waveIndex;
    const wave = Config.Waves[waveIndex];
    if (!wave) return;
    this.spawnQueue = this.buildShuffledQueue(wave.enemies);
    this.spawnTimer = 0;
  }
  updateCombat(dt) {
    const wave = Config.Waves[this.currentWaveIndex];
    if (!wave) return;
    if (this.spawnQueue.length > 0) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        const nextType = this.spawnQueue.pop();
        this.spawnEnemyAtRandomSpawner(nextType);
        this.spawnTimer = wave.spawnInterval;
      }
    }
    if (this.spawnQueue.length === 0 && this.zombieSystem.getAliveCount() === 0) {
      const isLastWave = this.currentWaveIndex >= Config.Waves.length - 1;
      if (isLastWave) {
        this.gameState.set("VICTORY");
      } else {
        this.gameState.set("WAVE_DRAFT");
      }
    }
  }
  updatePrep(realDt) {
    this.prepTimer -= realDt;
    if (this.prepTimer <= 0) {
      this.startWave(this.currentWaveIndex + 1);
      this.gameState.set("WAVE_COMBAT");
    }
  }
  spawnEnemyAtRandomSpawner(type) {
    const spawnerName = Config.Zombies[type].spawnerName;
    let spawners = this.getSpawnerInstances(spawnerName);
    if (spawners.length === 0 && spawnerName !== "ZombieSpawner") {
      spawners = this.getSpawnerInstances("ZombieSpawner");
    }
    if (spawners.length === 0) {
      console.warn(`[WaveSystem] \u041D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u043E \u043D\u0438 \u043E\u0434\u043D\u043E\u0433\u043E \u0441\u043F\u0430\u0432\u043D\u0435\u0440\u0430 "${spawnerName}" \u043D\u0430 \u043C\u0430\u043A\u0435\u0442\u0435!`);
      return;
    }
    const chosen = spawners[Math.floor(Math.random() * spawners.length)];
    this.zombieSystem.spawn(type, chosen.x, chosen.y);
  }
  getSpawnerInstances(objectName) {
    const objectsMap = this.runtime.objects;
    const objClass = objectsMap[objectName];
    if (!objClass || typeof objClass.instances !== "function") return [];
    return Array.from(objClass.instances());
  }
  buildShuffledQueue(enemies) {
    const queue = [];
    for (const [type, count] of Object.entries(enemies)) {
      const amount = count ?? 0;
      for (let i = 0; i < amount; i++) {
        queue.push(type);
      }
    }
    for (let i = queue.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [queue[i], queue[j]] = [queue[j], queue[i]];
    }
    return queue;
  }
}
export {
  WaveSystem
};
