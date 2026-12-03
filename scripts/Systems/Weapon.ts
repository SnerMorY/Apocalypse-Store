import { Config } from "../Core/Config.ts";
import { GameState } from "../Core/GameState.ts";
import { getObstaclesByTag } from "../Core/Collision.ts";
import { PlayerSystem } from "./Player.ts";
import { ZombieSystem } from "./Zombies.ts";
import { BarricadesSystem } from "./Barricades.ts";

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

export class WeaponSystem {
	private runtime: IRuntime;
	private gameState: GameState;
	private playerSystem: PlayerSystem;
	private zombieSystem: ZombieSystem;
	private barricadesSystem: BarricadesSystem;

	private currentWeapon: WeaponId = "Pistol";
	private fireCooldown: number = 0;
	private fireRateBonus: number = 0;
	private fireRateMultiplier: number = 1;
	private damageMultiplier: number = 1;
	private knockbackMultiplier: number = 1;
	private busyPulseTime: number = 0;

	// Обойма и перезарядка
	private ammo: number = Config.Weapons.Pistol.magSize;
	private magSizeBonus: number = 0;      // плоский бонус (+N патронов)
	private magSizeMultiplier: number = 1; // процентный бонус (например, 1.5 = +50%)
	private reloadTimeMultiplier: number = 1;
	private reloadTimer: number = 0;
	private reloadDuration: number = 0;

	private bullets: ActiveBullet[] = [];
	private waitMouseRelease: boolean = false;

	constructor(
		runtime: IRuntime,
		gameState: GameState,
		playerSystem: PlayerSystem,
		zombieSystem: ZombieSystem,
		barricadesSystem: BarricadesSystem
	) {
		this.runtime = runtime;
		this.gameState = gameState;
		this.playerSystem = playerSystem;
		this.zombieSystem = zombieSystem;
		this.barricadesSystem = barricadesSystem;

		// Сбрасываем активную перезарядку при выходе из боя/передышки (например, на драфте)
		this.gameState.subscribe(({ previous, current }) => {
			if (current !== "WAVE_COMBAT" && current !== "WAVE_PREP") {
				this.cancelReload();
			}
			if (
				(current === "WAVE_COMBAT" || current === "WAVE_PREP") &&
				(previous === "PAUSED" || previous === "MENU" || previous === "INIT")
			) {
				this.waitMouseRelease = true;
			}
		});

		this.bindReloadInput();
	}

	/** Сброс оружия, обоймы и пуль при старте забега (INIT) */
	public reset(): void {
		this.currentWeapon = "Pistol";
		this.fireCooldown = 0;
		this.fireRateBonus = 0;
		this.fireRateMultiplier = 1;
		this.damageMultiplier = 1;
		this.knockbackMultiplier = 1;
		this.busyPulseTime = 0;

		this.magSizeBonus = 0;
		this.magSizeMultiplier = 1;
		this.reloadTimeMultiplier = 1;
		this.cancelReload();
		this.ammo = this.getMaxAmmo();

		this.clearAllBullets();
	}

	/** Смена оружия */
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

	/** Плоское расширение магазина (+N патронов) */
	public addMagSizeBonus(amount: number): void {
		this.magSizeBonus += amount;
		this.ammo = Math.min(this.getMaxAmmo(), this.ammo + amount);
	}

	/** Процентное расширение магазина (например, 0.5 = +50% к базе) */
	public addMagSizePercent(percent: number): void {
		const prevMax = this.getMaxAmmo();
		this.magSizeMultiplier = Math.max(0.2, this.magSizeMultiplier + percent);
		const diff = Math.max(0, this.getMaxAmmo() - prevMax);
		this.ammo = Math.min(this.getMaxAmmo(), this.ammo + diff);
	}

	/** Ускорение перезарядки (например, 0.25 сокращает время на 25% от базы) */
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
		if (this.gameState.is("PAUSED")) return;

		if (this.fireCooldown > 0) {
			this.fireCooldown = Math.max(0, this.fireCooldown - dt);
		}

		this.updateReload(dt);

		const playerSprite = this.runtime.objects.PlayerSprite.getFirstInstance();
		const gunSprite = this.runtime.objects.Pistol.getFirstInstance();

		if (playerSprite && gunSprite) {
			const availability = this.getAvailabilityState();
			this.updateGunVisual(playerSprite, gunSprite, availability, dt);
			this.handleShooting(gunSprite, availability);
		}

		this.updateBullets(dt);
	}

	private bindReloadInput(): void {
		this.runtime.addEventListener("keydown", (e) => {
			if (e.code !== Config.Controls.Reload) return;
			// Срабатывает только в бою/передышке, не мешает удержанию R на GAME_OVER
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
		if (this.gameState.is("PAUSED")) {
			return this.gameState.previous === "WAVE_COMBAT" || this.gameState.previous === "WAVE_PREP"
				? "busy"
				: "hidden";
		}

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
		gunSprite.x = playerSprite.getImagePointX(1);
		gunSprite.y = playerSprite.getImagePointY(1);
		gunSprite.angle = playerSprite.angle;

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
		if (!mouse || !mouse.isMouseButtonDown(0)) {
			this.waitMouseRelease = false;
			return;
		}

		if (this.waitMouseRelease) return;
		if (availability !== "ready") return;
		if (this.fireCooldown > 0) return;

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

		this.playerSystem.shakeCamera(
			Config.CameraShake.Shoot.magnitude,
			Config.CameraShake.Shoot.duration
		);

		// Автоперезарядка сразу после последнего патрона
		if (this.ammo <= 0) {
			this.startReload();
		}
	}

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
				try {
					b.instance.destroy();
				} catch {
					// Инстанс уже уничтожен движком при смене лэйаута
				}
			}
		}
	}
}