import { useState, useCallback, useRef, useEffect } from 'react';
import { whisperWorkerManager, WhisperWorkerMessage, WhisperModelChoice } from '../services/whisperWorkerManager';
import { updateNoiseFloor, speechThreshold, isSpeechFrame, isSilenceFrame } from '../services/voiceLogic';

interface WhisperRecognitionOptions {
    onStart?: () => void;
    onEnd?: () => void;
    onError?: (error: string) => void;
    onResult?: (transcript: string) => void;
    // Sem shouldPreload: o dono único do pré-carregamento é usePreloadProgress.
}

// --- Constantes de Performance ---
const IS_MOBILE = typeof navigator !== 'undefined' && /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
const MAX_RECORDING_MS = IS_MOBILE ? 12000 : 10000;
// Limiar de fala é relativo ao piso de ruído medido (voiceLogic):
// pátio barulhento sobe o piso, ambiente quieto mantém sensibilidade.
const AUTO_STOP_MS = IS_MOBILE ? 1800 : 1400; // Resposta rápida pós-fala (1.4s a 1.8s de silêncio)
const CALIBRATION_FRAMES = IS_MOBILE ? 6 : 4;
// Sem fala nenhuma nesse tempo, encerra com feedback em vez de gravar até o teto.
const NO_SPEECH_TIMEOUT_MS = 5000;
const MOBILE_GAIN = 3.2;
const DESKTOP_GAIN = 4.0;
const BUFFER_SIZE = 2048;
// Pre-roll de 10 frames (~1,3s a 16kHz): cobre toda a calibração, então
// comando curto falado logo ao tocar ("TP01") não perde o começo.
const PRE_ROLL_FRAMES = 10;
// Pré-aloca buffer máximo: 15s * 16kHz = 240.000 samples (960KB estático)
const MAX_SAMPLES = 15 * 16000;
const COMPRESSOR_THRESHOLD = -18;
const COMPRESSOR_RATIO = 5;
const PROCESSING_TIMEOUT_MS = 25000;
const MIN_AUDIO_ENERGY = 0.008;

const DEBUG = typeof process !== 'undefined' && process.env?.NODE_ENV === 'development';

function debugLog(...args: any[]) {
    if (DEBUG) console.log(...args);
}

/**
 * Realiza o downsampling de um buffer de áudio de uma taxa de amostragem nativa para 16kHz.
 * Essencial para que o Whisper processe a voz na velocidade e tonalidade corretas.
 */
function resampleTo16k(audioBuffer: Float32Array, inputSampleRate: number): Float32Array {
    if (inputSampleRate === 16000) {
        return audioBuffer;
    }
    
    const sampleRateRatio = inputSampleRate / 16000;
    const newLength = Math.round(audioBuffer.length / sampleRateRatio);
    const result = new Float32Array(newLength);
    
    let offsetResult = 0;
    let offsetBuffer = 0;
    
    while (offsetResult < result.length) {
        const nextOffsetBuffer = Math.round((offsetResult + 1) * sampleRateRatio);
        
        // Média de amplitude simples no intervalo
        let accum = 0;
        let count = 0;
        for (let i = offsetBuffer; i < nextOffsetBuffer && i < audioBuffer.length; i++) {
            accum += audioBuffer[i];
            count++;
        }
        
        result[offsetResult] = count > 0 ? accum / count : 0;
        offsetResult++;
        offsetBuffer = nextOffsetBuffer;
    }
    
    return result;
}

export const useWhisperRecognition = ({ onStart, onEnd, onError, onResult }: WhisperRecognitionOptions) => {
    const [isListening, setIsListening] = useState(false);
    const [isProcessing, setIsProcessing] = useState(false);
    const [isLoadingModel, setIsLoadingModel] = useState(false);
    const [modelLoadProgress, setModelLoadProgress] = useState(0);
    /** Modelo que o worker confirmou (tiny/base; pode ser fallback). */
    const [loadedModel, setLoadedModel] = useState<WhisperModelChoice | null>(null);
    
    // AudioContext persistente — reutilizado entre gravações
    const audioContextRef = useRef<AudioContext | null>(null);
    const streamRef = useRef<MediaStream | null>(null);
    const workletNodeRef = useRef<AudioWorkletNode | null>(null);
    // Nodes de pipeline (reutilizáveis)
    const pipelineNodesRef = useRef<{
        source: MediaStreamAudioSourceNode;
        hpFilter: BiquadFilterNode;
        lpFilter: BiquadFilterNode;
        gainNode: GainNode;
        compressor: DynamicsCompressorNode;
    } | null>(null);

    // Buffer pré-alocado para evitar GC thrashing
    const audioBufferRef = useRef<Float32Array>(new Float32Array(MAX_SAMPLES));
    const audioBufferOffsetRef = useRef(0);
    // Buffer circular de Pre-Roll (guarda os últimos 4 frames antes do gatilho de voz)
    // Garante que consoantes iniciais ("T", "P", "S", "D") nunca sejam cortadas
    const preRollFramesRef = useRef<Float32Array[]>([]);

    const callbacksRef = useRef({ onStart, onEnd, onError, onResult });
    const processingTimeoutRef = useRef<number | null>(null);
    const modelPreloadedRef = useRef(false);
    const workletLoadedRef = useRef(false);
    // Trava síncrona de ocupação (starting/listening/processing): estado React
    // chega tarde e duplo toque vazava microfone.
    const busyRef = useRef(false);
    // Geração da sessão: cancelar durante o start assíncrono invalida a sessão.
    const sessionGenRef = useRef(0);
    // Requisição de transcrição ativa; resposta com outro ID é tardia e cai.
    const activeRequestIdRef = useRef<number | null>(null);
    const scriptProcessorRef = useRef<ScriptProcessorNode | null>(null);
    const silentDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
    const recordingWatchdogRef = useRef<number | null>(null);

    useEffect(() => {
        callbacksRef.current = { onStart, onEnd, onError, onResult };
    }, [onStart, onEnd, onError, onResult]);

    // Inscrever no singleton do Whisper Worker
    useEffect(() => {
        debugLog("⚡ [Whisper Hook] Conectando ao gerenciador compartilhado de worker...");
        
        const unsubscribe = whisperWorkerManager.subscribe((data: WhisperWorkerMessage) => {
            const { type, text, error, status, progress, requestId, reason } = data;
            // Resposta de requisição velha (pós-timeout/cancelamento): descarta
            // sem executar comando fantasma nem mexer no estado da sessão nova.
            if ((type === 'RESULT' || type === 'ERROR' || type === 'STATUS')
                && requestId !== undefined
                && activeRequestIdRef.current !== null
                && requestId !== activeRequestIdRef.current) {
                return;
            }
            if ((type === 'RESULT' || type === 'ERROR')
                && requestId !== undefined
                && activeRequestIdRef.current === null) {
                return; // já invalidada (timeout/cancelamento)
            }

            if (type === 'STATUS') {
                if (status === 'loading') {
                    setIsLoadingModel(true);
                    if (typeof progress === 'number') {
                        setModelLoadProgress(Math.round(progress));
                    }
                } else if (status === 'processing') {
                    setIsLoadingModel(false);
                    setIsProcessing(true);
                }
            } else if (type === 'PRELOAD_PROGRESS') {
                if (typeof progress === 'number') {
                    setModelLoadProgress(Math.round(progress));
                }
                // Só exibe o estado de carregamento na UI principal se o usuário clicou para falar enquanto ainda carrega
                if (isListeningRef.current) {
                    setIsLoadingModel(true);
                }
            } else if (type === 'PRELOAD_DONE') {
                setIsLoadingModel(false);
                setModelLoadProgress(100);
                if (data.model) setLoadedModel(data.model);
                modelPreloadedRef.current = true;
                console.log("✅ [Whisper Hook] Modelo pré-carregado com sucesso!");
            } else if (type === 'PRELOAD_ERROR') {
                if (!busyRef.current) setIsLoadingModel(false);
                console.warn("⚠️ [Whisper Hook] Aviso ao pré-carregar modelo:", error);
            } else if (type === 'RESULT') {
                if (data.model) setLoadedModel(data.model);
                if (processingTimeoutRef.current) {
                    clearTimeout(processingTimeoutRef.current);
                    processingTimeoutRef.current = null;
                }
                activeRequestIdRef.current = null;
                busyRef.current = false;
                setIsProcessing(false);
                setIsLoadingModel(false);
                debugLog("------------------------------------------");
                debugLog("🎤 WHISPER TRANSCRIPTION:", text);
                debugLog("------------------------------------------");
                if (text && text.trim().length > 0) {
                    callbacksRef.current.onResult?.(text);
                } else {
                    // Não-entendi offline tem o mesmo feedback do online.
                    callbacksRef.current.onError?.(reason === 'not-understood' ? 'not-understood' : 'no-speech');
                }
                callbacksRef.current.onEnd?.();
            } else if (type === 'ERROR') {
                if (processingTimeoutRef.current) {
                    clearTimeout(processingTimeoutRef.current);
                    processingTimeoutRef.current = null;
                }
                activeRequestIdRef.current = null;
                busyRef.current = false;
                setIsProcessing(false);
                setIsLoadingModel(false);
                console.warn("⚡ [Whisper Hook] Aviso no worker:", error);
                callbacksRef.current.onError?.(error || 'model-error');
                callbacksRef.current.onEnd?.();
            }
        });

        return () => {
            debugLog("⚡ [Whisper Hook] Cancelando inscrição no worker compartilhado.");
            unsubscribe();
        };
    }, []);

    // Pré-carregamento NÃO é daqui: dono único é usePreloadProgress.
    // Se o modelo ainda não carregou, a transcrição espera o mesmo
    // carregamento serializado do worker — sem duplicar.

    const isListeningRef = useRef(false);
    const isStoppingRef = useRef(false);

    // --- Variáveis de detecção de silêncio (compartilhadas via refs) ---
    const silenceStartTimeRef = useRef(0);
    const hasSpeechStartedRef = useRef(false);
    const smoothedRmsRef = useRef(0);
    const noiseFloorRef = useRef(0.01);
    const framesAnalyzedRef = useRef(0);
    const energyVarianceRef = useRef(0);
    const startTimeRef = useRef(0);

    /**
     * Desconecta os nós de pipeline do AudioContext sem destruí-lo.
     * Permite reutilização rápida na próxima gravação.
     */
    const disconnectPipeline = useCallback(() => {
        if (workletNodeRef.current) {
            workletNodeRef.current.port.onmessage = null;
            try { workletNodeRef.current.disconnect(); } catch (_) {}
            workletNodeRef.current = null;
        }
        if (scriptProcessorRef.current) {
            scriptProcessorRef.current.onaudioprocess = null;
            try { scriptProcessorRef.current.disconnect(); } catch (_) {}
            scriptProcessorRef.current = null;
        }
        if (silentDestRef.current) {
            try { silentDestRef.current.disconnect(); } catch (_) {}
            silentDestRef.current = null;
        }
        if (pipelineNodesRef.current) {
            const { source, hpFilter, lpFilter, gainNode, compressor } = pipelineNodesRef.current;
            try { source.disconnect(); } catch (_) {}
            try { hpFilter.disconnect(); } catch (_) {}
            try { lpFilter.disconnect(); } catch (_) {}
            try { gainNode.disconnect(); } catch (_) {}
            try { compressor.disconnect(); } catch (_) {}
            pipelineNodesRef.current = null;
        }
    }, []);

    const clearWatchdog = useCallback(() => {
        if (recordingWatchdogRef.current) {
            clearInterval(recordingWatchdogRef.current);
            recordingWatchdogRef.current = null;
        }
    }, []);

    const stopTracks = useCallback(() => {
        if (streamRef.current) {
            streamRef.current.getTracks().forEach(track => track.stop());
            streamRef.current = null;
        }
    }, []);

    // Encerra a gravação e manda transcrever (fim natural, silêncio, teto, toque).
    const finishRecording = useCallback(async () => {
        if (!isListeningRef.current || isStoppingRef.current) {
            return;
        }
        clearWatchdog();

        isStoppingRef.current = true;
        isListeningRef.current = false;
        setIsListening(false);

        debugLog("⚡ [Whisper Hook] Parando gravação e enviando para processamento...");

        // Desconectar pipeline (mas manter AudioContext vivo)
        disconnectPipeline();
        
        // Parar tracks do microfone (libera hardware)
        stopTracks();

        // NÃO fechar o AudioContext — será reutilizado
        // Apenas suspender se quisermos economizar CPU
        if (audioContextRef.current && audioContextRef.current.state === 'running') {
            try {
                await audioContextRef.current.suspend();
            } catch (_) {}
        }

        const samplesRecorded = audioBufferOffsetRef.current;

        if (samplesRecorded > 0 && hasSpeechStartedRef.current) {
            // Copiar apenas a porção preenchida do buffer (não o buffer inteiro)
            let mergedArray: any = audioBufferRef.current.slice(0, samplesRecorded);

            // Resampling para 16kHz se a taxa do AudioContext nativo for diferente
            const currentSampleRate = audioContextRef.current?.sampleRate || 16000;
            if (currentSampleRate !== 16000) {
                debugLog(`🔊 [Whisper Hook] Fazendo resampling de ${currentSampleRate}Hz para 16000Hz...`);
                mergedArray = resampleTo16k(mergedArray, currentSampleRate);
                debugLog(`🔊 [Whisper Hook] Resampling concluído. Novos samples: ${mergedArray.length}`);
            }

            // Enviar direto ao worker — ele calcula a energia
            debugLog(`⚡ [Whisper Hook] Enviando ${mergedArray.length} samples para o worker.`);
            
            // Timeout de segurança
            if (processingTimeoutRef.current) clearTimeout(processingTimeoutRef.current);
            setIsProcessing(true);
            processingTimeoutRef.current = window.setTimeout(() => {
                console.error("⚡ [Whisper Hook] Timeout de processamento atingido.");
                // Invalida a requisição: quando a resposta tardia chegar, cai
                // no filtro de ID e não executa comando fantasma.
                activeRequestIdRef.current = null;
                busyRef.current = false;
                setIsProcessing(false);
                setIsLoadingModel(false);
                callbacksRef.current.onError?.("timeout");
                callbacksRef.current.onEnd?.();
            }, PROCESSING_TIMEOUT_MS);

            // Otimizado: Usar Transferable Objects para evitar cópia de dados na thread
            activeRequestIdRef.current = whisperWorkerManager.processAudio(mergedArray, 'portuguese');
        } else {
            busyRef.current = false;
            if (!hasSpeechStartedRef.current) {
                debugLog("⚡ [Whisper Hook] Nenhuma fala detectada durante a gravação.");
                callbacksRef.current.onError?.('no-speech');
            } else {
                debugLog("⚡ [Whisper Hook] Nenhum áudio capturado para processar.");
                callbacksRef.current.onError?.('no-speech');
            }
            callbacksRef.current.onEnd?.();
        }

        // Reset offset do buffer (o buffer em si é reutilizado)
        audioBufferOffsetRef.current = 0;
    }, [disconnectPipeline, clearWatchdog, stopTracks]);

    /**
     * Cancela de verdade: durante o start assíncrono invalida a sessão
     * (a escuta não começa depois); ouvindo, descarta o áudio sem transcrever;
     * processando, invalida a requisição (resposta tardia é descartada).
     */
    const cancel = useCallback(() => {
        sessionGenRef.current++;
        clearWatchdog();
        if (processingTimeoutRef.current) {
            clearTimeout(processingTimeoutRef.current);
            processingTimeoutRef.current = null;
        }
        activeRequestIdRef.current = null;
        const wasBusy = busyRef.current;
        busyRef.current = false;
        isStoppingRef.current = true;
        isListeningRef.current = false;
        setIsListening(false);
        setIsProcessing(false);
        disconnectPipeline();
        stopTracks();
        audioBufferOffsetRef.current = 0;
        if (audioContextRef.current && audioContextRef.current.state === 'running') {
            audioContextRef.current.suspend().catch(() => {});
        }
        if (wasBusy) {
            callbacksRef.current.onError?.('cancelled');
            callbacksRef.current.onEnd?.();
        }
    }, [clearWatchdog, disconnectPipeline, stopTracks]);

    /**
     * Toque do usuário: ouvindo = terminar e transcrever;
     * ainda iniciando = cancelar (não começa depois do cancelamento).
     */
    const stop = useCallback(() => {
        if (isListeningRef.current) {
            void finishRecording();
        } else if (busyRef.current) {
            cancel();
        }
    }, [finishRecording, cancel]);

    /**
     * Processa dados de áudio recebidos do AudioWorklet ou ScriptProcessor.
     * Lógica unificada de detecção de voz e silêncio.
     * Usa buffer pré-alocado em vez de push em array (evita GC).
     */
    const processAudioFrame = useCallback((audioData: Float32Array, rms: number) => {
        if (isStoppingRef.current) return;
        
        if (Date.now() - startTimeRef.current > MAX_RECORDING_MS) {
            debugLog("⚡ [Whisper Hook] Timeout máximo atingido.");
            void finishRecording();
            return;
        }

        // Suavização adaptativa
        smoothedRmsRef.current = (smoothedRmsRef.current * 0.7) + (rms * 0.3);
        framesAnalyzedRef.current++;

        // Pre-roll desde o primeiro frame: a calibração não pode comer o
        // começo de comando curto falado logo ao tocar.
        if (!hasSpeechStartedRef.current) {
            preRollFramesRef.current.push(audioData.slice());
            if (preRollFramesRef.current.length > PRE_ROLL_FRAMES) {
                preRollFramesRef.current.shift();
            }
        }

        // Ignorar os 2 primeiros frames de estabilização física do hardware
        // (mas eles já estão guardados no pre-roll acima).
        if (framesAnalyzedRef.current <= 2) {
            return;
        }

        if (framesAnalyzedRef.current < CALIBRATION_FRAMES + 2) {
            // Calibração inicial rápida do piso (teto baixo pra comando
            // falado logo ao tocar não virar "ruído de fundo").
            noiseFloorRef.current = Math.min(
                updateNoiseFloor(noiseFloorRef.current, smoothedRmsRef.current), 0.025);
            // Fala forte durante a calibração já dispara: não espera a
            // calibração acabar pra reconhecer que a pessoa falou.
            const strongSpeech = smoothedRmsRef.current > Math.max(speechThreshold(noiseFloorRef.current) * 1.8, noiseFloorRef.current * 3);
            if (!strongSpeech) return;
        }

        // Sem fala nenhuma: feedback rápido, sem gravar até o teto de 12s.
        if (!hasSpeechStartedRef.current && Date.now() - startTimeRef.current > NO_SPEECH_TIMEOUT_MS) {
            debugLog("⚡ [Whisper Hook] Sem fala no tempo limite.");
            void finishRecording();
            return;
        }

        energyVarianceRef.current = Math.abs(rms - smoothedRmsRef.current);

        // Piso de ruído contínuo: antes da fala, todo frame alimenta a
        // estimativa (ruído constante vira piso e não dispara); durante a
        // fala, só frames abaixo do limiar (pausas) atualizam, pra voz não
        // inflar o próprio piso e se cortar.
        if (!hasSpeechStartedRef.current
            || smoothedRmsRef.current < speechThreshold(noiseFloorRef.current)) {
            noiseFloorRef.current = updateNoiseFloor(noiseFloorRef.current, smoothedRmsRef.current);
        }

        if (!hasSpeechStartedRef.current) {
            if (isSpeechFrame(smoothedRmsRef.current, energyVarianceRef.current, noiseFloorRef.current)) {
                hasSpeechStartedRef.current = true;
                debugLog(`🎤 [Whisper Hook] Voz detectada! Injetando ${preRollFramesRef.current.length} frames de pre-roll.`);
                
                // Prepend dos frames de pre-roll para não cortar o ataque da primeira sílaba
                for (const preFrame of preRollFramesRef.current) {
                    const offset = audioBufferOffsetRef.current;
                    const spaceLeft = MAX_SAMPLES - offset;
                    const copyLen = Math.min(preFrame.length, spaceLeft);
                    if (copyLen > 0) {
                        audioBufferRef.current.set(preFrame.subarray(0, copyLen), offset);
                        audioBufferOffsetRef.current = offset + copyLen;
                    }
                }
                preRollFramesRef.current = [];
            }
        }

        if (hasSpeechStartedRef.current) {
            const isSilent = isSilenceFrame(smoothedRmsRef.current, energyVarianceRef.current, noiseFloorRef.current);
            
            // Copiar para buffer pré-alocado (sem criar novo Float32Array)
            const offset = audioBufferOffsetRef.current;
            const spaceLeft = MAX_SAMPLES - offset;
            const copyLen = Math.min(audioData.length, spaceLeft);
            
            if (copyLen > 0) {
                audioBufferRef.current.set(audioData.subarray(0, copyLen), offset);
                audioBufferOffsetRef.current = offset + copyLen;
            }

            if (spaceLeft <= 0) {
                debugLog("⚡ [Whisper Hook] Buffer cheio, parando gravação.");
                void finishRecording();
                return;
            }
            
            if (isSilent) {
                if (silenceStartTimeRef.current === 0) silenceStartTimeRef.current = Date.now();
                const silenceDuration = Date.now() - silenceStartTimeRef.current;
                if (silenceDuration > AUTO_STOP_MS) {
                    debugLog(`⚡ [Whisper Hook] Silêncio detectado atingiu timeout.`);
                    void finishRecording();
                }
            } else {
                silenceStartTimeRef.current = 0;
            }
        }
    }, [finishRecording]);

    /**
     * Tenta iniciar com AudioWorklet (thread dedicada, melhor para mobile).
     * Retorna true se bem-sucedido, false se não suportado.
     */
    const tryAudioWorklet = async (
        audioContext: AudioContext,
        source: MediaStreamAudioSourceNode,
        gainNode: GainNode,
        compressor: DynamicsCompressorNode,
        hpFilter: BiquadFilterNode,
        lpFilter: BiquadFilterNode
    ): Promise<boolean> => {
        try {
            if (!workletLoadedRef.current) {
                // Criar um blob URL com o código do worklet inline
                // (para evitar problemas de CORS e caminhos em PWA)
                const workletCode = `
class AudioCaptureProcessor extends AudioWorkletProcessor {
    constructor() {
        super();
        this.buffer = new Float32Array(${BUFFER_SIZE});
        this.bufferIndex = 0;
    }

    process(inputs, outputs, parameters) {
        const input = inputs[0];
        if (!input || !input[0]) return true;

        const channelData = input[0];

        for (let i = 0; i < channelData.length; i++) {
            this.buffer[this.bufferIndex++] = channelData[i];

            if (this.bufferIndex >= ${BUFFER_SIZE}) {
                let sum = 0;
                for (let j = 0; j < ${BUFFER_SIZE}; j++) {
                    sum += this.buffer[j] * this.buffer[j];
                }
                const rms = Math.sqrt(sum / ${BUFFER_SIZE});

                this.port.postMessage({
                    type: 'AUDIO_DATA',
                    audioData: this.buffer.slice(),
                    rms: rms
                });

                this.bufferIndex = 0;
            }
        }

        return true;
    }
}

registerProcessor('audio-capture-processor', AudioCaptureProcessor);
`;
                const blob = new Blob([workletCode], { type: 'application/javascript' });
                const workletUrl = URL.createObjectURL(blob);

                await audioContext.audioWorklet.addModule(workletUrl);
                URL.revokeObjectURL(workletUrl);
                workletLoadedRef.current = true;
                debugLog("📦 [Whisper Hook] Módulo AudioWorklet carregado.");
            }

            const workletNode = new AudioWorkletNode(audioContext, 'audio-capture-processor');
            workletNodeRef.current = workletNode;

            // Receber dados do worklet
            workletNode.port.onmessage = (event) => {
                if (event.data.type === 'AUDIO_DATA') {
                    processAudioFrame(event.data.audioData, event.data.rms);
                }
            };

            // Conectando: Source -> HP -> LP -> Gain -> Compressor -> Worklet
            source.connect(hpFilter);
            hpFilter.connect(lpFilter);
            lpFilter.connect(gainNode);
            gainNode.connect(compressor);
            compressor.connect(workletNode);
            // AudioWorklet não precisa conectar ao destination (silêncio ao speaker)

            debugLog("✅ [Whisper Hook] AudioWorklet inicializado com sucesso!");
            return true;
        } catch (err) {
            console.warn("⚠️ [Whisper Hook] AudioWorklet não disponível, usando fallback:", err);
            return false;
        }
    };

    /**
     * Fallback: usa ScriptProcessor quando AudioWorklet não está disponível.
     * CORRIGIDO: Não conecta ao destination real para evitar eco/feedback.
     */
    const useScriptProcessorFallback = (
        audioContext: AudioContext,
        source: MediaStreamAudioSourceNode,
        gainNode: GainNode,
        compressor: DynamicsCompressorNode,
        hpFilter: BiquadFilterNode,
        lpFilter: BiquadFilterNode
    ): void => {
        const processor = audioContext.createScriptProcessor(BUFFER_SIZE, 1, 1);
        // Guardado pra desconectar no cleanup (antes vazava nó a cada uso).
        scriptProcessorRef.current = processor;

        processor.onaudioprocess = (e) => {
            if (isStoppingRef.current) return;

            const inputData = e.inputBuffer.getChannelData(0);
            
            let sum = 0;
            for (let i = 0; i < inputData.length; i++) {
                sum += inputData[i] * inputData[i];
            }
            const rms = Math.sqrt(sum / inputData.length);

            processAudioFrame(new Float32Array(inputData), rms);
        };

        // Conectando: Source -> HP -> LP -> Gain -> Compressor -> Processor
        source.connect(hpFilter);
        hpFilter.connect(lpFilter);
        lpFilter.connect(gainNode);
        gainNode.connect(compressor);
        compressor.connect(processor);
        
        // CORRIGIDO: usar MediaStreamDestination em vez de destination real
        // Evita eco no speaker enquanto mantém o ScriptProcessor ativo
        const silentDest = audioContext.createMediaStreamDestination();
        silentDestRef.current = silentDest;
        processor.connect(silentDest);

        console.warn("⚠️ [Whisper Hook] Usando ScriptProcessor (fallback) — sem eco.");
    };

    /**
     * Inicia a captura. Retorna false (com feedback via onError) se já houver
     * sessão ativa — trava síncrona, duplo toque não abre segundo microfone.
     * Carregamento do modelo NÃO bloqueia: grava enquanto o modelo carrega
     * e a transcrição espera o carregamento serializado do worker.
     */
    const start = useCallback(async (): Promise<boolean> => {
        if (busyRef.current) {
            callbacksRef.current.onError?.('busy');
            return false;
        }
        if (typeof window !== 'undefined' && (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)) {
            callbacksRef.current.onError?.('insecure-context');
            callbacksRef.current.onEnd?.();
            return false;
        }
        busyRef.current = true;
        const sessionGen = ++sessionGenRef.current;
        const isCurrentSession = () => sessionGenRef.current === sessionGen;
        isStoppingRef.current = false;

        // Reset das variáveis de detecção
        silenceStartTimeRef.current = 0;
        hasSpeechStartedRef.current = false;
        smoothedRmsRef.current = 0;
        noiseFloorRef.current = 0.01;
        framesAnalyzedRef.current = 0;
        energyVarianceRef.current = 0;
        startTimeRef.current = Date.now();
        audioBufferOffsetRef.current = 0;
        preRollFramesRef.current = [];

        let localStream: MediaStream | null = null;
        try {
            debugLog("⚡ [Whisper Hook] Iniciando captura de áudio...");
            debugLog(`📱 [Whisper Hook] Modo: ${IS_MOBILE ? 'MOBILE' : 'DESKTOP'}`);

            // ideal (nunca exact): pátio barulhento pede supressão de ruído/
            // eco/ganho do próprio aparelho, mas aparelho que não suporta
            // algum deles não pode falhar a captura por isso.
            const audioConstraints: MediaTrackConstraints = {
                echoCancellation: { ideal: true },
                noiseSuppression: { ideal: true },
                autoGainControl: { ideal: true },
                channelCount: { ideal: 1 },
                sampleRate: { ideal: 16000 },
            };

            localStream = await navigator.mediaDevices.getUserMedia({
                audio: audioConstraints
            });
            if (!isCurrentSession()) {
                // Cancelado enquanto pedia o mic: não começa a escuta.
                localStream.getTracks().forEach(track => track.stop());
                return false;
            }
            streamRef.current = localStream;

            // Reutilizar AudioContext se possível
            let audioContext = audioContextRef.current;

            if (!audioContext || audioContext.state === 'closed') {
                audioContext = new (window.AudioContext || (window as any).webkitAudioContext)({
                    sampleRate: 16000
                });
                audioContextRef.current = audioContext;
                workletLoadedRef.current = false;
                debugLog("🔊 [Whisper Hook] Novo AudioContext criado a 16kHz.");
            }

            if (audioContext.state === 'suspended') {
                debugLog("⚡ [Whisper Hook] AudioContext suspenso, fazendo resume...");
                await audioContext.resume();
                debugLog("✅ [Whisper Hook] AudioContext resumido:", audioContext.state);
            }
            if (!isCurrentSession()) {
                disconnectPipeline();
                stopTracks();
                return false;
            }

            debugLog(`🔊 [Whisper Hook] SampleRate efetivo: ${audioContext.sampleRate}Hz`);

            const source = audioContext.createMediaStreamSource(localStream);

            const hpFilter = audioContext.createBiquadFilter();
            hpFilter.type = 'highpass';
            hpFilter.frequency.value = 85;
            hpFilter.Q.value = 0.7;

            const lpFilter = audioContext.createBiquadFilter();
            lpFilter.type = 'lowpass';
            lpFilter.frequency.value = 7200;
            lpFilter.Q.value = 0.7;

            const gainNode = audioContext.createGain();
            gainNode.gain.value = IS_MOBILE ? MOBILE_GAIN : DESKTOP_GAIN;

            const compressor = audioContext.createDynamicsCompressor();
            compressor.threshold.setValueAtTime(COMPRESSOR_THRESHOLD, audioContext.currentTime);
            compressor.knee.setValueAtTime(30, audioContext.currentTime);
            compressor.ratio.setValueAtTime(COMPRESSOR_RATIO, audioContext.currentTime);
            compressor.attack.setValueAtTime(0.003, audioContext.currentTime);
            compressor.release.setValueAtTime(0.25, audioContext.currentTime);

            pipelineNodesRef.current = { source, hpFilter, lpFilter, gainNode, compressor };

            const workletSuccess = await tryAudioWorklet(
                audioContext, source, gainNode, compressor, hpFilter, lpFilter
            );

            if (!isCurrentSession()) {
                disconnectPipeline();
                stopTracks();
                return false;
            }

            if (!workletSuccess) {
                useScriptProcessorFallback(
                    audioContext, source, gainNode, compressor, hpFilter, lpFilter
                );
            }

            setIsListening(true);
            isListeningRef.current = true;
            startTimeRef.current = Date.now();
            callbacksRef.current.onStart?.();

            // Watchdog de relógio: se os frames pararem (SO suspendeu o áudio
            // em background), o teto/sem-fala ainda encerra com honestidade.
            clearWatchdog();
            recordingWatchdogRef.current = window.setInterval(() => {
                if (!isListeningRef.current) return;
                const elapsed = Date.now() - startTimeRef.current;
                if (elapsed > MAX_RECORDING_MS
                    || (!hasSpeechStartedRef.current && elapsed > NO_SPEECH_TIMEOUT_MS)) {
                    void finishRecording();
                }
            }, 500);

            return true;

        } catch (err: any) {
            console.error('❌ [Whisper Hook] Erro ao acessar microfone:', err);
            // Cleanup total: stream/pipeline de start que falhou no meio não vaza.
            disconnectPipeline();
            if (localStream) localStream.getTracks().forEach(track => track.stop());
            if (streamRef.current === localStream) streamRef.current = null;
            isListeningRef.current = false;
            setIsListening(false);
            if (isCurrentSession()) {
                busyRef.current = false;
                const code = err?.name === 'NotAllowedError' || err?.name === 'SecurityError'
                    ? 'not-allowed'
                    : err?.name === 'NotFoundError' || err?.name === 'OverconstrainedError'
                        ? 'mic-not-found'
                        : 'mic-error';
                callbacksRef.current.onError?.(code);
                callbacksRef.current.onEnd?.();
            }
            return false;
        }
    }, [clearWatchdog, disconnectPipeline, finishRecording, stopTracks]);

    // Background: SO pode suspender o áudio e congelar o estado "ouvindo".
    // Encerra com honestidade em vez de ficar preso.
    useEffect(() => {
        const onVisibility = () => {
            if (document.visibilityState === 'hidden' && (isListeningRef.current || (busyRef.current && !activeRequestIdRef.current))) {
                sessionGenRef.current++;
                clearWatchdog();
                const wasBusy = busyRef.current;
                busyRef.current = false;
                isStoppingRef.current = true;
                isListeningRef.current = false;
                setIsListening(false);
                disconnectPipeline();
                stopTracks();
                audioBufferOffsetRef.current = 0;
                if (wasBusy) {
                    callbacksRef.current.onError?.('interrupted');
                    callbacksRef.current.onEnd?.();
                }
            }
        };
        document.addEventListener('visibilitychange', onVisibility);
        return () => document.removeEventListener('visibilitychange', onVisibility);
    }, [clearWatchdog, disconnectPipeline, stopTracks]);

    // Cleanup completo ao desmontar: sessão, timers, pipeline, tracks, contexto.
    useEffect(() => {
        return () => {
            sessionGenRef.current++;
            activeRequestIdRef.current = null;
            busyRef.current = false;
            clearWatchdog();
            if (processingTimeoutRef.current) {
                clearTimeout(processingTimeoutRef.current);
                processingTimeoutRef.current = null;
            }
            disconnectPipeline();
            stopTracks();
            if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
                audioContextRef.current.close().catch(() => {});
            }
        };
    }, [clearWatchdog, disconnectPipeline, stopTracks]);

    return {
        isListening,
        isProcessing,
        isLoadingModel,
        modelLoadProgress,
        start,
        stop,
        cancel,
        loadedModel,
        isBusy: () => busyRef.current,
    };
};
