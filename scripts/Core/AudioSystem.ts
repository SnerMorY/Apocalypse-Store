import { GameState, GameStateId } from "./GameState.ts";

export type SoundId =
	| "Dash"
	| "Gong"
	| "Gunshot"
	| "Lose"
	| "PlayerHit"
	| "PowerUp"
	| "Reload"
	| "UiClick"
	| "Victory"
	| "WoodBreak"
	| "ZombieGrowl"
	| "ZombieHit";

export interface PlayOptions {
	volume?: number;
	rate?: number;
	pitchVar?: number;
	cooldown?: number;
	/** Пропустить N секунд в начале аудиофайла (убирает задержку/тишину) */
	offset?: number;
	/** Координаты источника звука в мире (для заглушения за экраном) */
	sourceX?: number;
	sourceY?: number;
	/** Максимальная дистанция слышимости в px (дальше — не играет) */
	maxDist?: number;
}

const SOUND_FILES: Record<SoundId, string> = {
	Dash: "Dash.webm",
	Gong: "Gong.webm",
	Gunshot: "Gunshot.webm",
	Lose: "Lose.webm",
	PlayerHit: "PlayerHit.webm",
	PowerUp: "PowerUp.webm",
	Reload: "Reload.webm",
	UiClick: "UiClick.webm",
	Victory: "Victory.webm",
	WoodBreak: "WoodBreak.webm",
	ZombieGrowl: "ZombieGrowl.webm",
	ZombieHit: "ZombieHit.webm",
};

const MUSIC_FILE = "MainMusic.webm";

export class AudioSystem {
	private runtime: IRuntime;
	private gameState: GameState;

	private ctx: AudioContext | null = null;
	private masterGain: GainNode | null = null;
	private sfxGain: GainNode | null = null;
	private musicGain: GainNode | null = null;
	private musicFilter: BiquadFilterNode | null = null;

	private buffers: Map<string, AudioBuffer> = new Map();
	private musicSource: AudioBufferSourceNode | null = null;
	private isMusicPlaying: boolean = false;
	private isPreloaded: boolean = false;
	private isUnlocked: boolean = false;

	// Анти-спам по звукам (id -> timestamp последнего проигрывания в мс)
	private lastPlayedAt: Map<string, number> = new Map();

	// Текущие целевые параметры музыки
	private musicBaseVolume: number = 0.32;
	private sfxBaseVolume: number = 0.85;

	constructor(runtime: IRuntime, gameState: GameState) {
		this.runtime = runtime;
		this.gameState = gameState;

		this.initAudioGraph();
		this.bindAutoUnlock();
		this.preloadAll();

		// Автоматическая реакция музыки и эффектов на смену GameState
		this.gameState.subscribe(({ current }) => {
			this.onGameStateChanged(current);
		});
	}

	// --- Базовое управление ---

	/** Универсальный метод проигрывания любого SFX */
	public play(id: SoundId, options: PlayOptions = {}): void {
        if (!this.ctx || !this.sfxGain) return;
        if (this.ctx.state === "suspended") {
            this.ctx.resume().catch(() => {});
        }

        // Затухание по дистанции: если источник далеко / за экраном — не шумим
        let distMult = 1;
        if (options.sourceX !== undefined && options.sourceY !== undefined) {
            const listener =
                this.runtime.objects.PlayerHitbox?.getFirstInstance() ??
                this.runtime.objects.Camera?.getFirstInstance();
            if (listener) {
                const maxDist = options.maxDist ?? 500;
                const dist = Math.hypot(options.sourceX - listener.x, options.sourceY - listener.y);
                if (dist > maxDist) return; // Слишком далеко — звук вообще не проигрывается
                distMult = Math.max(0.15, 1 - dist / maxDist);
            }
        }

        const nowMs = performance.now();
        const cooldownMs = (options.cooldown ?? 0) * 1000;
        if (cooldownMs > 0) {
            const last = this.lastPlayedAt.get(id) ?? 0;
            if (nowMs - last < cooldownMs) return;
        }
        this.lastPlayedAt.set(id, nowMs);

        const buffer = this.buffers.get(SOUND_FILES[id]);
        if (!buffer) return;

        const source = this.ctx.createBufferSource();
        source.buffer = buffer;

        const baseRate = options.rate ?? 1;
        const pitchVar = options.pitchVar ?? 0;
        const randomOffset = pitchVar > 0 ? (Math.random() - 0.5) * 2 * pitchVar : 0;
        source.playbackRate.value = Math.max(0.25, baseRate + randomOffset);

        const gain = this.ctx.createGain();
        gain.gain.value = Math.max(0, Math.min(2, (options.volume ?? 1) * distMult));

        source.connect(gain);
        gain.connect(this.sfxGain);

        // Пропускаем пустое начало файла, если задан offset
        const safeOffset = Math.min(options.offset ?? 0, Math.max(0, buffer.duration - 0.05));
        source.start(0, safeOffset);
    }

	/** Запуск зацикленной главной темы */
	public startMusic(): void {
		if (!this.ctx || !this.musicFilter || this.isMusicPlaying) return;
		const buffer = this.buffers.get(MUSIC_FILE);
		if (!buffer) return;

		if (this.ctx.state === "suspended") {
			this.ctx.resume().catch(() => {});
		}

		const source = this.ctx.createBufferSource();
		source.buffer = buffer;
		source.loop = true;
		source.connect(this.musicFilter);
		source.start(0);

		this.musicSource = source;
		this.isMusicPlaying = true;
		this.applyMusicMood(this.gameState.current);
	}

	public stopMusic(): void {
		if (this.musicSource) {
			try {
				this.musicSource.stop();
				this.musicSource.disconnect();
			} catch {}
			this.musicSource = null;
		}
		this.isMusicPlaying = false;
	}

	/** Эффект «под водой» (Low-pass фильтр + громкость + скорость музыки) */
	public setMusicEffect(opts: {
		volumeMult?: number;
		lowpassHz?: number;
		playbackRate?: number;
		fadeTime?: number;
	}): void {
		if (!this.ctx || !this.musicGain || !this.musicFilter) return;

		const now = this.ctx.currentTime;
		const tau = Math.max(0.03, (opts.fadeTime ?? 0.25) / 3);

		if (opts.volumeMult !== undefined) {
			this.musicGain.gain.setTargetAtTime(
				this.musicBaseVolume * opts.volumeMult,
				now,
				tau
			);
		}
		if (opts.lowpassHz !== undefined) {
			this.musicFilter.frequency.setTargetAtTime(opts.lowpassHz, now, tau);
		}
		if (opts.playbackRate !== undefined && this.musicSource) {
			this.musicSource.playbackRate.setTargetAtTime(opts.playbackRate, now, tau);
		}
	}

	public setMasterVolume(vol: number): void {
		if (!this.ctx || !this.masterGain) return;
		this.masterGain.gain.setTargetAtTime(Math.max(0, Math.min(1, vol)), this.ctx.currentTime, 0.03);
	}

	// --- Удобные пресеты для вызова из других систем ---

	public playGunshot(isShotgun = false): void {
		this.play("Gunshot", {
			volume: isShotgun ? 0.95 : 0.72,
			rate: isShotgun ? 0.75 : 1.0,
			pitchVar: 0.08,
			cooldown: 0.04,
		});
	}

	public playReload(): void {
		this.play("Reload", { volume: 0.65, pitchVar: 0.04 });
	}

    public playDash(): void {
        this.play("Dash", {
            volume: 0.75,
            rate: 1.25,     // Чуть быстрее и резче
            // offset: 0.2,
            pitchVar: 0.06,
        });
    }

	public playPlayerHit(): void {
        this.play("PlayerHit", {
            volume: 0.9,
            rate: 1.1,
            // offset: 0.4, // Подкрути 0.08..0.25, если ещё чуть запаздывает
            pitchVar: 0.05,
            cooldown: 0.15,
        });
    }

	public playZombieHit(): void {
		this.play("ZombieHit", { volume: 0.55, pitchVar: 0.14, cooldown: 0.06 });
	}

	public playZombieGrowl(isBoss = false): void {
		this.play("ZombieGrowl", {
			volume: isBoss ? 0.9 : 0.4,
			rate: isBoss ? 0.65 : 1.0,
			pitchVar: 0.15,
			cooldown: isBoss ? 0.5 : 3.5,
		});
	}

    public playWoodBreak(isBoss = false, x?: number, y?: number): void {
        this.play("WoodBreak", {
            volume: isBoss ? 0.9 : 0.55,
            rate: isBoss ? 0.78 : 1.0,
            pitchVar: 0.08,
            cooldown: isBoss ? 0.15 : 0.35, // Чтобы несколько зомби не спамили треском
            // offset: 0.1,
            sourceX: x,
            sourceY: y,
            maxDist: isBoss ? 900 : 480,    // Обычные окна слышно только в пределах ~480 px
        });
    }

	/** Ремонт баррикады (использует WoodBreak с высоким питчем — звучит как удар молотка) */
	public playWoodRepair(isSkillCheck = false): void {
		this.play("WoodBreak", {
			volume: isSkillCheck ? 0.8 : 0.5,
			rate: isSkillCheck ? 1.55 : 1.35,
			pitchVar: 0.06,
		});
	}

	public playWaveStart(isBossWave = false): void {
		this.play("Gong", {
			volume: isBossWave ? 0.95 : 0.75,
			rate: isBossWave ? 0.75 : 1.0,
		});
	}

	public playUiHover(): void {
		this.play("UiClick", { volume: 0.25, rate: 1.25, cooldown: 0.05 });
	}

	public playUiClick(): void {
		this.play("UiClick", { volume: 0.55, rate: 1.0 });
	}

	public playTimerTick(): void {
		this.play("UiClick", { volume: 0.45, rate: 1.6, cooldown: 0.25 });
	}

    public playDraftOpen(): void {
        this.play("Dash", {
            volume: 2.5,
            rate: 1.35,
            // offset: 0.15,
        });
    }

	public playCardPick(): void {
		this.play("PowerUp", { volume: 0.8, pitchVar: 0.04 });
	}

	public playVictory(): void {
		this.play("Victory", { volume: 0.85 });
	}

	public playLose(): void {
		this.play("Lose", { volume: 0.85 });
	}

	// --- Внутренняя логика Web Audio и состояний ---

	private initAudioGraph(): void {
		const AudioCtx =
			window.AudioContext ||
			(window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
		if (!AudioCtx) return;

		this.ctx = new AudioCtx();

		this.masterGain = this.ctx.createGain();
		this.masterGain.gain.value = 1.0;
		this.masterGain.connect(this.ctx.destination);

		this.sfxGain = this.ctx.createGain();
		this.sfxGain.gain.value = this.sfxBaseVolume;
		this.sfxGain.connect(this.masterGain);

		this.musicFilter = this.ctx.createBiquadFilter();
		this.musicFilter.type = "lowpass";
		this.musicFilter.frequency.value = 20000;
		this.musicFilter.Q.value = 0.8;

		this.musicGain = this.ctx.createGain();
		this.musicGain.gain.value = this.musicBaseVolume;

		this.musicFilter.connect(this.musicGain);
		this.musicGain.connect(this.masterGain);
	}

	/** Браузер требует первого клика/клавиши для разблокировки звука */
	private bindAutoUnlock(): void {
        const unlock = () => {
            if (this.isUnlocked) return;
            this.isUnlocked = true;

            if (this.ctx && this.ctx.state === "suspended") {
                this.ctx.resume().catch(() => {});
            }
            if (this.isPreloaded && !this.isMusicPlaying) {
                this.startMusic();
            }
        };

        window.addEventListener("pointerdown", unlock, { once: true });
        window.addEventListener("keydown", unlock, { once: true });
    }

	private async preloadAll(): Promise<void> {
		if (!this.ctx) return;

		const allFiles = [...Object.values(SOUND_FILES), MUSIC_FILE];
		await Promise.all(allFiles.map((file) => this.loadFile(file)));
		this.isPreloaded = true;

		if (this.isUnlocked && !this.isMusicPlaying) {
			this.startMusic();
		}
	}

	private async loadFile(fileName: string): Promise<void> {
        if (!this.ctx) return;
        try {
            const assets = this.runtime.assets as unknown as {
                getMediaFileUrl?: (name: string) => Promise<string>;
                getProjectFileUrl: (name: string) => Promise<string>;
            };

            const url =
                typeof assets.getMediaFileUrl === "function"
                    ? await assets.getMediaFileUrl(fileName)
                    : await assets.getProjectFileUrl(fileName);

            const resp = await fetch(url);
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const arrayBuf = await resp.arrayBuffer();
            const decoded = await this.ctx.decodeAudioData(arrayBuf);
            const finalBuffer = fileName === MUSIC_FILE ? decoded : this.trimLeadingSilence(decoded);
            this.buffers.set(fileName, finalBuffer);
        } catch (err) {
            console.warn(`[AudioSystem] Не удалось загрузить "${fileName}":`, err);
        }
    }

    private trimLeadingSilence(buffer: AudioBuffer, threshold = 0.015): AudioBuffer {
        if (!this.ctx) return buffer;

        const channels = buffer.numberOfChannels;
        const length = buffer.length;
        let startSample = 0;

        // Ищем первый сэмпл, где звук реально начинается
        outer: for (let i = 0; i < length; i++) {
            for (let ch = 0; ch < channels; ch++) {
                if (Math.abs(buffer.getChannelData(ch)[i]) >= threshold) {
                    startSample = i;
                    break outer;
                }
            }
        }

        if (startSample <= 0 || startSample >= length - 100) return buffer;

        const newLength = length - startSample;
        const trimmed = this.ctx.createBuffer(channels, newLength, buffer.sampleRate);
        for (let ch = 0; ch < channels; ch++) {
            trimmed.copyToChannel(buffer.getChannelData(ch).subarray(startSample), ch);
        }
        return trimmed;
    }

	private onGameStateChanged(state: GameStateId): void {
		if (state === "INIT" && !this.isMusicPlaying) {
			this.startMusic();
		}
		this.applyMusicMood(state);

		if (state === "WAVE_DRAFT") {
			this.playDraftOpen();
		} else if (state === "VICTORY") {
			this.playVictory();
		} else if (state === "GAME_OVER") {
			this.playLose();
		}
	}

	private applyMusicMood(state: GameStateId): void {
		switch (state) {
			case "WAVE_COMBAT":
				// Чистый, драйвовый звук
				this.setMusicEffect({ volumeMult: 1.0, lowpassHz: 20000, playbackRate: 1.0, fadeTime: 0.3 });
				break;
			case "WAVE_DRAFT":
				// Эффект «под водой» + замедление вместе со слоу-мо
				this.setMusicEffect({ volumeMult: 0.55, lowpassHz: 650, playbackRate: 0.85, fadeTime: 0.25 });
				break;
			case "PAUSED":
				// Сильно приглушено, как за стеной
				this.setMusicEffect({ volumeMult: 0.3, lowpassHz: 420, playbackRate: 0.92, fadeTime: 0.2 });
				break;
			case "WAVE_PREP":
				// Лёгкая передышка
				this.setMusicEffect({ volumeMult: 0.7, lowpassHz: 1800, playbackRate: 1.0, fadeTime: 0.35 });
				break;
			case "MENU":
				this.setMusicEffect({ volumeMult: 0.65, lowpassHz: 2400, playbackRate: 1.0, fadeTime: 0.4 });
				break;
			case "GAME_OVER":
			case "VICTORY":
				// Почти в ноль, чтобы было слышно джингл победы/поражения
				this.setMusicEffect({ volumeMult: 0.08, lowpassHz: 450, playbackRate: 0.85, fadeTime: 0.4 });
				break;
		}
	}
}