import { useState, useCallback, useRef, useEffect } from 'react';
import { useOnlineStatus } from './useOnlineStatus';
import { useWhisperRecognition } from './useWhisperRecognition';
import {
    decideVoiceMode, pickBestAlternative, shouldRestartOnline, splitInterimFinal,
    ONLINE_SESSION_MAX_MS, VoiceMode,
} from '../services/voiceLogic';

// --- Interfaces de Tipagem (Web Speech API) ---
interface SpeechRecognitionAlternative {
    readonly transcript: string;
    readonly confidence: number;
}
interface SpeechRecognitionResult {
    readonly isFinal: boolean;
    readonly length: number;
    item(index: number): SpeechRecognitionAlternative;
    [index: number]: SpeechRecognitionAlternative;
}
interface SpeechRecognitionResultList {
    readonly length: number;
    item(index: number): SpeechRecognitionResult;
    [index: number]: SpeechRecognitionResult;
}
interface SpeechRecognitionEvent extends Event {
    readonly resultIndex: number;
    readonly results: SpeechRecognitionResultList;
}
interface SpeechRecognitionErrorEvent extends Event {
    readonly error: string;
}
interface SpeechRecognition extends EventTarget {
    continuous: boolean;
    interimResults: boolean;
    lang: string;
    maxAlternatives: number;
    onstart: () => void;
    onend: () => void;
    onerror: (event: SpeechRecognitionErrorEvent) => void;
    onresult: (event: SpeechRecognitionEvent) => void;
    start(): void;
    stop(): void;
    abort(): void;
}
declare global {
    interface Window {
        SpeechRecognition: { new(): SpeechRecognition; };
        webkitSpeechRecognition: { new(): SpeechRecognition; };
    }
}

// Silêncio curto reinicia a escuta (ver shouldRestartOnline); o teto é da
// sessão inteira (ONLINE_SESSION_MAX_MS), não de cada tentativa.
const RESTART_DELAY_MS = 250;
// No teto, stop() ainda pode entregar o final; se não entregar, aborta.
const DEADLINE_GRACE_MS = 900;

export type MicPermissionState = 'granted' | 'denied' | 'prompt' | 'unknown';

interface VoiceRecognitionOptions {
    onStart?: () => void;
    onEnd?: () => void;
    onError?: (error: string) => void;
    onResult?: (transcript: string) => void;
    /** Transcript parcial ao vivo (online); '' limpa ao encerrar/cancelar/fallback. */
    onInterim?: (text: string) => void;
    /** Pontua transcrição (casa com tour/busca/De-Para?) pra escolher alternativa. */
    scoreTranscript?: (transcript: string) => number;
}

type Phase = 'idle' | 'online' | 'fallback-pending' | 'offline';

/**
 * Dono único do estado de voz: uma escuta por vez, online OU offline.
 * Toda transição (fallback, queda de rede, cancelamento) passa por aqui,
 * com sessão numerada — evento de sessão velha não mexe na nova.
 */
export const useVoiceRecognition = ({ onStart, onEnd, onError, onResult, onInterim, scoreTranscript }: VoiceRecognitionOptions) => {
    const isOnline = useOnlineStatus();
    const [permissionState, setPermissionState] = useState<MicPermissionState>('unknown');
    const [isListeningOnline, setIsListeningOnline] = useState(false);
    const [isStarting, setIsStarting] = useState(false);
    const [activeMode, setActiveMode] = useState<VoiceMode | null>(null);

    const callbacksRef = useRef({ onStart, onEnd, onError, onResult, onInterim, scoreTranscript });
    useEffect(() => {
        callbacksRef.current = { onStart, onEnd, onError, onResult, onInterim, scoreTranscript };
    }, [onStart, onEnd, onError, onResult, onInterim, scoreTranscript]);

    const phaseRef = useRef<Phase>('idle');
    const sessionRef = useRef(0);
    const recognitionRef = useRef<SpeechRecognition | null>(null);
    const onlineTimeoutRef = useRef<number | null>(null);
    const restartTimerRef = useRef<number | null>(null);
    const graceTimerRef = useRef<number | null>(null);
    const fallbackTimerRef = useRef<number | null>(null);
    // Reconhecimento encerrando (abort/stop): start novo espera o onend,
    // senão o onend velho mataria a sessão nova. Teto de segurança incluso.
    const recognitionEndingRef = useRef(false);
    const endingTimerRef = useRef<number | null>(null);
    const lastNetworkFailureAtRef = useRef(0);
    // Flags da sessão online atual
    const onlineFlagsRef = useRef({
        gotResult: false, errorReported: false, cancelled: false, fallbackStarted: false,
        started: false, announcedStart: false, finished: false, restartPending: false,
        restarts: 0, startedAt: 0, lastInterim: '',
    });

    const setPhase = useCallback((phase: Phase) => {
        phaseRef.current = phase;
        setIsStarting(phase === 'fallback-pending');
        setActiveMode(phase === 'online' ? 'online' : phase === 'offline' || phase === 'fallback-pending' ? 'offline' : null);
    }, []);

    const clearOnlineTimeout = useCallback(() => {
        if (onlineTimeoutRef.current) {
            clearTimeout(onlineTimeoutRef.current);
            onlineTimeoutRef.current = null;
        }
        if (restartTimerRef.current) {
            clearTimeout(restartTimerRef.current);
            restartTimerRef.current = null;
        }
        if (graceTimerRef.current) {
            clearTimeout(graceTimerRef.current);
            graceTimerRef.current = null;
        }
    }, []);

    const clearInterim = useCallback(() => {
        if (onlineFlagsRef.current.lastInterim) {
            onlineFlagsRef.current.lastInterim = '';
            callbacksRef.current.onInterim?.('');
        }
    }, []);

    const markRecognitionEnding = useCallback(() => {
        recognitionEndingRef.current = true;
        if (endingTimerRef.current) clearTimeout(endingTimerRef.current);
        endingTimerRef.current = window.setTimeout(() => {
            recognitionEndingRef.current = false;
            endingTimerRef.current = null;
        }, 1500);
    }, []);

    const clearFallbackTimer = useCallback(() => {
        if (fallbackTimerRef.current) {
            clearTimeout(fallbackTimerRef.current);
            fallbackTimerRef.current = null;
        }
    }, []);

    // --- Permissão real (sem flag decorativo em localStorage) ---
    useEffect(() => {
        // Limpa a flag antiga que mentia estado de permissão.
        try { localStorage.removeItem('voicePermissionGranted'); } catch (_) {}
        let permissionStatus: PermissionStatus | null = null;
        const onChange = () => {
            if (permissionStatus) setPermissionState(permissionStatus.state as MicPermissionState);
        };
        if (navigator.permissions?.query) {
            navigator.permissions.query({ name: 'microphone' as PermissionName })
                .then((status) => {
                    permissionStatus = status;
                    setPermissionState(status.state as MicPermissionState);
                    status.addEventListener('change', onChange);
                })
                .catch(() => setPermissionState('unknown'));
        }
        return () => permissionStatus?.removeEventListener('change', onChange);
    }, []);

    // Rede "voltou": limpa a memória de falha pra tentar online de novo.
    useEffect(() => {
        if (isOnline) lastNetworkFailureAtRef.current = 0;
    }, [isOnline]);

    // --- Offline (Whisper) ---
    const whisper = useWhisperRecognition({
        onStart: () => {
            setPermissionState('granted');
            callbacksRef.current.onStart?.();
        },
        onEnd: () => {
            if (phaseRef.current === 'offline') setPhase('idle');
            callbacksRef.current.onEnd?.();
        },
        onError: (e) => {
            if (e === 'not-allowed') setPermissionState('denied');
            // 'busy' do whisper não vira erro pro usuário se a fase já é outra.
            callbacksRef.current.onError?.(e);
        },
        onResult: (t) => callbacksRef.current.onResult?.(t),
    });
    const whisperRef = useRef(whisper);
    whisperRef.current = whisper;

    const startWhisper = useCallback((session: number) => {
        if (sessionRef.current !== session) return;
        setPhase('offline');
        void whisperRef.current.start().then((started) => {
            if (!started && sessionRef.current === session && phaseRef.current === 'offline') {
                // Start recusado (mic/permissão): erro já reportado pelo whisper;
                // libera a fase se ele não estiver ocupado.
                if (!whisperRef.current.isBusy()) setPhase('idle');
            }
        });
    }, [setPhase]);

    /** Fallback online→offline uma única vez por sessão, com dono e timer cancelável. */
    const startFallback = useCallback((session: number, reason: 'network' | 'service') => {
        const flags = onlineFlagsRef.current;
        if (flags.fallbackStarted || flags.cancelled || flags.gotResult) return;
        flags.fallbackStarted = true;
        clearInterim();
        if (reason === 'network') lastNetworkFailureAtRef.current = Date.now();
        setIsListeningOnline(false);
        clearOnlineTimeout();
        setPhase('fallback-pending');
        callbacksRef.current.onError?.('network-fallback');
        clearFallbackTimer();
        fallbackTimerRef.current = window.setTimeout(() => {
            fallbackTimerRef.current = null;
            startWhisper(session);
        }, 200);
    }, [clearFallbackTimer, clearInterim, clearOnlineTimeout, setPhase, startWhisper]);

    // --- Online (Web Speech API) ---
    useEffect(() => {
        const SpeechRecognitionAPI = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SpeechRecognitionAPI) return;

        const recognition = new SpeechRecognitionAPI();
        recognitionRef.current = recognition;
        recognition.lang = 'pt-BR';
        recognition.continuous = false;
        // Parcial ao vivo pra UI mostrar o que está ouvindo (onInterim).
        recognition.interimResults = true;
        recognition.maxAlternatives = 5;

        /** Encerra a sessão online uma única vez, com feedback honesto. */
        const finishOnline = () => {
            const flags = onlineFlagsRef.current;
            if (flags.finished || flags.fallbackStarted || flags.cancelled) return;
            flags.finished = true;
            clearOnlineTimeout();
            setIsListeningOnline(false);
            if (phaseRef.current === 'online') setPhase('idle');
            if (!flags.gotResult && !flags.errorReported) {
                // Parcial que casa com comando conhecido vale como comando
                // (a pessoa falou e o serviço não fechou o final); parcial
                // qualquer não executa nada — vira 'não ouvi' honesto.
                const interim = flags.lastInterim.trim();
                const score = interim ? (callbacksRef.current.scoreTranscript?.(interim) ?? 0) : 0;
                if (interim && score > 0) {
                    flags.gotResult = true;
                    clearInterim();
                    callbacksRef.current.onResult?.(interim);
                } else {
                    flags.errorReported = true;
                    callbacksRef.current.onError?.('no-speech');
                }
            }
            clearInterim();
            callbacksRef.current.onEnd?.();
        };

        /**
         * Silêncio curto não mata a sessão: reinicia controlado até o teto
         * total (~15s) ou comando final. Retorna false quando o orçamento
         * acabou (aí quem chamou encerra com erro único).
         */
        const scheduleRestart = (): boolean => {
            const flags = onlineFlagsRef.current;
            if (flags.finished || phaseRef.current !== 'online') return false;
            if (!shouldRestartOnline({
                elapsedMs: Date.now() - flags.startedAt,
                restarts: flags.restarts,
                gotResult: flags.gotResult,
                cancelled: flags.cancelled,
                fallbackStarted: flags.fallbackStarted,
            })) return false;
            if (flags.restartPending) return true;
            flags.restartPending = true;
            flags.restarts++;
            const session = sessionRef.current;
            if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
            restartTimerRef.current = window.setTimeout(() => {
                restartTimerRef.current = null;
                flags.restartPending = false;
                if (sessionRef.current !== session || phaseRef.current !== 'online'
                    || flags.cancelled || flags.fallbackStarted || flags.gotResult || flags.finished) {
                    return;
                }
                try {
                    recognition.start();
                } catch (_) {
                    // Ainda encerrando a tentativa anterior: tenta de novo
                    // dentro do mesmo orçamento (restarts limita o loop).
                    if (!scheduleRestart()) finishOnline();
                }
            }, RESTART_DELAY_MS);
            return true;
        };

        recognition.onstart = () => {
            const flags = onlineFlagsRef.current;
            flags.started = true;
            if (flags.cancelled) {
                // Cancelado durante o start: aborta assim que nasce.
                try { recognition.abort(); } catch (_) { try { recognition.stop(); } catch (_) {} }
                return;
            }
            setIsListeningOnline(true);
            setIsStarting(false);
            setPermissionState('granted');
            if (!flags.announcedStart) {
                // Reinício por silêncio não re-anuncia: UI não pisca.
                flags.announcedStart = true;
                callbacksRef.current.onStart?.();
                clearOnlineTimeout();
                onlineTimeoutRef.current = window.setTimeout(() => {
                    onlineTimeoutRef.current = null;
                    // Teto da sessão: stop() ainda entrega final se houver
                    // fala; sem entrega na graça, aborta e encerra honesto.
                    markRecognitionEnding();
                    try { recognition.stop(); } catch (_) {}
                    graceTimerRef.current = window.setTimeout(() => {
                        graceTimerRef.current = null;
                        try { recognition.abort(); } catch (_) {}
                        finishOnline();
                    }, DEADLINE_GRACE_MS);
                }, ONLINE_SESSION_MAX_MS);
            }
        };

        recognition.onresult = (event: SpeechRecognitionEvent) => {
            const flags = onlineFlagsRef.current;
            if (flags.cancelled || flags.fallbackStarted || flags.finished) return;
            const results = event.results;
            if (!results || results.length === 0) return;
            const likes = Array.from({ length: results.length }, (_, i) => ({
                isFinal: !!results[i]?.isFinal,
                transcript: results[i]?.[0]?.transcript ?? '',
            }));
            const { interim } = splitInterimFinal(likes);
            const finalIndex = likes.findIndex(r => r.isFinal);
            if (finalIndex === -1) {
                if (interim && interim !== flags.lastInterim) {
                    flags.lastInterim = interim;
                    callbacksRef.current.onInterim?.(interim);
                }
                return;
            }
            const result = results[finalIndex];
            const alternatives = Array.from({ length: result.length }, (_, i) => ({
                transcript: result[i]?.transcript ?? '',
                confidence: result[i]?.confidence ?? 0,
            }));
            const best = pickBestAlternative(alternatives, callbacksRef.current.scoreTranscript);
            if (!best) return;
            flags.gotResult = true;
            lastNetworkFailureAtRef.current = 0;
            clearInterim();
            callbacksRef.current.onResult?.(best.transcript);
            // continuous=false encerra sozinho; onend fecha a sessão.
        };

        recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
            const flags = onlineFlagsRef.current;
            if (flags.cancelled || flags.finished) return;
            const session = sessionRef.current;
            if (event.error === 'no-speech' || event.error === 'aborted') {
                // Silêncio curto: reinicia dentro do orçamento; estourou,
                // o onend encerra com um único 'no-speech'.
                scheduleRestart();
            } else if (event.error === 'network') {
                clearOnlineTimeout();
                startFallback(session, 'network');
            } else if (event.error === 'not-allowed' || event.error === 'service-not-allowed' || event.error === 'language-not-supported') {
                // Serviço online recusou: Whisper local usa getUserMedia padrão.
                clearOnlineTimeout();
                startFallback(session, 'service');
            } else if (!flags.errorReported && !flags.gotResult) {
                // Erro real: um único, o verdadeiro — onend não mascara.
                clearOnlineTimeout();
                flags.errorReported = true;
                callbacksRef.current.onError?.(event.error);
            }
        };

        recognition.onend = () => {
            const flags = onlineFlagsRef.current;
            recognitionEndingRef.current = false;
            if (endingTimerRef.current) {
                clearTimeout(endingTimerRef.current);
                endingTimerRef.current = null;
            }
            if (flags.fallbackStarted || flags.cancelled) return;
            if (flags.restartPending) return; // sessão segue viva no reinício
            if (flags.gotResult || flags.errorReported || flags.finished) {
                finishOnline();
                return;
            }
            // Fim sem resultado = silêncio: reinicia ou encerra honesto.
            if (!scheduleRestart()) finishOnline();
        };

        return () => {
            clearOnlineTimeout();
            try { recognition.abort(); } catch (_) {}
            recognitionRef.current = null;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Queda de rede no meio da escuta online: cai pro Whisper automaticamente,
    // sem perder o comando nem exigir novo toque.
    useEffect(() => {
        if (!isOnline && phaseRef.current === 'online' && !onlineFlagsRef.current.gotResult) {
            const session = sessionRef.current;
            markRecognitionEnding();
            try { recognitionRef.current?.abort(); } catch (_) {}
            startFallback(session, 'network');
        }
    }, [isOnline, markRecognitionEnding, startFallback]);

    // Background durante escuta online: encerra honesto (offline trata o seu).
    useEffect(() => {
        const onVisibility = () => {
            if (document.visibilityState === 'hidden'
                && (phaseRef.current === 'online' || phaseRef.current === 'fallback-pending')) {
                onlineFlagsRef.current.cancelled = true;
                sessionRef.current++;
                clearOnlineTimeout();
                clearFallbackTimer();
                clearInterim();
                markRecognitionEnding();
                try { recognitionRef.current?.abort(); } catch (_) {}
                setIsListeningOnline(false);
                setPhase('idle');
                callbacksRef.current.onError?.('interrupted');
                callbacksRef.current.onEnd?.();
            }
        };
        document.addEventListener('visibilitychange', onVisibility);
        return () => document.removeEventListener('visibilitychange', onVisibility);
    }, [clearFallbackTimer, clearInterim, clearOnlineTimeout, markRecognitionEnding, setPhase]);

    const hasWebSpeechAPI = typeof window !== 'undefined'
        && !!(window.SpeechRecognition || window.webkitSpeechRecognition);

    const voiceMode: VoiceMode = decideVoiceMode({
        isOnline,
        hasWebSpeechAPI,
        lastNetworkFailureAt: lastNetworkFailureAtRef.current,
        now: Date.now(),
    });

    const start = useCallback(() => {
        if (phaseRef.current !== 'idle' || whisperRef.current.isBusy()) {
            // Uma escuta por vez: toque durante fallback/processamento avisa,
            // não abre segunda escuta nem executa comando em dobro.
            callbacksRef.current.onError?.('busy');
            return;
        }
        const session = ++sessionRef.current;
        const mode = decideVoiceMode({
            isOnline,
            hasWebSpeechAPI,
            lastNetworkFailureAt: lastNetworkFailureAtRef.current,
            now: Date.now(),
        });
        if (mode === 'online' && recognitionRef.current) {
            if (recognitionEndingRef.current) {
                // Tentativa anterior ainda encerrando: feedback honesto em
                // vez de start que o onend velho derrubaria.
                callbacksRef.current.onError?.('busy');
                return;
            }
            onlineFlagsRef.current = {
                gotResult: false, errorReported: false, cancelled: false, fallbackStarted: false,
                started: false, announcedStart: false, finished: false, restartPending: false,
                restarts: 0, startedAt: Date.now(), lastInterim: '',
            };
            setPhase('online');
            setIsStarting(true);
            clearOnlineTimeout();
            onlineTimeoutRef.current = window.setTimeout(() => {
                onlineTimeoutRef.current = null;
                if (sessionRef.current === session && phaseRef.current === 'online'
                    && !onlineFlagsRef.current.announcedStart
                    && !onlineFlagsRef.current.cancelled) {
                    // Serviço online nunca nasceu: Whisper assume, sem travar.
                    markRecognitionEnding();
                    try { recognitionRef.current?.abort(); } catch (_) {}
                    startFallback(session, 'service');
                }
            }, 6000);
            try {
                recognitionRef.current.start();
            } catch (e: any) {
                if (e?.name === 'InvalidStateError') {
                    // Sessão anterior ainda encerrando: estado honesto + feedback,
                    // comando não some em silêncio.
                    setPhase('idle');
                    setIsStarting(false);
                    callbacksRef.current.onError?.('busy');
                    return;
                }
                startFallback(session, 'service');
            }
        } else {
            startWhisper(session);
        }
    }, [clearOnlineTimeout, hasWebSpeechAPI, isOnline, markRecognitionEnding, setPhase, startFallback, startWhisper]);

    /**
     * Toque durante a escuta:
     * - online (iniciando ou ouvindo): cancela — sem erro, sem executar depois.
     * - fallback pendente: cancela o timer, Whisper não nasce.
     * - offline ouvindo: termina e transcreve; iniciando/processando: cancela.
     */
    const stop = useCallback(() => {
        const phase = phaseRef.current;
        if (phase === 'online') {
            onlineFlagsRef.current.cancelled = true;
            clearOnlineTimeout();
            clearInterim();
            markRecognitionEnding();
            try { recognitionRef.current?.abort(); } catch (_) {
                try { recognitionRef.current?.stop(); } catch (_) {}
            }
            setIsListeningOnline(false);
            setPhase('idle');
            callbacksRef.current.onError?.('cancelled');
            callbacksRef.current.onEnd?.();
        } else if (phase === 'fallback-pending') {
            sessionRef.current++;
            clearFallbackTimer();
            setPhase('idle');
            callbacksRef.current.onError?.('cancelled');
            callbacksRef.current.onEnd?.();
        } else if (phase === 'offline') {
            whisperRef.current.stop();
        }
    }, [clearFallbackTimer, clearInterim, clearOnlineTimeout, markRecognitionEnding, setPhase]);

    const isListening = isListeningOnline || whisper.isListening;
    const isBusy = phaseRef.current !== 'idle' || isListening || whisper.isProcessing || isStarting;

    return {
        isListening,
        isProcessing: whisper.isProcessing,
        isLoadingModel: whisper.isLoadingModel,
        modelLoadProgress: whisper.modelLoadProgress,
        loadedModel: whisper.loadedModel,
        isStarting: isStarting || (phaseRef.current === 'online' && !isListeningOnline),
        isBusy,
        voiceMode: activeMode ?? voiceMode,
        isOnline,
        start,
        stop,
        permissionState,
    };
};
