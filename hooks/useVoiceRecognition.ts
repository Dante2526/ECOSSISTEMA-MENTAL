import { useState, useCallback, useRef, useEffect } from 'react';
import { useOnlineStatus } from './useOnlineStatus';
import { useWhisperRecognition } from './useWhisperRecognition';
import { decideVoiceMode, pickBestAlternative, VoiceMode } from '../services/voiceLogic';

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

const IS_MOBILE = typeof navigator !== 'undefined' && /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
const ONLINE_TIMEOUT_MS = IS_MOBILE ? 7000 : 10000;

export type MicPermissionState = 'granted' | 'denied' | 'prompt' | 'unknown';

interface VoiceRecognitionOptions {
    onStart?: () => void;
    onEnd?: () => void;
    onError?: (error: string) => void;
    onResult?: (transcript: string) => void;
    /** Pontua transcrição (casa com tour/busca/De-Para?) pra escolher alternativa. */
    scoreTranscript?: (transcript: string) => number;
}

type Phase = 'idle' | 'online' | 'fallback-pending' | 'offline';

/**
 * Dono único do estado de voz: uma escuta por vez, online OU offline.
 * Toda transição (fallback, queda de rede, cancelamento) passa por aqui,
 * com sessão numerada — evento de sessão velha não mexe na nova.
 */
export const useVoiceRecognition = ({ onStart, onEnd, onError, onResult, scoreTranscript }: VoiceRecognitionOptions) => {
    const isOnline = useOnlineStatus();
    const [permissionState, setPermissionState] = useState<MicPermissionState>('unknown');
    const [isListeningOnline, setIsListeningOnline] = useState(false);
    const [isStarting, setIsStarting] = useState(false);
    const [activeMode, setActiveMode] = useState<VoiceMode | null>(null);

    const callbacksRef = useRef({ onStart, onEnd, onError, onResult, scoreTranscript });
    useEffect(() => {
        callbacksRef.current = { onStart, onEnd, onError, onResult, scoreTranscript };
    }, [onStart, onEnd, onError, onResult, scoreTranscript]);

    const phaseRef = useRef<Phase>('idle');
    const sessionRef = useRef(0);
    const recognitionRef = useRef<SpeechRecognition | null>(null);
    const onlineTimeoutRef = useRef<number | null>(null);
    const fallbackTimerRef = useRef<number | null>(null);
    const lastNetworkFailureAtRef = useRef(0);
    // Flags da sessão online atual
    const onlineFlagsRef = useRef({ gotResult: false, errorReported: false, cancelled: false, fallbackStarted: false, started: false });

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
    }, [clearFallbackTimer, clearOnlineTimeout, setPhase, startWhisper]);

    // --- Online (Web Speech API) ---
    useEffect(() => {
        const SpeechRecognitionAPI = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SpeechRecognitionAPI) return;

        const recognition = new SpeechRecognitionAPI();
        recognitionRef.current = recognition;
        recognition.lang = 'pt-BR';
        recognition.continuous = false;
        recognition.interimResults = false;
        recognition.maxAlternatives = 5;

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
            callbacksRef.current.onStart?.();
            clearOnlineTimeout();
            onlineTimeoutRef.current = window.setTimeout(() => {
                // Timeout: stop() ainda entrega resultado final se houver fala.
                try { recognition.stop(); } catch (_) {}
            }, ONLINE_TIMEOUT_MS);
        };

        recognition.onresult = (event: SpeechRecognitionEvent) => {
            const flags = onlineFlagsRef.current;
            if (flags.cancelled || flags.fallbackStarted) return; // comando cancelado não executa
            const result = event.results?.[0];
            if (!result) return;
            const alternatives = Array.from({ length: result.length }, (_, i) => ({
                transcript: result[i]?.transcript ?? '',
                confidence: result[i]?.confidence ?? 0,
            }));
            const best = pickBestAlternative(alternatives, callbacksRef.current.scoreTranscript);
            if (!best) return;
            flags.gotResult = true;
            lastNetworkFailureAtRef.current = 0;
            callbacksRef.current.onResult?.(best.transcript);
        };

        recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
            const flags = onlineFlagsRef.current;
            clearOnlineTimeout();
            if (flags.cancelled) return; // cancelamento intencional não é erro
            const session = sessionRef.current;
            if (event.error === 'network') {
                startFallback(session, 'network');
            } else if (event.error === 'not-allowed' || event.error === 'service-not-allowed' || event.error === 'language-not-supported') {
                // Serviço online recusou: Whisper local usa getUserMedia padrão.
                startFallback(session, 'service');
            } else if (!flags.errorReported && !flags.gotResult) {
                // Um único erro, o verdadeiro — onend não mascara nem duplica.
                flags.errorReported = true;
                callbacksRef.current.onError?.(event.error === 'aborted' ? 'no-speech' : event.error);
            }
        };

        recognition.onend = () => {
            const flags = onlineFlagsRef.current;
            clearOnlineTimeout();
            setIsListeningOnline(false);
            if (flags.fallbackStarted) return; // fase já é do offline; onEnd vem dele
            if (phaseRef.current === 'online') setPhase('idle');
            if (!flags.gotResult && !flags.errorReported && !flags.cancelled) {
                flags.errorReported = true;
                callbacksRef.current.onError?.('no-speech');
            }
            callbacksRef.current.onEnd?.();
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
            try { recognitionRef.current?.abort(); } catch (_) {}
            startFallback(session, 'network');
        }
    }, [isOnline, startFallback]);

    // Background durante escuta online: encerra honesto (offline trata o seu).
    useEffect(() => {
        const onVisibility = () => {
            if (document.visibilityState === 'hidden'
                && (phaseRef.current === 'online' || phaseRef.current === 'fallback-pending')) {
                onlineFlagsRef.current.cancelled = true;
                sessionRef.current++;
                clearOnlineTimeout();
                clearFallbackTimer();
                try { recognitionRef.current?.abort(); } catch (_) {}
                setIsListeningOnline(false);
                setPhase('idle');
                callbacksRef.current.onError?.('interrupted');
                callbacksRef.current.onEnd?.();
            }
        };
        document.addEventListener('visibilitychange', onVisibility);
        return () => document.removeEventListener('visibilitychange', onVisibility);
    }, [clearFallbackTimer, clearOnlineTimeout, setPhase]);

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
            onlineFlagsRef.current = { gotResult: false, errorReported: false, cancelled: false, fallbackStarted: false, started: false };
            setPhase('online');
            setIsStarting(true);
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
    }, [hasWebSpeechAPI, isOnline, setPhase, startFallback, startWhisper]);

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
    }, [clearFallbackTimer, clearOnlineTimeout, setPhase]);

    const isListening = isListeningOnline || whisper.isListening;
    const isBusy = phaseRef.current !== 'idle' || isListening || whisper.isProcessing || isStarting;

    return {
        isListening,
        isProcessing: whisper.isProcessing,
        isLoadingModel: whisper.isLoadingModel,
        modelLoadProgress: whisper.modelLoadProgress,
        isStarting: isStarting || (phaseRef.current === 'online' && !isListeningOnline),
        isBusy,
        voiceMode: activeMode ?? voiceMode,
        isOnline,
        start,
        stop,
        permissionState,
    };
};
