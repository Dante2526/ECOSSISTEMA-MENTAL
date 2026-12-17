import React from 'react';

interface ErrorBoundaryProps {
    children: React.ReactNode;
    /** Rótulo opcional pra identificar a área no log (ex.: "app", "modal-3d"). */
    label?: string;
}

interface ErrorBoundaryState {
    hasError: boolean;
    isChunkError: boolean;
}

const CHUNK_RELOAD_FLAG = 'ecossistema-mental:chunk-reload-attempted';

/**
 * Erro de chunk (deploy novo + aba velha / SW antigo): o arquivo JS que a
 * página pede não existe mais no servidor. Recarregar resolve; qualquer
 * outro erro, não.
 */
const isChunkLoadError = (error: unknown): boolean => {
    const message = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? '');
    return /ChunkLoadError|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(message);
};

/**
 * Nunca tela branca: qualquer erro de renderização vira uma tela de
 * recuperação em pt-BR com recarregar / tentar de novo. Estilo inline de
 * propósito — se o erro for no CSS/bundle de estilos, o fallback continua
 * legível. Uso: <ErrorBoundary><App /></ErrorBoundary> (já montado no
 * index.tsx; pode envolver também áreas isoladas, ex.: simulação 3D).
 */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
    state: ErrorBoundaryState = { hasError: false, isChunkError: false };

    static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
        return { hasError: true, isChunkError: isChunkLoadError(error) };
    }

    componentDidCatch(error: Error, info: React.ErrorInfo) {
        console.error(`[ErrorBoundary${this.props.label ? `:${this.props.label}` : ''}]`, error, info.componentStack);

        // Chunk velho pós-deploy: recarrega UMA vez sozinho (a flag em
        // sessionStorage impede loop se o problema persistir).
        if (isChunkLoadError(error)) {
            try {
                if (!sessionStorage.getItem(CHUNK_RELOAD_FLAG)) {
                    sessionStorage.setItem(CHUNK_RELOAD_FLAG, '1');
                    window.location.reload();
                }
            } catch {
                // sessionStorage indisponível: fica o botão manual abaixo.
            }
        }
    }

    private handleRetry = () => {
        this.setState({ hasError: false, isChunkError: false });
    };

    private handleReload = () => {
        window.location.reload();
    };

    render() {
        if (!this.state.hasError) return this.props.children;

        return (
            <div
                role="alert"
                style={{
                    minHeight: '100dvh',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: 'radial-gradient(ellipse at center, #1a0b2e 0%, #000000 100%)',
                    color: '#ffffff',
                    fontFamily: "'Exo 2', system-ui, sans-serif",
                    padding: 'max(1.5rem, env(safe-area-inset-top)) max(1.5rem, env(safe-area-inset-right)) max(1.5rem, env(safe-area-inset-bottom)) max(1.5rem, env(safe-area-inset-left))',
                    boxSizing: 'border-box',
                    textAlign: 'center',
                }}
            >
                <div style={{ maxWidth: '26rem', width: '100%' }}>
                    <div style={{ fontSize: '2.5rem', marginBottom: '1rem' }} aria-hidden="true">🛰️</div>
                    <h1 style={{ fontSize: '1.375rem', fontWeight: 700, margin: '0 0 0.75rem' }}>
                        {this.state.isChunkError ? 'Nova versão no ar' : 'Algo saiu da órbita'}
                    </h1>
                    <p style={{ color: 'rgba(233, 213, 255, 0.8)', fontSize: '0.9375rem', lineHeight: 1.55, margin: '0 0 1.75rem' }}>
                        {this.state.isChunkError
                            ? 'O aplicativo foi atualizado enquanto esta tela estava aberta. Recarregue para continuar de onde parou.'
                            : 'Ocorreu um erro inesperado. Seus dados salvos neste aparelho continuam aqui — recarregue a página para continuar.'}
                    </p>
                    <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center', flexWrap: 'wrap' }}>
                        <button
                            type="button"
                            onClick={this.handleReload}
                            style={{
                                minHeight: '44px',
                                padding: '0.75rem 1.5rem',
                                borderRadius: '0.75rem',
                                border: 'none',
                                background: '#a855f7',
                                color: '#ffffff',
                                fontWeight: 700,
                                fontSize: '0.9375rem',
                                cursor: 'pointer',
                            }}
                        >
                            Recarregar
                        </button>
                        {!this.state.isChunkError && (
                            <button
                                type="button"
                                onClick={this.handleRetry}
                                style={{
                                    minHeight: '44px',
                                    padding: '0.75rem 1.5rem',
                                    borderRadius: '0.75rem',
                                    border: '1px solid rgba(168, 85, 247, 0.5)',
                                    background: 'rgba(255, 255, 255, 0.08)',
                                    color: '#e9d5ff',
                                    fontWeight: 600,
                                    fontSize: '0.9375rem',
                                    cursor: 'pointer',
                                }}
                            >
                                Tentar de novo
                            </button>
                        )}
                    </div>
                </div>
            </div>
        );
    }
}

export default ErrorBoundary;
