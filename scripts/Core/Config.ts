export const Config = {
	// Стартовое состояние и скорость времени
	InitialState: "MENU" as const,
	TimeScale: {
		Default: 1.0,
		Draft: 0.25,
		Paused: 0, // Полная остановка мира (меню паузы)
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
	PlayerSpeed: 350,
	PlayerMaxHP: 5,
	PlayerInvulnDuration: 0.8,

	// Динамика и мягкие коллизии игрока
	PlayerMotion: {
		AccelRate: 18,            // Плавность разгона (больше = резче отклик)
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
		PromptObjectName: "BarricadePrompt",
		SplintersObjectName: "BarricadeSplinters",
		PlanksCount: 3,
		MaxHp: 150,
		RepairTimePerPlank: 1.2,
		RepairRadius: 65,
		ZombieHitCooldown: 0.5,
		ZombieHitDamage: 12.5,
		PlankMaxTiltDeg: 4,     // Лёгкий случайный наклон досок (±4°)
		HitShakeDuration: 0.09, // Длительность тряски досок при ударе зомби
		HitShakeMagnitude: 3,   // Амплитуда тряски досок (px)
		NailPopDuration: 0.14,  // Длительность «прибивания» доски
		NailPopScale: 1.32,     // Начальное увеличение доски в момент прибивания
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
		Debug: false, // Включает логи Pathfinding в консоль (F12)
	},

	// Эффект крови при попадании в зомби
	Blood: {
		ParticlesPerHit: 7,
		MinSpeed: 60,
		MaxSpeed: 180,
		MinLife: 0.25,
		MaxLife: 0.5,
		Gravity: 400,
		Drag: 4.0,
		BaseSize: 5,
		SpreadRad: 2.8, // радианы (~160°) разброс вокруг угла попадания
	},

	// Виды зомби (добавили spawnerName и босса)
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
			objectName: "Runner", // позже заменишь на спрайт бегуна
			spawnerName: "RunnerSpawner",
			hp: 2,
			speed: 210,
			damage: 1,
			targetType: "player" as const,
		},
		Boss: {
			objectName: "Boss", // позже заменишь на спрайт босса
			spawnerName: "BossSpawner",
			hp: 25,
			speed: 95,
			damage: 2,
			targetType: "player" as const,
		},
	},

	// Настройка волн и пауз
	PrepTime: 5,           // Передышка между волнами (сек)
	
	// Драфт карточек
	Draft: {
		CardsCount: 3,         // Сколько карточек предлагать на выбор
		SelectionTime: 10,     // Секунд на выбор (в реальном времени)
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
		{ spawnInterval: 1.4, enemies: { Walker: 2 } },
		{ spawnInterval: 1.2, enemies: { Walker: 2, Runner: 1 } },
		{ spawnInterval: 1.0, enemies: { Walker: 3, Runner: 2 } },
		{ spawnInterval: 0.9, enemies: { Walker: 4, Runner: 2 } },
		{ spawnInterval: 1.1, enemies: { Walker: 3, Runner: 2, Boss: 1 } },
	],

	// Поведение таймера забега для каждого состояния игры:
	// "paused" — стоит на месте
	// "scaled" — идёт с учётом runtime.timeScale (замедляется в слоу-мо)
	// "real"   — идёт в реальном времени, игнорируя timeScale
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