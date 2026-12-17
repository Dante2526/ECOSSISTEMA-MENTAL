import React, { useCallback, useEffect, useRef, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const DISMISS_KEY = 'ecossistema-mental:install-prompt-dismissed-at';
/** Depois de dispensar, só volta a sugerir instalação após 14 dias. */
const DISMISS_COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;
/** Não compete com a primeira tela: espera o usuário se situar. */
const SHOW_DELAY_MS = 5000;

/**
 * Pede armazenamento persistente (protege cache do modelo offline, imagens
 * e dados locais da limpeza automática do navegador). Só faz sentido após
 * instalação/engajamento — o Chrome decide por heurística e nega pedido
 * frio. Retorna se ficou persistente; nunca lança.
 */
export async function requestPersistentStorage(): Promise<boolean> {
    try {
        if (!navigator.storage?.persist) return false;
        if (await navigator.storage.persisted()) return true;
        return await navigator.storage.persist();
    } catch {
        return false;
    }
}

const isStandalone = (): boolean =>
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;

const isIosSafari = (): boolean => {
    const ua = navigator.userAgent;
    const isIos = /iPad|iPhone|iPod/.test(ua) ||
        // iPad moderno se apresenta como Mac com toque.
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    // Chrome/Firefox/Edge no iOS não instalam PWA pela tela inicial do Safari.
    return isIos && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
};

const wasDismissedRecently = (): boolean => {
    try {
        const at = Number(localStorage.getItem(DISMISS_KEY));
        return Number.isFinite(at) && at > 0 && Date.now() - at < DISMISS_COOLDOWN_MS;
    } catch {
        return false;
    }
};

const rememberDismissal = () => {
    try {
        localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
        // Sem localStorage, o prompt só some nesta sessão mesmo.
    }
};

/**
 * Convite discreto pra instalar o app. Sem props: montar uma vez no App.
 * - Chrome/Android/desktop: usa o beforeinstallprompt nativo.
 * - Safari iOS (sem esse evento): instrução curta de Compartilhar →
 *   Adicionar à Tela de Início.
 * - Some se já estiver instalado (standalone), se dispensado há menos de
 *   14 dias, ou após instalar. Ao instalar, pede storage.persist().
 */
export const InstallPrompt: React.FC = React.memo(() => {
    const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
    const [visible, setVisible] = useState(false);
    const [iosHint, setIosHint] = useState(false);
    const showTimerRef = useRef<number | null>(null);

    const scheduleShow = useCallback(() => {
        if (showTimerRef.current !== null) return;
        showTimerRef.current = window.setTimeout(() => setVisible(true), SHOW_DELAY_MS);
    }, []);

    useEffect(() => {
        if (isStandalone()) {
            // Já instalado: momento certo de proteger o armazenamento.
            void requestPersistentStorage();
            return;
        }
        if (wasDismissedRecently()) return;

        const onBeforeInstallPrompt = (event: Event) => {
            event.preventDefault();
            setDeferredPrompt(event as BeforeInstallPromptEvent);
            scheduleShow();
        };
        const onAppInstalled = () => {
            setVisible(false);
            setDeferredPrompt(null);
            try { localStorage.removeItem(DISMISS_KEY); } catch { /* ok */ }
            void requestPersistentStorage();
        };

        window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
        window.addEventListener('appinstalled', onAppInstalled);

        if (isIosSafari()) {
            setIosHint(true);
            scheduleShow();
        }

        return () => {
            window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
            window.removeEventListener('appinstalled', onAppInstalled);
            if (showTimerRef.current !== null) window.clearTimeout(showTimerRef.current);
        };
    }, [scheduleShow]);

    const handleDismiss = useCallback(() => {
        rememberDismissal();
        setVisible(false);
    }, []);

    const handleInstall = useCallback(async () => {
        if (!deferredPrompt) return;
        setVisible(false);
        try {
            await deferredPrompt.prompt();
            const { outcome } = await deferredPrompt.userChoice;
            if (outcome === 'accepted') {
                void requestPersistentStorage();
            } else {
                rememberDismissal();
            }
        } catch (error) {
            console.warn('[InstallPrompt] prompt de instalação falhou:', error);
        } finally {
            setDeferredPrompt(null);
        }
    }, [deferredPrompt]);

    if (!visible || (!deferredPrompt && !iosHint)) return null;

    return (
        <div
            role="dialog"
            aria-label="Instalar o Ecossistema Mental"
            className="fixed left-1/2 -translate-x-1/2 z-[70] w-[calc(100dvw-2rem)] max-w-sm animate-slide-up"
            style={{ bottom: 'calc(5.5rem + env(safe-area-inset-bottom, 0px))' }}
        >
            <div className="bg-gradient-to-r from-purple-900/95 to-indigo-900/95 backdrop-blur-lg border border-purple-500/40 rounded-2xl p-4 shadow-2xl shadow-purple-900/30">
                <div className="flex items-start gap-3">
                    <img
                        src="/icons/icon-192.png"
                        alt=""
                        width={44}
                        height={44}
                        loading="lazy"
                        decoding="async"
                        className="flex-shrink-0 w-11 h-11 rounded-xl"
                    />
                    <div className="flex-1 min-w-0">
                        <p className="text-white text-sm font-semibold mb-1">Instalar o Ecossistema Mental</p>
                        <p className="text-purple-200/70 text-xs leading-relaxed mb-3">
                            {iosHint && !deferredPrompt
                                ? 'Toque em Compartilhar e depois em “Adicionar à Tela de Início” para abrir como aplicativo, inclusive offline.'
                                : 'Abra como aplicativo na tela inicial, em tela cheia e com acesso offline.'}
                        </p>
                        <div className="flex gap-2">
                            {deferredPrompt && (
                                <button
                                    type="button"
                                    onClick={handleInstall}
                                    className="min-h-[44px] px-4 py-2 rounded-lg bg-purple-500 hover:bg-purple-400 text-white text-xs font-bold transition-colors active:scale-95"
                                >
                                    INSTALAR
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={handleDismiss}
                                className="min-h-[44px] px-4 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-purple-200 text-xs font-medium transition-colors"
                            >
                                {deferredPrompt ? 'AGORA NÃO' : 'ENTENDI'}
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
});

InstallPrompt.displayName = 'InstallPrompt';

export default InstallPrompt;
