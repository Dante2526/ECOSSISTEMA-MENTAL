import React, { useEffect, useMemo, useState } from 'react';

export interface VoiceTestPhrase {
    id: string;
    /** O que falar. */
    phrase: string;
    /** Trechos aceitos no transcript/corrigido pra contar acerto automático. */
    expectAny: string[];
    kind: string;
}

/** Frases reais do catálogo: código, De-Para, onde estou, tour, palavra única. */
export const VOICE_TEST_PHRASES: VoiceTestPhrase[] = [
    { id: 'tp01', phrase: 'TP zero um', expectAny: ['tp01', 'tp1'], kind: 'código' },
    { id: 'l151', phrase: 'cento e cinquenta e um', expectAny: ['151'], kind: 'código por extenso' },
    { id: 'l201b', phrase: 'dois zero um bê', expectAny: ['201b'], kind: 'código' },
    { id: 'l167', phrase: 'um meia sete', expectAny: ['167'], kind: 'código' },
    { id: 'p13', phrase: 'P treze', expectAny: ['p13'], kind: 'código' },
    { id: 'oficina', phrase: 'oficina', expectAny: ['oficina'], kind: 'palavra única' },
    { id: 'freio', phrase: 'freio', expectAny: ['freio'], kind: 'palavra única' },
    { id: 'passageiro', phrase: 'passageiro', expectAny: ['passageiro'], kind: 'palavra única' },
    { id: 'reclass', phrase: 'reclassificação', expectAny: ['reclassifica'], kind: 'nome' },
    { id: 'depara', phrase: 'de cento e cinquenta e um para dois zero um bê', expectAny: ['151', '201b'], kind: 'De-Para' },
    { id: 'onde', phrase: 'onde estou', expectAny: ['onde estou'], kind: 'onde estou' },
    { id: 'tour', phrase: 'vamos para a oficina', expectAny: ['oficina'], kind: 'tour' },
];

export interface VoiceTestResult {
    phraseId: string;
    mode: 'online' | 'offline';
    transcript: string;
    ok: boolean;
    latencyMs: number | null;
    at: number;
}

const STORAGE_KEY = 'voiceTestResults.v1';

export function loadVoiceTestResults(): VoiceTestResult[] {
    try {
        const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch (_) { return []; }
}

export function saveVoiceTestResult(result: VoiceTestResult): VoiceTestResult[] {
    const next = [...loadVoiceTestResults(), result].slice(-200);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch (_) {}
    return next;
}

interface Props {
    isOpen: boolean;
    onClose: () => void;
    voiceMode: 'online' | 'offline';
    isListening: boolean;
    isProcessing: boolean;
    /** Começa a escuta pra frase; App intercepta o resultado e grava. */
    onSpeakPhrase: (phrase: VoiceTestPhrase) => void;
    /** Último resultado gravado (App avisa pra recarregar a lista). */
    resultsVersion: number;
}

/**
 * Bateria de teste de voz no aparelho: uma mão, botões grandes, online e
 * offline separados, resultado guardado local pra mostrar depois.
 */
export const VoiceTestPanel: React.FC<Props> = ({
    isOpen, onClose, voiceMode, isListening, isProcessing, onSpeakPhrase, resultsVersion,
}) => {
    const [results, setResults] = useState<VoiceTestResult[]>(() => loadVoiceTestResults());
    const [copied, setCopied] = useState(false);

    useEffect(() => {
        if (isOpen) setResults(loadVoiceTestResults());
    }, [isOpen, resultsVersion]);

    const summary = useMemo(() => {
        const byMode = (mode: 'online' | 'offline') => {
            const list = results.filter(r => r.mode === mode);
            const ok = list.filter(r => r.ok).length;
            const lat = list.map(r => r.latencyMs).filter((v): v is number => v != null);
            const avg = lat.length ? Math.round(lat.reduce((a, b) => a + b, 0) / lat.length) : null;
            return { total: list.length, ok, avg };
        };
        return { online: byMode('online'), offline: byMode('offline') };
    }, [results]);

    if (!isOpen) return null;

    const lastFor = (phraseId: string) =>
        [...results].reverse().find(r => r.phraseId === phraseId && r.mode === voiceMode);

    const copySummary = async () => {
        const lines = [
            `Teste de voz Ecossistema Mental — ${new Date().toLocaleString('pt-BR')}`,
            `Online: ${summary.online.ok}/${summary.online.total} acertos${summary.online.avg != null ? `, latência média ${summary.online.avg}ms` : ''}`,
            `Offline: ${summary.offline.ok}/${summary.offline.total} acertos${summary.offline.avg != null ? `, latência média ${summary.offline.avg}ms` : ''}`,
            ...results.slice(-30).map(r =>
                `- [${r.mode}] ${r.phraseId}: ${r.ok ? 'OK' : 'ERRO'} "${r.transcript}"${r.latencyMs != null ? ` ${r.latencyMs}ms` : ''}`),
        ];
        try {
            await navigator.clipboard.writeText(lines.join('\n'));
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch (_) { /* clipboard indisponível: resumo segue na tela */ }
    };

    return (
        <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/70 sm:items-center" role="dialog" aria-label="Teste de voz">
            <div
                className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-cyan-400/40 bg-[#0b0618] p-4 text-white sm:rounded-3xl"
                style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 1rem)' }}
            >
                <div className="mb-2 flex items-center justify-between gap-3">
                    <h2 className="text-lg font-bold">Teste de voz</h2>
                    <span className={`rounded-full px-3 py-1 text-xs font-bold ${voiceMode === 'online' ? 'bg-emerald-500/25 text-emerald-200' : 'bg-amber-500/25 text-amber-200'}`}>
                        VOZ {voiceMode.toUpperCase()}
                    </span>
                    <button onClick={onClose} aria-label="Fechar teste de voz"
                        className="min-h-[44px] min-w-[44px] rounded-full border border-white/30 text-lg font-bold active:bg-white/15">✕</button>
                </div>
                <p className="mb-3 text-sm text-white/70">
                    Toque em <b>Falar</b>, diga a frase e veja o acerto. Pra testar offline, ligue o modo avião.
                    Resultado fica guardado neste aparelho.
                </p>
                <div className="mb-3 grid grid-cols-2 gap-2 text-center text-sm">
                    <div className="rounded-xl bg-white/5 p-2">
                        Online<br /><b>{summary.online.ok}/{summary.online.total}</b>
                        {summary.online.avg != null && <span className="text-white/60"> · {summary.online.avg}ms</span>}
                    </div>
                    <div className="rounded-xl bg-white/5 p-2">
                        Offline<br /><b>{summary.offline.ok}/{summary.offline.total}</b>
                        {summary.offline.avg != null && <span className="text-white/60"> · {summary.offline.avg}ms</span>}
                    </div>
                </div>
                <div className="flex flex-col gap-2">
                    {VOICE_TEST_PHRASES.map(phrase => {
                        const last = lastFor(phrase.id);
                        return (
                            <div key={phrase.id} className="flex items-center gap-3 rounded-xl bg-white/5 p-2">
                                <div className="min-w-0 flex-1">
                                    <div className="truncate text-base font-bold">“{phrase.phrase}”</div>
                                    <div className="text-xs text-white/55">
                                        {phrase.kind}
                                        {last && <> · {last.ok ? '✅' : '❌'} “{last.transcript}”{last.latencyMs != null ? ` · ${last.latencyMs}ms` : ''}</>}
                                    </div>
                                </div>
                                <button
                                    onClick={() => onSpeakPhrase(phrase)}
                                    disabled={isListening || isProcessing}
                                    className="min-h-[52px] shrink-0 rounded-xl border border-cyan-400/70 bg-cyan-500/20 px-4 text-base font-bold disabled:opacity-40 active:bg-cyan-500/40"
                                >
                                    {isListening ? 'Ouvindo…' : isProcessing ? '…' : '🎤 Falar'}
                                </button>
                            </div>
                        );
                    })}
                </div>
                <div className="mt-4 flex gap-3">
                    <button onClick={copySummary}
                        className="min-h-[52px] flex-1 rounded-xl border border-purple-400/70 bg-purple-500/20 px-4 text-base font-bold active:bg-purple-500/40">
                        {copied ? 'Copiado ✓' : 'Copiar resumo'}
                    </button>
                    <button
                        onClick={() => { try { localStorage.removeItem(STORAGE_KEY); } catch (_) {} setResults([]); }}
                        className="min-h-[52px] rounded-xl border border-white/30 bg-white/5 px-4 text-base font-bold active:bg-white/15">
                        Limpar
                    </button>
                </div>
            </div>
        </div>
    );
};
