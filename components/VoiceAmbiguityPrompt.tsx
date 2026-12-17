import React from 'react';

export interface AmbiguityOption {
    systemId: string;
    label: string;
}

interface Props {
    options: [AmbiguityOption, AmbiguityOption];
    onChoose: (option: AmbiguityOption) => void;
    onDismiss: () => void;
    onAnswerByVoice: () => void;
}

/**
 * Empate nunca vira chute: pergunta com botões grandes (uma mão, luva)
 * e resposta por voz ("primeiro"/"segundo", "sim"/"não").
 */
export const VoiceAmbiguityPrompt: React.FC<Props> = ({ options, onChoose, onDismiss, onAnswerByVoice }) => (
    <div
        role="alertdialog"
        aria-live="assertive"
        aria-label={`Você quis dizer ${options[0].label} ou ${options[1].label}?`}
        className="fixed inset-x-3 z-[70] mx-auto max-w-md rounded-2xl border border-amber-400/60 bg-black/90 p-4 text-white shadow-2xl backdrop-blur"
        style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 6.5rem)' }}
    >
        <p className="mb-3 text-center text-base font-bold">
            Você quis dizer…?
        </p>
        <div className="flex flex-col gap-3">
            {options.map((option, index) => (
                <button
                    key={option.systemId}
                    onClick={() => onChoose(option)}
                    className="min-h-[56px] w-full rounded-xl border border-cyan-400/70 bg-cyan-500/15 px-4 py-3 text-left text-base font-bold active:bg-cyan-500/35"
                >
                    <span className="mr-2 text-cyan-300">{index === 0 ? '1' : '2'}</span>
                    {option.label}
                </button>
            ))}
            <div className="flex gap-3">
                <button
                    onClick={onAnswerByVoice}
                    className="min-h-[52px] flex-1 rounded-xl border border-purple-400/70 bg-purple-500/20 px-4 py-3 text-base font-bold active:bg-purple-500/40"
                >
                    🎤 Responder por voz
                </button>
                <button
                    onClick={onDismiss}
                    className="min-h-[52px] rounded-xl border border-white/30 bg-white/5 px-4 py-3 text-base font-bold active:bg-white/15"
                >
                    Cancelar
                </button>
            </div>
            <p className="text-center text-xs text-white/60">Diga “primeiro” ou “segundo”</p>
        </div>
    </div>
);
