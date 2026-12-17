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
