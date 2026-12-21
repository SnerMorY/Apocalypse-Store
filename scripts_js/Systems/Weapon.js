var __defProp = Object.defineProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);
import { Config } from "../Core/Config.ts";
import { getObstaclesByTag } from "../Core/Collision.ts";
function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
function lerp(start, end, t) {
  return start + (end - start) * clamp(t, 0, 1);
}
class WeaponSystem {
  constructor(runtime, gameState, playerSystem, zombieSystem, barricadesSystem) {
    __publicField(this, "runtime");
    __publicField(this, "gameState");
    __publicField(this, "playerSystem");
    __publicField(this, "zombieSystem");
    __publicField(this, "barricadesSystem");
    __publicField(this, "currentWeapon", "Pistol");
    __publicField(this, "fireCooldown", 0);
    __publicField(this, "fireRateBonus", 0);
    __publicField(this, "fireRateMultiplier", 1);
    __publicField(this, "damageMultiplier", 1);
    __publicField(this, "knockbackMultiplier", 1);
    __publicField(this, "busyPulseTime", 0);
    // Обойма и перезарядка
    __publicField(this, "ammo", Config.Weapons.Pistol.magSize);
    __publicField(this, "magSizeBonus", 0);
    __publicField(this, "magSizeMultiplier", 1);
    __publicField(this, "reloadTimeMultiplier", 1);
    __publicField(this, "reloadTimer", 0);
    __publicField(this, "reloadDuration", 0);
    // Геймфил: отдача ствола, вспышка, гильзы, прицел
    __publicField(this, "recoilOffset", 0);
    __publicField(this, "muzzleFlashInst", null);
    __publicField(this, "muzzleFlashTimer", 0);
    __publicField(this, "muzzleFlashDuration", 0.065);
    __publicField(this, "muzzleFlashBaseW", 0);
    __publicField(this, "muzzleFlashBaseH", 0);
    __publicField(this, "shells", []);
    __publicField(this, "crosshairBaseWidth", 0);
    __publicField(this, "crosshairBaseHeight", 0);
    __publicField(this, "crosshairScale", 1);
    __publicField(this, "isCustomCursorActive", false);
    __publicField(this, "bullets", []);
    this.runtime = runtime;
    this.gameState = gameState;
    this.playerSystem = playerSystem;
    this.zombieSystem = zombieSystem;
    this.barricadesSystem = barricadesSystem;
    this.gameState.subscribe(({ current }) => {
      if (current !== "WAVE_COMBAT" && current !== "WAVE_PREP") {
        this.cancelReload();
        this.setSystemCursorVisible(true);
      }
    });
    this.bindReloadInput();
  }
  /** Сброс оружия, обоймы, пуль и эффектов при старте забега (INIT) */
  reset() {
    this.currentWeapon = "Pistol";
    this.fireCooldown = 0;
    this.fireRateBonus = 0;
    this.fireRateMultiplier = 1;
    this.damageMultiplier = 1;
    this.knockbackMultiplier = 1;
    this.busyPulseTime = 0;
    this.recoilOffset = 0;
    this.clearMuzzleFlash();
    this.clearShells();
    this.crosshairScale = 1;
    const crosshair = this.getFirstObject("Crosshair");
    if (crosshair) {
      if (this.crosshairBaseWidth <= 0 || this.crosshairBaseHeight <= 0) {
        this.crosshairBaseWidth = crosshair.width;
        this.crosshairBaseHeight = crosshair.height;
      }
      crosshair.width = this.crosshairBaseWidth;
      crosshair.height = this.crosshairBaseHeight;
    }
    this.magSizeBonus = 0;
    this.magSizeMultiplier = 1;
    this.reloadTimeMultiplier = 1;
    this.cancelReload();
    this.ammo = this.getMaxAmmo();
    this.clearAllBullets();
  }
  setWeapon(weaponId) {
    this.currentWeapon = weaponId;
    this.fireCooldown = 0;
    this.cancelReload();
    this.ammo = this.getMaxAmmo();
  }
  // --- Методы для карточек (DraftCards.ts) ---
  addFireRate(bonus) {
    this.fireRateBonus += bonus;
  }
  addFireRatePercent(percent) {
    this.fireRateMultiplier = Math.max(0.2, this.fireRateMultiplier + percent);
  }
  addDamagePercent(percent) {
    this.damageMultiplier = Math.max(0.2, this.damageMultiplier + percent);
  }
  addKnockbackPercent(percent) {
    this.knockbackMultiplier = Math.max(0.2, this.knockbackMultiplier + percent);
  }
  addMagSizeBonus(amount) {
    this.magSizeBonus += amount;
    this.ammo = Math.min(this.getMaxAmmo(), this.ammo + amount);
  }
  addMagSizePercent(percent) {
    const prevMax = this.getMaxAmmo();
    this.magSizeMultiplier = Math.max(0.2, this.magSizeMultiplier + percent);
    const diff = Math.max(0, this.getMaxAmmo() - prevMax);
    this.ammo = Math.min(this.getMaxAmmo(), this.ammo + diff);
  }
  reduceReloadTimePercent(percent) {
    this.reloadTimeMultiplier = Math.max(0.25, this.reloadTimeMultiplier - percent);
  }
  // --- Геттеры для HudUi.ts ---
  getAmmo() {
    return this.ammo;
  }
  getMaxAmmo() {
    const base = Config.Weapons[this.currentWeapon].magSize;
    return Math.max(1, Math.round(base * this.magSizeMultiplier) + this.magSizeBonus);
  }
  isReloading() {
    return this.reloadTimer > 0;
  }
  getReloadProgress() {
    if (this.reloadTimer <= 0 || this.reloadDuration <= 0) return 0;
    return Math.max(0, Math.min(1, 1 - this.reloadTimer / this.reloadDuration));
  }
  update(dt) {
    const availability = this.getAvailabilityState();
    this.updateCrosshair(availability, dt);
    if (this.gameState.is("PAUSED")) return;
    if (this.fireCooldown > 0) {
      this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    }
    this.updateReload(dt);
    const playerSprite = this.runtime.objects.PlayerSprite.getFirstInstance();
    const gunSprite = this.runtime.objects.Pistol.getFirstInstance();
    if (playerSprite && gunSprite) {
      this.updateGunVisual(playerSprite, gunSprite, availability, dt);
      this.handleShooting(gunSprite, availability);
    }
    this.updateMuzzleFlash(gunSprite, dt);
    this.updateShells(dt);
    this.updateBullets(dt);
  }
  bindReloadInput() {
    this.runtime.addEventListener("keydown", (e) => {
      if (e.code !== Config.Controls.Reload) return;
      if (!this.gameState.is("WAVE_COMBAT", "WAVE_PREP")) return;
      this.startReload();
    });
  }
  startReload() {
    if (this.isReloading()) return false;
    if (this.ammo >= this.getMaxAmmo()) return false;
    if (this.barricadesSystem.isRepairing()) return false;
    const baseReload = Config.Weapons[this.currentWeapon].reloadTime;
    this.reloadDuration = Math.max(0.15, baseReload * this.reloadTimeMultiplier);
    this.reloadTimer = this.reloadDuration;
    return true;
  }
  cancelReload() {
    this.reloadTimer = 0;
    this.reloadDuration = 0;
  }
  updateReload(dt) {
    if (this.reloadTimer <= 0) return;
    this.reloadTimer = Math.max(0, this.reloadTimer - dt);
    if (this.reloadTimer <= 0) {
      this.ammo = this.getMaxAmmo();
      this.reloadDuration = 0;
    }
  }
  getAvailabilityState() {
    if (!this.gameState.is("WAVE_COMBAT", "WAVE_PREP")) {
      return "hidden";
    }
    if (this.barricadesSystem.isRepairing() || this.isReloading()) {
      return "busy";
    }
    return "ready";
  }
  updateGunVisual(playerSprite, gunSprite, availability, dt) {
    this.recoilOffset = lerp(this.recoilOffset, 0, 1 - Math.exp(-22 * dt));
    const angle = playerSprite.angle;
    gunSprite.x = playerSprite.getImagePointX(1) - Math.cos(angle) * this.recoilOffset;
    gunSprite.y = playerSprite.getImagePointY(1) - Math.sin(angle) * this.recoilOffset;
    gunSprite.angle = angle;
    if (availability === "hidden") {
      gunSprite.isVisible = false;
      this.busyPulseTime = 0;
      return;
    }
    gunSprite.isVisible = true;
    if (availability === "busy") {
      this.busyPulseTime += dt;
      gunSprite.opacity = 0.4 + Math.sin(this.busyPulseTime * 9) * 0.15;
    } else {
      this.busyPulseTime = 0;
      gunSprite.opacity = 1;
    }
  }
  handleShooting(gunSprite, availability) {
    if (availability !== "ready") return;
    if (this.fireCooldown > 0) return;
    const mouse = this.runtime.mouse;
    if (!mouse || !mouse.isMouseButtonDown(0)) return;
    if (this.ammo <= 0) {
      this.startReload();
      return;
    }
    this.fire(gunSprite);
  }
  fire(gunSprite) {
    const stats = Config.Weapons[this.currentWeapon];
    const effectiveFireRate = Math.max(
      0.5,
      stats.fireRate * this.fireRateMultiplier + this.fireRateBonus
    );
    this.fireCooldown = 1 / effectiveFireRate;
    this.ammo = Math.max(0, this.ammo - 1);
    const spawnX = gunSprite.getImagePointX(1);
    const spawnY = gunSprite.getImagePointY(1);
    const baseAngle = gunSprite.angle;
    const spreadRad = stats.spreadDeg * Math.PI / 180;
    for (let i = 0; i < stats.pellets; i++) {
      const randomOffset = (Math.random() - 0.5) * 2 * spreadRad;
      const angle = baseAngle + randomOffset;
      const bulletInst = this.runtime.objects.Bullet.createInstance(
        Config.Layers.Main,
        spawnX,
        spawnY
      );
      bulletInst.angle = angle;
      const bulletData = {
        instance: bulletInst,
        vx: Math.cos(angle) * stats.bulletSpeed,
        vy: Math.sin(angle) * stats.bulletSpeed,
        damage: stats.damage * this.damageMultiplier,
        knockback: stats.knockback * this.knockbackMultiplier,
        angle,
        lifetime: stats.bulletLifetime,
        destroyed: false
      };
      bulletInst.addEventListener("destroy", () => {
        bulletData.destroyed = true;
      });
      this.bullets.push(bulletData);
    }
    const isShotgun = this.currentWeapon === "Shotgun";
    this.recoilOffset = isShotgun ? 8 : 5;
    this.crosshairScale = isShotgun ? 1.45 : 1.25;
    this.playerSystem.applyRecoil(baseAngle, isShotgun ? 95 : 35);
    this.spawnMuzzleFlash(spawnX, spawnY, baseAngle);
    this.spawnShell(gunSprite.x, gunSprite.y, baseAngle);
    this.playerSystem.shakeCamera(
      Config.CameraShake.Shoot.magnitude,
      Config.CameraShake.Shoot.duration
    );
    if (this.ammo <= 0) {
      this.startReload();
    }
  }
  // --- Вспышка выстрела ---
  // --- Вспышка выстрела ---
  spawnMuzzleFlash(x, y, angle) {
    this.clearMuzzleFlash();
    const cls = this.getObjectClass("MuzzleFlash");
    if (!cls || typeof cls.createInstance !== "function") return;
    const inst = cls.createInstance(Config.Layers.Main, x, y);
    const isShotgun = this.currentWeapon === "Shotgun";
    const scale = (isShotgun ? 1.25 : 0.9) + Math.random() * 0.25;
    inst.blendMode = "additive";
    this.muzzleFlashBaseW = inst.width * scale;
    this.muzzleFlashBaseH = inst.height * scale * (Math.random() > 0.5 ? 1 : -1);
    inst.width = this.muzzleFlashBaseW * 0.7;
    inst.height = this.muzzleFlashBaseH * 0.7;
    inst.angle = angle + (Math.random() - 0.5) * 0.22;
    inst.opacity = 0.95;
    inst.colorRgb = [1, 0.96, 0.75];
    this.muzzleFlashInst = inst;
    this.muzzleFlashDuration = isShotgun ? 0.08 : 0.06;
    this.muzzleFlashTimer = this.muzzleFlashDuration;
  }
  updateMuzzleFlash(gunSprite, dt) {
    if (!this.muzzleFlashInst) return;
    this.muzzleFlashTimer -= dt;
    if (this.muzzleFlashTimer <= 0) {
      this.clearMuzzleFlash();
      return;
    }
    const t = 1 - this.muzzleFlashTimer / this.muzzleFlashDuration;
    const scaleFactor = t < 0.25 ? lerp(0.7, 1.15, t / 0.25) : lerp(1.15, 0.35, (t - 0.25) / 0.75);
    this.muzzleFlashInst.width = this.muzzleFlashBaseW * scaleFactor;
    this.muzzleFlashInst.height = this.muzzleFlashBaseH * scaleFactor;
    this.muzzleFlashInst.opacity = (1 - t) * (1 - t) * 0.95;
    this.muzzleFlashInst.colorRgb = [1, lerp(0.96, 0.45, t), lerp(0.75, 0.1, t)];
    if (gunSprite) {
      this.muzzleFlashInst.x = gunSprite.getImagePointX(1);
      this.muzzleFlashInst.y = gunSprite.getImagePointY(1);
      this.muzzleFlashInst.angle = gunSprite.angle;
    }
  }
  // --- Вылетающие гильзы ---
  clearMuzzleFlash() {
    if (this.muzzleFlashInst) {
      try {
        this.muzzleFlashInst.destroy();
      } catch {
      }
      this.muzzleFlashInst = null;
    }
    this.muzzleFlashTimer = 0;
  }
  // --- Вылетающие гильзы ---
  spawnShell(x, y, gunAngle) {
    const cls = this.getObjectClass("ShellCasing");
    if (!cls || typeof cls.createInstance !== "function") return;
    const side = Math.random() > 0.5 ? 1 : -1;
    const ejectAngle = gunAngle + side * (Math.PI * 0.5 + (Math.random() - 0.35) * 0.9);
    const speed = 55 + Math.random() * 95;
    const life = 0.75 + Math.random() * 0.6;
    const inst = cls.createInstance(
      Config.Layers.Main,
      x + (Math.random() - 0.5) * 6,
      y + (Math.random() - 0.5) * 6
    );
    inst.angle = Math.random() * Math.PI * 2;
    inst.opacity = 0.9;
    inst.zElevation = -0.5;
    this.shells.push({
      instance: inst,
      vx: Math.cos(ejectAngle) * speed,
      vy: Math.sin(ejectAngle) * speed,
      rotSpeed: side * (6 + Math.random() * 14),
      life,
      maxLife: life
    });
  }
  updateShells(dt) {
    const drag = Math.exp(-5.5 * dt);
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const s = this.shells[i];
      s.life -= dt;
      if (s.life <= 0) {
        try {
          s.instance.destroy();
        } catch {
        }
        this.shells.splice(i, 1);
        continue;
      }
      s.vx *= drag;
      s.vy *= drag;
      s.rotSpeed *= drag;
      s.instance.x += s.vx * dt;
      s.instance.y += s.vy * dt;
      s.instance.angle += s.rotSpeed * dt;
      const fadeStart = 0.35;
      s.instance.opacity = s.life < fadeStart ? s.life / fadeStart * 0.9 : 0.9;
    }
  }
  clearShells() {
    for (const s of this.shells) {
      try {
        s.instance.destroy();
      } catch {
      }
    }
    this.shells = [];
  }
  // --- Динамический прицел ---
  updateCrosshair(availability, dt) {
    const crosshair = this.getFirstObject("Crosshair");
    const shouldShowCustom = Boolean(crosshair) && availability !== "hidden";
    this.setSystemCursorVisible(!shouldShowCustom);
    if (!crosshair) return;
    if (!shouldShowCustom) {
      crosshair.isVisible = false;
      return;
    }
    crosshair.isVisible = true;
    const mouse = this.runtime.mouse;
    if (mouse) {
      const layerName = crosshair.layer.name;
      crosshair.x = mouse.getMouseX(layerName);
      crosshair.y = mouse.getMouseY(layerName);
    }
    const safeDt = dt > 0 ? dt : 0.016;
    this.crosshairScale = lerp(this.crosshairScale, 1, 1 - Math.exp(-16 * safeDt));
    if (this.crosshairBaseWidth > 0 && this.crosshairBaseHeight > 0) {
      crosshair.width = this.crosshairBaseWidth * this.crosshairScale;
      crosshair.height = this.crosshairBaseHeight * this.crosshairScale;
    }
    crosshair.opacity = availability === "busy" ? 0.35 : 0.95;
  }
  setSystemCursorVisible(visible) {
    const wantCustom = !visible;
    if (this.isCustomCursorActive === wantCustom) return;
    this.isCustomCursorActive = wantCustom;
    const mouse = this.runtime.mouse;
    mouse?.setCursorStyle?.(visible ? "default" : "none");
  }
  // --- Пули ---
  updateBullets(dt) {
    if (this.bullets.length === 0) return;
    const bulletObstacles = getObstaclesByTag(this.runtime, Config.CollisionTags.Bullet);
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      if (b.destroyed) {
        this.bullets.splice(i, 1);
        continue;
      }
      b.lifetime -= dt;
      if (b.lifetime <= 0) {
        this.destroyBulletAt(i);
        continue;
      }
      b.instance.x += b.vx * dt;
      b.instance.y += b.vy * dt;
      if (this.isHittingObstacle(b.instance, bulletObstacles)) {
        this.destroyBulletAt(i);
        continue;
      }
      let hitZombie = false;
      for (const zombieHitbox of this.zombieSystem.getHitboxes()) {
        if (b.instance.testOverlap(zombieHitbox)) {
          this.zombieSystem.damageZombie(zombieHitbox, b.damage, b.knockback, b.angle);
          this.destroyBulletAt(i);
          hitZombie = true;
          break;
        }
      }
      if (hitZombie) continue;
    }
  }
  isHittingObstacle(bullet, obstacles) {
    for (const obs of obstacles) {
      if (bullet.testOverlap(obs)) {
        return true;
      }
    }
    return false;
  }
  destroyBulletAt(index) {
    const [b] = this.bullets.splice(index, 1);
    if (b && !b.destroyed) {
      b.destroyed = true;
      b.instance.destroy();
    }
  }
  clearAllBullets() {
    const list = this.bullets;
    this.bullets = [];
    for (const b of list) {
      if (!b.destroyed) {
        b.destroyed = true;
        b.instance.destroy();
      }
    }
  }
  getObjectClass(name) {
    const map = this.runtime.objects;
    const cls = map[name];
    return cls && typeof cls === "object" ? cls : null;
  }
  getFirstObject(name) {
    const cls = this.getObjectClass(name);
    if (!cls || typeof cls.getFirstInstance !== "function") return null;
    return cls.getFirstInstance();
  }
}
export {
  WeaponSystem
};
