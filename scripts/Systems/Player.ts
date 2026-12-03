import { Config } from "../Core/Config.ts";
import { GameState } from "../Core/GameState.ts";
import { getObstaclesByTag, resolveSoftCollisions } from "../Core/Collision.ts";

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function lerp(start: number, end: number, t: number): number {
	return start + (end - start) * clamp(t, 0, 1);
}

export class PlayerSystem {
	private runtime: IRuntime;
	private gameState: GameState;

	// Статы
	private speed: number = Config.PlayerSpeed;
	private hp: number = Config.PlayerMaxHP;
	private maxHp: number = Config.PlayerMaxHP;

	// Текущая скорость по осям (для динамики, инерции и скольжения)
	private velX: number = 0;
	private velY: number = 0;

	// Состояние рывка (Dash)
	private dashUnlocked: boolean = false;
	private dashTimer: number = 0;
	private dashCooldownTimer: number = 0;
	private dashDirX: number = 0;
	private dashDirY: number = 0;

	// Свет вокруг игрока (AmbientLight)
	private lightBaseWidth: number = 0;
	private lightBaseHeight: number = 0;
	private lightScaleMultiplier: number = 1;

	// Неуязвимость после урона
	private invulnTimer: number = 0;

	// Тряска камеры
	private shakeTimer: number = 0;
	private shakeDuration: number = 0;
	private shakeMagnitude: number = 0;

	constructor(runtime: IRuntime, gameState: GameState) {
		this.runtime = runtime;
		this.gameState = gameState;
	}

	/** Сброс статов, скорости, тряски и позиции камеры при старте (INIT) */
	public reset(): void {
		this.speed = Config.PlayerSpeed;
		this.maxHp = Config.PlayerMaxHP;
		this.hp = this.maxHp;

		this.velX = 0;
		this.velY = 0;
		this.dashUnlocked = false;
		this.dashTimer = 0;
		this.dashCooldownTimer = 0;
		this.invulnTimer = 0;
		this.shakeTimer = 0;
		this.shakeDuration = 0;
		this.shakeMagnitude = 0;

		this.lightScaleMultiplier = 1;
		const light = this.runtime.objects.AmbientLight.getFirstInstance();
		if (light) {
			if (this.lightBaseWidth <= 0 || this.lightBaseHeight <= 0) {
				this.lightBaseWidth = light.width;
				this.lightBaseHeight = light.height;
			}
			light.width = this.lightBaseWidth;
			light.height = this.lightBaseHeight;
		}

		const hitbox = this.runtime.objects.PlayerHitbox.getFirstInstance();
		const camera = this.runtime.objects.Camera.getFirstInstance();

		if (hitbox) {
			hitbox.x = Config.PlayerSpawn.x;
			hitbox.y = Config.PlayerSpawn.y;
		}

		if (hitbox && camera) {
			camera.x = hitbox.x;
			camera.y = hitbox.y;
		}
	}

	/** Запуск тряски камеры (не перебивает сильную тряску более слабой) */
	public shakeCamera(magnitude: number, duration: number): void {
		if (this.shakeTimer > 0 && magnitude < this.shakeMagnitude) return;
		this.shakeMagnitude = magnitude;
		this.shakeDuration = duration;
		this.shakeTimer = duration;
	}

	/** Нанесение урона игроку */
	public takeDamage(amount: number): boolean {
		if (this.isInvulnerable() || this.gameState.is("MENU", "GAME_OVER", "VICTORY")) {
			return false;
		}

		this.hp = Math.max(0, this.hp - amount);
		this.invulnTimer = Config.PlayerInvulnDuration;

		this.shakeCamera(
			Config.CameraShake.PlayerHit.magnitude,
			Config.CameraShake.PlayerHit.duration
		);

		if (this.hp <= 0) {
			this.gameState.set("GAME_OVER");
		}

		return true;
	}

	/** Неуязвим ли игрок (во время рывка или после получения урона) */
	public isInvulnerable(): boolean {
		return this.dashTimer > 0 || this.invulnTimer > 0;
	}

	/** Методы для баффов из DraftCards.ts */
	public addSpeed(amount: number): void {
		this.speed += amount;
	}

	public heal(amount: number): void {
		this.hp = Math.min(this.maxHp, this.hp + amount);
	}

	public addMaxHp(amount: number, healAmount: number = amount): void {
		this.maxHp += amount;
		this.hp = Math.min(this.maxHp, this.hp + healAmount);
	}

	/** Лечит +healAmount; если HP уже полное — повышает максимум на +1 (до maxHpCap) */
	public applyMedkit(healAmount: number, maxHpCap: number = 7): void {
		if (this.hp >= this.maxHp) {
			if (this.maxHp < maxHpCap) {
				this.maxHp += 1;
				this.hp = this.maxHp;
			}
		} else {
			this.heal(healAmount);
		}
	}

	public unlockDash(): void {
		this.dashUnlocked = true;
	}

	public isDashUnlocked(): boolean {
		return this.dashUnlocked;
	}

	/** Увеличивает радиус AmbientLight на percent (например, 0.25 = +25% к базе) */
	public addLightScalePercent(percent: number): void {
		this.lightScaleMultiplier += percent;
		const light = this.runtime.objects.AmbientLight.getFirstInstance();
		if (light && this.lightBaseWidth > 0 && this.lightBaseHeight > 0) {
			light.width = this.lightBaseWidth * this.lightScaleMultiplier;
			light.height = this.lightBaseHeight * this.lightScaleMultiplier;
		}
	}

	public getHp(): number {
		return this.hp;
	}

	public getDashCooldownProgress(): number {
		if (this.dashCooldownTimer <= 0) return 1;
		return 1 - clamp(this.dashCooldownTimer / Config.Dash.Cooldown, 0, 1);
	}

	/** Главный цикл обновления игрока */
	public update(dt: number): void {
		if (this.gameState.is("PAUSED")) return;

		const hitbox = this.runtime.objects.PlayerHitbox.getFirstInstance();
		const sprite = this.runtime.objects.PlayerSprite.getFirstInstance();
		const camera = this.runtime.objects.Camera.getFirstInstance();
		const light = this.runtime.objects.AmbientLight.getFirstInstance();

		if (!hitbox) return;

		this.updateTimers(dt);

		if (!this.gameState.is("MENU", "GAME_OVER", "VICTORY")) {
			const input = this.readMoveInput();
			this.tryStartDash(hitbox, input.x, input.y);
			this.handleDynamicMovement(hitbox, input.x, input.y, dt);
		} else {
			this.velX = 0;
			this.velY = 0;
		}

		this.updateVisuals(hitbox, sprite);

		if (camera) {
			this.updateCamera(hitbox, camera, dt);
		}
		if (light) {
			light.x = hitbox.x;
			light.y = hitbox.y;
		}
	}

	private updateTimers(dt: number): void {
		if (this.dashTimer > 0) this.dashTimer = Math.max(0, this.dashTimer - dt);
		if (this.dashCooldownTimer > 0) this.dashCooldownTimer = Math.max(0, this.dashCooldownTimer - dt);
		if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);
	}

	/** Чтение и нормализация вектора WASD */
	private readMoveInput(): { x: number; y: number } {
		const kb = this.runtime.keyboard;
		if (!kb) return { x: 0, y: 0 };

		let x = 0;
		let y = 0;

		if (kb.isKeyDown(Config.Controls.Up)) y -= 1;
		if (kb.isKeyDown(Config.Controls.Down)) y += 1;
		if (kb.isKeyDown(Config.Controls.Left)) x -= 1;
		if (kb.isKeyDown(Config.Controls.Right)) x += 1;

		const len = Math.hypot(x, y);
		return len > 0 ? { x: x / len, y: y / len } : { x: 0, y: 0 };
	}

	/** Запуск рывка на LeftShift: по направлению движения или к курсору */
	private tryStartDash(hitbox: IWorldInstance, inputX: number, inputY: number): void {
		if (!this.dashUnlocked) return;

		const kb = this.runtime.keyboard;
		if (!kb || !kb.isKeyDown(Config.Controls.Dash)) return;
		if (this.dashTimer > 0 || this.dashCooldownTimer > 0) return;

		if (inputX !== 0 || inputY !== 0) {
			this.dashDirX = inputX;
			this.dashDirY = inputY;
		} else {
			const mouse = this.runtime.mouse;
			if (!mouse) return;
			const angle = Math.atan2(
				mouse.getMouseY(Config.Layers.Main) - hitbox.y,
				mouse.getMouseX(Config.Layers.Main) - hitbox.x
			);
			this.dashDirX = Math.cos(angle);
			this.dashDirY = Math.sin(angle);
		}

		this.dashTimer = Config.Dash.Duration;
		this.dashCooldownTimer = Config.Dash.Cooldown;
		this.velX = this.dashDirX * Config.Dash.Speed;
		this.velY = this.dashDirY * Config.Dash.Speed;
	}

	/** Динамичное движение с плавным разгоном/торможением и мягкими коллизиями по тегу */
	private handleDynamicMovement(
		hitbox: IWorldInstance,
		inputX: number,
		inputY: number,
		dt: number
	): void {
		const motionCfg = Config.PlayerMotion;

		if (this.dashTimer > 0) {
			this.velX = this.dashDirX * Config.Dash.Speed;
			this.velY = this.dashDirY * Config.Dash.Speed;
		} else {
			const targetVx = inputX * this.speed;
			const targetVy = inputY * this.speed;
			const hasInput = inputX !== 0 || inputY !== 0;
			const rate = hasInput ? motionCfg.AccelRate : motionCfg.DecelRate;
			const factor = 1 - Math.exp(-rate * dt);

			this.velX = lerp(this.velX, targetVx, factor);
			this.velY = lerp(this.velY, targetVy, factor);
		}

		hitbox.x += this.velX * dt;
		hitbox.y += this.velY * dt;

		const obstacles = getObstaclesByTag(this.runtime, Config.CollisionTags.Player);
		const vel = { x: this.velX, y: this.velY };

		resolveSoftCollisions(hitbox, obstacles, motionCfg, dt, vel);

		this.velX = vel.x;
		this.velY = vel.y;
	}

	/** Привязка спрайта, поворот к мыши и визуал рывка/неуязвимости */
	private updateVisuals(hitbox: IWorldInstance, sprite: ISpriteInstance | null): void {
		if (!sprite) return;

		sprite.x = hitbox.x;
		sprite.y = hitbox.y;

		const mouse = this.runtime.mouse;
		if (mouse) {
			const mouseX = mouse.getMouseX(Config.Layers.Main);
			const mouseY = mouse.getMouseY(Config.Layers.Main);
			sprite.angle = Math.atan2(mouseY - sprite.y, mouseX - sprite.x);
		}

		if (this.dashTimer > 0) {
			sprite.opacity = Config.Dash.Opacity;
		} else if (this.invulnTimer > 0) {
			sprite.opacity = Math.floor(this.invulnTimer * 20) % 2 === 0 ? 0.35 : 1;
		} else {
			sprite.opacity = 1;
		}
	}

	/** Плавная камера со смещением в сторону курсора и тряской */
	private updateCamera(hitbox: IWorldInstance, camera: IWorldInstance, dt: number): void {
		let targetX = hitbox.x;
		let targetY = hitbox.y;

		const mouse = this.runtime.mouse;
		if (mouse) {
			const mouseX = mouse.getMouseX(Config.Layers.Main);
			const mouseY = mouse.getMouseY(Config.Layers.Main);

			targetX += clamp(
				(mouseX - hitbox.x) * Config.Camera.LookAheadFactor,
				-Config.Camera.MaxOffset,
				Config.Camera.MaxOffset
			);
			targetY += clamp(
				(mouseY - hitbox.y) * Config.Camera.LookAheadFactor,
				-Config.Camera.MaxOffset,
				Config.Camera.MaxOffset
			);
		}

		const smoothFactor = 1 - Math.exp(-Config.Camera.Smoothness * dt);
		let nextX = lerp(camera.x, targetX, smoothFactor);
		let nextY = lerp(camera.y, targetY, smoothFactor);

		if (this.shakeTimer > 0) {
			this.shakeTimer = Math.max(0, this.shakeTimer - dt);
			const progress = this.shakeDuration > 0 ? this.shakeTimer / this.shakeDuration : 0;
			const currentMag = this.shakeMagnitude * progress;

			nextX += (Math.random() - 0.5) * 2 * currentMag;
			nextY += (Math.random() - 0.5) * 2 * currentMag;
		}

		camera.x = nextX;
		camera.y = nextY;
	}
}