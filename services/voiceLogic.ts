/**
 * Lógica pura da voz (sem DOM/React) — testável em Node.
 * Decide modo online/offline, escolhe alternativa de transcrição,
 * avalia frescor de GPS e limiares de alerta de distância.
 */

export type VoiceMode = 'online' | 'offline';

/** Janela em que uma falha de rede recente manda direto pro offline. */
export const NETWORK_FAILURE_MEMORY_MS = 60_000;

export interface VoiceModeInput {
    isOnline: boolean;
    hasWebSpeechAPI: boolean;
    /** Timestamp da última falha 'network' do reconhecimento online (0 = nunca). */
    lastNetworkFailureAt: number;
    now: number;
}

/**
 * navigator.onLine sozinho mente (Wi-Fi sem internet, portal cativo).
 * Se o online falhou por rede há pouco, não queima outra tentativa:
 * vai direto pro Whisper até a memória expirar ou a rede "voltar"
 * (o hook zera lastNetworkFailureAt no evento 'online').
 */
export function decideVoiceMode({ isOnline, hasWebSpeechAPI, lastNetworkFailureAt, now }: VoiceModeInput): VoiceMode {
    if (!isOnline || !hasWebSpeechAPI) return 'offline';
    if (lastNetworkFailureAt > 0 && now - lastNetworkFailureAt < NETWORK_FAILURE_MEMORY_MS) {
        return 'offline';
    }
    return 'online';
}

export interface TranscriptAlternative {
    transcript: string;
    confidence: number;
}

/**
 * Escolhe a melhor alternativa do Web Speech: primeiro quem casa com algo
 * conhecido (score do parser: tour/busca/De-Para/localização), depois a
 * maior confiança. Sem score, vale a confiança — nunca só a primeira.
 */
export function pickBestAlternative(
    alternatives: TranscriptAlternative[],
    scoreTranscript?: (transcript: string) => number,
): TranscriptAlternative | null {
    const valid = alternatives.filter(a => a && typeof a.transcript === 'string' && a.transcript.trim().length > 0);
    if (valid.length === 0) return null;
    let best = valid[0];
    let bestScore = scoreTranscript ? scoreTranscript(best.transcript) : 0;
    for (let i = 1; i < valid.length; i++) {
        const candidate = valid[i];
        const score = scoreTranscript ? scoreTranscript(candidate.transcript) : 0;
        if (score > bestScore || (score === bestScore && (candidate.confidence || 0) > (best.confidence || 0))) {
            best = candidate;
            bestScore = score;
        }
    }
    return best;
}

/** Posição de GPS só vale se for fresca — responder onde a pessoa ESTAVA é bug. */
export const GPS_FRESH_MS = 15_000;

export function isFreshPosition(timestamp: number | undefined, now: number, maxAgeMs: number = GPS_FRESH_MS): boolean {
    if (!timestamp || !Number.isFinite(timestamp)) return false;
    const age = now - timestamp;
    return age >= -5_000 && age <= maxAgeMs;
}

export interface GpsSampleLike {
    accuracy?: number;
    timestamp: number;
}

/**
 * Entre amostras frescas, prefere a de melhor acurácia; amostra velha
 * nunca vence uma fresca, por precisa que tenha sido.
 */
export function pickBestPosition<T extends GpsSampleLike>(samples: T[], now: number): T | null {
    const fresh = samples.filter(s => isFreshPosition(s.timestamp, now));
    const pool = fresh.length > 0 ? fresh : [];
    if (pool.length === 0) return null;
    return pool.reduce((best, current) => {
        const bestAcc = best.accuracy ?? Number.POSITIVE_INFINITY;
        const currentAcc = current.accuracy ?? Number.POSITIVE_INFINITY;
        return currentAcc < bestAcc ? current : best;
    });
}

/** Limiares de alerta de distância do tour (metros), do maior pro menor. */
export const DISTANCE_THRESHOLDS = [100, 50, 20, 0] as const;

/**
 * Quais limiares foram CRUZADOS ao chegar em `distance`, dado o menor
 * limiar já anunciado (`announced`, null = nenhum). Pulo de GPS de 120m
 * pra 30m anuncia 50 (não fica mudo por ter pulado a faixa estreita).
 * Retorna só o limiar mais relevante (o menor cruzado) ou null.
 */
export function crossedDistanceThreshold(distance: number, announced: number | null): number | null {
    if (!Number.isFinite(distance)) return null;
    let result: number | null = null;
    for (const threshold of DISTANCE_THRESHOLDS) {
        const limit = threshold === 0 ? 10 : threshold;
        if (distance <= limit && (announced === null || threshold < announced)) {
            result = threshold;
        }
    }
    return result;
}

/**
 * Rearma os alertas quando a pessoa se afasta de verdade do alvo
 * (bem além do limiar anunciado), pra aproximar de novo anunciar outra vez.
 */
export function shouldRearmDistanceAlert(distance: number, announced: number | null): boolean {
    if (announced === null || !Number.isFinite(distance)) return false;
    const limit = announced === 0 ? 10 : announced;
    return distance > limit + 30;
}

// ---------------------------------------------------------------------------
// Modelo Whisper adaptativo (tiny vs base), VAD de pátio e sessão online.
// Tudo puro (sem DOM) pra ser testável em Node; quem lê navigator é o hook/
// manager e passa o retrato pra cá.
// ---------------------------------------------------------------------------

export type WhisperModelChoice = 'tiny' | 'base';

/**
 * IDs reais e tamanho de download em q8 (encoder_model_quantized +
 * decoder_model_merged_quantized + tokenizer.json), conferidos nos arquivos
 * dos repositórios onnx-community no Hugging Face:
 * - whisper-tiny: 10.124.990 + 30.719.241 + 2.480.466 ≈ 43,3 MB
 * - whisper-base: 23.201.314 + 53.693.315 + 2.480.466 ≈ 79,4 MB
 * (configs/preprocessor somam poucos KB.)
 */
export const WHISPER_MODELS: Record<WhisperModelChoice, { id: string; approxDownloadMB: number }> = {
    tiny: { id: 'onnx-community/whisper-tiny', approxDownloadMB: 43 },
    base: { id: 'onnx-community/whisper-base', approxDownloadMB: 79 },
};

export interface ConnectionSnapshot {
    saveData?: boolean;
    /** navigator.connection.effectiveType: 'slow-2g' | '2g' | '3g' | '4g'. */
    effectiveType?: string;
}

/** Conexão medida/lenta: não é hora de baixar modelo novo (ainda mais o base). */
export function isSlowConnection({ saveData, effectiveType }: ConnectionSnapshot): boolean {
    if (saveData) return true;
    return effectiveType === 'slow-2g' || effectiveType === '2g' || effectiveType === '3g';
}

export interface WhisperModelInput extends ConnectionSnapshot {
    /** navigator.deviceMemory (GB, teto 8; ausente em Safari/Firefox). */
    deviceMemory?: number;
    hardwareConcurrency?: number;
    hasWebGPU?: boolean;
    /** Base já baixado em cache: usar não custa rede, mesmo em conexão lenta. */
    baseAlreadyCached?: boolean;
}

export interface WhisperModelDecision {
    model: WhisperModelChoice;
    reason: 'capable' | 'capable-cached' | 'weak-device' | 'slow-connection';
}

/**
 * Base (≈79 MB, entende melhor no ruído) só em aparelho capaz E sem baixar
 * em conexão lenta/medida. Capaz = memória ≥4 GB OU WebGPU, com CPU
 * razoável (≥4 núcleos quando informado). Sem deviceMemory (Safari) e sem
 * WebGPU, não dá pra provar capacidade: tiny, que é o comportamento seguro.
 * Base já em cache pode ser usado mesmo em conexão lenta (custo de rede 0),
 * mas aparelho fraco continua no tiny (RAM/CPU, não rede, é o gargalo).
 */
export function decideWhisperModel(input: WhisperModelInput): WhisperModelDecision {
    const cpuOk = input.hardwareConcurrency === undefined || input.hardwareConcurrency >= 4;
    const capable = cpuOk && ((input.deviceMemory ?? 0) >= 4 || !!input.hasWebGPU);
    if (!capable) return { model: 'tiny', reason: 'weak-device' };
    if (isSlowConnection(input)) {
        return input.baseAlreadyCached
            ? { model: 'base', reason: 'capable-cached' }
            : { model: 'tiny', reason: 'slow-connection' };
    }
    return { model: 'base', reason: 'capable' };
}

export type PreloadPlan = 'download' | 'from-cache' | 'defer-slow-connection';

/**
 * Pré-carregamento não disputa rede: modelo já em cache carrega do disco;
 * download novo em saveData/2g/3g é adiado (não baixa nem o tiny sozinho —
 * quem força é o retry manual ou a conexão melhorar).
 */
export function planModelPreload(input: ConnectionSnapshot & { modelAlreadyCached?: boolean }): PreloadPlan {
    if (input.modelAlreadyCached) return 'from-cache';
    if (isSlowConnection(input)) return 'defer-slow-connection';
    return 'download';
}

// --- VAD com piso de ruído adaptativo (pátio barulhento) ---

/** Limiar absoluto mínimo de fala (RMS pós-ganho), como no pacote anterior. */
export const VAD_BASE_THRESHOLD = 0.028;
/** Teto do limiar: pátio muito barulhento não pode deixar o VAD surdo. */
export const VAD_MAX_THRESHOLD = 0.11;
export const NOISE_FLOOR_MIN = 0.004;
export const NOISE_FLOOR_MAX = 0.06;

/**
 * Estimativa contínua do ruído de fundo: desce rápido quando o ambiente
 * silencia, sobe devagar quando o ruído é constante — assim ruído contínuo
 * (motor, vento) vira piso e não dispara fala, mas um comando curto
 * (pico breve) não infla o piso a ponto de se auto-cortar.
 */
export function updateNoiseFloor(previous: number, rms: number): number {
    if (!Number.isFinite(rms) || rms < 0) return previous;
    const alpha = rms < previous ? 0.25 : 0.03;
    const next = previous + (rms - previous) * alpha;
    return Math.min(NOISE_FLOOR_MAX, Math.max(NOISE_FLOOR_MIN, next));
}

/** Limiar de fala relativo ao ruído medido, com piso e teto absolutos. */
export function speechThreshold(noiseFloor: number): number {
    return Math.min(VAD_MAX_THRESHOLD, Math.max(VAD_BASE_THRESHOLD, noiseFloor * 1.9));
}

/**
 * Frame é fala se está bem acima do ruído de fundo E variando (voz varia;
 * ruído constante tem RMS estável). Comando curto passa pelo pre-roll e
 * pelo desvio de "fala forte" da calibração, não por este teste sozinho.
 */
export function isSpeechFrame(smoothedRms: number, variance: number, noiseFloor: number): boolean {
    const threshold = speechThreshold(noiseFloor);
    return smoothedRms > threshold && variance > Math.max(0.006, threshold * 0.18);
}

/** Silêncio relativo ao piso: pausa em pátio barulhento ainda conta. */
export function isSilenceFrame(smoothedRms: number, variance: number, noiseFloor: number): boolean {
    const threshold = speechThreshold(noiseFloor);
    return smoothedRms < Math.max(noiseFloor * 1.35, threshold * 0.7)
        || (variance < threshold * 0.1 && smoothedRms < threshold);
}

// --- Sessão online: interim ao vivo + reinício em silêncio curto ---

/** Teto total da sessão online (com reinícios), não de cada tentativa. */
export const ONLINE_SESSION_MAX_MS = 15_000;
/** Teto de reinícios por silêncio — sem loop infinito. */
export const ONLINE_MAX_RESTARTS = 5;

export interface OnlineRestartInput {
    elapsedMs: number;
    restarts: number;
    gotResult: boolean;
    cancelled: boolean;
    fallbackStarted: boolean;
}

/** Silêncio curto não mata a sessão: reinicia até o teto total/comando. */
export function shouldRestartOnline({ elapsedMs, restarts, gotResult, cancelled, fallbackStarted }: OnlineRestartInput): boolean {
    return !gotResult && !cancelled && !fallbackStarted
        && elapsedMs < ONLINE_SESSION_MAX_MS
        && restarts < ONLINE_MAX_RESTARTS;
}

export interface SpeechResultLike {
    isFinal: boolean;
    transcript: string;
}

/** Separa o parcial (ao vivo) do final num evento do Web Speech. */
export function splitInterimFinal(results: SpeechResultLike[]): { interim: string; final: string } {
    let interim = '';
    let final = '';
    for (const result of results) {
        const text = (result.transcript ?? '').trim();
        if (!text) continue;
        if (result.isFinal) final = final ? `${final} ${text}` : text;
        else interim = interim ? `${interim} ${text}` : text;
    }
    return { interim, final };
}
