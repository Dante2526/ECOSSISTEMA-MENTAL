/**
 * Whisper Worker Singleton Manager
 * Unifica e compartilha uma única instância do Web Worker do Whisper (ONNX WASM)
 * entre o pré-carregamento offline e o hook de reconhecimento por voz em tempo real.
 * Evita duplicação de downloads de modelo e economiza centenas de MBs de memória RAM.
 */

import { decideWhisperModel, WhisperModelChoice } from './voiceLogic';

export type { WhisperModelChoice };

export interface WhisperWorkerMessage {
    type: 'STATUS' | 'PRELOAD_PROGRESS' | 'PRELOAD_DONE' | 'PRELOAD_ERROR' | 'RESULT' | 'ERROR';
    text?: string;
    error?: string;
    status?: string;
    progress?: number;
    file?: string;
    /** ID da requisição de transcrição — resposta velha é descartada por quem pediu. */
    requestId?: number;
    /** Motivo de RESULT vazio: 'no-speech' | 'not-understood'. */
    reason?: string;
    /** Modelo que de fato carregou/transcreveu (pode ser fallback do pedido). */
    model?: WhisperModelChoice;
    device?: 'webgpu' | 'wasm';
    /** Pedido era base e quem respondeu foi o tiny. */
    fellBackFrom?: WhisperModelChoice;
}

/** Retrato do aparelho/conexão pra decisão pura de modelo (voiceLogic). */
export function getVoiceDeviceSnapshot() {
    const nav = typeof navigator !== 'undefined' ? (navigator as any) : {};
    const connection = nav.connection || {};
    return {
        deviceMemory: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : undefined,
        hardwareConcurrency: typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : undefined,
        hasWebGPU: !!nav.gpu,
        saveData: !!connection.saveData,
        effectiveType: typeof connection.effectiveType === 'string' ? connection.effectiveType : undefined,
    };
}

/** Quais modelos já estão no Cache API (download feito, custo de rede 0). */
export async function cachedWhisperModels(): Promise<Record<WhisperModelChoice, boolean>> {
    const result: Record<WhisperModelChoice, boolean> = { tiny: false, base: false };
    try {
        if (typeof window === 'undefined' || !('caches' in window)) return result;
        for (const name of await caches.keys()) {
            const cache = await caches.open(name);
            for (const req of await cache.keys()) {
                if (/whisper-tiny/i.test(req.url)) result.tiny = true;
                if (/whisper-base/i.test(req.url)) result.base = true;
            }
        }
    } catch (_) {}
    return result;
}

type MessageListener = (data: WhisperWorkerMessage) => void;

class WhisperWorkerManager {
    private worker: Worker | null = null;
    private listeners = new Set<MessageListener>();
    private preloaded = false;
    private preloading = false;
    /** Modelo que o worker confirmou pronto / está carregando / foi escolhido. */
    private preloadedModel: WhisperModelChoice | null = null;
    private preloadingModel: WhisperModelChoice | null = null;
    private configuredModel: WhisperModelChoice | null = null;
    private modelResolution: Promise<WhisperModelChoice> | null = null;
    private processing = false;
    private nextRequestId = 1;
    private activeRequestId: number | null = null;

    private getWorker(): Worker | null {
        if (typeof window === 'undefined' || typeof Worker === 'undefined') {
            return null;
        }

        if (!this.worker) {
            try {
                this.worker = new Worker(new URL('../workers/whisper.worker.ts', import.meta.url), {
                    type: 'module'
                });
            } catch (err) {
                console.warn("⚠️ [WhisperManager] Não foi possível criar o Web Worker:", err);
                this.worker = null;
                return null;
            }

            this.worker.onmessage = (event: MessageEvent<WhisperWorkerMessage>) => {
                const data = event.data;
                if (!data) return;

                if (data.type === 'PRELOAD_DONE') {
                    this.preloaded = true;
                    this.preloading = false;
                    this.preloadedModel = data.model ?? this.preloadingModel ?? 'tiny';
                    this.preloadingModel = null;
                } else if (data.type === 'PRELOAD_ERROR') {
                    this.preloading = false;
                    this.preloadingModel = null;
                } else if (data.type === 'RESULT' || data.type === 'ERROR') {
                    // Só a resposta da requisição ativa encerra o processamento;
                    // resposta tardia de requisição velha não mexe no estado.
                    if (data.requestId === undefined || data.requestId === this.activeRequestId) {
                        this.processing = false;
                        this.activeRequestId = null;
                    }
                }

                // Notificar todos os ouvintes inscritos
                this.listeners.forEach(listener => {
                    try {
                        listener(data);
                    } catch (err) {
                        console.warn("⚠️ [WhisperManager] Erro no listener do worker:", err);
                    }
                });
            };

            this.worker.onerror = (event: ErrorEvent) => {
                event?.preventDefault?.();
                const wasProcessing = this.processing;
                const crashedRequestId = this.activeRequestId ?? undefined;
                this.preloading = false;
                this.preloadingModel = null;
                this.processing = false;
                this.activeRequestId = null;
                this.preloaded = false;
                this.preloadedModel = null;

                // Descarta a instância defeituosa/reclamada pelo SO para permitir recriação futura
                try {
                    this.worker?.terminate();
                } catch (_) {}
                this.worker = null;

                const reason = event?.message || 'worker-terminated';
                console.warn("⚠️ [WhisperManager] Worker encerrado ou indisponível:", reason);

                const responseData: WhisperWorkerMessage = wasProcessing
                    ? { type: 'ERROR', error: 'worker-crash', requestId: crashedRequestId }
                    : { type: 'PRELOAD_ERROR', error: 'model-load-failed' };

                this.listeners.forEach(listener => {
                    try {
                        listener(responseData);
                    } catch (_) {}
                });
            };

            this.worker.onmessageerror = (event) => {
                const wasProcessing = this.processing;
                const failedRequestId = this.activeRequestId ?? undefined;
                this.preloading = false;
                this.preloadingModel = null;
                this.processing = false;
                this.activeRequestId = null;
                console.warn("⚠️ [WhisperManager] Erro de serialização no worker:", event);

                if (wasProcessing) {
                    const errorData: WhisperWorkerMessage = {
                        type: 'ERROR',
                        error: 'worker-crash',
                        requestId: failedRequestId
                    };
                    this.listeners.forEach(listener => {
                        try {
                            listener(errorData);
                        } catch (_) {}
                    });
                }
            };
        }

        return this.worker;
    }

    /**
     * Inscreve um ouvinte para receber mensagens enviadas pelo worker.
     * Retorna a função de cancelamento de inscrição (unsubscribe).
     */
    public subscribe(listener: MessageListener): () => void {
        this.listeners.add(listener);

        // Se já estava pré-carregado no momento da inscrição, notifica o novo ouvinte
        if (this.preloaded) {
            try {
                listener({ type: 'PRELOAD_DONE', model: this.preloadedModel ?? undefined });
            } catch (_) {}
        }

        return () => {
            this.listeners.delete(listener);
        };
    }

    /**
     * Modelo escolhido pra este aparelho/conexão/cache. Quem já decidiu
     * (usePreloadProgress, dono do preload) fixa via preload(model); sem
     * isso, resolve aqui uma vez — transcrição direta também é adaptativa.
     */
    public resolveModel(): Promise<WhisperModelChoice> {
        if (this.configuredModel) return Promise.resolve(this.configuredModel);
        if (!this.modelResolution) {
            this.modelResolution = cachedWhisperModels()
                .then((cached) => decideWhisperModel({
                    ...getVoiceDeviceSnapshot(),
                    baseAlreadyCached: cached.base,
                }).model)
                .catch(() => 'tiny' as WhisperModelChoice);
        }
        return this.modelResolution;
    }

    /** Fixa a escolha sem baixar (download adiado por conexão lenta). */
    public configureModel(model: WhisperModelChoice): void {
        this.configuredModel = model;
    }

    /**
     * Dispara o pré-carregamento do modelo escolhido (ou resolve a escolha).
     * Modelo diferente do já pronto carrega também — worker guarda um por
     * modelo, sem duplicar download do mesmo.
     */
    public preload(model?: WhisperModelChoice): void {
        if (model) this.configuredModel = model;
        if (!model && !this.configuredModel) {
            void this.resolveModel().then((resolved) => this.preload(resolved));
            return;
        }
        const requested = model ?? this.configuredModel!;
        if (this.preloaded && this.preloadedModel === requested) {
            this.listeners.forEach(l => l({ type: 'PRELOAD_DONE', model: requested }));
            return;
        }
        if (this.preloading && this.preloadingModel === requested) return;

        const worker = this.getWorker();
        if (!worker) {
            this.listeners.forEach(l => l({ type: 'PRELOAD_ERROR', error: 'model-load-failed', model: requested }));
            return;
        }

        this.preloading = true;
        this.preloadingModel = requested;
        try {
            worker.postMessage({ type: 'PRELOAD', model: requested });
        } catch (err) {
            this.preloading = false;
            this.preloadingModel = null;
            console.warn("⚠️ [WhisperManager] Falha ao enviar PRELOAD ao worker:", err);
        }
    }

    /**
     * Envia buffer de áudio (16kHz) para o worker transcrever.
     * Utiliza Transferable Objects para zero-copy.
     * Retorna o ID da requisição. Quem pediu guarda o ID e ignora qualquer
     * RESULT/ERROR com ID diferente (resposta tardia pós-timeout, por exemplo).
     * A escolha do modelo é assíncrona (cache), mas o ID sai na hora e o
     * buffer fica guardado até postar — ordem e dono não mudam.
     */
    public processAudio(audio: Float32Array, language: string = 'portuguese', model?: WhisperModelChoice): number {
        const requestId = this.nextRequestId++;
        const worker = this.getWorker();
        if (!worker) {
            this.listeners.forEach(l => l({ type: 'ERROR', error: 'model-error', requestId }));
            return requestId;
        }

        this.processing = true;
        this.activeRequestId = requestId;
        const send = (chosen: WhisperModelChoice) => {
            if (this.worker !== worker) {
                // Worker morreu enquanto resolvia o modelo: erro honesto
                // em vez de postar no vazio e travar até o timeout do hook.
                this.processing = false;
                this.activeRequestId = null;
                this.listeners.forEach(l => l({ type: 'ERROR', error: 'worker-crash', requestId }));
                return;
            }
            try {
                worker.postMessage({
                    audio,
                    language,
                    requestId,
                    model: chosen,
                }, [audio.buffer]);
            } catch (err) {
                this.processing = false;
                this.activeRequestId = null;
                console.warn("⚠️ [WhisperManager] Falha ao enviar áudio para o worker:", err);
                this.listeners.forEach(l => l({ type: 'ERROR', error: 'model-error', requestId }));
            }
        };
        if (model || this.configuredModel) {
            send(model ?? this.configuredModel!);
        } else {
            void this.resolveModel().then(send, () => send('tiny'));
        }
        return requestId;
    }

    public isProcessing(): boolean {
        return this.processing;
    }

    public isPreloaded(): boolean {
        return this.preloaded;
    }

    public isPreloading(): boolean {
        return this.preloading;
    }

    /** Modelo confirmado pronto pelo worker (null = nenhum ainda). */
    public getPreloadedModel(): WhisperModelChoice | null {
        return this.preloadedModel;
    }
}

export const whisperWorkerManager = new WhisperWorkerManager();
