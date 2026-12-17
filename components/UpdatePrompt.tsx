import React, { useEffect, useState } from 'react';

interface UpdatePromptProps {
    offlineReady: boolean;
    needRefresh: boolean;
    onUpdate: () => void;
    onClose: () => void;
}

/**
 * Toast do Service Worker (registerType 'prompt': nunca recarrega sozinho
 * no meio do uso).
 * - needRefresh: nova versão esperando; ATUALIZAR chama onUpdate
 *   (updateServiceWorker(true) no App), DEPOIS dispensa nesta sessão.
 * - offlineReady (primeira instalação do SW): aviso curto e discreto de
 *   que o app já abre offline; some sozinho em 4s sem tocar no estado do
 *   App (onClose é só do needRefresh).
 * Posição bottom-6/right-6 ganha safe-area via index.css; a largura é
 * limitada à viewport pra não cortar em 360px.
 */
export const UpdatePrompt: React.FC<UpdatePromptProps> = React.memo(({
    offlineReady,
    needRefresh,
    onUpdate,
    onClose,
}) => {
    const [offlineToastDismissed, setOfflineToastDismissed] = useState(false);

    useEffect(() => {
        if (!offlineReady || needRefresh) return;
        const timer = window.setTimeout(() => setOfflineToastDismissed(true), 4000);
        return () => window.clearTimeout(timer);
    }, [offlineReady, needRefresh]);

    if (needRefresh) {
        return (
            <div
                role="alertdialog"
                aria-label="Nova versão disponível"
                className="fixed bottom-6 right-6 z-[9999] animate-slide-up w-[calc(100dvw-3rem)] max-w-xs"
            >
                <div className="bg-gradient-to-r from-purple-900/95 to-indigo-900/95 backdrop-blur-lg border border-purple-500/40 rounded-2xl p-4 shadow-2xl shadow-purple-900/30">
                    <div className="flex items-start gap-3">
                        <div className="flex-shrink-0 w-11 h-11 rounded-full bg-purple-500/20 border border-purple-400/30 flex items-center justify-center">
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-purple-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                            </svg>
                        </div>
                        <div className="flex-1 min-w-0">
                            <p className="text-white text-sm font-semibold mb-1">Nova versão disponível</p>
                            <p className="text-purple-200/70 text-xs leading-relaxed mb-3">
                                Atualize quando quiser — nada recarrega no meio do uso.
                            </p>
                            <div className="flex gap-2">
                                <button
                                    type="button"
                                    onClick={onUpdate}
                                    className="min-h-[44px] px-4 py-2 rounded-lg bg-purple-500 hover:bg-purple-400 text-white text-xs font-bold transition-colors active:scale-95"
                                >
                                    ATUALIZAR
                                </button>
                                <button
                                    type="button"
                                    onClick={onClose}
                                    className="min-h-[44px] px-4 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-purple-200 text-xs font-medium transition-colors"
                                >
                                    DEPOIS
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    if (offlineReady && !offlineToastDismissed) {
        return (
            <div
                role="status"
                className="fixed bottom-6 right-6 z-[9999] animate-slide-up w-[calc(100dvw-3rem)] max-w-xs"
            >
                <button
                    type="button"
                    onClick={() => setOfflineToastDismissed(true)}
                    className="w-full min-h-[44px] text-left bg-emerald-900/90 backdrop-blur-lg border border-emerald-500/40 rounded-2xl px-4 py-3 shadow-2xl shadow-emerald-900/30"
                >
                    <span className="block text-white text-sm font-semibold">Pronto para usar offline</span>
                    <span className="block text-emerald-200/70 text-xs mt-0.5">O aplicativo já abre sem internet neste aparelho.</span>
                </button>
            </div>
        );
    }

    return null;
});

UpdatePrompt.displayName = 'UpdatePrompt';
