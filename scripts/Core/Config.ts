export const Config = {
	// Стартовое состояние и скорость времени
	InitialState: "MENU" as const,
	TimeScale: {
		Default: 1.0,
		Draft: 0.25,
		Paused: 0,
	},

	// Лэйауты
	Layouts: {
		Menu: "Menu",
		Game: "Game",
	},

	// Слои
	Layers: {
		MenuMain: "MenuMain",
		Main: "Main",
		UiHud: "UI_Hud",
		UiDraft: "UI_Draft",
		UiPause: "UI_Pause",
		UiEnd: "UI_End",
	},

	// Теги и семейство препятствий
	ObstacleFamilyName: "Obstacle",
	CollisionTags: {
		Player: "PlayerObstacle",
		Zombie: "ZombieObstacle",
		Boss: "BossObstacle",
		Bullet: "BulletObstacle",
	},

	// Управление
	Controls: {
		Up: "KeyW",
		Down: "KeyS",
		Left: "KeyA",
		Right: "KeyD",
		Dash: "ShiftLeft",
		Repair: "KeyE",
		Reload: "KeyR",
	},

	// Игрок
	PlayerSpawn: { x: 916, y: 600 },
	PlayerSpeed: 230,
	PlayerMaxHP: 5,
	PlayerInvulnDuration: 0.8,

	// Динамика и мягкие коллизии игрока
	PlayerMotion: {
		AccelRate: 18,            // Плавность разгона
		DecelRate: 14,            // Плавность остановки / инерция
		RadiusFactor: 0.44,       // Радиус коллизии относительно размера хитбокса
		SoftPenetrationLimit: 8,  // До N px — мягкое выталкивание, глубже — резкое
		SoftPushStiffness: 16,    // Скорость мягкого выталкивания
		CollisionIterations: 2,   // Проходов разрешения коллизий за кадр
	},

	// Пресеты тряски камеры (сила в px, длительность в сек)
	CameraShake: {
		Shoot: { magnitude: 4, duration: 0.08 },
		ZombieHit: { magnitude: 6, duration: 0.1 },
		PlayerHit: { magnitude: 14, duration: 0.25 },
	},

	// Рывок (Dash)
	Dash: {
		Speed: 950,
		Duration: 0.16,
		Cooldown: 1.2,
		Opacity: 0.45,
	},

	// Камера
	Camera: {
		LookAheadFactor: 0.2,
		MaxOffset: 150,
		Smoothness: 6,
	},

Barricades: {
		HitboxObjectName: "BarricadeHitbox",
		PlankObjectName: "BarricadePlank",
		RepairBarObjectName: "BarricadeRepairBar",
		RepairBgObjectName: "BarricadeRepairBg",
		SkillPromptObjectName: "BarricadeSkillPrompt",
		PromptObjectName: "BarricadePrompt",
		SplintersObjectName: "BarricadeSplinters",
		PlanksCount: 3,
		MaxHp: 210,
		RepairTimePerPlank: 1.8,
		RepairRadius: 65,
		RepairDecayDuration: 2.2, // За сколько сек прогресс плавно остывает, если отпустить E
		RepairBarPaddingX: 3,     // Внутренний отступ заполнителя от краёв подложки по X (px)
		RepairBarPaddingY: 2,     // Внутренний отступ заполнителя от краёв подложки по Y (px)
		SkillMinProgress: 0.3,    // Минимальный прогресс для рандомного скилл-чека (30%)
		SkillMaxProgress: 0.72,   // Максимальный прогресс для рандомного скилл-чека (72%)
		SkillWindowDuration: 0.5, // Сколько секунд даётся на нажатие [SPACE]
		SkillBonusHpFactor: 0.25, // +25% доп. прочности к доске за идеальное попадание
		ComboSpeedSteps: [1.0, 1.35, 1.75], // Ускорение 1-й, 2-й и 3-й доски подряд
		ComboWindow: 3.5,         // Сколько сек держится серия починки
		NailPushRadius: 95,       // Радиус отброса зомби от окна при прибитии доски
		NailPushForce: 220,       // Обычный отброс при прибитии
		SkillPushForce: 380,      // Усиленный отброс при идеальном попадании [SPACE]
		ZombieHitCooldown: 0.5,
		ZombieHitDamage: 12.5,
		PlankMaxTiltDeg: 4,
		HitShakeDuration: 0.09,
		HitShakeMagnitude: 3,
		NailPopDuration: 0.14,
		NailPopScale: 1.32,
		BreakCameraShake: { magnitude: 3, duration: 0.08 },
	},

	// Оружие
	Weapons: {
		Pistol: {
			fireRate: 3.5,
			damage: 1,
			bulletSpeed: 1200,
			bulletLifetime: 1.5,
			spreadDeg: 2,
			pellets: 1,
			knockback: 25,
			magSize: 12,
			reloadTime: 1.0,
		},
		Shotgun: {
			fireRate: 1.1,
			damage: 1,
			bulletSpeed: 1000,
			bulletLifetime: 0.7,
			spreadDeg: 18,
			pellets: 5,
			knockback: 45,
			magSize: 4,
			reloadTime: 1.8,
		},
	},

	ZombieMotion: {
		RepathInterval: 0.35,
		NodeReachRadius: 24,
		TurnRate: 5.5,
		WobbleStrength: 0.28,
		SpeedPulseStrength: 0.18,
		KnockbackDecay: 12,
		HitFlashDuration: 0.08,
		ContactPushback: 180,
		RadiusFactor: 0.44,
		SoftPenetrationLimit: 8,
		SoftPushStiffness: 14,
		CollisionIterations: 2,
		Debug: false,
	},

	Blood: {
		ObjectName: "BloodSplatter", // Фолбэк на ShellCasing, если спрайт ещё не создан
		ParticlesPerHit: 5,
		MaxParticles: 120,           // Лимит пятен на полу, чтобы не проседал FPS
		MinSpeed: 90,
		MaxSpeed: 220,
		Drag: 5,                    // Быстрое торможение об пол (~0.2 с)
		StayMin: 5.5,                // Сколько секунд пятно лежит на полу (мин)
		StayMax: 9.0,                // Сколько секунд пятно лежит на полу (макс)
		FadeDuration: 1.5,           // Плавное исчезновение в конце
		BaseSize: 7,
		SpreadRad: 2.8,              // Разброс конуса брызг по направлению выстрела
	},

	ZombieHpBar: {
		BgObjectName: "ZombieHpBarBg",     // Подложка (Origin: центр)
		FillObjectName: "ZombieHpBarFill", // Заполнитель (Origin: слева по центру)
		Width: 36,                         // Итоговая ширина подложки в игре (px)
		Height: 6,                         // Итоговая высота подложки в игре (px)
		BossWidth: 64,
		BossHeight: 9,
		InnerPaddingX: 2,                  // Отступ заполнителя от краёв подложки по X (px)
		InnerPaddingY: 1.5,                // Отступ заполнителя от краёв подложки по Y (px)
		OffsetY: 12,                       // Отступ над спрайтом зомби
		ShowDuration: 2.5,                 // Сколько секунд бар виден после последнего попадания
		FadeDuration: 0.4,                 // Плавное исчезновение (сек)
		MaxOpacity: 0.85,                  // Полупрозрачность, чтобы не резал глаз
		TintFillByHp: true,                // false — если нарисовал свой цветной заполнитель
	},

	Zombies: {
		Walker: {
			objectName: "Zombie",
			spawnerName: "ZombieSpawner",
			hp: 3,
			speed: 130,
			damage: 1,
			targetType: "player" as const,
		},
		Runner: {
			objectName: "Runner",
			spawnerName: "RunnerSpawner",
			hp: 2,
			speed: 210,
			damage: 1,
			targetType: "player" as const,
		},
		Boss: {
			objectName: "Boss",
			spawnerName: "BossSpawner",
			hp: 25,
			speed: 95,
			damage: 2,
			targetType: "player" as const,
		},
	},

	Boss: {
		ObjectName: "Boss",
		CleaverObjectName: "BossCleaver",
		SpawnerName: "BossSpawner",
		MaxHp: 100,
		Damage: 2,
		SpeedPhase1: 140,
		SpeedPhase2: 175,
		AttackTriggerRange: 55,
		AttackHitRadius: 65,
		AttackWindup: 0.45,
		AttackRecover: 0.35,
		ChargeWindup: 0.6,
		ChargeSpeed: 360,
		ChargeDistance: 240,
		ChargeCooldown: 6.0,
		StunDuration: 1.0,
		EndlessSpawnInterval: 3.5,
		MaxAliveZombiesWithBoss: 5,
		ThrowWindup: 0.35,
		ThrowSpeed: 540,
		ThrowDistance: 340,
		ThrowCooldown: 6.5,
		LeapWindup: 0.42,
		LeapDuration: 0.55,
		LeapRadius: 85,
		LeapCooldown: 7.5,
		Phase2CooldownMult: 0.6,
	},

	PrepTime: 5,
	
	Draft: {
		CardsCount: 3,
		SelectionTime: 10,
		RarityWeights: {
			common: 60,
			rare: 25,
			epic: 12,
			legendary: 3,
		},
		Rarities: {
			common: { label: "Обычная", colorRgb: [0.92, 0.92, 0.95] as [number, number, number] },
			rare: { label: "Редкая", colorRgb: [0.35, 0.65, 1.0] as [number, number, number] },
			epic: { label: "Эпическая", colorRgb: [0.75, 0.4, 1.0] as [number, number, number] },
			legendary: { label: "Легендарная", colorRgb: [1.0, 0.78, 0.2] as [number, number, number] },
		},
		Categories: {
			combat: { label: "Бой" },
			defense: { label: "Защита" },
			mobility: { label: "Передвижение" },
			utility: { label: "Оснащение" },
			special: { label: "Особое" },
		},
	},

	Waves: [
		{ spawnInterval: 3.5, enemies: { Walker: 8 } },
		{ spawnInterval: 3.0, enemies: { Walker: 9, Runner: 2 } },
		{ spawnInterval: 2.5, enemies: { Walker: 11, Runner: 3 } },
		{ spawnInterval: 2.2, enemies: { Walker: 13, Runner: 5 } },
		{ spawnInterval: 1.8, enemies: { Walker: 16, Runner: 6 } },
		{ spawnInterval: 1.7, enemies: { Walker: 18, Runner: 8 } },
		{ spawnInterval: 1.5, enemies: { Walker: 21, Runner: 9 } },
		{ spawnInterval: 1.5, enemies: { Walker: 23, Runner: 10 } },
		{ spawnInterval: 1.3, enemies: { Walker: 24, Runner: 12 } },
		{ spawnInterval: 4.0, enemies: { isBossWave: true, Walker: 11, Runner: 4 } },
	],

	RunTimer: {
		ModeByState: {
			MENU: "paused",
			INIT: "paused",
			WAVE_COMBAT: "scaled",
			WAVE_DRAFT: "paused",
			WAVE_PREP: "paused",
			PAUSED: "paused",
			GAME_OVER: "paused",
			VICTORY: "paused",
		},
	},


} as const;

export type GameConfig = typeof Config;