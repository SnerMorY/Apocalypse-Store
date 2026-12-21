const Config = {
  // Стартовое состояние и скорость времени
  InitialState: "MENU",
  TimeScale: {
    Default: 1,
    Draft: 0.25,
    Paused: 0
    // Полная остановка мира (меню паузы)
  },
  // Лэйауты
  Layouts: {
    Menu: "Menu",
    Game: "Game"
  },
  // Слои
  Layers: {
    MenuMain: "MenuMain",
    Main: "Main",
    UiHud: "UI_Hud",
    UiDraft: "UI_Draft",
    UiPause: "UI_Pause",
    UiEnd: "UI_End"
  },
  // Теги и семейство препятствий
  ObstacleFamilyName: "Obstacle",
  CollisionTags: {
    Player: "PlayerObstacle",
    Zombie: "ZombieObstacle",
    Boss: "BossObstacle",
    Bullet: "BulletObstacle"
  },
  // Управление
  Controls: {
    Up: "KeyW",
    Down: "KeyS",
    Left: "KeyA",
    Right: "KeyD",
    Dash: "ShiftLeft",
    Repair: "KeyE",
    Reload: "KeyR"
  },
  // Игрок
  PlayerSpawn: { x: 916, y: 600 },
  PlayerSpeed: 350,
  PlayerMaxHP: 5,
  PlayerInvulnDuration: 0.8,
  // Динамика и мягкие коллизии игрока
  PlayerMotion: {
    AccelRate: 18,
    // Плавность разгона (больше = резче отклик)
    DecelRate: 14,
    // Плавность остановки / инерция
    RadiusFactor: 0.44,
    // Радиус коллизии относительно размера хитбокса
    SoftPenetrationLimit: 8,
    // До N px — мягкое выталкивание, глубже — резкое
    SoftPushStiffness: 16,
    // Скорость мягкого выталкивания
    CollisionIterations: 2
    // Проходов разрешения коллизий за кадр
  },
  // Пресеты тряски камеры (сила в px, длительность в сек)
  CameraShake: {
    Shoot: { magnitude: 4, duration: 0.08 },
    ZombieHit: { magnitude: 6, duration: 0.1 },
    PlayerHit: { magnitude: 14, duration: 0.25 }
  },
  // Рывок (Dash)
  Dash: {
    Speed: 950,
    Duration: 0.16,
    Cooldown: 1.2,
    Opacity: 0.45
  },
  // Камера
  Camera: {
    LookAheadFactor: 0.2,
    MaxOffset: 150,
    Smoothness: 6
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
    RepairDecayDuration: 2.2,
    // За сколько сек прогресс плавно остывает, если отпустить E
    RepairBarPaddingX: 3,
    // Внутренний отступ заполнителя от краёв подложки по X (px)
    RepairBarPaddingY: 2,
    // Внутренний отступ заполнителя от краёв подложки по Y (px)
    SkillMinProgress: 0.3,
    // Минимальный прогресс для рандомного скилл-чека (30%)
    SkillMaxProgress: 0.72,
    // Максимальный прогресс для рандомного скилл-чека (72%)
    SkillWindowDuration: 0.5,
    // Сколько секунд даётся на нажатие [SPACE]
    SkillBonusHpFactor: 0.25,
    // +25% доп. прочности к доске за идеальное попадание
    ComboSpeedSteps: [1, 1.35, 1.75],
    // Ускорение 1-й, 2-й и 3-й доски подряд
    ComboWindow: 3.5,
    // Сколько сек держится серия починки
    NailPushRadius: 95,
    // Радиус отброса зомби от окна при прибитии доски
    NailPushForce: 220,
    // Обычный отброс при прибитии
    SkillPushForce: 380,
    // Усиленный отброс при идеальном попадании [SPACE]
    ZombieHitCooldown: 0.5,
    ZombieHitDamage: 12.5,
    PlankMaxTiltDeg: 4,
    HitShakeDuration: 0.09,
    HitShakeMagnitude: 3,
    NailPopDuration: 0.14,
    NailPopScale: 1.32,
    BreakCameraShake: { magnitude: 3, duration: 0.08 }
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
      reloadTime: 1
    },
    Shotgun: {
      fireRate: 1.1,
      damage: 1,
      bulletSpeed: 1e3,
      bulletLifetime: 0.7,
      spreadDeg: 18,
      pellets: 5,
      knockback: 45,
      magSize: 4,
      reloadTime: 1.8
    }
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
    Debug: false
    // Включает логи Pathfinding в консоль (F12)
  },
  // Эффект крови при попадании в зомби (брызги + пятна на полу)
  Blood: {
    ObjectName: "BloodSplatter",
    // Фолбэк на ShellCasing, если спрайт ещё не создан
    ParticlesPerHit: 5,
    MaxParticles: 120,
    // Лимит пятен на полу, чтобы не проседал FPS
    MinSpeed: 90,
    MaxSpeed: 220,
    Drag: 5,
    // Быстрое торможение об пол (~0.2 с)
    StayMin: 5.5,
    // Сколько секунд пятно лежит на полу (мин)
    StayMax: 9,
    // Сколько секунд пятно лежит на полу (макс)
    FadeDuration: 1.5,
    // Плавное исчезновение в конце
    BaseSize: 7,
    SpreadRad: 2.8
    // Разброс конуса брызг по направлению выстрела
  },
  // Кастомный HP-бар над зомби
  ZombieHpBar: {
    BgObjectName: "ZombieHpBarBg",
    // Подложка (Origin: центр)
    FillObjectName: "ZombieHpBarFill",
    // Заполнитель (Origin: слева по центру)
    Width: 36,
    // Итоговая ширина подложки в игре (px)
    Height: 6,
    // Итоговая высота подложки в игре (px)
    BossWidth: 64,
    BossHeight: 9,
    InnerPaddingX: 2,
    // Отступ заполнителя от краёв подложки по X (px)
    InnerPaddingY: 1.5,
    // Отступ заполнителя от краёв подложки по Y (px)
    OffsetY: 12,
    // Отступ над спрайтом зомби
    ShowDuration: 2.5,
    // Сколько секунд бар виден после последнего попадания
    FadeDuration: 0.4,
    // Плавное исчезновение (сек)
    MaxOpacity: 0.85,
    // Полупрозрачность, чтобы не резал глаз
    TintFillByHp: true
    // false — если нарисовал свой цветной заполнитель
  },
  // Виды зомби (добавили spawnerName и босса)
  Zombies: {
    Walker: {
      objectName: "Zombie",
      spawnerName: "ZombieSpawner",
      hp: 3,
      speed: 130,
      damage: 1,
      targetType: "player"
    },
    Runner: {
      objectName: "Runner",
      // позже заменишь на спрайт бегуна
      spawnerName: "RunnerSpawner",
      hp: 2,
      speed: 210,
      damage: 1,
      targetType: "player"
    },
    Boss: {
      objectName: "Boss",
      // позже заменишь на спрайт босса
      spawnerName: "BossSpawner",
      hp: 25,
      speed: 95,
      damage: 2,
      targetType: "player"
    }
  },
  // Настройка волн и пауз
  PrepTime: 5,
  // Передышка между волнами (сек)
  // Драфт карточек
  Draft: {
    CardsCount: 3,
    // Сколько карточек предлагать на выбор
    SelectionTime: 10,
    // Секунд на выбор (в реальном времени)
    RarityWeights: {
      common: 60,
      rare: 25,
      epic: 12,
      legendary: 3
    },
    Rarities: {
      common: { label: "\u041E\u0431\u044B\u0447\u043D\u0430\u044F", colorRgb: [0.92, 0.92, 0.95] },
      rare: { label: "\u0420\u0435\u0434\u043A\u0430\u044F", colorRgb: [0.35, 0.65, 1] },
      epic: { label: "\u042D\u043F\u0438\u0447\u0435\u0441\u043A\u0430\u044F", colorRgb: [0.75, 0.4, 1] },
      legendary: { label: "\u041B\u0435\u0433\u0435\u043D\u0434\u0430\u0440\u043D\u0430\u044F", colorRgb: [1, 0.78, 0.2] }
    },
    Categories: {
      combat: { label: "\u0411\u043E\u0439" },
      defense: { label: "\u0417\u0430\u0449\u0438\u0442\u0430" },
      mobility: { label: "\u041F\u0435\u0440\u0435\u0434\u0432\u0438\u0436\u0435\u043D\u0438\u0435" },
      utility: { label: "\u041E\u0441\u043D\u0430\u0449\u0435\u043D\u0438\u0435" },
      special: { label: "\u041E\u0441\u043E\u0431\u043E\u0435" }
    }
  },
  Waves: [
    { spawnInterval: 1.4, enemies: { Walker: 2 } },
    { spawnInterval: 1.2, enemies: { Walker: 2, Runner: 1 } },
    { spawnInterval: 1, enemies: { Walker: 3, Runner: 2 } },
    { spawnInterval: 0.9, enemies: { Walker: 4, Runner: 2 } },
    { spawnInterval: 1.1, enemies: { Walker: 3, Runner: 2, Boss: 1 } }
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
      VICTORY: "paused"
    }
  }
};
export {
  Config
};
