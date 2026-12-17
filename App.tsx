import React, { useState, useCallback, useEffect, useRef, useMemo, Suspense } from 'react';
import { OrbitalSystem as OrbitalSystemType, SearchItem, Tour, OrbitalSystemRef } from './types';
import { orbitalSystemsData as initialSystems } from './data/initialData';
import { useVoiceRecognition } from './hooks/useVoiceRecognition';
import { buildSearchCache, findMatchingItems, applyPhoneticCorrections, normalizeText, parseFromToCommand, matchTourByVoice, rankSystemCandidates, exactSatelliteSystemIds } from './services/searchService';
import { decideAmbiguity, parseConfirmation } from './services/fuzzySearch';
import { mergeSystems, mergeTours } from './services/dataMerge';
import { crossedDistanceThreshold, shouldRearmDistanceAlert } from './services/voiceLogic';
import { ParallaxBackground } from './components/ParallaxBackground';
import { OrbitalSystem } from './components/OrbitalSystem';
const ImageModal = React.lazy(() => import('./components/ImageModal').then(m => ({ default: m.ImageModal })));
import { useWakeLock } from './hooks/useWakeLock';
const AdminPanel = React.lazy(() => import('./components/AdminPanel').then(m => ({ default: m.AdminPanel })));
import { AdminLoginModal } from './components/AdminLoginModal';
import { QuickSearchModal } from './components/QuickSearchModal';
import { TourSelectionModal } from './components/TourSelectionModal';
const TourDeckModal = React.lazy(() => import('./components/TourDeckModal').then(m => ({ default: m.TourDeckModal })));
import { FeedbackMessage } from './components/FeedbackMessage';
const MapModal = React.lazy(() => import('./components/MapModal').then(m => ({ default: m.MapModal })));
import { UpdatePrompt } from './components/UpdatePrompt';
import { InstallPrompt } from './components/InstallPrompt';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { OfflineSetupProgress } from './components/OfflineSetupProgress';
import { FromToModal } from './components/FromToModal';
import { VoiceAmbiguityPrompt, type AmbiguityOption } from './components/VoiceAmbiguityPrompt';
import { VoiceTestPanel, saveVoiceTestResult, type VoiceTestPhrase } from './components/VoiceTestPanel';
import { useGeolocation } from './hooks/useGeolocation';
const RailwayMapModal = React.lazy(() => import('./components/RailwayMapModal').then(m => ({ default: m.RailwayMapModal })));

const App: React.FC = () => {
    const [modalImages, setModalImages] = useState<string[]>([]);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [activeSystem, setActiveSystem] = useState<OrbitalSystemType | null>(null);
    const [isMapModalOpen, setIsMapModalOpen] = useState(false);
    const [feedbackMessage, setFeedbackMessage] = useState<string>('');
    const [searchCache, setSearchCache] = useState<SearchItem[]>([]);
    const [isAdmin, setIsAdmin] = useState(false);
    const [editingSystem, setEditingSystem] = useState<OrbitalSystemType | '__NEW__' | null>(null);
    const [isLoginModalOpen, setIsLoginModalOpen] = useState(false);
    const [isQuickSearchOpen, setIsQuickSearchOpen] = useState(false);
    const [isTourSelectionOpen, setIsTourSelectionOpen] = useState(false);
    const [isFromToModalOpen, setIsFromToModalOpen] = useState(false);
    const [activeTour, setActiveTour] = useState<Tour | null>(null);
    const [showIconLabels, setShowIconLabels] = useState(true);
    const [isRailwayMapOpen, setIsRailwayMapOpen] = useState(false);
    const [interimTranscript, setInterimTranscript] = useState('');
    const [pendingAmbiguity, setPendingAmbiguity] = useState<[AmbiguityOption, AmbiguityOption] | null>(null);
    const [isVoiceTestOpen, setIsVoiceTestOpen] = useState(false);
    const [voiceTestVersion, setVoiceTestVersion] = useState(0);
    const voiceTestRef = useRef<{ phrase: VoiceTestPhrase; startedAt: number } | null>(null);
    const pendingAmbiguityRef = useRef<[AmbiguityOption, AmbiguityOption] | null>(null);
    pendingAmbiguityRef.current = pendingAmbiguity;

    const orbitalSystemRef = useRef<OrbitalSystemRef>(null);

    // Temporizador para sumir os nomes dos ícones após 10 segundos
    useEffect(() => {
        const timer = setTimeout(() => {
            setShowIconLabels(false);
        }, 10000);
        return () => clearTimeout(timer);
    }, []);

    // PWA Service Worker registration
    const {
        offlineReady: [offlineReady],
        needRefresh: [needRefresh, setNeedRefresh],
        updateServiceWorker,
    } = useRegisterSW({
        onRegistered(r) {
            console.log('SW Registrado:', r);
        },
        onRegisterError(error) {
            console.error('Erro ao registrar SW:', error);
        },
    });

    const readDeletedIds = (key: string): string[] => {
        try {
            const parsed = JSON.parse(localStorage.getItem(key) || '[]');
            return Array.isArray(parsed) ? parsed.filter((v: unknown) => typeof v === 'string') : [];
        } catch (_) { return []; }
    };

    const [systems, setSystems] = useState<OrbitalSystemType[]>(() => {
        try {
            const DATA_VERSION = '2.4';
            localStorage.setItem('orbitalDataVersion', DATA_VERSION);
            const storedSystems = localStorage.getItem('orbitalSystems');
            const parsed = storedSystems ? JSON.parse(storedSystems) : null;
            // Mescla salvo + catálogo: sistema novo aparece, removido some,
            // edição local vence, item quebrado é reparado/descartado.
            return mergeSystems(parsed, initialSystems, readDeletedIds('orbitalDeletedSystemIds'));
        } catch (error) {
            console.error("Falha ao carregar sistemas do localStorage", error);
            return initialSystems;
        }
    });

    const DEFAULT_TOURS: Tour[] = [
        {
            id: 'tour-oficina',
            name: 'Vamos para a Oficina Central!',
            steps: [
                { systemId: 'watchSystem19' }, // PIAL X OFICINA 01
                { systemId: 'watchSystem30' }, // PIAL X TANCAGEM
                { systemId: 'watchSystem10' }, // PIAL X OFICINA
                { systemId: 'watchSystem2' }, // PASSAGEM EM NIVEL 201
                { systemId: 'watchSystem33' }, // LINHAS SENTIDO OFICINA
                { systemId: 'watchSystem18' }, // RECLASSIFICAÇÃO E OFICINA
                { systemId: 'watchSystem4' }, // POR BAIXO DO GALPÃO DA OFICINA
                { systemId: 'watchSystem14' }, // LINHAS ABAIXO DO GALPÃO DA OFICINA
            ],
        },
        {
            id: 'tour-passageiro',
            name: 'Vamos para o Passageiro!',
            steps: [
                { systemId: 'watchSystem11' }, // PASSAGEIRO 01
                { systemId: 'watchSystem13' }, // PASSAGEIRO 02
                { systemId: 'watchSystem25' }, // LOCOMOTIVA PASSAGEIRO
            ],
        },
        {
            id: 'tour-freio',
            name: 'Vamos para o Freio!',
            steps: [
                { systemId: 'watchSystem3' }, // LINHA DO FREIO
                { systemId: 'watchSystem5' }, // LINHAS DO FREIO 02
            ],
        },
        {
            id: 'tour-reclassificacao',
            name: 'Vamos para a Reclassificação!',
            steps: [
                { systemId: 'watchSystem7' }, // RECLASSIFICAÇÃO
                { systemId: 'watchSystem15' }, // RECLASSIFICAÇÃO 02
                { systemId: 'watchSystem22' }, // RECLASSIFICAÇÃO 03
                { systemId: 'watchSystem18' }, // RECLASSIFICAÇÃO E OFICINA
            ],
        },
        {
            id: 'tour-formacao',
            name: 'Vamos para a Formação!',
            steps: [
                { systemId: 'watchSystem9' }, // PN OFICINA
                { systemId: 'watchSystem12' }, // POR CIMA DO GALPÃO DA OFICINA
                { systemId: 'watchSystem17' }, // OFICINA SENTIDO FORMAÇÃO
                { systemId: 'watchSystem1' }, // LINHAS PROXIMO DO TRIÂNGULO DA OFICINA
                { systemId: 'watchSystem16' }, // LINHAS DO TRIÂNGULO DA OFICINA
                { systemId: 'watchSystem23' }, // LINHAS DO TRIÂNGULO DA OFICINA 02
            ],
        },
    ];

    const [tours, setTours] = useState<Tour[]>(() => {
        try {
            const TOURS_VERSION = '1.1';
            localStorage.setItem('orbitalToursVersion', TOURS_VERSION);
            const storedTours = localStorage.getItem('orbitalTours');
            const parsed = storedTours ? JSON.parse(storedTours) : null;
            const validIds = new Set(systems.map(sys => sys.id));
            // Tour novo padrão entra, tour do usuário fica, etapa pra sistema
            // inexistente sai — sem apagar tudo a cada bump de versão.
            return mergeTours(parsed, DEFAULT_TOURS, validIds, readDeletedIds('orbitalDeletedTourIds'));
        } catch (error) {
            console.error("Falha ao carregar tours do localStorage", error);
            return DEFAULT_TOURS;
        }
    });

    // setTours com tombstone: excluir tour padrão não ressuscita na mescla.
    const setToursWithTombstones = useCallback<React.Dispatch<React.SetStateAction<Tour[]>>>((action) => {
        setTours(prev => {
            const next = typeof action === 'function'
                ? (action as (p: Tour[]) => Tour[])(prev)
                : action;
            const removedDefaults = prev
                .filter(t => DEFAULT_TOURS.some(d => d.id === t.id) && !next.some(n => n.id === t.id))
                .map(t => t.id);
            if (removedDefaults.length > 0) {
                try {
                    const existing = readDeletedIds('orbitalDeletedTourIds');
                    localStorage.setItem('orbitalDeletedTourIds',
                        JSON.stringify(Array.from(new Set([...existing, ...removedDefaults]))));
                } catch (_) {}
            }
            return next;
        });
    }, []);

    useWakeLock();

    const saveFailedRef = useRef(false);
    useEffect(() => {
        try {
            localStorage.setItem('orbitalSystems', JSON.stringify(systems));
            localStorage.setItem('orbitalTours', JSON.stringify(tours));
            saveFailedRef.current = false;
        } catch (error) {
            console.error("Falha ao salvar no localStorage", error);
            // Falha de salvar (quota cheia) avisa uma vez — usuário não pode
            // achar que salvou quando não salvou.
            if (!saveFailedRef.current) {
                saveFailedRef.current = true;
                showFeedback("NÃO CONSEGUI SALVAR NESTE APARELHO (ARMAZENAMENTO CHEIO). EXPORTE OS DADOS.", 6000);
            }
        }
        // showFeedback é estável; fora das deps pra não salvar em loop
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [systems, tours]);

    useEffect(() => {
        setSearchCache(buildSearchCache(systems));
    }, [systems]);

    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
                e.preventDefault();
                setIsQuickSearchOpen(prev => !prev);
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, []);


    const feedbackTimeoutRef = useRef<any>(null);
    const showFeedback = useCallback((message: string, duration: number = 3000) => {
        clearTimeout(feedbackTimeoutRef.current);
        setFeedbackMessage(message);
        feedbackTimeoutRef.current = window.setTimeout(() => setFeedbackMessage(''), duration);
    }, []);

    // Timers de resultado têm dono: novo comando/modal fechado cancela o anterior.
    const resultTimersRef = useRef<number[]>([]);
    const scheduleResult = useCallback((fn: () => void, ms: number) => {
        const id = window.setTimeout(fn, ms);
        resultTimersRef.current.push(id);
    }, []);
    const clearResultTimers = useCallback(() => {
        resultTimersRef.current.forEach(id => clearTimeout(id));
        resultTimersRef.current = [];
    }, []);
    useEffect(() => clearResultTimers, [clearResultTimers]);

    const vibrate = useCallback((pattern: number | number[]) => {
        try {
            if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
            navigator.vibrate?.(pattern);
        } catch (_) {}
    }, []);

    const openSystemById = useCallback((systemId: string) => {
        const system = systems.find(sys => sys.id === systemId);
        if (!system) return;
        setActiveSystem(system);
        orbitalSystemRef.current?.highlightSystemsByIds([systemId]);
        orbitalSystemRef.current?.focusSystem(systemId);
        scheduleResult(() => {
            setModalImages(system.modalUrls);
            setIsModalOpen(true);
        }, 600);
    }, [systems, scheduleResult]);

    const { isListening, isProcessing, isLoadingModel, modelLoadProgress, isStarting, voiceMode, start, stop } = useVoiceRecognition({
        onInterim: (text) => setInterimTranscript(text),
        onStart: () => {
            setInterimTranscript('');
            showFeedback("OUVINDO...");
        },
        onEnd: () => { setInterimTranscript(''); },
        onError: (error) => {
            setInterimTranscript('');
            if (voiceTestRef.current) {
                const test = voiceTestRef.current;
                voiceTestRef.current = null;
                saveVoiceTestResult({ phraseId: test.phrase.id, mode: voiceMode, transcript: `(erro: ${error})`, ok: false, latencyMs: Date.now() - test.startedAt, at: Date.now() });
                setVoiceTestVersion(v => v + 1);
            }
            vibrate(error === 'no-speech' || error === 'not-understood' ? 60 : [80, 40, 80]);
            // Todo código vira mensagem pt-BR — nada de erro cru em inglês na tela.
            const messages: Record<string, string> = {
                'not-allowed': "PERMISSÃO DE MICROFONE NEGADA.",
                'no-speech': "NÃO OUVI NADA. TENTE DE NOVO.",
                'not-understood': "NÃO CONSEGUI ENTENDER. TENTE DE NOVO.",
                'not-supported': "RECONHECIMENTO DE VOZ NÃO SUPORTADO.",
                'network-fallback': "REDE INSTÁVEL — TENTANDO MODO OFFLINE...",
                'network': "ERRO DE REDE. VERIFIQUE A CONEXÃO.",
                'timeout': "TEMPO ESGOTADO. TENTE DE NOVO.",
                'worker-crash': "ERRO AO PROCESSAR VOZ. TENTE NOVAMENTE.",
                'model-error': "IA OFFLINE INDISPONÍVEL. CONECTE À INTERNET E TENTE DE NOVO.",
                'model-load-failed': "IA OFFLINE AINDA NÃO BAIXADA. CONECTE À INTERNET E TENTE DE NOVO.",
                'mic-error': "ERRO NO MICROFONE. TENTE DE NOVO.",
                'mic-not-found': "MICROFONE NÃO ENCONTRADO.",
                'insecure-context': "VOZ PRECISA DE CONEXÃO SEGURA (HTTPS).",
                'busy': "JÁ ESTOU OUVINDO OU PROCESSANDO...",
                'cancelled': "VOZ CANCELADA.",
                'interrupted': "VOZ INTERROMPIDA.",
                'audio-capture': "ERRO NO MICROFONE. TENTE DE NOVO.",
                'service-not-allowed': "SERVIÇO DE VOZ INDISPONÍVEL. TENTE DE NOVO.",
            };
            showFeedback(messages[error] || "ERRO NA VOZ. TENTE DE NOVO.");
        },
        // Alternativas do online: ganha quem casa com comando conhecido.
        scoreTranscript: (transcript) => {
            // Código exato único ("201B") ganha de alternativa parecida
            // ("201") mesmo com confiança menor; exato duplicado vale 3.
            const exactIds = exactSatelliteSystemIds(transcript, systems);
            if (exactIds.length === 1) return 4;
            if (exactIds.length > 1) return 3;
            const lower = transcript.toLowerCase();
            if (["onde estou", "qual linha", "que linha", "minha localização"].some(t => lower.includes(t))) return 3;
            if (parseFromToCommand(transcript)) return 3;
            if (matchTourByVoice(transcript, tours)) return 3;
            if (findMatchingItems(transcript, searchCache).length > 0) return 2;
            return 0;
        },
        onResult: (transcript) => {
            console.log("🎤 App: Recebido transcript:", transcript);
            setInterimTranscript('');
            clearResultTimers();

            // Bateria de teste: grava acerto/latência e não executa o comando.
            if (voiceTestRef.current) {
                const test = voiceTestRef.current;
                voiceTestRef.current = null;
                const corrected = applyPhoneticCorrections(transcript).toLowerCase();
                const ok = test.phrase.expectAny.every(term => corrected.includes(term) || transcript.toLowerCase().includes(term));
                saveVoiceTestResult({ phraseId: test.phrase.id, mode: voiceMode, transcript, ok, latencyMs: Date.now() - test.startedAt, at: Date.now() });
                setVoiceTestVersion(v => v + 1);
                vibrate(ok ? 30 : [80, 40, 80]);
                showFeedback(ok ? "TESTE: ACERTO ✓" : "TESTE: NÃO BATEU ✗");
                return;
            }

            // Resposta à pergunta de ambiguidade ("primeiro"/"segundo"/sim/não).
            if (pendingAmbiguityRef.current) {
                const choice = parseConfirmation(transcript);
                if (choice) {
                    const option = pendingAmbiguityRef.current[choice === 'first' ? 0 : 1];
                    setPendingAmbiguity(null);
                    vibrate(30);
                    showFeedback(`ABRINDO: ${option.label.toUpperCase()}`);
                    openSystemById(option.systemId);
                    return;
                }
                setPendingAmbiguity(null); // falou outra coisa: segue como comando novo
            }

            const lowerTranscript = transcript.toLowerCase();

            const locationTriggers = ["onde estou", "qual linha", "que linha", "minha localização", "qual o local"];
            const specificLocationTrigger = "estou na ";

            let isLocationQuery = locationTriggers.some(t => lowerTranscript.includes(t));
            let suggestedLine = undefined;

            if (lowerTranscript.includes(specificLocationTrigger)) {
                isLocationQuery = true;
                suggestedLine = lowerTranscript.split(specificLocationTrigger)[1]?.replace(/[?]/g, '').trim();
            }

            if (isLocationQuery) {
                handleWhereAmI(suggestedLine);
                return;
            }

            const fromTo = parseFromToCommand(transcript);
            if (fromTo) {
                showFeedback(`NAVEGANDO: ${fromTo.from.toUpperCase()} ➔ ${fromTo.to.toUpperCase()}`);
                handleFromToNavigation(fromTo.from, fromTo.to);
                return;
            }

            const correctedTranscript = applyPhoneticCorrections(transcript);

            if (!correctedTranscript || correctedTranscript.trim().length === 0) {
                showFeedback("NÃO CONSEGUI ENTENDER. TENTE NOVAMENTE.");
                return;
            }

            showFeedback(`VOCÊ DISSE: "${correctedTranscript.toUpperCase()}"`);

            // Tour só com intenção clara ("vamos para...", "tour...").
            // Palavra única ("oficina") vai pra busca.
            const matchingTour = matchTourByVoice(transcript, tours);

            if (matchingTour) {
                vibrate(30);
                showFeedback(`INICIANDO TOUR: ${matchingTour.name.toUpperCase()}`);
                scheduleResult(() => {
                    startTour(matchingTour);
                }, 1000);
                return;
            }

            // Empate entre sistemas = pergunta, nunca chute. Código exato
            // pontua 1 no ranking e vence claro sem perguntar.
            const decision = decideAmbiguity(rankSystemCandidates(transcript, systems));
            if (decision.kind === 'ambiguous') {
                const options = decision.options.map(o => ({ systemId: o.id, label: o.label })) as [AmbiguityOption, AmbiguityOption];
                setPendingAmbiguity(options);
                vibrate(60);
                showFeedback("VOCÊ QUIS DIZER…?");
                scheduleResult(() => setPendingAmbiguity(null), 30000);
                return;
            }

            const found = findMatchingItems(transcript, searchCache);

            const systemIdsToHighlight = found.map(item => item.systemId);
            orbitalSystemRef.current?.highlightSystemsByIds(systemIdsToHighlight);

            if (found.length > 0) {
                vibrate(30);
                const system = systems.find(s => s.id === found[0].systemId);
                if (system) setActiveSystem(system);
                const imageUrls = Array.from(new Set(found.flatMap((item: SearchItem) => item.imageUrls)));
                orbitalSystemRef.current?.focusSystem(found[0].systemId);
                scheduleResult(() => {
                    setModalImages(imageUrls);
                    setIsModalOpen(true);
                }, 1000);
            } else {
                vibrate(60);
                scheduleResult(() => {
                    showFeedback(`NENHUM RESULTADO PARA: "${correctedTranscript.toUpperCase()}"`);
                }, 1500);
            }
        },
    });

    // Feedback visual para o processamento do Whisper
    useEffect(() => {
        if (isLoadingModel) {
            const progressText = modelLoadProgress > 0 && modelLoadProgress < 100
                ? `CARREGANDO IA OFFLINE: ${modelLoadProgress}%`
                : "ATIVANDO IA OFFLINE...";
            showFeedback(progressText, 10000);
        } else if (isProcessing) {
            showFeedback("PROCESSANDO...", 30000);
        }
    }, [isLoadingModel, isProcessing, modelLoadProgress, showFeedback]);

    const handleOrbClick = useCallback((systemId: string) => {
        if (activeTour) return;
        const system = systems.find(s => s.id === systemId);
        if (!system) return;

        if (isAdmin) {
            setEditingSystem(system);
        } else {
            setActiveSystem(system);
            setModalImages(system.modalUrls);
            setIsModalOpen(true);
        }
    }, [isAdmin, systems, activeTour]);

    const handleQuickSearchSelect = useCallback((systemId: string) => {
        const system = systems.find(s => s.id === systemId);
        if (system) {
            setIsQuickSearchOpen(false);
            // Use imperative focus instead of state to prevent re-renders
            orbitalSystemRef.current?.focusSystem(system.id);
            setActiveSystem(system);
            setModalImages(system.modalUrls);
            setIsModalOpen(true);
        }
    }, [systems]);

    const handleCloseModal = useCallback(() => {
        clearResultTimers();
        setIsModalOpen(false);
        setActiveSystem(null);

        // Delay the heavy orbital system reset until the modal fade-out is done (300ms)
        // This prevents frame drops/flickering on mobile by separating the animations
        if (!activeTour) {
            setTimeout(() => {
                orbitalSystemRef.current?.highlightSystemsByIds([]);
                orbitalSystemRef.current?.focusSystem(null);
            }, 350);
        }
    }, [activeTour, clearResultTimers]);

    const handleVoiceToggle = useCallback(() => {
        // Ouvindo/iniciando/processando: toque para/cancela (nunca segunda escuta).
        if (isListening || isStarting || isProcessing) {
            stop();
        } else {
            start();
        }
    }, [isListening, isStarting, isProcessing, start, stop]);

    const handleAdminToggle = useCallback(() => {
        if (isAdmin) {
            setIsAdmin(false);
            setEditingSystem(null);
            showFeedback("SESSÃO DE ADMIN ENCERRADA");
        } else {
            setIsLoginModalOpen(true);
        }
    }, [isAdmin, showFeedback]);

    const loginAttemptsRef = useRef({ count: 0, lockedUntil: 0 });
    const handleAttemptLogin = useCallback((email: string) => {
        // Modo de edição LOCAL (sem backend): não é autenticação de verdade,
        // edições ficam só neste aparelho. Mitigação: trava após tentativas
        // erradas repetidas. Auth real exige backend — decisão do Near.
        const now = Date.now();
        if (now < loginAttemptsRef.current.lockedUntil) {
            showFeedback("MUITAS TENTATIVAS. AGUARDE UM POUCO.");
            setIsLoginModalOpen(false);
            return;
        }
        const normalized = email.trim().toLowerCase();
        if (normalized === "naylanmoreira350@gmail.com") {
            loginAttemptsRef.current = { count: 0, lockedUntil: 0 };
            setIsAdmin(true);
            showFeedback("BEM-VINDO, NEAR!");
        } else if (normalized) {
            loginAttemptsRef.current.count++;
            if (loginAttemptsRef.current.count >= 5) {
                loginAttemptsRef.current = { count: 0, lockedUntil: now + 30_000 };
                showFeedback("MUITAS TENTATIVAS. AGUARDE 30 SEGUNDOS.");
            } else {
                showFeedback("E-MAIL INCORRETO.");
            }
        }
        setIsLoginModalOpen(false);
    }, [showFeedback]);

    const handleSaveSystemCoordinates = useCallback((systemId: string, x: number, y: number) => {
        setSystems(prev => prev.map(s => s.id === systemId ? { ...s, mapCoordinates: { x, y } } : s));
        showFeedback("Posição salva no mapa!");
    }, [showFeedback]);

    const handleSaveSystem = useCallback((systemToSave: OrbitalSystemType) => {
        const systemExists = systems.some(s => s.id === systemToSave.id);

        if (systemExists) {
            setSystems(prev => prev.map(s => s.id === systemToSave.id ? systemToSave : s));
            showFeedback("Sistema atualizado!");
        } else {
            setSystems(prev => [...prev, systemToSave]);
            showFeedback("Sistema adicionado!");
        }
        setEditingSystem(null);
    }, [systems, showFeedback]);

    const handleDeleteSystem = useCallback((systemId: string) => {
        if (window.confirm("Tem certeza de que deseja excluir este sistema? Isso também o removerá de todos os tours.")) {
            try {
                const existing = readDeletedIds('orbitalDeletedSystemIds');
                localStorage.setItem('orbitalDeletedSystemIds',
                    JSON.stringify(Array.from(new Set([...existing, systemId]))));
            } catch (_) {}
            setSystems(prev => prev.filter(s => s.id !== systemId));
            setTours(prevTours => prevTours.map(tour => ({
                ...tour,
                steps: tour.steps.filter(step => step.systemId !== systemId)
            })));
            showFeedback("Sistema excluído.");
            setEditingSystem(null);
        }
    }, [showFeedback]);

    const handleAddNewSystem = useCallback(() => {
        setEditingSystem('__NEW__');
    }, []);

    const handleOpenQuickSearch = useCallback(() => setIsQuickSearchOpen(true), []);
    const handleOpenTours = useCallback(() => setIsTourSelectionOpen(true), []);

    // --- Tour Logic ---
    const startTour = useCallback((tour: Tour) => {
        if (tour.steps.length === 0) {
            showFeedback("Este tour não possui etapas.");
            return;
        }
        setIsTourSelectionOpen(false);
        setActiveTour(tour);
    }, [showFeedback]);

    const endTour = useCallback(() => {
        setActiveTour(null);
        setCurrentTargetId(null);
        setDistanceToTarget(null);
        // Reset orbital system
        setTimeout(() => {
            orbitalSystemRef.current?.highlightSystemsByIds([]);
            orbitalSystemRef.current?.focusSystem(null);
        }, 1000);
    }, []);

    const handleTourSystemFocus = useCallback((systemId: string) => {
        setCurrentTargetId(systemId);
        orbitalSystemRef.current?.highlightSystemsByIds([systemId]);
        orbitalSystemRef.current?.focusSystem(systemId);
    }, []);

    const handleExportSystems = useCallback(() => {
        const dataStr = JSON.stringify(systems, null, 2);
        const blob = new Blob([dataStr], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "systems_data.json";
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        showFeedback("Dados exportados!");
    }, [systems, showFeedback]);

    const handleCloseLoginModal = useCallback(() => setIsLoginModalOpen(false), []);
    const handleCloseQuickSearch = useCallback(() => setIsQuickSearchOpen(false), []);
    const handleCloseTourSelection = useCallback(() => setIsTourSelectionOpen(false), []);
    const handleCloseEditingSystem = useCallback(() => setEditingSystem(null), []);
    const handleOpenMapModal = useCallback(() => setIsMapModalOpen(true), []);
    const handleCloseMapModal = useCallback(() => setIsMapModalOpen(false), []);
    const handleOpenFromToModal = useCallback(() => setIsFromToModalOpen(true), []);
    const handleCloseFromToModal = useCallback(() => setIsFromToModalOpen(false), []);
    const handleUpdateSW = useCallback(() => updateServiceWorker(true), [updateServiceWorker]);
    const handleDismissRefresh = useCallback(() => setNeedRefresh(false), [setNeedRefresh]);



    const speak = useCallback(async (text: string) => {
        if (!window.speechSynthesis) {
            showFeedback(text.toUpperCase());
            return;
        }

        window.speechSynthesis.cancel();

        // Vozes podem não ter carregado na primeira chamada: espera o evento.
        let voices = window.speechSynthesis.getVoices();
        if (voices.length === 0) {
            voices = await new Promise<SpeechSynthesisVoice[]>((resolve) => {
                const timer = setTimeout(() => resolve(window.speechSynthesis.getVoices()), 800);
                window.speechSynthesis.addEventListener('voiceschanged', () => {
                    clearTimeout(timer);
                    resolve(window.speechSynthesis.getVoices());
                }, { once: true });
            });
        }

        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = 'pt-BR';
        utterance.rate = 1.0;
        utterance.pitch = 1.0;

        const ptVoices = voices.filter(v => v.lang.toLowerCase().startsWith('pt'));
        // Offline, voz "Google" (rede) pode ficar muda: prefere voz local.
        const preferredVoice = (!navigator.onLine
            ? ptVoices.find(v => v.localService)
            : ptVoices.find(v =>
                (v.name.includes('Google') || v.name.includes('Natural')) &&
                (v.name.toLowerCase().includes('male') || v.name.toLowerCase().includes('homem') || v.name.includes('Daniel') || v.name.includes('Antonio')))
            ) || ptVoices.find(v => v.localService) || ptVoices[0];

        if (preferredVoice) utterance.voice = preferredVoice;
        utterance.onerror = () => {
            // TTS mudo não pode ser silencioso: mostra o texto.
            showFeedback(text.toUpperCase(), 6000);
        };

        window.speechSynthesis.speak(utterance);
    }, [showFeedback]);

    const { getStablePosition, findNearestSystem, isLocating: isLocatingGPS, startWatching, stopWatching, lastLocation } = useGeolocation();

    // Monitoramento contínuo de GPS sob demanda (Apenas quando Tour estiver ativo ou RailwayMap estiver aberto)
    useEffect(() => {
        const shouldWatch = (isAdmin && !!activeTour) || isRailwayMapOpen;
        if (shouldWatch) {
            startWatching();
        } else {
            stopWatching();
        }
    }, [isAdmin, activeTour, isRailwayMapOpen, startWatching, stopWatching]);

    const handleCloseRailwayMap = useCallback(() => {
        setIsRailwayMapOpen(false);
    }, []);

    const handleOpenRailwayMap = useCallback(() => {
        setIsRailwayMapOpen(true);
    }, []);

    const [currentTargetId, setCurrentTargetId] = useState<string | null>(null);
    const [distanceToTarget, setDistanceToTarget] = useState<number | null>(null);
    const lastSpokenDistanceRef = useRef<number | null>(null);
    const spokenForTargetRef = useRef<string | null>(null);

    // Navegação Reativa: Calcula distância ao alvo atual do Tour (Apenas ADMIN)
    useEffect(() => {
        if (isAdmin && activeTour && currentTargetId && lastLocation) {
            const system = systems.find(s => s.id === currentTargetId);
            if (!system) return;

            let dist = Infinity;
            if (system.path && system.path.length > 0) {
                dist = findNearestSystem(lastLocation, [system])?.nearest.distance ?? Infinity;
            } else if (system.locationData) {
                const R = 6371e3;
                const toRad = Math.PI / 180;
                const Δφ = (lastLocation.latitude - system.locationData.latitude) * toRad;
                const Δλ = (lastLocation.longitude - system.locationData.longitude) * toRad;
                const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
                    Math.cos(system.locationData.latitude * toRad) * Math.cos(lastLocation.latitude * toRad) *
                    Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
                dist = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
            }

            setDistanceToTarget(dist);

            // Trocar de alvo reseta os alertas (chegada no alvo seguinte fala).
            if (spokenForTargetRef.current !== currentTargetId) {
                spokenForTargetRef.current = currentTargetId;
                lastSpokenDistanceRef.current = null;
            }
            // Afastou de verdade: rearma pra anunciar na próxima aproximação.
            if (shouldRearmDistanceAlert(dist, lastSpokenDistanceRef.current)) {
                lastSpokenDistanceRef.current = null;
            }
            // Cruzamento de limiar, não faixa estreita: pulo de GPS não pula aviso.
            const crossed = crossedDistanceThreshold(dist, lastSpokenDistanceRef.current);
            if (crossed !== null) {
                lastSpokenDistanceRef.current = crossed;
                if (crossed === 0) speak(`Você chegou na ${system.name}!`);
                else if (crossed === 20) speak(`Você está chegando na ${system.name}. Faltam 20 metros.`);
                else speak(`Faltam ${crossed} metros para ${system.name}`);
            }
        } else {
            setDistanceToTarget(null);
            lastSpokenDistanceRef.current = null;
            spokenForTargetRef.current = null;
        }
    }, [isAdmin, activeTour, currentTargetId, lastLocation, systems, findNearestSystem, speak]);

    const handleWhereAmI = useCallback(async (suggestedLine?: string) => {
        showFeedback("BUSCANDO LOCALIZAÇÃO...");
        try {
            const currentPos = await getStablePosition(1);
            
            // Log para debug no console do administrador
            console.log(`📍 GPS: Lat=${currentPos.latitude}, Lon=${currentPos.longitude}, Acurácia=${currentPos.accuracy}m`);

            const result = findNearestSystem(currentPos, systems);

            const isLowAccuracy = currentPos.accuracy && currentPos.accuracy > 15;

            if (result) {
                const { nearest, others, lowConfidence } = result;
                const systemName = nearest.system.name;
                const normalizedSystemName = normalizeText(systemName);
                const normalizedSuggested = suggestedLine ? normalizeText(suggestedLine) : null;

                let responseText = "";
                
                if (normalizedSuggested) {
                    // O usuário perguntou: "Estou na [suggestedLine]?"
                    const isCorrect = normalizedSystemName.includes(normalizedSuggested) || normalizedSuggested.includes(normalizedSystemName);
                    
                    if (isCorrect) {
                        responseText = `Sim, você está na linha ${systemName}`;
                    } else {
                        responseText = `Não, você não está na linha ${suggestedLine}. Você está na linha ${systemName}`;
                    }
                } else {
                    // Pergunta genérica: "Onde estou?"
                    responseText = `Você está na linha ${systemName}`;
                }

                if (lowConfidence && others.length > 0) {
                    const otherName = others[0].system.name;
                    responseText += `. Atenção: a linha ${otherName} também está muito próxima.`;
                }
                // Aviso de GPS fraco vai JUNTO da resposta, não é sobrescrito por ela.
                if (isLowAccuracy) {
                    responseText += `. Sinal GPS fraco: precisão de ${Math.round(currentPos.accuracy!)} metros.`;
                }

                showFeedback(responseText.toUpperCase());
                speak(responseText);
            } else {
                const errorMsg = "Não encontrei nenhuma linha mapeada neste local.";
                showFeedback(errorMsg.toUpperCase());
                speak(errorMsg);
            }
        } catch (err) {
            const errorMsg = "Erro ao buscar geolocalização. Verifique se o GPS está ativo.";
            showFeedback("ERRO AO BUSCAR GPS");
            speak(errorMsg);
            console.error(err);
        }
    }, [getStablePosition, findNearestSystem, systems, showFeedback, speak]);

    const handleFromToNavigation = useCallback((from: string, to: string) => {
        setIsFromToModalOpen(false);
        
        // Use our search service to find match for each
        const fromItems = findMatchingItems(from, searchCache);
        const toItems = findMatchingItems(to, searchCache);

        if (fromItems.length === 0 || toItems.length === 0) {
            const missing = fromItems.length === 0 ? from : to;
            showFeedback(`NÃO ENCONTREI: "${missing.toUpperCase()}"`);
            return;
        }

        // Create a temporary tour
        const combinedSteps = [
            ...fromItems.map(item => ({ systemId: item.systemId })),
            ...toItems.map(item => ({ systemId: item.systemId }))
        ];

        // Remove duplicates while keeping order
        const uniqueSteps = combinedSteps.filter((step, index, self) =>
            index === self.findIndex((s) => s.systemId === step.systemId)
        );

        const tempTour: Tour = {
            id: `temp-from-to-${Date.now()}`,
            name: `DE: ${from.toUpperCase()} PARA: ${to.toUpperCase()}`,
            steps: uniqueSteps
        };

        startTour(tempTour);
    }, [searchCache, startTour, showFeedback]);

    const handleOpenSystemImages = useCallback((urls: string[]) => {
        if (urls.length > 0) {
            const matchedSystem = systems.find(s => s.modalUrls.includes(urls[0]));
            if (matchedSystem) setActiveSystem(matchedSystem);
        }
        setModalImages(urls);
        setIsModalOpen(true);
    }, [systems]);

    return (
        <div className="relative w-full overflow-hidden font-sans cursor-grab touch-none transition-colors duration-500 bg-[radial-gradient(ellipse_at_center,_#1a0b2e_0%,_#000000_100%)]" style={{ height: '100dvh' }}>

            <OfflineSetupProgress systems={systems} />
            <ParallaxBackground />

            <Suspense fallback={null}>
            <TourDeckModal
                isOpen={!!activeTour}
                tour={activeTour}
                systems={systems}
                isAdmin={isAdmin}
                distanceToTarget={distanceToTarget}
                onClose={endTour}
                onSystemFocus={handleTourSystemFocus}
            />
            </Suspense>

            <Suspense fallback={null}>
            <RailwayMapModal
                isOpen={isRailwayMapOpen}
                systems={systems}
                userLocation={lastLocation}
                activeTourSystemId={currentTargetId}
                onClose={handleCloseRailwayMap}
            />
            </Suspense>

            <div className="relative z-10 flex items-center justify-center w-full h-full">
                    <OrbitalSystem
                    ref={orbitalSystemRef}
                    systems={systems}
                    onOrbClick={handleOrbClick}
                    isListening={isListening}
                    isProcessing={isProcessing || isLoadingModel}
                    voiceMode={voiceMode}
                    onVoiceToggle={handleVoiceToggle}
                    isAdmin={isAdmin}
                    onAddSystem={handleAddNewSystem}
                    isEditing={!!editingSystem}
                    onOpenQuickSearch={handleOpenQuickSearch}
                    onOpenTours={handleOpenTours}
                    showLabels={showIconLabels}
                />
            </div>

            <AdminLoginModal
                isOpen={isLoginModalOpen}
                onClose={handleCloseLoginModal}
                onLogin={handleAttemptLogin}
            />

            <QuickSearchModal
                isOpen={isQuickSearchOpen}
                onClose={handleCloseQuickSearch}
                systems={systems}
                onSelect={handleQuickSearchSelect}
            />

            <TourSelectionModal
                isOpen={isTourSelectionOpen}
                onClose={handleCloseTourSelection}
                tours={tours}
                onSelectTour={startTour}
            />

            {editingSystem && (
                <Suspense fallback={null}>
                <AdminPanel
                    systemToEdit={editingSystem}
                    systems={systems}
                    tours={tours}
                    setTours={setToursWithTombstones}
                    onSave={handleSaveSystem}
                    onDelete={handleDeleteSystem}
                    onClose={handleCloseEditingSystem}
                    onOpenMap={handleOpenRailwayMap}
                />
                </Suspense>
            )}

            <FromToModal 
                isOpen={isFromToModalOpen}
                onClose={handleCloseFromToModal}
                onNavigate={handleFromToNavigation}
            />

            <FeedbackMessage message={feedbackMessage} />

            <Suspense fallback={null}>
            <ImageModal
                isOpen={isModalOpen}
                imageUrls={modalImages}
                systemId={activeSystem?.id || ''}
                systemName={activeSystem?.name || ''}
                onClose={handleCloseModal}
            />
            </Suspense>

            <UpdatePrompt
                offlineReady={offlineReady}
                needRefresh={needRefresh}
                onUpdate={handleUpdateSW}
                onClose={handleDismissRefresh}
            />

            <Suspense fallback={null}>
            <MapModal
                isOpen={isMapModalOpen}
                onClose={handleCloseMapModal}
                systems={systems}
                isAdmin={isAdmin}
                onSaveCoordinates={handleSaveSystemCoordinates}
                onOpenSystemImages={handleOpenSystemImages}
                onExport={handleExportSystems}
            />
            </Suspense>

            {/* Transcript ao vivo enquanto fala (online) */}
            {interimTranscript && (
                <div aria-live="polite" className="fixed left-1/2 z-[65] w-fit max-w-[72vw] -translate-x-1/2 rounded-full border border-cyan-400/30 bg-black/55 px-3 py-1.5 text-center text-sm font-medium text-cyan-100/90 backdrop-blur"
                    style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 10.5rem)' }}>
                    🎤 {interimTranscript}
                </div>
            )}
            {/* Estado de voz pra leitor de tela */}
            <div aria-live="polite" className="sr-only">
                {isListening ? `Ouvindo, voz ${voiceMode}` : isProcessing || isLoadingModel ? 'Processando voz' : feedbackMessage}
            </div>
            {pendingAmbiguity && (
                <VoiceAmbiguityPrompt
                    options={pendingAmbiguity}
                    onChoose={(option) => { setPendingAmbiguity(null); vibrate(30); openSystemById(option.systemId); }}
                    onDismiss={() => setPendingAmbiguity(null)}
                    onAnswerByVoice={() => start()}
                />
            )}
            <VoiceTestPanel
                isOpen={isVoiceTestOpen}
                onClose={() => setIsVoiceTestOpen(false)}
                voiceMode={voiceMode}
                isListening={isListening}
                isProcessing={isProcessing || isLoadingModel}
                resultsVersion={voiceTestVersion}
                onSpeakPhrase={(phrase) => {
                    voiceTestRef.current = { phrase, startedAt: Date.now() };
                    start();
                }}
            />
            <InstallPrompt />
            {isAdmin && !editingSystem && (
                <button
                    onClick={() => setIsVoiceTestOpen(true)}
                    className="fixed right-4 z-50 min-h-[52px] rounded-full border border-cyan-400/70 bg-black/70 px-4 text-sm font-bold text-white active:bg-cyan-500/30"
                    style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 1.5rem)' }}
                >
                    🎤 TESTE DE VOZ
                </button>
            )}

            <div className="fixed left-4 z-50 flex flex-col gap-4" style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 1.5rem)' }}>
                {!editingSystem && !activeTour && (
                    <>
                        <button
                            title="Navegação De-Para"
                            onClick={handleOpenFromToModal}
                            className="group relative w-12 h-12 rounded-full bg-black/60 border border-blue-500 flex items-center justify-center text-white transition-all duration-300 hover:scale-110 hover:bg-blue-500/20"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M13 7l5 5m0 0l-5 5m5-5H6" />
                            </svg>
                            <span className={`absolute left-14 whitespace-nowrap bg-black/80 px-2 py-1 rounded text-xs font-bold border border-blue-500/50 transition-all duration-1000 ${showIconLabels ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}>
                                DE-PARA
                            </span>
                        </button>
                        <button
                            title="Ver Mapa do Ecossistema"
                            onClick={handleOpenMapModal}
                            className="group relative w-12 h-12 rounded-full bg-black/60 border border-emerald-500 flex items-center justify-center text-white transition-all duration-300 hover:scale-110 hover:bg-emerald-500/20"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M9 20l-5.447-2.724A1 1 0 013 16.382V5.618a1 1 0 011.447-.894L9 7m0 13l6-3m-6 3V7m6 10l4.553 2.276A1 1 0 0021 18.382V7.618a1 1 0 00-.553-.894L15 4m0 13V4m0 0L9 7" />
                            </svg>
                            <span className={`absolute left-14 whitespace-nowrap bg-black/80 px-2 py-1 rounded text-xs font-bold border border-emerald-500/50 transition-all duration-1000 ${showIconLabels ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}>
                                LAYOUT
                            </span>
                        </button>
                        <button
                            title={isAdmin ? "Sair do Modo Admin" : "Acesso de Admin"}
                            onClick={handleAdminToggle}
                            className="group relative w-12 h-12 rounded-full bg-black/60 border border-purple-500 flex items-center justify-center text-white transition-all duration-300 hover:scale-110 hover:bg-purple-500/20"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                                <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                            </svg>
                            <span className={`absolute left-14 whitespace-nowrap bg-black/80 px-2 py-1 rounded text-xs font-bold border border-purple-500/50 transition-all duration-1000 ${showIconLabels ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}>
                                {isAdmin ? 'SAIR' : 'CONFIG'}
                            </span>
                        </button>
                    </>
                )}
            </div>

        </div>
    );
};

export default App;