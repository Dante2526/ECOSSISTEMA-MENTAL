import React, { useState, useEffect, useCallback, useRef, memo, useMemo, forwardRef, useImperativeHandle } from 'react';
import { OrbitalSystem as OrbitalSystemType, Satellite, OrbitalSystemRef } from '../types';

// White/Monochrome Palette for Structure
const COLORS = [
    { name: 'white', hex: '#FFFFFF', shadow: 'rgba(255, 255, 255, 0.6)' },
    { name: 'silver', hex: '#E5E7EB', shadow: 'rgba(229, 231, 235, 0.6)' },
    { name: 'gray', hex: '#D1D5DB', shadow: 'rgba(209, 213, 219, 0.6)' },
];

const MainOrb = memo(({ isListening, isProcessing, onVoiceClick, voiceMode }: { isListening: boolean, isProcessing: boolean, onVoiceClick: () => void, voiceMode?: 'online' | 'offline' }) => (
    <div className="relative z-30 flex items-center justify-center">
        {/* Camada externa brilho extra de Voice Ativo */}
        {(isListening || isProcessing) && (
            <div className={`absolute inset-[-40px] rounded-full blur-xl animate-pulse pointer-events-none ${isProcessing ? 'bg-purple-500/20' : 'bg-cyan-500/20'}`}></div>
        )}

        {/* Orbe Central Principal */}
        <div
            data-interaction-target="main-orb"
            className={`relative w-[160px] h-[160px] md:w-[220px] md:h-[220px] rounded-full flex items-center justify-center cursor-pointer transition-all duration-500 transform-gpu
            border-[4px] ${(isListening || isProcessing) ? (isProcessing ? 'border-purple-400 shadow-[0_0_80px_rgba(168,85,247,0.8)]' : 'border-cyan-400 shadow-[0_0_80px_rgba(34,211,238,0.8)]') : 'border-gray-300 shadow-[0_0_50px_rgba(255,255,255,0.3)]'}
            bg-orange-500 hover:scale-[1.02] overflow-hidden group`}
            style={{ WebkitBackfaceVisibility: 'hidden', backfaceVisibility: 'hidden', transform: (isListening || isProcessing) ? 'translateZ(0) scale(1.08)' : 'translateZ(0)' }}
            onClickCapture={(e) => {
                e.stopPropagation();
                onVoiceClick();
            }}
        >
            {/* Wrapper isolado para logo garantir recorte circular sempre e fixar layout box */}
            <div
                className={`relative w-full h-full bg-white rounded-full overflow-hidden transition-opacity duration-500 transform-gpu ${(isListening || isProcessing) ? 'opacity-80' : 'opacity-100'}`}
                style={{ WebkitBackfaceVisibility: 'hidden', backfaceVisibility: 'hidden', transform: 'translateZ(0)' }}
            >
                <img
                    src="/images/MINHA-LOGO.svg"
                    onError={(e) => { e.currentTarget.src = '/images/MINHA-LOGO.png'; }}
                    alt="KAIZEN POR: NAYLAN"
                    loading="eager"
                    decoding="async"
                    fetchPriority="high"
                    className="w-full h-full object-cover rounded-full pointer-events-none select-none transform-gpu"
                    draggable="false"
                />
            </div>

            {/* Ícone de Microfone / Processamento */}
            {isListening && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/40 backdrop-blur-[2px] z-10">
                    <div className="w-16 h-16 rounded-full bg-cyan-500/30 flex items-center justify-center mb-2 animate-pulse">
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8 text-cyan-300 animate-bounce" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
                        </svg>
                    </div>
                    <span className="text-cyan-300 font-bold tracking-widest text-xs md:text-sm animate-pulse shadow-black">OUVINDO{voiceMode ? ` • ${voiceMode.toUpperCase()}` : ''}</span>
                </div>
            )}

            {isProcessing && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/60 backdrop-blur-[2px] z-10">
                    <div className="w-16 h-16 rounded-full border-4 border-purple-500 border-t-transparent animate-spin mb-2"></div>
                    <span className="text-purple-300 font-bold tracking-widest text-xs md:text-sm animate-pulse">PROCESSANDO...{voiceMode ? ` ${voiceMode.toUpperCase()}` : ''}</span>
                </div>
            )}
        </div>

        {/* Indicador discreto de modo de voz (online/offline) */}
        {voiceMode && !isListening && !isProcessing && (
            <div className={`absolute -bottom-7 left-1/2 -translate-x-1/2 z-30 px-2.5 py-0.5 rounded-full border text-[10px] font-bold tracking-widest pointer-events-none ${voiceMode === 'online' ? 'bg-emerald-900/70 border-emerald-500/50 text-emerald-300' : 'bg-amber-900/70 border-amber-500/50 text-amber-300'}`}>
                VOZ {voiceMode.toUpperCase()}
            </div>
        )}

        {/* Decorative Rings - Ficam atrás do Orbe  */}
        <div className={`absolute inset-[-10px] rounded-full border border-white/30 pointer-events-none transition-all duration-300 ${isListening ? 'border-cyan-400/60 animate-ping opacity-50 scale-125' : 'opacity-10'}`}></div>
        <div className={`absolute inset-[-20px] rounded-full border border-dashed pointer-events-none transition-all duration-300 ${isListening ? 'border-cyan-300/40 animate-[spin_10s_linear_infinite] scale-110' : 'animate-[spin_60s_linear_infinite] border-white/10'}`}></div>

        {/* Sonar Pura Energia quando ativo */}
        {isListening && (
            <div className="absolute inset-[-30px] z-[1] pointer-events-none rounded-full">
                <div className="absolute inset-0 border-[3px] border-cyan-400 rounded-full animate-sonar-pulse opacity-70"></div>
                <div className="absolute inset-[-20px] border-[2px] border-blue-400 rounded-full animate-sonar-pulse opacity-40" style={{ animationDelay: '0.4s' }}></div>
            </div>
        )}
    </div>
));

const SatelliteNode: React.FC<{
    system: OrbitalSystemType,
    x: number,
    y: number,
    color: typeof COLORS[0],
    isHighlighted: boolean,
    isDuplicate: boolean,
    isAdmin: boolean;
    onNodeClick: (id: string) => void;
}> = ({ system, x, y, color, isHighlighted, isDuplicate, isAdmin, onNodeClick }) => {

    const totalSatellites = system.satellites.length;
    const satelliteOrbitRadius = totalSatellites > 6 ? 72 : 60;

    const satellitePositions = useMemo(() => {
        return system.satellites.map((sat, i) => {
            const angleStep = 360 / (totalSatellites || 1);
            const angle = -90 + (i * angleStep);
            const rad = (angle * Math.PI) / 180;
            return {
                ...sat,
                x: Math.cos(rad) * satelliteOrbitRadius,
                y: Math.sin(rad) * satelliteOrbitRadius
            };
        });
    }, [system.satellites, totalSatellites, satelliteOrbitRadius]);

    return (
        <div
            className="absolute"
            style={{ left: x, top: y, width: 0, height: 0 }}
        >
            {/* Tether Lines to Satellites */}
            <svg className="absolute top-0 left-0 w-1 h-1 overflow-visible pointer-events-none z-10">
                {satellitePositions.map((sat, i) => (
                    <line
                        key={`line-${i}`}
                        x1={0}
                        y1={0}
                        x2={sat.x}
                        y2={sat.y}
                        stroke={isHighlighted ? "white" : "rgba(255, 255, 255, 0.6)"}
                        strokeWidth={isHighlighted ? "2" : "1.5"}
                        vectorEffect="non-scaling-stroke"
                    />
                ))}
            </svg>

            {/* The System Orb (Node) which clips its own image */}
            <div
                data-interaction-target="system-orb"
                data-system-id={system.id}
                className={`absolute w-14 h-14 -translate-x-1/2 -translate-y-1/2 rounded-full cursor-pointer transition-all duration-300 z-20 group
                border-2 bg-black overflow-hidden flex items-center justify-center
                ${isAdmin ? 'ring-2 ring-offset-2 ring-offset-black ring-purple-500/80 hover:ring-purple-400' : 'hover:scale-125'}`}
                style={{
                    borderColor: isHighlighted ? '#ffffff' : color.hex,
                    boxShadow: isHighlighted ? '0 0 25px rgba(255,255,0,0.9)' : `0 0 15px ${color.shadow}, inset 0 0 10px ${color.shadow}`,
                }}
                onClickCapture={(e) => {
                    e.stopPropagation();
                    onNodeClick(system.id);
                }}
            >
                {isDuplicate && (
                    <div title="Link Duplicado" className="absolute -top-1 -right-1 w-4 h-4 bg-blue-500 rounded-full z-30 grid place-items-center border-2 border-white">
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-2.5 w-2.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="3">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
                        </svg>
                    </div>
                )}
                <img
                    src={system.iconUrl}
                    alt={system.name}
                    loading="lazy"
                    decoding="async"
                    draggable="false"
                    onError={(e) => {
                        (e.target as HTMLImageElement).src = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="%231e1b4b"/><text x="32" y="40" font-size="24" font-family="sans-serif" font-weight="bold" fill="%23a855f7" text-anchor="middle">🛰️</text></svg>';
                    }}
                    className="w-full h-full object-cover opacity-90 group-hover:opacity-100 transition-opacity"
                />
                <div className="absolute inset-0 bg-white/10 opacity-0 group-hover:opacity-100 transition-opacity"></div>
            </div>

            {/* Satellites Container - sibling to the orb, so it isn't clipped */}
            <div className="absolute top-0 left-0 w-0 h-0 pointer-events-none z-30">
                {satellitePositions.map((sat, i) => {
                    // Nome é texto, nunca HTML: quebra em " - " com <br/> do React
                    // (antes era dangerouslySetInnerHTML com nome editável).
                    const nameParts = sat.name.split(' - ');

                    return (
                        <div
                            key={i}
                            data-interaction-target="system-orb"
                            data-system-id={system.id}
                            className={`absolute w-11 h-11 rounded-full flex items-center justify-center bg-black transition-all duration-300 border cursor-pointer pointer-events-auto ${isHighlighted ? 'border-white bg-white/20 shadow-[0_0_10px_rgba(255,255,255,0.5)]' :
                                sat.style === 'neon-red' ? 'border-red-500 shadow-[0_0_10px_rgba(239,68,68,0.4)]' :
                                    sat.style === 'neon-yellow' ? 'border-yellow-400 shadow-[0_0_10px_rgba(250,204,21,0.4)]' :
                                        sat.style === 'neon-green' ? 'border-lime-400 shadow-[0_0_10px_rgba(163,230,53,0.4)]' :
                                            'border-white shadow-[0_0_10px_rgba(255,255,255,0.5)]'
                                }`}
                            style={{
                                left: sat.x,
                                top: sat.y,
                                transform: 'translate(-50%, -50%)',
                            }}
                            onClickCapture={(e) => {
                                e.stopPropagation();
                                onNodeClick(system.id);
                            }}
                        >
                            <span
                                className={`text-[9px] font-bold text-center leading-[0.9rem] block px-0.5 w-full break-words ${isHighlighted ? 'text-white' : 'text-gray-100'}`}
                                style={{
                                    transform: 'rotate(calc(-1 * var(--system-rotation, 0deg))) translateZ(0)',
                                    willChange: 'transform',
                                }}
                            >
                                {nameParts.map((part, partIdx) => (
                                    <React.Fragment key={partIdx}>
                                        {partIdx > 0 && <br />}
                                        {part}
                                    </React.Fragment>
                                ))}
                            </span>
                        </div>
                    );
                })}
            </div>
        </div>
    );
};

const MemoizedNode = memo(SatelliteNode);

interface OrbitalSystemProps {
    systems: OrbitalSystemType[];
    onOrbClick: (systemId: string) => void;
    isListening: boolean;
    isProcessing: boolean;
    voiceMode?: 'online' | 'offline';
    onVoiceToggle: () => void;
    isAdmin: boolean;
    onAddSystem: () => void;
    isEditing: boolean;
    onOpenQuickSearch: () => void;
    onOpenTours: () => void;
    onOpenLocomotive?: () => void;
    showLabels?: boolean;
}

// Helper function moved outside component for performance
const getAngle = (cx: number, cy: number, ex: number, ey: number) => (Math.atan2(ey - cy, ex - cx) * 180) / Math.PI;
const getResponsiveDefaultZoom = () => window.innerWidth < 768 ? 0.35 : 0.5;

// Rotação automática em graus/segundo (antes era por frame: em tela de
// 120Hz girava o dobro). 1.8°/s = os antigos 0.03°/frame a 60fps.
const BASE_ROTATION_SPEED = 1.8;
const MAX_FLING_SPEED = 360;
// Constante de tempo do decaimento do giro lançado (≈ 0.98^frame a 60fps).
const FLING_DECAY_TAU_S = 0.82;

const prefersReducedMotion = () =>
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

// Aparelho fraco/economia de dados já nasce em qualidade reduzida; o
// monitor de FPS abaixo ajusta nos dois sentidos conforme o uso real.
const startsLowPower = () => {
    if (typeof navigator === 'undefined') return false;
    const nav = navigator as Navigator & {
        deviceMemory?: number;
        connection?: { saveData?: boolean };
    };
    return nav.connection?.saveData === true ||
        (typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 2) ||
        (typeof nav.hardwareConcurrency === 'number' && nav.hardwareConcurrency <= 2);
};

const OrbitalSystemComponent: React.ForwardRefRenderFunction<OrbitalSystemRef, OrbitalSystemProps> = ({
    systems,
    onOrbClick,
    isListening,
    isProcessing,
    voiceMode,
    onVoiceToggle,
    isAdmin,
    onAddSystem,
    isEditing,
    onOpenQuickSearch,
    onOpenTours,
    onOpenLocomotive,
    showLabels = false,
}, ref) => {
    const [highlightedSystems, setHighlightedSystems] = useState<Set<string>>(new Set());
    const [isFocused, setIsFocused] = useState(false);
    const focusedSystemIdRef = useRef<string | null>(null);

    const containerRef = useRef<HTMLDivElement>(null);
    const rotationContainerRef = useRef<HTMLDivElement>(null);
    const wrapperRef = useRef<HTMLDivElement>(null);
    const rafPendingRef = useRef(false);

    // Velocidade angular em °/s; com movimento reduzido não há giro automático.
    const velocityRef = useRef(prefersReducedMotion() ? 0 : BASE_ROTATION_SPEED);
    const animationFrameId = useRef<number | null>(null);
    const animationPausedRef = useRef(false);

    const viewStateRef = useRef({ pan: { x: 0, y: 0 }, zoom: getResponsiveDefaultZoom(), rotation: 0 });

    const onOrbClickRef = useRef(onOrbClick);
    useEffect(() => { onOrbClickRef.current = onOrbClick; }, [onOrbClick]);
    const onVoiceToggleRef = useRef(onVoiceToggle);
    useEffect(() => { onVoiceToggleRef.current = onVoiceToggle; }, [onVoiceToggle]);

    const updateTransform = useCallback((animate = false) => {
        if (containerRef.current) {
            // Use a near-instant transition for drag/pan (feels instantaneous)
            // and a smooth transition for animated resets — no force reflow needed.
            containerRef.current.style.transition = animate
                ? 'transform 0.8s cubic-bezier(0.33, 1, 0.68, 1)'
                : 'transform 0ms linear';
            const { pan, zoom } = viewStateRef.current;
            // Use translate3d to force hardware acceleration on mobile
            containerRef.current.style.transform = `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`;
        }
    }, []);

    const getLayoutConfig = useCallback(() => {
        const width = window.innerWidth;
        const baseRadius = width > 1024 ? 550 : width > 768 ? 450 : 320;
        return { baseRadius };
    }, []);

    const [config, setConfig] = useState(getLayoutConfig());

    const duplicateSystems = useMemo(() => {
        const urlMap = new Map<string, string[]>();
        systems.forEach(system => {
            system.modalUrls.forEach(url => {
                if (!urlMap.has(url)) {
                    urlMap.set(url, []);
                }
                urlMap.get(url)!.push(system.id);
            });
        });

        const systemsWithDuplicates = new Set<string>();
        urlMap.forEach((systemIds) => {
            if (systemIds.length > 1) {
                systemIds.forEach(id => systemsWithDuplicates.add(id));
            }
        });
        return systemsWithDuplicates;
    }, [systems]);

    // Effect for handling focus changes is now moved to imperative handle
    // We keep the resize effect
    useEffect(() => {
        const handleResize = () => {
            setConfig(prev => {
                const newConfig = getLayoutConfig();
                if (prev.baseRadius === newConfig.baseRadius) return prev;
                return newConfig;
            });
        };
        window.addEventListener('resize', handleResize, { passive: true });
        window.addEventListener('orientationchange', handleResize, { passive: true });
        return () => {
            window.removeEventListener('resize', handleResize);
            window.removeEventListener('orientationchange', handleResize);
        };
    }, [getLayoutConfig]);

    const nodesData = useMemo(() => {
        const layoutPattern = [
            { angleDeg: 355, radiusMult: 1.9, curveOffset: 0.4 },
            { angleDeg: 30, radiusMult: 1.5, curveOffset: 0.6 },
            { angleDeg: 325, radiusMult: 1.5, curveOffset: 0.3 },

            { angleDeg: 90, radiusMult: 1.9, curveOffset: 0.5 },
            { angleDeg: 60, radiusMult: 1.4, curveOffset: 0.4 },
            { angleDeg: 120, radiusMult: 1.4, curveOffset: 0.6 },

            { angleDeg: 180, radiusMult: 1.9, curveOffset: -0.5 },
            { angleDeg: 150, radiusMult: 2.0, curveOffset: -0.4 },
            { angleDeg: 210, radiusMult: 1.5, curveOffset: -0.6 },

            { angleDeg: 270, radiusMult: 1.8, curveOffset: 0.3 },
            { angleDeg: 240, radiusMult: 1.4, curveOffset: -0.3 },
            { angleDeg: 300, radiusMult: 1.4, curveOffset: 0.3 },

            { angleDeg: 45, radiusMult: 2.0, curveOffset: 0.5 },
            { angleDeg: 135, radiusMult: 1.8, curveOffset: -0.5 },
            { angleDeg: 225, radiusMult: 1.8, curveOffset: -0.5 },
            { angleDeg: 315, radiusMult: 1.8, curveOffset: 0.5 },

            { angleDeg: 15, radiusMult: 2.1, curveOffset: 0.7 },
            { angleDeg: 195, radiusMult: 2.1, curveOffset: -0.7 },
        ];

        return systems.map((system, index) => {
            let r, theta, cpX, cpY;
            let color = COLORS[index % COLORS.length];

            if (index < layoutPattern.length) {
                const layout = layoutPattern[index];
                r = config.baseRadius * layout.radiusMult;
                theta = (layout.angleDeg * Math.PI) / 180;

                const cpRad = r * 0.55;
                const cpTh = theta + layout.curveOffset;
                cpX = cpRad * Math.cos(cpTh);
                cpY = cpRad * Math.sin(cpTh);
            } else {
                const extraIndex = index - layoutPattern.length;
                const spiralAngle = (extraIndex * 37 + 100) % 360;
                const spiralExpansion = Math.floor(extraIndex / 8) * 0.4;
                const radiusMult = 2.2 + spiralExpansion + ((extraIndex % 3) * 0.1);
                r = config.baseRadius * radiusMult;
                theta = (spiralAngle * Math.PI) / 180;

                const cpRad = r * 0.6;
                const cpTh = theta + (index % 2 === 0 ? 0.4 : -0.4);
                cpX = cpRad * Math.cos(cpTh);
                cpY = cpRad * Math.sin(cpTh);
            }

            const x = r * Math.cos(theta);
            const y = r * Math.sin(theta);

            return { system, x, y, cpX, cpY, color };
        });
    }, [systems, config]);

    useImperativeHandle(ref, () => ({
        highlightSystemsByIds: (ids: string[]) => {
            setHighlightedSystems(prev => {
                if (prev.size === ids.length && ids.every(id => prev.has(id))) {
                    return prev;
                }
                return new Set(ids);
            });
        },
        focusSystem: (id: string | null) => {
            if (focusedSystemIdRef.current === id) return;
            focusedSystemIdRef.current = id;
            setIsFocused(id !== null);

            if (id) {
                animationPausedRef.current = true;
                const node = nodesData.find(n => n.system.id === id);
                if (node) {
                    const targetZoom = window.innerWidth < 768 ? 1.2 : 1.0;
                    const rotationAngle = viewStateRef.current.rotation;
                    const rad = (rotationAngle * Math.PI) / 180;

                    const rotatedX = node.x * Math.cos(rad) - node.y * Math.sin(rad);
                    const rotatedY = node.x * Math.sin(rad) + node.y * Math.cos(rad);

                    viewStateRef.current.zoom = targetZoom;
                    viewStateRef.current.pan = { x: -rotatedX * targetZoom, y: -rotatedY * targetZoom };
                    updateTransform(true); // Animate during tour focus
                }
            } else {
                viewStateRef.current.zoom = getResponsiveDefaultZoom();
                viewStateRef.current.pan = { x: 0, y: 0 };
                velocityRef.current = prefersReducedMotion() ? 0 : BASE_ROTATION_SPEED;
                updateTransform(true);

                // Resume rotation after zoom transition finishes to prevent stuttering
                setTimeout(() => {
                    animationPausedRef.current = false;
                }, 800);
            }
        }
    }), [nodesData, updateTransform]);

    useEffect(() => {
        const el = containerRef.current;
        if (!el) return;

        // Initialize default transform without animation
        updateTransform(false);

        // --- Qualidade adaptativa + pausa fora de cena -------------------
        // Este sistema é DOM/CSS (sem WebGL): o "pixelRatio" equivalente é
        // custo de pintura (blur/sombra) e taxa de atualização da rotação.
        // Se o FPS sustentado cair, entra o modo econômico (classe
        // .orbital-low-power no index.css + rotação a ~30fps); se recuperar,
        // volta. Em background/fora da tela o rAF para de verdade.
        let lowPower = startsLowPower();
        let frameTimeEma = 16.7;
        let framesSinceEval = 0;
        let goodEvals = 0;
        let lastFrameTime: number | null = null;
        let accumulatedMs = 0;
        let running = false;
        let onScreen = true;

        const applyLowPowerClass = () => {
            wrapperRef.current?.classList.toggle('orbital-low-power', lowPower);
        };
        applyLowPowerClass();

        const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
        const onReducedMotionChange = () => {
            // Ligou movimento reduzido: para o giro automático na hora.
            // Desligou: retoma a velocidade base se estiver parado.
            if (reducedMotionQuery?.matches) {
                velocityRef.current = 0;
            } else if (velocityRef.current === 0) {
                velocityRef.current = BASE_ROTATION_SPEED;
            }
        };
        reducedMotionQuery?.addEventListener?.('change', onReducedMotionChange);

        const animate = (now: number) => {
            if (!running) return;
            animationFrameId.current = requestAnimationFrame(animate);

            const frameMs = lastFrameTime === null ? 16.7 : now - lastFrameTime;
            lastFrameTime = now;
            // dt com teto: voltar de background não dá salto de rotação.
            const dtMs = Math.min(frameMs, 100);

            if (frameMs > 0 && frameMs < 250) {
                frameTimeEma = frameTimeEma * 0.95 + frameMs * 0.05;
                framesSinceEval += 1;
                if (framesSinceEval >= 90) {
                    framesSinceEval = 0;
                    if (!lowPower && frameTimeEma > 26) {
                        lowPower = true;
                        goodEvals = 0;
                        applyLowPowerClass();
                    } else if (lowPower && frameTimeEma < 17.5) {
                        // Só sai do modo econômico com recuperação sustentada
                        // (2 avaliações), pra não ficar ligando/desligando.
                        goodEvals += 1;
                        if (goodEvals >= 2) {
                            lowPower = false;
                            goodEvals = 0;
                            applyLowPowerClass();
                        }
                    } else {
                        goodEvals = 0;
                    }
                }
            }

            if (animationPausedRef.current) {
                accumulatedMs = 0;
                return;
            }

            accumulatedMs += dtMs;
            // Modo econômico: aplica rotação a ~30fps (a velocidade em °/s
            // não muda, só a frequência de pintura).
            if (lowPower && accumulatedMs < 33) return;
            const stepSeconds = accumulatedMs / 1000;
            accumulatedMs = 0;

            const baseSpeed = reducedMotionQuery?.matches ? 0 : BASE_ROTATION_SPEED;
            // Decaimento exponencial do giro lançado em direção à base
            // (0 com movimento reduzido: o giro do dedo para e fica parado).
            velocityRef.current = baseSpeed +
                (velocityRef.current - baseSpeed) * Math.exp(-stepSeconds / FLING_DECAY_TAU_S);
            if (baseSpeed === 0 && Math.abs(velocityRef.current) < 0.05) {
                velocityRef.current = 0;
            }

            // Round to 2 decimal places to prevent floating-point noise accumulation
            // which causes the satellite text counter-rotation to tremble each frame
            const newRotation = Math.round(((viewStateRef.current.rotation + velocityRef.current * stepSeconds) % 360) * 100) / 100;
            viewStateRef.current.rotation = newRotation;

            if (rotationContainerRef.current) {
                rotationContainerRef.current.style.transform = `rotate(${newRotation}deg)`;
            }
            el.style.setProperty('--system-rotation', `${newRotation}deg`);
        };

        const startLoop = () => {
            if (running || document.hidden || !onScreen) return;
            running = true;
            lastFrameTime = null;
            accumulatedMs = 0;
            animationFrameId.current = requestAnimationFrame(animate);
        };
        const stopLoop = () => {
            running = false;
            if (animationFrameId.current) cancelAnimationFrame(animationFrameId.current);
            animationFrameId.current = null;
        };

        const onVisibilityChange = () => {
            if (document.hidden) stopLoop();
            else startLoop();
        };
        document.addEventListener('visibilitychange', onVisibilityChange);

        let observer: IntersectionObserver | null = null;
        if ('IntersectionObserver' in window && wrapperRef.current) {
            observer = new IntersectionObserver((entries) => {
                onScreen = entries.some((entry) => entry.isIntersecting);
                if (onScreen) startLoop();
                else stopLoop();
            }, { threshold: 0 });
            observer.observe(wrapperRef.current);
        }

        startLoop();
        return () => {
            stopLoop();
            document.removeEventListener('visibilitychange', onVisibilityChange);
            observer?.disconnect();
            reducedMotionQuery?.removeEventListener?.('change', onReducedMotionChange);
        };
    }, [updateTransform]);

    const activePointers = useRef<Map<number, { x: number; y: number }>>(null as any);
    if (activePointers.current === null) {
        activePointers.current = new Map();
    }
    const gestureState = useRef({
        interacting: false,
        interactionTarget: null as string | null,
        isDrag: false,
        startX: 0,
        startY: 0,
        panStartX: 0,
        panStartY: 0,
        orbitStartRotation: 0,
        orbitStartAngle: 0,
        orbitLastTime: 0,
        systemId: null as string | null,
        initialPinchDistance: 0,
        zoomOnPinchStart: 1,
        containerRect: null as DOMRect | null,
    });

    const checkIsDrag = useCallback(() => {
        return gestureState.current.isDrag || gestureState.current.interactionTarget === 'pinch-zoom';
    }, []);

    const handleNodeClick = useCallback((id: string) => {
        if (!checkIsDrag()) {
            onOrbClickRef.current(id);
        }
    }, [checkIsDrag]);

    const handleVoiceClick = useCallback(() => {
        if (!checkIsDrag()) {
            onVoiceToggleRef.current();
        }
    }, [checkIsDrag]);

    useEffect(() => {
        const el = containerRef.current;
        if (!el) return;

        const panLimit = config.baseRadius * 3;

        const handlePointerMove = (e: PointerEvent) => {
            if (!gestureState.current.interacting || !activePointers.current.has(e.pointerId)) return;

            activePointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

            if (activePointers.current.size === 2 && gestureState.current.interactionTarget === 'pinch-zoom') {
                gestureState.current.isDrag = true;
                const pointers = [...activePointers.current.values()];
                const currentDist = Math.hypot(pointers[0].x - pointers[1].x, pointers[0].y - pointers[1].y);

                if (gestureState.current.initialPinchDistance > 0) {
                    const scale = currentDist / gestureState.current.initialPinchDistance;
                    const newZoom = Math.min(Math.max(gestureState.current.zoomOnPinchStart * scale, 0.2), 3);

                    const midpoint = { x: (pointers[0].x + pointers[1].x) / 2, y: (pointers[0].y + pointers[1].y) / 2 };
                    const currentRect = containerRef.current!.getBoundingClientRect();
                    const centerX = currentRect.left + currentRect.width / 2;
                    const centerY = currentRect.top + currentRect.height / 2;

                    const panAdjX = -(midpoint.x - centerX) * (newZoom / viewStateRef.current.zoom - 1);
                    const panAdjY = -(midpoint.y - centerY) * (newZoom / viewStateRef.current.zoom - 1);

                    const newPanX = viewStateRef.current.pan.x + panAdjX;
                    const newPanY = viewStateRef.current.pan.y + panAdjY;

                    viewStateRef.current.pan.x = Math.max(-panLimit, Math.min(panLimit, newPanX));
                    viewStateRef.current.pan.y = Math.max(-panLimit, Math.min(panLimit, newPanY));
                    viewStateRef.current.zoom = newZoom;

                    if (!rafPendingRef.current) {
                        rafPendingRef.current = true;
                        requestAnimationFrame(() => {
                            updateTransform(false);
                            rafPendingRef.current = false;
                        });
                    }
                }
            } else if (activePointers.current.size === 1) {
                const dx = e.clientX - gestureState.current.startX;
                const dy = e.clientY - gestureState.current.startY;
                if (!gestureState.current.isDrag && Math.hypot(dx, dy) > 20) {
                    gestureState.current.isDrag = true;
                }

                if (gestureState.current.isDrag) {
                    if (gestureState.current.interactionTarget === 'pan-container') {
                        const newX = gestureState.current.panStartX + dx;
                        const newY = gestureState.current.panStartY + dy;

                        viewStateRef.current.pan.x = Math.max(-panLimit, Math.min(panLimit, newX));
                        viewStateRef.current.pan.y = Math.max(-panLimit, Math.min(panLimit, newY));

                        if (!rafPendingRef.current) {
                            rafPendingRef.current = true;
                            requestAnimationFrame(() => {
                                updateTransform(false);
                                rafPendingRef.current = false;
                            });
                        }
                    } else { // Orbiting
                        const rect = gestureState.current.containerRect!;
                        const centerX = rect.left + rect.width / 2;
                        const centerY = rect.top + rect.height / 2;
                        const currentAngle = getAngle(centerX, centerY, e.clientX, e.clientY);
                        const delta = currentAngle - gestureState.current.orbitStartAngle;
                        const newRot = gestureState.current.orbitStartRotation + delta;

                        viewStateRef.current.rotation = newRot;

                        if (!rafPendingRef.current) {
                            rafPendingRef.current = true;
                            requestAnimationFrame(() => {
                                if (rotationContainerRef.current) {
                                    rotationContainerRef.current.style.transform = `rotate(${viewStateRef.current.rotation}deg)`;
                                }
                                el.style.setProperty('--system-rotation', `${viewStateRef.current.rotation}deg`);
                                rafPendingRef.current = false;
                            });
                        }

                        const now = performance.now();
                        const dt = now - gestureState.current.orbitLastTime;
                        if (dt > 16) {
                            // °/s preservando a sensação antiga (0.03°/frame
                            // a 60fps), com teto pra não disparar em flick.
                            const fling = (delta / dt) * 1800;
                            velocityRef.current = Math.max(-MAX_FLING_SPEED, Math.min(MAX_FLING_SPEED, fling));
                            gestureState.current.orbitLastTime = now;
                            gestureState.current.orbitStartAngle = currentAngle;
                            gestureState.current.orbitStartRotation = newRot;
                        }
                    }
                }
            }
        };

        const handlePointerEnd = (e: PointerEvent) => {
            const target = e.target as HTMLElement;
            try {
                target.releasePointerCapture(e.pointerId);
            } catch (err) { }

            if (!gestureState.current.interacting) return;

            activePointers.current.delete(e.pointerId);

            if (activePointers.current.size === 0) {
                gestureState.current.interacting = false;
                animationPausedRef.current = false;
                el.style.cursor = 'grab';

                gestureState.current.containerRect = null;

                window.removeEventListener('pointermove', handlePointerMove);
                window.removeEventListener('pointerup', handlePointerEnd);
                window.removeEventListener('pointercancel', handlePointerEnd);
            } else if (activePointers.current.size === 1) {
                const remainingPointer = [...activePointers.current.values()][0];
                const docTarget = document.elementFromPoint(remainingPointer.x, remainingPointer.y) as HTMLElement;
                const interactionTargetEl = docTarget?.closest('[data-interaction-target]') as HTMLElement | null;
                const targetType = interactionTargetEl ? interactionTargetEl.dataset.interactionTarget : 'pan-container';

                gestureState.current.interactionTarget = targetType || 'pan-container';
                gestureState.current.isDrag = false;
                gestureState.current.startX = remainingPointer.x;
                gestureState.current.startY = remainingPointer.y;

                if (targetType === 'main-orb' || targetType === 'system-orb') {
                    const rect = gestureState.current.containerRect!;
                    const centerX = rect.left + rect.width / 2;
                    const centerY = rect.top + rect.height / 2;
                    gestureState.current.orbitStartAngle = getAngle(centerX, centerY, remainingPointer.x, remainingPointer.y);
                    gestureState.current.orbitStartRotation = viewStateRef.current.rotation;
                    gestureState.current.orbitLastTime = performance.now();
                } else {
                    gestureState.current.panStartX = viewStateRef.current.pan.x;
                    gestureState.current.panStartY = viewStateRef.current.pan.y;
                }
            }
        };

        const handlePointerDown = (e: PointerEvent) => {
            const target = e.target as HTMLElement;
            try {
                target.setPointerCapture(e.pointerId);
            } catch (err) { }

            const interactionTargetEl = target.closest('[data-interaction-target]') as HTMLElement | null;

            activePointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

            if (!gestureState.current.containerRect) {
                gestureState.current.containerRect = containerRef.current!.getBoundingClientRect();
            }

            if (activePointers.current.size === 1) {
                gestureState.current.interacting = true;
                const targetType = interactionTargetEl ? interactionTargetEl.dataset.interactionTarget : 'pan-container';
                gestureState.current.interactionTarget = targetType || 'pan-container';
                gestureState.current.isDrag = false;
                gestureState.current.startX = e.clientX;
                gestureState.current.startY = e.clientY;

                if (targetType === 'system-orb') {
                    gestureState.current.systemId = interactionTargetEl?.dataset.systemId || null;
                }

                animationPausedRef.current = true;
                velocityRef.current = 0;

                const rect = gestureState.current.containerRect;
                if (targetType === 'main-orb' || targetType === 'system-orb') {
                    const centerX = rect.left + rect.width / 2;
                    const centerY = rect.top + rect.height / 2;
                    gestureState.current.orbitStartAngle = getAngle(centerX, centerY, e.clientX, e.clientY);
                    gestureState.current.orbitStartRotation = viewStateRef.current.rotation;
                    gestureState.current.orbitLastTime = performance.now();
                } else {
                    gestureState.current.panStartX = viewStateRef.current.pan.x;
                    gestureState.current.panStartY = viewStateRef.current.pan.y;
                    el.style.cursor = 'grabbing';
                }

                window.addEventListener('pointermove', handlePointerMove);
                window.addEventListener('pointerup', handlePointerEnd);
                window.addEventListener('pointercancel', handlePointerEnd);

            } else if (activePointers.current.size === 2) {
                gestureState.current.interactionTarget = 'pinch-zoom';
                const pointers = [...activePointers.current.values()];
                gestureState.current.initialPinchDistance = Math.hypot(pointers[0].x - pointers[1].x, pointers[0].y - pointers[1].y);
                gestureState.current.zoomOnPinchStart = viewStateRef.current.zoom;
            }
        };

        const handleWheel = (e: WheelEvent) => {
            e.preventDefault();
            const delta = e.deltaY * -0.001;

            const prevZoom = viewStateRef.current.zoom;
            const newZoom = Math.min(Math.max(prevZoom + delta, 0.2), 3);
            viewStateRef.current.zoom = newZoom;

            const rect = containerRef.current!.getBoundingClientRect();
            const centerX = rect.left + rect.width / 2;
            const centerY = rect.top + rect.height / 2;

            const panAdjX = -(e.clientX - centerX) * (newZoom / prevZoom - 1);
            const panAdjY = -(e.clientY - centerY) * (newZoom / prevZoom - 1);

            const newPanX = viewStateRef.current.pan.x + panAdjX;
            const newPanY = viewStateRef.current.pan.y + panAdjY;

            viewStateRef.current.pan.x = Math.max(-panLimit, Math.min(panLimit, newPanX));
            viewStateRef.current.pan.y = Math.max(-panLimit, Math.min(panLimit, newPanY));

            if (!rafPendingRef.current) {
                rafPendingRef.current = true;
                requestAnimationFrame(() => {
                    updateTransform(false);
                    rafPendingRef.current = false;
                });
            }
        };

        el.addEventListener('pointerdown', handlePointerDown);
        el.addEventListener('wheel', handleWheel, { passive: false });

        return () => {
            el.removeEventListener('pointerdown', handlePointerDown);
            el.removeEventListener('wheel', handleWheel);
            window.removeEventListener('pointermove', handlePointerMove);
            window.removeEventListener('pointerup', handlePointerEnd);
            window.removeEventListener('pointercancel', handlePointerEnd);
        };
    }, [updateTransform, config]); // Removed focusedSystemId dependency

    const handleResetView = useCallback((e: React.MouseEvent) => {
        e.stopPropagation();

        viewStateRef.current.zoom = getResponsiveDefaultZoom();
        viewStateRef.current.pan = { x: 0, y: 0 };
        velocityRef.current = prefersReducedMotion() ? 0 : BASE_ROTATION_SPEED;

        updateTransform(true); // Animate the reset explicitly
    }, [updateTransform]);

    const size = config.baseRadius * 6;

    const connectionLines = useMemo(() => (
        <svg className="absolute top-1/2 left-1/2 w-1 h-1 overflow-visible z-0">
            {nodesData.map((node, i) => (
                <path
                    key={i}
                    d={`M 0 0 Q ${node.cpX} ${node.cpY} ${node.x} ${node.y}`}
                    fill="none"
                    stroke="rgba(255, 255, 255, 0.8)"
                    strokeWidth="4"
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                />
            ))}
        </svg>
    ), [nodesData]);

    return (
        <>
            <div
                ref={wrapperRef}
                className="relative flex items-center justify-center"
                style={{
                    width: `${size}px`,
                    height: `${size}px`
                }}
            >
                <div
                    ref={containerRef}
                    className="absolute inset-0 flex items-center justify-center cursor-grab touch-none"
                    style={{ backfaceVisibility: 'hidden', WebkitBackfaceVisibility: 'hidden' }}
                >

                    <MainOrb isListening={isListening} isProcessing={isProcessing} voiceMode={voiceMode} onVoiceClick={handleVoiceClick} />

                    <div
                        ref={rotationContainerRef}
                        className="absolute inset-0 flex items-center justify-center pointer-events-none"
                    >
                        {/* Main Connection Lines */}
                        {connectionLines}

                        {/* Container for all system nodes */}
                        <div className="absolute top-1/2 left-1/2 w-0 h-0 pointer-events-auto z-20">
                            {nodesData.map((node) => (
                                <MemoizedNode
                                    key={node.system.id}
                                    system={node.system}
                                    x={node.x}
                                    y={node.y}
                                    color={node.color}
                                    isHighlighted={highlightedSystems.has(node.system.id)}
                                    isDuplicate={duplicateSystems.has(node.system.id)}
                                    isAdmin={isAdmin}
                                    onNodeClick={handleNodeClick}
                                />
                            ))}
                        </div>
                    </div>
                </div>
            </div>

            <div className="fixed bottom-6 right-6 z-50 flex flex-col gap-4">
                {isAdmin && !isEditing && (
                    <button
                        title="Adicionar Novo Sistema"
                        aria-label="Adicionar Novo Sistema"
                        onClick={onAddSystem}
                        className="group relative w-12 h-12 rounded-full bg-black/60 border border-green-500 flex items-center justify-center text-white transition-all duration-300 hover:scale-110 hover:bg-green-500/20"
                    >
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-7 w-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                        </svg>
                        <span className={`absolute right-14 whitespace-nowrap bg-black/80 px-2 py-1 rounded text-xs font-bold border border-green-500/50 transition-all duration-1000 ${showLabels ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}>
                            ADICIONAR
                        </span>
                    </button>
                )}
                {!isFocused && (
                    <>
                        <button
                            title="Locomotiva"
                            aria-label="Locomotiva"
                            type="button"
                            onClick={onOpenLocomotive}
                            className="hidden group relative w-12 h-12 rounded-full bg-black/60 border border-orange-500 items-center justify-center text-white transition-all duration-300 hover:scale-110 hover:bg-orange-500/20"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M4 15V9a2 2 0 012-2h7V5h3v2h2a2 2 0 012 2v6M2 15h20M5 15v2a1 1 0 001 1h12a1 1 0 001-1v-2M7 18a1.5 1.5 0 11-3 0 1.5 1.5 0 013 0zm5.5 0a1.5 1.5 0 11-3 0 1.5 1.5 0 013 0zm5.5 0a1.5 1.5 0 11-3 0 1.5 1.5 0 013 0zM7 10h4v3H7v-3z" />
                            </svg>
                            <span className={`absolute right-14 whitespace-nowrap bg-black/80 px-2 py-1 rounded text-xs font-bold border border-orange-500/50 transition-all duration-1000 ${showLabels ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}>
                                LOCOMOTIVA
                            </span>
                        </button>
                        <button
                            title="Iniciar Tour Guiado"
                            aria-label="Iniciar Tour Guiado"
                            onClick={onOpenTours}
                            className="group relative w-12 h-12 rounded-full bg-black/60 border border-yellow-500 flex items-center justify-center text-white transition-all duration-300 hover:scale-110 hover:bg-yellow-500/20"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
                                <path strokeLinecap="round" strokeLinejoin="round" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                            </svg>
                            <span className={`absolute right-14 whitespace-nowrap bg-black/80 px-2 py-1 rounded text-xs font-bold border border-yellow-500/50 transition-all duration-1000 ${showLabels ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}>
                                TOUR
                            </span>
                        </button>
                    </>
                )}
                <button
                    title="Busca Rápida (Ctrl+K)"
                            aria-label="Busca Rápida (Ctrl+K)"
                    onClick={onOpenQuickSearch}
                    className="group relative w-12 h-12 rounded-full bg-black/60 border border-cyan-500 flex items-center justify-center text-white transition-all duration-300 hover:scale-110 hover:bg-cyan-500/20"
                >
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                    </svg>
                    <span className={`absolute right-14 whitespace-nowrap bg-black/80 px-2 py-1 rounded text-xs font-bold border border-cyan-500/50 transition-all duration-1000 ${showLabels ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}>
                        PESQUISA
                    </span>
                </button>
                <button
                    title="Resetar Visão"
                            aria-label="Resetar Visão"
                    onClick={handleResetView}
                    className="group relative w-12 h-12 rounded-full bg-black/60 border border-blue-500 flex items-center justify-center text-white transition-all duration-300 hover:scale-110 hover:bg-blue-500/20"
                >
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4" />
                    </svg>
                    <span className={`absolute right-14 whitespace-nowrap bg-black/80 px-2 py-1 rounded text-xs font-bold border border-blue-500/50 transition-all duration-1000 ${showLabels ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}>
                        RECENTRALIZAR
                    </span>
                </button>
            </div>
        </>
    );
};

export const OrbitalSystem = memo(forwardRef(OrbitalSystemComponent));