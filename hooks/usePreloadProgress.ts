import { useState, useEffect, useRef, useCallback } from 'react';
import { OrbitalSystem } from '../types';
import { whisperWorkerManager, WhisperWorkerMessage } from '../services/whisperWorkerManager';

export interface PreloadProgress {
    totalItems: number;
    completedItems: number;
    percentage: number;
    isFinished: boolean;
    /** true quando algo falhou e ainda NÃO está pronto offline. */
    failed: boolean;
    statusText: string;
    retry: () => void;
}

const CACHE_FLAG = 'ecossistema_offline_ready_v3';
const LEGACY_CACHE_FLAG = 'ecossistema_offline_ready_v2';
/** Flag velha não prova nada: revalida contra o cache/modelo de verdade. */
const FLAG_MAX_AGE_MS = 25 * 24 * 60 * 60 * 1000;

interface OfflineReadyFlag {
    verifiedAt: number;
    model: boolean;
    imagesOk: number;
    imagesTotal: number;
}

function readFlag(): OfflineReadyFlag | null {
    try {
        const raw = localStorage.getItem(CACHE_FLAG);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed.verifiedAt !== 'number' || parsed.model !== true) return null;
        return parsed as OfflineReadyFlag;
    } catch (_) {
        return null;
    }
}

function writeFlag(flag: OfflineReadyFlag) {
    try { localStorage.setItem(CACHE_FLAG, JSON.stringify(flag)); } catch (_) {}
}

function clearFlag() {
    try {
        localStorage.removeItem(CACHE_FLAG);
        localStorage.removeItem(LEGACY_CACHE_FLAG);
    } catch (_) {}
}

/** Prova real de modelo em cache (Cache API), não só flag gravada. */
async function modelInCache(): Promise<boolean> {
    try {
        if (!('caches' in window)) return false;
        const names = await caches.keys();
        for (const name of names) {
            const cache = await caches.open(name);
            const keys = await cache.keys();
            if (keys.some(req => /whisper-tiny|onnx-community/i.test(req.url))) return true;
        }
        return false;
    } catch (_) {
        return false;
    }
}

async function preloadImageToCache(url: string): Promise<boolean> {
    try {
        if ('caches' in window) {
            const cache = await caches.open('local-railway-assets-cache');
            const cached = await cache.match(url);
            if (cached) return true;
            const response = await fetch(url);
            if (!response.ok) return false; // imagem que falhou NÃO conta como baixada
            await cache.put(url, response);
            return true;
        }
        throw new Error('Cache API não suportado');
    } catch (_) {
        return new Promise<boolean>((resolve) => {
            const img = new Image();
            img.onload = () => resolve(true);
            img.onerror = () => resolve(false);
            img.src = url;
        });
    }
}

/**
 * Dono ÚNICO do pré-carregamento offline (modelo Whisper + imagens).
 * Só declara "100% offline" com prova: PRELOAD_DONE do worker (modelo
 * carregou de verdade) E todas as imagens em cache. Falha não completa
 * a barrinha — marca failed, rebaixa flag mentirosa e tenta de novo
 * quando a rede voltar (ou pelo retry manual).
 */
export const usePreloadProgress = (systems: OrbitalSystem[]): PreloadProgress => {
    const [progress, setProgress] = useState<Omit<PreloadProgress, 'retry'>>({
        totalItems: 0,
        completedItems: 0,
        percentage: 0,
        isFinished: false,
        failed: false,
        statusText: '',
    });
    const runGenRef = useRef(0);
    const urlsKeyRef = useRef('');
    const failedRef = useRef(false);
    const systemsRef = useRef(systems);
    systemsRef.current = systems;

    const run = useCallback(async (gen: number) => {
        const isCurrent = () => runGenRef.current === gen;
        const currentSystems = systemsRef.current;

        const urlsToCache = new Set<string>(['/images/MINHA-LOGO.svg', '/images/Layout-1-page-0001.webp']);
        currentSystems.forEach(system => {
            if (system.iconUrl) urlsToCache.add(system.iconUrl);
            (system.modalUrls || []).forEach(url => urlsToCache.add(url));
        });
        const urls = Array.from(urlsToCache);
        const WHISPER_WEIGHT = 70;
        const total = urls.length + WHISPER_WEIGHT;

        let imagesOk = 0;
        let imagesSettled = 0;
        let whisperWeightDone = 0;
        let modelDone = false;
        let modelFailed = false;

        const publish = () => {
            if (!isCurrent()) return;
            const completed = imagesOk + whisperWeightDone;
            const settled = imagesSettled >= urls.length && (modelDone || modelFailed);
            const allOk = modelDone && imagesOk >= urls.length;
            const failed = settled && !allOk;
            failedRef.current = failed;
            const percentage = allOk ? 100 : Math.min(99, Math.floor((completed / total) * 100));
            setProgress({
                totalItems: total,
                completedItems: completed,
                percentage,
                isFinished: allOk,
                failed,
                statusText: allOk
                    ? '✅ Sistema 100% para uso offline!'
                    : failed
                        ? modelFailed
                            ? '⚠️ IA offline ainda não baixada. Tentaremos de novo com internet.'
                            : '⚠️ Algumas imagens ainda não baixaram para uso offline.'
                        : `Baixando para uso offline: ${percentage}%`,
            });
            if (allOk) {
                writeFlag({ verifiedAt: Date.now(), model: true, imagesOk, imagesTotal: urls.length });
            } else if (failed) {
                clearFlag(); // nunca manter "pronto" sem prova
            }
        };

        // Flag existente só vale se recente E modelo provado em cache.
        // Mesmo assim o worker confirma carregando (PRELOAD_DONE) nesta sessão.
        const flag = readFlag();
        const flagFresh = !!flag && (Date.now() - flag.verifiedAt) < FLAG_MAX_AGE_MS;
        if (flag && !flagFresh) clearFlag();
        if (flagFresh && !(await modelInCache()) && !navigator.onLine) {
            // Flag dizia pronto, cache não tem modelo e não há rede: rebaixa.
            clearFlag();
        }
        if (!isCurrent()) return;
        publish();

        // Imagens em lotes de 5, com cancelamento por geração.
        const loadImages = async () => {
            for (let i = 0; i < urls.length; i += 5) {
                if (!isCurrent()) return;
                const batch = urls.slice(i, i + 5);
                await Promise.all(batch.map(async (url) => {
                    const ok = await preloadImageToCache(url);
                    if (!isCurrent()) return;
                    imagesSettled++;
                    if (ok) imagesOk++;
                    publish();
                }));
                await new Promise(r => setTimeout(r, 50));
            }
        };

        // Modelo via worker compartilhado (carregamento serializado lá dentro).
        const modelPromise = new Promise<void>((resolve) => {
            let settled = false;
            const finish = () => {
                if (settled) return;
                settled = true;
                unsubscribe();
                resolve();
            };
            let unsubscribe: () => void = () => {};
            unsubscribe = whisperWorkerManager.subscribe((data: WhisperWorkerMessage) => {
                if (!isCurrent()) { finish(); return; }
                if (data.type === 'PRELOAD_PROGRESS' && typeof data.progress === 'number') {
                    whisperWeightDone = Math.max(whisperWeightDone, (Math.min(100, data.progress) / 100) * WHISPER_WEIGHT);
                    publish();
                } else if (data.type === 'PRELOAD_DONE') {
                    modelDone = true;
                    whisperWeightDone = WHISPER_WEIGHT;
                    publish();
                    finish();
                } else if (data.type === 'PRELOAD_ERROR') {
                    modelFailed = true;
                    publish();
                    finish();
                }
            });
            whisperWorkerManager.preload();
        });

        await Promise.all([loadImages(), modelPromise]);
        if (isCurrent()) publish();
    }, []);

    const retry = useCallback(() => {
        failedRef.current = false;
        const gen = ++runGenRef.current;
        void run(gen);
    }, [run]);

    // Roda quando o conjunto de URLs muda de verdade — não a cada render/save.
    useEffect(() => {
        const urls = new Set<string>();
        systems.forEach(system => {
            if (system.iconUrl) urls.add(system.iconUrl);
            (system.modalUrls || []).forEach(url => urls.add(url));
        });
        const key = Array.from(urls).sort().join('|');
        if (key === urlsKeyRef.current) return;
        urlsKeyRef.current = key;
        const gen = ++runGenRef.current;
        const timer = setTimeout(() => { void run(gen); }, 500);
        return () => clearTimeout(timer);
    }, [systems, run]);

    // Rede voltou e algo tinha falhado: tenta de novo sozinho.
    useEffect(() => {
        const onOnline = () => {
            if (failedRef.current) retry();
        };
        window.addEventListener('online', onOnline);
        return () => window.removeEventListener('online', onOnline);
    }, [retry]);

    // Desmontar cancela a rodada (timers/lotes checam a geração).
    useEffect(() => () => { runGenRef.current++; }, []);

    return { ...progress, retry };
};
