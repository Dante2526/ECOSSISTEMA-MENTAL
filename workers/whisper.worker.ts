import {
    env,
    AutoTokenizer,
    AutoProcessor,
    AutoModelForSpeechSeq2Seq,
    AutomaticSpeechRecognitionPipeline
} from '@huggingface/transformers';

// Flag de debug — reduz console.logs em produção para menos jank mobile
const DEBUG = false;

function debugLog(...args: any[]) {
    if (DEBUG) console.log(...args);
}

// Prompt de contexto industrial completo do TFPM (Ponta da Madeira)
// Condiciona o decodificador do Whisper a priorizar os códigos reais do pátio
const RAILWAY_PROMPT = "Linha 65B, 01, 02, 128, 151, 152, 158, 159, 160, 161, 162, 163, 164, 165, 166, 167, 170, 171, 172, 173, 175, 178, 179, 180, 181, 182, 183, 184, 185, 186, 187, 104, 105A, 105B, 106A, 106B, 107A, 107B, 109, 109A, 110, 121, 122, 201, 201A, 201B, 202, 21A, 22A, 23A, 24, 25, 26, 27, 28, 29, 30, 31, 32, P13A, P13B, P14, P15A, P15B, P16, P17, TP01, TP2A, TP2B, TP3A, TP3B, TP04, TP05, 2X5, SB, oficina, pial, freio, reclassificação, carga geral, passageiro, onde estou.";

class WhisperWorker {
    static instance: any = null;
    static isConfigured = false;
    // Trava de carregamento: PRELOAD e transcrição simultâneos compartilham
    // a MESMA promise — nunca constroem dois pipelines (download/RAM em dobro).
    static loadingPromise: Promise<any> | null = null;
    static progressCallbacks = new Set<any>();

    static async getInstance(progress_callback: any = null) {
        if (this.instance !== null) return this.instance;
        if (progress_callback) this.progressCallbacks.add(progress_callback);
        if (!this.loadingPromise) {
            this.loadingPromise = this.loadInstance()
                .then((instance) => {
                    this.instance = instance;
                    return instance;
                })
                .catch((err) => {
                    // Falha não trava o futuro: próxima tentativa pode recarregar.
                    this.loadingPromise = null;
                    throw err;
                })
                .finally(() => {
                    this.progressCallbacks.clear();
                });
        }
        return this.loadingPromise;
    }

    private static async loadInstance() {
        const progress_callback = (progress: any) => {
            this.progressCallbacks.forEach((cb) => {
                try { cb(progress); } catch (_) {}
            });
        };
        debugLog("⚡ [Whisper Worker] Construindo Pipeline ASR Offline...");
            try {
                if (!this.isConfigured) {
                    this.isConfigured = true;
                    env.allowLocalModels = false;
                    env.allowRemoteModels = true;
                    env.useBrowserCache = true;
                    if (env.backends?.onnx?.wasm) {
                        env.backends.onnx.wasm.wasmPaths = `https://cdn.jsdelivr.net/npm/@huggingface/transformers@${env.version}/dist/`;
                        env.backends.onnx.wasm.numThreads = 1;
                        env.backends.onnx.wasm.simd = true;
                    }
                }

                const modelName = 'onnx-community/whisper-tiny';

                const tokenizer = await AutoTokenizer.from_pretrained(modelName, { progress_callback });
                const processor = await AutoProcessor.from_pretrained(modelName, { progress_callback });

                // dtype 'q8' (INT8) é ideal para WASM SIMD offline com baixo consumo de RAM
                const model = await AutoModelForSpeechSeq2Seq.from_pretrained(modelName, {
                    dtype: 'q8',
                    device: 'wasm',
                    progress_callback
                });

                const pipeline = new AutomaticSpeechRecognitionPipeline({
                    tokenizer,
                    processor,
                    model,
                    task: 'transcribe'
                } as any);

                debugLog("✅ [Whisper Worker] Pipeline pronto para uso offline!");
                return pipeline;
            } catch (err) {
                console.warn("⚠️ [Whisper Worker] Falha ao carregar pipeline ASR:", err);
                throw err;
            }
    }
}

// Filtro anti-alucinação estático (criado uma vez, reutilizado)
const HALLUCINATION_PATTERNS = [
    /^m[uú]sica\.?$/i,
    /^obrigad[oa]\.?$/i,  
    /^tchau\.?$/i,
    /^legenda/i,
    /^subscri/i,
    /^subtitle/i,
    /^thank/i,
    /^you$/i,
    /^bye\.?$/i,
    /^the end\.?$/i,
    /^\.*$/,  // Apenas pontos
    /^(?:a|e|o|i|u)\.?$/i, // Uma única vogal
    /^\s*$/,  // Vazio ou só espaços
    /^\.\.\./, // Reticências
    /^music\.?$/i,
    /^\[.*\]$/,  // [Música], [Silencio], etc
    /^\(.*\)$/,  // (Música), (Silencio), etc
];

// Detecta loops de repetição (ex: "2, 1, 2, 1, 2, 1...")
function isRepetitionLoop(text: string): boolean {
    const clean = text.replace(/[\s.,;!?]+/g, '');
    for (let len = 1; len <= 6; len++) {
        if (clean.length < len * 4) continue;
        const pattern = clean.substring(0, len);
        const repeated = pattern.repeat(Math.ceil(clean.length / len)).substring(0, clean.length);
        let matches = 0;
        for (let i = 0; i < clean.length; i++) {
            if (clean[i] === repeated[i]) matches++;
        }
        if (matches / clean.length > 0.8) return true;
    }
    return false;
}

// Teto generoso: comando De-Para longo ("de reclassificação para oficina central")
// passa fácil de 55 caracteres e NÃO pode sumir em silêncio. Só descarta texto
// absurdamente longo, que é assinatura de alucinação, não de comando.
const MAX_TRANSCRIPT_LENGTH = 200;

// Frases-assinatura de alucinação de legenda/filme. Palavras comuns soltas
// ("quando", "sempre", "ainda", "fazer"...) NÃO entram: frase legítima do
// usuário pode contê-las e era descartada em silêncio.
const HALLUCINATION_PHRASES = [
    'você pode', 'voce pode', 'muito obrigado', 'inscreva-se',
    'se inscreva', 'ative o sininho', 'legendas por', 'transcrição por',
];

// Token com cara de código do pátio (151, 201b, tp01, p13, 65b, 2x5...)
const CODE_TOKEN = /\b(?:\d+[a-z]?|[a-z]{1,3}\d+[a-z]?)\b/i;

function isNaturalLanguageSentence(text: string): boolean {
    const lower = text.toLowerCase();
    // Se tem código do pátio, é comando — nunca descarta por frase feita.
    if (CODE_TOKEN.test(lower)) return false;
    return HALLUCINATION_PHRASES.some(phrase => lower.includes(phrase));
}

function normalizeAudioPeak(audio: Float32Array): Float32Array {
    let maxAbs = 0;
    for (let i = 0; i < audio.length; i++) {
        const abs = Math.abs(audio[i]);
        if (abs > maxAbs) maxAbs = abs;
    }
    if (maxAbs > 0.01 && maxAbs < 0.85) {
        const scale = 0.90 / maxAbs;
        const cappedScale = Math.min(scale, 5.0);
        for (let i = 0; i < audio.length; i++) {
            audio[i] = Math.max(-1, Math.min(1, audio[i] * cappedScale));
        }
    }
    return audio;
}

// Fila de transcrição: uma por vez. Sem isso, duas mensagens de áudio
// rodavam o pipeline em paralelo (RAM/CPU em dobro, respostas fora de ordem).
let transcriptionQueue: Promise<void> = Promise.resolve();

async function transcribe(event: any): Promise<void> {
    const { audio, language, requestId } = event.data || {};
    if (!audio) return;

    // Cálculo de energia para filtrar silêncio
    let sum = 0;
    for (let i = 0; i < audio.length; i++) {
        sum += audio[i] * audio[i];
    }
    const energy = Math.sqrt(sum / audio.length);
    debugLog(`⚡ [Whisper Worker] Recebidos ${audio.length} samples. Energia RMS: ${energy.toFixed(6)}`);

    // Filtro de energia mínima: se o áudio é puro silêncio/ruído, não processar.
    // O motivo vai junto pra UI dar o feedback certo ("não ouvi nada").
    if (energy < 0.004) {
        debugLog(`⚡ [Whisper Worker] Energia muito baixa (${energy.toFixed(6)}), descartando.`);
        self.postMessage({ type: 'RESULT', text: '', reason: 'no-speech', requestId });
        return;
    }

    try {
        const transcriber = await WhisperWorker.getInstance((progress: any) => {
            if (progress?.status === 'progress') {
                self.postMessage({ type: 'STATUS', status: 'loading', progress: progress.progress, requestId });
            }
        });

        self.postMessage({ type: 'STATUS', status: 'processing', requestId });

        // Normalizar amplitude do sinal de voz
        const normalizedAudio = normalizeAudioPeak(audio);

        const startTime = performance.now();

        // Geração via Pipeline (ASR). max_new_tokens generoso pra comando
        // De-Para longo não ser truncado no meio.
        const output = await transcriber(normalizedAudio, {
            language: language || 'portuguese',
            task: 'transcribe',
            chunk_length_s: 15,
            stride_length_s: 2,
            return_timestamps: false,
            max_new_tokens: 64,
            repetition_penalty: 1.5,
            no_repeat_ngram_size: 3,
            do_sample: false,
            num_beams: 1,
            generate_kwargs: {
                initial_prompt: RAILWAY_PROMPT
            }
        });

        const transcript = (output?.text || '').trim();
        const duration = ((performance.now() - startTime) / 1000).toFixed(2);

        debugLog(`✅ [Whisper Worker] Resultado bruto (${duration}s): "${transcript}"`);

        const isHallucination = HALLUCINATION_PATTERNS.some(pattern => pattern.test(transcript));
        const isLoop = isRepetitionLoop(transcript);
        const isTooLong = transcript.length > MAX_TRANSCRIPT_LENGTH;
        const isNaturalLanguage = isNaturalLanguageSentence(transcript);

        if (isHallucination || isLoop || isTooLong || isNaturalLanguage || transcript.length < 1) {
            debugLog(`⚠️ [Whisper Worker] Alucinação filtrada: "${transcript.substring(0, 60)}"`);
            // reason 'not-understood': UI avisa em vez de ficar muda.
            self.postMessage({ type: 'RESULT', text: '', reason: 'not-understood', requestId });
        } else {
            debugLog(`✅ [Whisper Worker] Transcrição Offline: "${transcript}" (${duration}s)`);
            self.postMessage({ type: 'RESULT', text: transcript, requestId });
        }

        if (output) output.text = null;

    } catch (error: any) {
        console.warn("⚠️ [Whisper Worker] Erro na transcrição:", error);
        // Código estável, não mensagem crua em inglês pra tela do usuário.
        self.postMessage({ type: 'ERROR', error: 'model-error', requestId });
    }
}

self.onmessage = async (event) => {
    const { type } = event.data || {};

    if (type === 'PRELOAD') {
        try {
            await WhisperWorker.getInstance((progress: any) => {
                self.postMessage({
                    type: 'PRELOAD_PROGRESS',
                    file: progress?.file,
                    progress: progress?.progress || 100,
                    status: progress?.status
                });
            });
            self.postMessage({ type: 'PRELOAD_DONE' });
        } catch (error: any) {
            self.postMessage({ type: 'PRELOAD_ERROR', error: 'model-load-failed' });
        }
        return;
    }

    // Enfileira mantendo a ordem; erro de uma não trava a fila.
    transcriptionQueue = transcriptionQueue
        .then(() => transcribe(event))
        .catch(() => {});
};
