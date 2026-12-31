import { Config } from "../Core/Config.ts";
import { GameState } from "../Core/GameState.ts";
import { getObstaclesByTag } from "../Core/Collision.ts";
import { PlayerSystem } from "./Player.ts";
import { ZombieSystem } from "./Zombies.ts";
import { BarricadesSystem } from "./Barricades.ts";
import { BossSystem } from "./Boss.ts"
import { AudioSystem } from "../Core/AudioSystem.ts";

export type WeaponId = keyof typeof Config.Weapons;
type WeaponAvailability = "ready" | "busy" | "hidden";

interface ActiveBullet {
	instance: IWorldInstance;
	vx: number;
	vy: number;
	damage: number;
	knockback: number;
	angle: number;
	lifetime: number;
	destroyed: boolean;
}

interface ShellParticle {
	instance: IWorldInstance;
	vx: number;
	vy: number;
	rotSpeed: number;
	life: number;
	maxLife: number;
}

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function lerp(start: number, end: number, t: number): number {
	return start + (end - start) * clamp(t, 0, 1);
}

export class WeaponSystem {
	private runtime: IRuntime;
	private gameState: GameState;
	private playerSystem: PlayerSystem;
	private zombieSystem: ZombieSystem;
	private barricadesSystem: BarricadesSystem;
	private bossSystem: BossSystem;
	private audio: AudioSystem;

	private currentWeapon: WeaponId = "Pistol";
	private fireCooldown: number = 0;
	private fireRateBonus: number = 0;
	private fireRateMultiplier: number = 1;
	private damageMultiplier: number = 1;
	private knockbackMultiplier: number = 1;
	private busyPulseTime: number = 0;

	// Обойма и перезарядка
	private ammo: number = Config.Weapons.Pistol.magSize;
	private magSizeBonus: number = 0;
	private magSizeMultiplier: number = 1;
	private reloadTimeMultiplier: number = 1;
	private reloadTimer: number = 0;
	private reloadDuration: number = 0;

	// Геймфил: отдача ствола, вспышка, гильзы, прицел
	private recoilOffset: number = 0;
	private muzzleFlashInst: IWorldInstance | null = null;
	private muzzleFlashTimer: number = 0;
	private muzzleFlashDuration: number = 0.065;
	private muzzleFlashBaseW: number = 0;
	private muzzleFlashBaseH: number = 0;
	private shells: ShellParticle[] = [];

	private crosshairBaseWidth: number = 0;
	private crosshairBaseHeight: number = 0;
	private crosshairScale: number = 1;
	private isCustomCursorActive: boolean = false;

	private requireMouseRelease: boolean = false;

	private bullets: ActiveBullet[] = [];

	constructor(
		runtime: IRuntime,
		gameState: GameState,
		playerSystem: PlayerSystem,
		zombieSystem: ZombieSystem,
		barricadesSystem: BarricadesSystem,
		bossSystem: BossSystem,
		audio: AudioSystem
	) {
		this.runtime = runtime;
		this.gameState = gameState;
		this.playerSystem = playerSystem;
		this.zombieSystem = zombieSystem;
		this.barricadesSystem = barricadesSystem;
		this.bossSystem = bossSystem;
		this.audio = audio;

		this.gameState.subscribe(({ current }) => {
			if (current !== "WAVE_COMBAT" && current !== "WAVE_PREP") {
				this.cancelReload();
				this.setSystemCursorVisible(true);
				this.requireMouseRelease = true;
			}
		});

		this.bindReloadInput();
	}

	/** Сброс оружия, обоймы, пуль и эффектов при старте забега (INIT) */
	public reset(): void {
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

		this.requireMouseRelease = true;
	}

	public setWeapon(weaponId: WeaponId): void {
		this.currentWeapon = weaponId;
		this.fireCooldown = 0;
		this.cancelReload();
		this.ammo = this.getMaxAmmo();
	}

	// --- Методы для карточек (DraftCards.ts) ---

	public addFireRate(bonus: number): void {
		this.fireRateBonus += bonus;
	}

	public addFireRatePercent(percent: number): void {
		this.fireRateMultiplier = Math.max(0.2, this.fireRateMultiplier + percent);
	}

	public addDamagePercent(percent: number): void {
		this.damageMultiplier = Math.max(0.2, this.damageMultiplier + percent);
	}

	public addKnockbackPercent(percent: number): void {
		this.knockbackMultiplier = Math.max(0.2, this.knockbackMultiplier + percent);
	}

	public addMagSizeBonus(amount: number): void {
		this.magSizeBonus += amount;
		this.ammo = Math.min(this.getMaxAmmo(), this.ammo + amount);
	}

	public addMagSizePercent(percent: number): void {
		const prevMax = this.getMaxAmmo();
		this.magSizeMultiplier = Math.max(0.2, this.magSizeMultiplier + percent);
		const diff = Math.max(0, this.getMaxAmmo() - prevMax);
		this.ammo = Math.min(this.getMaxAmmo(), this.ammo + diff);
	}

	public reduceReloadTimePercent(percent: number): void {
		this.reloadTimeMultiplier = Math.max(0.25, this.reloadTimeMultiplier - percent);
	}

	// --- Геттеры для HudUi.ts ---

	public getAmmo(): number {
		return this.ammo;
	}

	public getMaxAmmo(): number {
		const base = Config.Weapons[this.currentWeapon].magSize;
		return Math.max(1, Math.round(base * this.magSizeMultiplier) + this.magSizeBonus);
	}

	public isReloading(): boolean {
		return this.reloadTimer > 0;
	}

	public getReloadProgress(): number {
		if (this.reloadTimer <= 0 || this.reloadDuration <= 0) return 0;
		return Math.max(0, Math.min(1, 1 - this.reloadTimer / this.reloadDuration));
	}

	public update(dt: number): void {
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

	private bindReloadInput(): void {
		this.runtime.addEventListener("keydown", (e) => {
			if (e.code !== Config.Controls.Reload) return;
			if (!this.gameState.is("WAVE_COMBAT", "WAVE_PREP")) return;
			this.startReload();
		});
	}

	public startReload(): boolean {
		if (this.isReloading()) return false;
		if (this.ammo >= this.getMaxAmmo()) return false;
		if (this.barricadesSystem.isRepairing()) return false;

		const baseReload = Config.Weapons[this.currentWeapon].reloadTime;
		this.reloadDuration = Math.max(0.15, baseReload * this.reloadTimeMultiplier);
		this.reloadTimer = this.reloadDuration;
		this.audio.playReload();
		return true;
	}

	private cancelReload(): void {
		this.reloadTimer = 0;
		this.reloadDuration = 0;
	}

	private updateReload(dt: number): void {
		if (this.reloadTimer <= 0) return;

		this.reloadTimer = Math.max(0, this.reloadTimer - dt);
		if (this.reloadTimer <= 0) {
			this.ammo = this.getMaxAmmo();
			this.reloadDuration = 0;
		}
	}

	private getAvailabilityState(): WeaponAvailability {
		if (!this.gameState.is("WAVE_COMBAT", "WAVE_PREP")) {
			return "hidden";
		}

		if (this.barricadesSystem.isRepairing() || this.isReloading()) {
			return "busy";
		}

		return "ready";
	}

	private updateGunVisual(
		playerSprite: ISpriteInstance,
		gunSprite: ISpriteInstance,
		availability: WeaponAvailability,
		dt: number
	): void {
		// Плавный возврат ствола после отдачи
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

	private handleShooting(gunSprite: ISpriteInstance, availability: WeaponAvailability): void {
		const mouse = this.runtime.mouse;
		if (!mouse) return;

		const isMouseDown = mouse.isMouseButtonDown(0);
		if (this.requireMouseRelease) {
			if (!isMouseDown) {
				this.requireMouseRelease = false;
			}
			return;
		}

		if (availability !== "ready") return;
		if (this.fireCooldown > 0) return;
		if (!isMouseDown) return;

		if (this.ammo <= 0) {
			this.startReload();
			return;
		}

		this.fire(gunSprite);
	}

	private fire(gunSprite: ISpriteInstance): void {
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
		const spreadRad = (stats.spreadDeg * Math.PI) / 180;

		for (let i = 0; i < stats.pellets; i++) {
			const randomOffset = (Math.random() - 0.5) * 2 * spreadRad;
			const angle = baseAngle + randomOffset;

			const bulletInst = this.runtime.objects.Bullet.createInstance(
				Config.Layers.Main,
				spawnX,
				spawnY
			);
			bulletInst.angle = angle;

			const bulletData: ActiveBullet = {
				instance: bulletInst,
				vx: Math.cos(angle) * stats.bulletSpeed,
				vy: Math.sin(angle) * stats.bulletSpeed,
				damage: stats.damage * this.damageMultiplier,
				knockback: stats.knockback * this.knockbackMultiplier,
				angle,
				lifetime: stats.bulletLifetime,
				destroyed: false,
			};

			bulletInst.addEventListener("destroy", () => {
				bulletData.destroyed = true;
			});

			this.bullets.push(bulletData);
		}

		// Отдача оружия, микро-отдача игрока, вспышка, гильза, импульс прицела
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
		this.audio.playGunshot(isShotgun);

		if (this.ammo <= 0) {
			this.startReload();
		}
	}

	// --- Вспышка выстрела ---

	// --- Вспышка выстрела ---

	private spawnMuzzleFlash(x: number, y: number, angle: number): void {
		this.clearMuzzleFlash();
		const cls = this.getObjectClass("MuzzleFlash");
		if (!cls || typeof cls.createInstance !== "function") return;

		const inst = cls.createInstance(Config.Layers.Main, x, y);
		const isShotgun = this.currentWeapon === "Shotgun";
		const scale = (isShotgun ? 1.25 : 0.9) + Math.random() * 0.25;

		// Режим свечения поверх тёмной сцены
		(inst as unknown as { blendMode?: string }).blendMode = "additive";

		this.muzzleFlashBaseW = inst.width * scale;
		// Случайное отзеркаливание по вертикали, чтобы вспышки не были одинаковыми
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

	private updateMuzzleFlash(gunSprite: ISpriteInstance | null, dt: number): void {
		if (!this.muzzleFlashInst) return;

		this.muzzleFlashTimer -= dt;
		if (this.muzzleFlashTimer <= 0) {
			this.clearMuzzleFlash();
			return;
		}

		// t: 0 (момент выстрела) -> 1 (конец вспышки)
		const t = 1 - this.muzzleFlashTimer / this.muzzleFlashDuration;

		// Быстрый «выстрел» размера в первые 25%, затем плавное сжатие
		const scaleFactor = t < 0.25 ? lerp(0.7, 1.15, t / 0.25) : lerp(1.15, 0.35, (t - 0.25) / 0.75);
		this.muzzleFlashInst.width = this.muzzleFlashBaseW * scaleFactor;
		this.muzzleFlashInst.height = this.muzzleFlashBaseH * scaleFactor;

		// Плавное затухание и уход из бело-жёлтого в тёплый оранжевый
		this.muzzleFlashInst.opacity = (1 - t) * (1 - t) * 0.95;
		this.muzzleFlashInst.colorRgb = [1, lerp(0.96, 0.45, t), lerp(0.75, 0.1, t)];

		if (gunSprite) {
			this.muzzleFlashInst.x = gunSprite.getImagePointX(1);
			this.muzzleFlashInst.y = gunSprite.getImagePointY(1);
			this.muzzleFlashInst.angle = gunSprite.angle;
		}
	}

	// --- Вылетающие гильзы ---

	private clearMuzzleFlash(): void {
		if (this.muzzleFlashInst) {
			try { this.muzzleFlashInst.destroy(); } catch {}
			this.muzzleFlashInst = null;
		}
		this.muzzleFlashTimer = 0;
	}

	// --- Вылетающие гильзы ---

	private spawnShell(x: number, y: number, gunAngle: number): void {
		const cls = this.getObjectClass("ShellCasing");
		if (!cls || typeof cls.createInstance !== "function") return;

		// Случайная сторона вылета: влево (-1) или вправо (+1)
		const side = Math.random() > 0.5 ? 1 : -1;
		// Широкий разброс угла вылета (вбок и слегка назад/вперёд)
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
			maxLife: life,
		});
	}

	private updateShells(dt: number): void {
		const drag = Math.exp(-5.5 * dt);

		for (let i = this.shells.length - 1; i >= 0; i--) {
			const s = this.shells[i];
			s.life -= dt;

			if (s.life <= 0) {
				try { s.instance.destroy(); } catch {}
				this.shells.splice(i, 1);
				continue;
			}

			s.vx *= drag;
			s.vy *= drag;
			s.rotSpeed *= drag;

			s.instance.x += s.vx * dt;
			s.instance.y += s.vy * dt;
			s.instance.angle += s.rotSpeed * dt;

			// Плавно исчезает в последние 35% времени жизни
			const fadeStart = 0.35;
			s.instance.opacity = s.life < fadeStart ? (s.life / fadeStart) * 0.9 : 0.9;
		}
	}

	private clearShells(): void {
		for (const s of this.shells) {
			try { s.instance.destroy(); } catch {}
		}
		this.shells = [];
	}

	// --- Динамический прицел ---

	private updateCrosshair(availability: WeaponAvailability, dt: number): void {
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

	private setSystemCursorVisible(visible: boolean): void {
		const wantCustom = !visible;
		if (this.isCustomCursorActive === wantCustom) return;
		this.isCustomCursorActive = wantCustom;

		const mouse = this.runtime.mouse as unknown as {
			setCursorStyle?: (style: string) => void;
		} | undefined;
		mouse?.setCursorStyle?.(visible ? "default" : "none");
	}

	// --- Пули ---

	private updateBullets(dt: number): void {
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

			const bossHitbox = this.bossSystem.getHitbox();
			if (bossHitbox && b.instance.testOverlap(bossHitbox)) {
				this.bossSystem.takeDamage(b.damage, b.angle);
				this.destroyBulletAt(i);
				continue;
			}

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

	private isHittingObstacle(bullet: IWorldInstance, obstacles: IWorldInstance[]): boolean {
		for (const obs of obstacles) {
			if (bullet.testOverlap(obs)) {
				return true;
			}
		}
		return false;
	}

	private destroyBulletAt(index: number): void {
		const [b] = this.bullets.splice(index, 1);
		if (b && !b.destroyed) {
			b.destroyed = true;
			b.instance.destroy();
		}
	}

	private clearAllBullets(): void {
		const list = this.bullets;
		this.bullets = [];
		for (const b of list) {
			if (!b.destroyed) {
				b.destroyed = true;
				b.instance.destroy();
			}
		}
	}

	private getObjectClass(name: string): {
		createInstance?: (layer: string, x: number, y: number) => IWorldInstance;
		getFirstInstance?: () => IWorldInstance | null;
	} | null {
		const map = this.runtime.objects as unknown as Record<string, unknown>;
		const cls = map[name];
		return cls && typeof cls === "object"
			? (cls as {
					createInstance?: (layer: string, x: number, y: number) => IWorldInstance;
					getFirstInstance?: () => IWorldInstance | null;
			  })
			: null;
	}

	private getFirstObject(name: string): IWorldInstance | null {
		const cls = this.getObjectClass(name);
		if (!cls || typeof cls.getFirstInstance !== "function") return null;
		return cls.getFirstInstance();
	}
}