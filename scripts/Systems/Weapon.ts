import { Config } from "../Core/Config.ts";
import { GameState } from "../Core/GameState.ts";
import { getObstaclesByTag } from "../Core/Collision.ts";
import { PlayerSystem } from "./Player.ts";
import { ZombieSystem } from "./Zombies.ts";

export type WeaponId = keyof typeof Config.Weapons;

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

	private currentWeapon: WeaponId = "Pistol";
	private fireCooldown: number = 0;
	private fireRateBonus: number = 0;

	private bullets: ActiveBullet[] = [];

	constructor(
		runtime: IRuntime,
		gameState: GameState,
		playerSystem: PlayerSystem,
		zombieSystem: ZombieSystem
	) {
		this.runtime = runtime;
		this.gameState = gameState;
		this.playerSystem = playerSystem;
		this.zombieSystem = zombieSystem;
	}

	/** Сброс оружия и очистка всех пуль при старте забега (INIT) */
	public reset(): void {
		this.currentWeapon = "Pistol";
		this.fireCooldown = 0;
		this.fireRateBonus = 0;
		this.clearAllBullets();
	}

	/** Смена оружия */
	public setWeapon(weaponId: WeaponId): void {
		this.currentWeapon = weaponId;
		this.fireCooldown = 0;
	}

	/** Увеличение скорострельности (для DraftCards.ts) */
	public addFireRate(bonus: number): void {
		this.fireRateBonus += bonus;
	}

	public update(dt: number): void {
		if (this.fireCooldown > 0) {
			this.fireCooldown = Math.max(0, this.fireCooldown - dt);
		}

		const playerSprite = this.runtime.objects.PlayerSprite.getFirstInstance();
		const gunSprite = this.runtime.objects.Pistol.getFirstInstance();

		if (playerSprite && gunSprite) {
			this.updateGunVisual(playerSprite, gunSprite);
			this.handleShooting(gunSprite);
		}

		this.updateBullets(dt);
	}

	/** Привязка спрайта оружия к ImagePoint(1) игрока */
	private updateGunVisual(playerSprite: ISpriteInstance, gunSprite: ISpriteInstance): void {
		gunSprite.x = playerSprite.getImagePointX(1);
		gunSprite.y = playerSprite.getImagePointY(1);
		gunSprite.angle = playerSprite.angle;
	}

	/** Проверка ЛКМ и выстрел */
	private handleShooting(gunSprite: ISpriteInstance): void {
		if (!this.gameState.is("WAVE_COMBAT", "WAVE_PREP")) return;
		if (this.fireCooldown > 0) return;

		const mouse = this.runtime.mouse;
		if (!mouse || !mouse.isMouseButtonDown(0)) return;

		this.fire(gunSprite);
	}

	/** Спавн пуль с учётом разброса, количества дробин и тряски камеры */
	private fire(gunSprite: ISpriteInstance): void {
		const stats = Config.Weapons[this.currentWeapon];
		const effectiveFireRate = Math.max(0.5, stats.fireRate + this.fireRateBonus);
		this.fireCooldown = 1 / effectiveFireRate;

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
				damage: stats.damage,
				knockback: stats.knockback,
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
	}

	/** Движение пуль, столкновение со стенами и попадание по зомби */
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
				b.instance.destroy();
			}
		}
	}
}