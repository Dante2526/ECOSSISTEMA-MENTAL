
import type { OrbitalSystem, SearchItem, Tour } from '../types';
import { parseNumberWords, rankCandidates, decideAmbiguity, type RankedCandidate } from './fuzzySearch.ts';

export function normalizeText(text: string | null | undefined): string {
    if (!text) return '';
    return text
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/<br>/g, '') // remove html tags from satellite names
        .replace(/[^a-z0-9]/g, '') // remove all non-alphanumeric chars
        .replace(/([a-z]+)0+([1-9]\d*)/g, '$1$2') // tp04 -> tp4, tp010 -> tp10
        .replace(/([a-z]+)0+$/g, '$10'); // tp000 -> tp0
}

export function applyPhoneticCorrections(transcript: string): string {
    // "em" sozinho pode ser o Whisper ouvindo "um" (linha 01 existe);
    // em frase é preposição e nunca vira número.
    const whole = transcript.trim().toLowerCase().replace(/[.?!]$/, '');
    if (whole === 'em' || whole === 'linha em') return '1';
    // Mapeamento exaustivo de números por extenso para dígitos

    // Mapeamento exaustivo de números por extenso para dígitos
    const numberMap: { [key: string]: string } = {
        'zero': '0', 'um': '1', 'uma': '1', 'dois': '2', 'duas': '2', 'tres': '3', 'três': '3',
        'quatro': '4', 'cinco': '5', 'seis': '6', 'meia': '6', 'sete': '7',
        'oito': '8', 'nove': '9', 'dez': '10', 'onze': '11', 'doze': '12',
        'treze': '13', 'quatorze': '14', 'quinze': '15', 'dezesseis': '16',
        'dezessete': '17', 'dezoito': '18', 'dezenove': '19', 'vinte': '20',
        'trinta': '30', 'quarenta': '40', 'cinquenta': '50', 'sessenta': '60',
        'setenta': '70', 'oitenta': '80', 'noventa': '90', 'cem': '100',
        'cento': '100', 'duzentos': '200', 'trezentos': '300',
        // Casos Compostos e Específicos do Usuário
        'cento e cinquenta e um': '151', 'cento e cinquenta': '150', 'cento cinquenta e um': '151',
        'um cinco um': '151', 'um cinco 1': '151',
        'duzentos e um': '201', 'duzentos e dois': '202',
        'cento e oitenta e sete': '187', 'oitenta e sete': '187', 'cento oitenta e sete': '187',
        'cento e cinquenta e nove': '159', 'cento cinquenta e nove': '159',
        '150 y 50': '151', '150 e 50': '151', 'zero um': '01', 'zero 1': '01',
        'hum': 'um', 'hum um': '01', // 'em' é preposição, não vira '1' 'hum 1': '01', 'zero hum': '01',
        // 'sim'/'oi' NÃO viram número: não existe linha 5 nem 8 no catálogo
        // (data/initialData.ts) e palavra comum não pode virar código.
        'doix': '2', 'mea': '6', 'seche': '7', 'sechi': '7', 'trex': '3',
        // Códigos de Orbe (TP2B, etc)
        'tp dois b': 'tp2b', 'tp 2 b': 'tp2b', 'tp 02b': 'tp2b',
        'tp doisb': 'tp2b', 'tepe': 'tp', 'te pe': 'tp', 'tp2 b': 'tp2b',
        'tep dois b': 'tp2b', 'tepê': 'tp', 'tp dois bê': 'tp2b',
        'tp zero um': 'tp01', 'tepe zero um': 'tp01', 'tepe 01': 'tp01',
        'tp zero quatro': 'tp04', 'tepe zero quatro': 'tp04', 'tp 4': 'tp4', 'tepe 4': 'tp4',
        // 201-B — todas as variações do Whisper v3
        'dois zero um b': '201b', 'dois zero um bê': '201b', 'dois zero um be': '201b',
        'dois zero beio': '201b', 'dois zero beyo': '201b', 'dois zero bei': '201b',
        'dois zero b': '201b', 'dois zero bê': '201b', 'dois zero vê': '201b',
        'dois zero 1 b': '201b', 'dois zero um v': '201b', 'dois zero 1 v': '201b',
        '2 zero um b': '201b', '2 zero 1 b': '201b', '2 0 1 b': '201b',
        '2 0 um b': '201b', '2 0 1 bê': '201b', '2 0 1 be': '201b',
        '201 beio': '201b', '201 bei': '201b', '201 bê': '201b', '201 be': '201b', '201 ve': '201b',
        '201 v': '201b', '2 1 b': '201b', '2 1 bê': '201b', '2 1 be': '201b',
        '2 1 beio': '201b', '2 1 v': '201b', '21b': '201b', '21 b': '201b',
        'um meia sete': '167', 'um meia set': '167', 'um me sete': '167',
        'cento e sessenta e sete': '167', 'cento sessenta e sete': '167',
        'um oito sete': '187', '87': '187',
        'um seis um': '161', '11': '161',
        'um seis dois': '162', '12': '162',
        'um seis tres': '163', '13': '163',
        'um seis quatro': '164', '14': '164',
        'um seis cinco': '165', '15': '165',
        'um seis seis': '166', '16': '166',
        'um seis sete': '167', '17': '167',
        // '18' NÃO vira '168': nenhum dos dois existe no catálogo.
        // Já 11–17→161–167 e 87→187 são intencionais e provados no catálogo:
        // linhas curtas 11–17/87 não existem; 161–167/187 existem.
        'um seis oito': '168',
        // Confusões Fonéticas T/D e P/B (Offline Whisper)
        'dp': 'tp', 'depe': 'tp', 'de pe': 'tp', 'dp01': 'tp01', 'dp1': 'tp1',
        'b13': 'p13', 'b 13': 'p13', 'be 13': 'p13', 'b13b': 'p13b', 'b13 b': 'p13b',
        'beire': 'p', 'beireh': 'p', 'beire 3': 'p13', '3 e b': '13b', 'p 13 b': 'p13b',
        // Casos de Falha do Número 1 (TP01) - Apenas transcrições específicas confirmadas
        'atepeu': 'tp01', 'tepeu': 'tp01', 'tep eu': 'tp01', 'depele': 'tp01', 'tem pesarum': 'tp01', 'tem pezaram': 'tp01', '3-01': 'tp01',
        // Casos de Falha da TP05
        'tem 5': 'tp05', 'tem cinco': 'tp05', 'tem cinquo': 'tp05',
        't p 5': 'tp05', 't p cinco': 'tp05', 'te pe cinco': 'tp05', 'te pe 5': 'tp05',
        'tepe cinco': 'tp05', 'tepe 5': 'tp05', 'tepê cinco': 'tp05', 'tepê 5': 'tp05',
        'tê pê cinco': 'tp05', 'tê pê 5': 'tp05', 'dp 5': 'tp05', 'dp cinco': 'tp05',
        'dê pê 5': 'tp05', 'dê pê cinco': 'tp05', 'cp 5': 'tp05', 'cp cinco': 'tp05',
        // P-lines phonetic
        'pe treze': 'p13', 'pe quatorze': 'p14', 'pe quinze': 'p15', 'pe dezessete': 'p17', 'pe dezessis': 'p16', 'pe dezesseis': 'p16'
    };

    const fillerWords = ['então', 'tipo', 'eh', 'ah', 'hmm', 'quero', 'procurar', 'ir', 'no', 'na', 'para', 'veja', 'mostre', 'me', 'por', 'favor', 'linhas', 'dos', 'das', 'a', 'o', 'e', 'vamos', 'vamu', 'vamus', 'bora'];

    let corrected = parseNumberWords(transcript).toLowerCase()
        // --- REGRA PRIORITÁRIA 201-B ---
        // Captura agressiva de "201-B" ignorando vírgulas, pontos e separações.
        // Cobre: "dois, zero be", "2, 0 1 b", "dois zero beio", "dois zero 1 v", etc.
        // Alternativas longas primeiro e lookahead: "201 bê" com \b casava
        // só o "b" (ê é não-ASCII) e sobrava "201bê", que não é código nenhum.
        .replace(/\b(dois|2)\s*[,.]?\s*(zero|0)\s*[,.]?\s*(um|1)?\s*[,.]?\s*(?:beio|beyo|bei|bê|be|vê|ve|b|v)(?![a-zà-ÿ])/g, '201b')
        .replace(/\b(duzentos|200)\s*[,.]?\s*(e)?\s*[,.]?\s*(um|1)\s*[,.]?\s*(?:beio|beyo|bei|bê|be|vê|ve|b|v)(?![a-zà-ÿ])/g, '201b')
        .replace(/\b201\s*[,.]?\s*(?:beio|beyo|bei|bê|be|vê|ve|b|v)(?![a-zà-ÿ])/g, '201b')
        // -------------------------------
        .replace(/-/g, ' ')
        .replace(/½/g, ' meia ')
        .replace(/\b1\/2\b/g, ' um meia ') 
        // Confusão B/V do Whisper: "beio", "bei", "beyo", "ve", "vê" como sufixo → "b"
        .replace(/\b(\d+)\s*[,.]?\s*bei[oa]?\b/g, '$1b')
        .replace(/\b(\d+)\s*[,.]?\s*bey[oa]?\b/g, '$1b')
        .replace(/\b(\d+)\s*[,.]?\s*v[eê]\b/g, '$1b')
        .replace(/(?<![0-9])(\d+)\s*[,.]?\s*(?:bê|be)(?![a-zà-ÿ])/g, '$1b')
        .replace(/(?<![0-9])(\d+)\s*[,.]?\s*á(?![a-zà-ÿ])/g, '$1a')
        // Normalização de sufixos alfanuméricos (ex: "201 a" -> "201a", "P 13, B" -> "p13b")
        // Agora aceita vírgula ou ponto opcional entre número e letra
        .replace(/(?<![0-9])(\d+)\s*[,.]?\s*([ab])\b/g, '$1$2')
        .replace(/\b(\d+)\s*[,.]?\s*be\b/g, '$1b')
        // Limpar lixo fonético do início ("alim", "há", "é isso")
        .replace(/^(alim[,.]?\s*|há[,.]?\s*|é isso[^,]*,?\s*|ei[,.]?\s*)/i, '')
        // Uni-letras: unir "t p" ou "t e p e" em "tp"
        .replace(/\bt\s+p\b/g, 'tp')
        .replace(/\bt\s+e\s+p\s+e\b/g, 'tp')
        .replace(/\bt\u00EA\s+p\u00EA\b/g, 'tp') // tê pê
        .replace(/\bd\s+p\b/g, 'tp')
        .replace(/\bd\s+e\s+p\s+e\b/g, 'tp')
        // Política Anti-Matemática: 1,5 -> 165, 1,3 -> 163, etc.
        // O Whisper entende "um meia X" como "1,X"
        .replace(/\b1[,.](\d)\b/g, '16$1')
        // Remove qualquer ponto ou vírgula entre números (ex: 20.1 -> 201)
        .replace(/(\d)[,.](\d)/g, '$1$2')
        // Remove "a", "e", "o" entre dígitos
        .replace(/(\d)\s+[aeo]\s+(\d)/g, '$1 $2')
        .replace(/[、]/g, ' ') 
        .replace(/\by\b/g, ' e ')
        
        // Unir prefixos P/TP (ex: "p 13" -> "p13", "p 1, 3" -> "p13", "be 17" -> "p17")
        // Esta regra vem ANTES da regra do 160 para proteger os códigos P.
        .replace(/\b(tp|p|be)\s*[,.]?\s*(\d)\s*[,.]?\s*(\d)\b/g, (m, p1, p2, p3) => (p1 === 'be' ? 'p' : p1) + p2 + p3)
        .replace(/\b(tp|p|be)\s*[,.]?\s*(\d+)\b/g, (m, p1, p2) => (p1 === 'be' ? 'p' : p1) + p2)

        // Política Anti-Matemática: 1,5 -> 165, 1,3 -> 163, etc. (Usado no Whisper Mobile)
        // PROTEÇÃO: Não aplica se o termo anterior for P ou TP (com ou sem espaço)
        .replace(/(?<!tp|tp\s|p|p\s)\b1[,.](\d)\b/g, '16$1')
        
        .replace(/\s+/g, ' ')
        .trim();

    // 1. Aplicar mapeamento de números
    Object.keys(numberMap).forEach(key => {
        const regex = new RegExp(`\\b${key}\\b`, 'g');
        corrected = corrected.replace(regex, numberMap[key]);
    });

    // 2. Compactação de dígitos final (ex: "1 6 3" -> "163")
    const digitCompaction3 = /\b(\d)[, ]+(\d)[, ]+(\d)\b/g; 
    corrected = corrected.replace(digitCompaction3, '$1$2$3');
    
    const digitCompaction2 = /\b(\d)[, ]+(\d)\b/g;
    corrected = corrected.replace(digitCompaction2, '$1$2');
    
    const digitCompaction4 = /\b(\d)[, ]+(\d)[, ]+(\d)[, ]+(\d)\b/g;
    corrected = corrected.replace(digitCompaction4, '$1$2$3$4');

    // 3. Inteligência de Troca (Swap) para a faixa 160/150
    // IMPORTANTE: 151, 152, 158 e 159 são linhas REAIS do pátio! Apenas 150, 153, 154, 155, 156 e 157 são erros fonéticos da faixa 160.
    const invalid150s = ['150', '153', '154', '155', '156', '157'];
    invalid150s.forEach(num => {
        // Fronteira de palavra e TODAS as ocorrências: "1500" não vira "1600"
        // e "150 para 153" corrige os dois lados do De-Para.
        const mappedNum = num.replace('15', '16');
        corrected = corrected.replace(new RegExp(`\\b${num}\\b`, 'g'), mappedNum);
    });

    // 4. Remover filler words (especialmente no início e conectores soltos)
    fillerWords.forEach(word => {
        // Remove com limites de palavra para evitar remover partes de outras palavras
        const regex = new RegExp(`\\b${word}\\b`, 'gi');
        corrected = corrected.replace(regex, ' ');
    });

    // Limpeza final de espaços extras gerados pelas substituições
    corrected = corrected.replace(/\s+/g, ' ').trim();

    // Casos especiais para 151:
    // Whisper repetindo "um, um, um, um..."
    const repeatedUmPattern = /^(um[, ]+){2,4}um\.?$/;
    if (repeatedUmPattern.test(corrected)) {
        corrected = '151';
    }
    // Whisper devolvendo contagem "1, 2, 3, 4, 5, 1"
    const countThenOnePattern = /^1(?:[, ]+2[, ]+3[, ]+4[, ]+5[, ]+1\.?)$/;
    if (countThenOnePattern.test(corrected)) {
        corrected = '151';
    }

    // Casos especiais para 151: fala rápida ou erros fonéticos comuns
    const patternFast151 = /^(um\s+sim\s+comum|um\s+cinco\s+um|um\s+cinco\s+hum)\.?$/i;
    if (patternFast151.test(corrected)) {
        corrected = '151';
    }

    // Casos especiais para 167: fala rápida ou erros fonéticos comuns
    const patternFast167 = /^(um\s+meia\s+sete|um\s+me\s+sete|um\s+meio\s+sete|cento\s+sessenta\s+sete|um\s+6\s+7|um\s+seis\s+sete|minha\s+1\s+5\s+7)\.?$/i;
    if (patternFast167.test(corrected)) {
        corrected = '167';
    }

    // Correções fonéticas de nomes e códigos especiais do TFPM
    corrected = corrected.replace(/\bpiau\b/g, 'pial');
    corrected = corrected.replace(/\bpiaui\b/g, 'pial');
    corrected = corrected.replace(/\btrangulo\b/g, 'triangulo');
    corrected = corrected.replace(/\b2\s*(?:x|entre\s*o?\s*x|por)\s*5\b/gi, '2x5');
    corrected = corrected.replace(/\bs\s+b\b/gi, 'sb');
    corrected = corrected.replace(/\bl\s*[- ]\s*(\d+)/gi, '$1'); // "L-175" ou "L 175" -> "175"
    corrected = corrected.replace(/\bele\s+(\d+)/gi, '$1');      // "ele 175" -> "175"
    corrected = corrected.replace(/\bmeia\b/g, '6'); // "Meia" freq. usado para 6 no Brasil

    if (corrected === 'meia5p' || corrected === 'meia5' || corrected === 'neia5b' || corrected === '65p' || corrected === '65v') {
        corrected = '65b';
    }

    // 5. Correções de T/D e P/B via Regex para prefixos de códigos
    corrected = corrected
        .replace(/^dp(\d+)/g, 'tp$1') // dp01 -> tp01
        .replace(/^b(\d+)/g, 'p$1')  // b13 -> p13
        .replace(/\bdepe\b/g, 'tp')
        .replace(/\btepe\b/g, 'tp')
        .replace(/\btp\s+(\d+)/g, 'tp$1') // tp 01 -> tp01
        .replace(/\bp\s+(\d+)/g, 'p$1');  // p 13 -> p13

    return corrected;
}

export function buildSearchCache(systems: OrbitalSystem[]): SearchItem[] {
    const cache: SearchItem[] = [];
    systems.forEach(system => {
        // Use the full, less-normalized text for fulltext search to allow multi-word matching
        const fullSystemName = system.name
            .toLowerCase()
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .replace(/<br>/g, ' ');
            
        cache.push({
            systemId: system.id,
            text: fullSystemName,
            imageUrls: Array.isArray(system.modalUrls) ? system.modalUrls : [],
            type: 'fulltext'
        });
        
        (Array.isArray(system.satellites) ? system.satellites : []).forEach(satellite => {
            const satelliteName = normalizeText(satellite?.name);
            if (satelliteName) {
                cache.push({
                    systemId: system.id,
                    text: satelliteName,
                    imageUrls: system.modalUrls,
                    type: 'keyword'
                });
            }
        });
    });
    return cache;
}


// Helper function to return unique results based on systemId
function getUniqueResults(items: SearchItem[]): SearchItem[] {
    const uniqueSystems = new Map<string, SearchItem>();
    items.forEach(item => {
        if (!uniqueSystems.has(item.systemId)) {
            uniqueSystems.set(item.systemId, item);
        }
    });
    return Array.from(uniqueSystems.values());
}

// Função para detectar alucinações comuns do Whisper (ex: repetições infinitas de números)
export function isLikelyHallucination(text: string): boolean {
    if (!text) return false;

    // 1. Detectar repetições de "1, 2, 1, 2" ou padrões similares
    const numericPatternMatch = text.match(/(\d+[\s,]+){4,}/g);
    if (numericPatternMatch) {
        // Extrair apenas os números
        const numbers = text.match(/\d+/g) || [];
        if (numbers.length > 8) {
            const uniqueNumbers = new Set(numbers);
            // Se tivermos muitos números mas poucos são únicos (ex: 20 números, mas apenas 1 ou 2 diferentes)
            if (uniqueNumbers.size <= 2 || uniqueNumbers.size < numbers.length / 4) {
                console.warn("⚠️ [SearchService] Alucinação numérica detectada e bloqueada.");
                return true;
            }
        }
    }

    // 2. Detectar repetições de palavras curtas (ex: "de de de de")
    const words = text.toLowerCase().split(/\s+/);
    if (words.length > 10) {
        let maxRepetitions = 0;
        let currentWord = "";
        let count = 0;
        for (const word of words) {
            if (word === currentWord) {
                count++;
            } else {
                currentWord = word;
                count = 1;
            }
            maxRepetitions = Math.max(maxRepetitions, count);
        }
        if (maxRepetitions > 5) {
            console.warn("⚠️ [SearchService] Alucinação de texto repetitivo detectada.");
            return true;
        }
    }

    return false;
}

const CODE_PREFIX_WORDS = ['vamos para', 'ir para', 'linha', 'orbe', 'sistema', 'estacao', 'camera', 'para', 'pra', 'pro'];

/**
 * Código falado isolado, sem a moldura da frase: "linha 201B", "orbe 151",
 * "201-B" e "201 bê" viram o código normalizado ("201b"). Frase com outras
 * palavras ("oficina 01", "passagem em nivel 201") NÃO vira código — quem
 * decide é o fuzzy, não esta camada.
 */
export function exactCodeFromTranscript(transcript: string): string {
    let corrected = applyPhoneticCorrections(transcript).toLowerCase().trim();
    let stripped = true;
    while (stripped) {
        stripped = false;
        for (const prefix of CODE_PREFIX_WORDS) {
            if (corrected === prefix || corrected.startsWith(prefix + ' ')) {
                corrected = corrected.substring(prefix.length).trim();
                stripped = true;
            }
        }
    }
    return normalizeText(corrected);
}

/**
 * Sistemas que têm EXATAMENTE este código de satélite (normalizado sem
 * espaço/hífen). Código exato executa direto; ambiguidade só existe se o
 * mesmo código exato estiver em mais de um sistema — nunca contra sistema
 * parecido ("201B" não pergunta contra "PASSAGEM EM NIVEL 201").
 */
export function exactSatelliteSystemIds(transcript: string, systems: OrbitalSystem[]): string[] {
    const code = exactCodeFromTranscript(transcript);
    if (!code) return [];
    const ids: string[] = [];
    for (const system of systems) {
        const satellites = Array.isArray(system.satellites) ? system.satellites : [];
        if (satellites.some(sat => normalizeText(sat?.name) === code) && !ids.includes(system.id)) {
            ids.push(system.id);
        }
    }
    return ids;
}

export function findMatchingItems(transcript: string, cache: SearchItem[]): SearchItem[] {
    // --- Camada de Segurança Anti-Alucinação ---
    if (isLikelyHallucination(transcript)) {
        return [];
    }

    // --- Phonetic/Correction Layer ---
    const correctedTranscript = applyPhoneticCorrections(transcript);

    // Tentativa 1: Busca Exata (Normalizada, sem moldura: "linha 201B")
    const searchTerm = exactCodeFromTranscript(transcript);
    if (!searchTerm) return [];

    const exactMatches = cache.filter(item =>
        item.type === 'keyword' && item.text === searchTerm
    );

    if (exactMatches.length > 0) return getUniqueResults(exactMatches);

    // Tentativa 2: Extração de Números (Prioridade Segura para códigos)
    // Refinamento: Ignorar prefixos comuns que confundem a extração
    const prefixesToIgnore = ['linha', 'orbe', 'sistema', 'ir para', 'ir', 'para', 'estação', 'camera', 'câmera', 'vamos para', 'vamos', 'vamu', 'vamus', 'be'];
    let textForNumericSearch = correctedTranscript.toLowerCase();
    
    // Remover prefixos se eles existirem no início da frase
    for (const prefix of prefixesToIgnore) {
        if (textForNumericSearch.startsWith(prefix)) {
            textForNumericSearch = textForNumericSearch.substring(prefix.length).trim();
            break;
        }
    }

    const numericMatch = textForNumericSearch.match(/\b(\d+[a-z]*)\b/);
    const hadNumeric = !!numericMatch;
    // Token com letra é código ("201b", "65b"): se o exato não achou, não
    // pode cair no número puro ("201") — seria abrir o sistema errado.
    if (numericMatch && !/[a-z]/.test(numericMatch[1])) {
        const extractedNumber = numericMatch[1];
        const extractedInt = parseInt(extractedNumber, 10);
        
        const numberMatches = cache.filter(item => {
            if (item.type !== 'keyword') return false;
            // Se o item é numérico (apenas dígitos), comparamos como inteiro
            if (/^\d+$/.test(item.text)) {
                return parseInt(item.text, 10) === extractedInt;
            }
            // Fallback para alfanuméricos exatos (ex: 65B)
            return item.text === extractedNumber;
        });
        if (numberMatches.length > 0) return getUniqueResults(numberMatches);
    }

    // Se havia algum componente numérico e não houve match exato (Tentativa 2),
    // NÃO fazemos buscas fuzzy por texto (Tentativas 3 e 4). Em vez disso,
    // vamos direto para o matching por código comprimido (Tentativa 5),
    // que é seguro para coisas como "TP 2B" ou "Orbe 151".
    if (hadNumeric) {
        const compressedTerm = normalizeText(correctedTranscript.replace(/\s+/g, ''));
        const isBareCode = /^[a-z]*\d+[a-z]*$/.test(compressedTerm);
        const compressedMatches = cache.filter(item => {
            if (item.type !== 'keyword') return false;
            const normalizedItem = normalizeText(item.text);
            if (normalizedItem === compressedTerm) return true;
            if (isBareCode) return false;
            const at = compressedTerm.indexOf(normalizedItem);
            if (at < 0) return false;
            const next = compressedTerm[at + normalizedItem.length];
            return next === undefined || !/[a-z0-9]/.test(next);
        });
        return getUniqueResults(compressedMatches);
    }

    // Tentativa 3: Busca por Substring no nome do sistema (apenas quando NÃO há número)
    const normalizedNoAccents = correctedTranscript.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const fullTextMatches = cache.filter(item =>
        item.type === 'fulltext' && item.text.includes(normalizedNoAccents)
    );
    if (fullTextMatches.length > 0) return getUniqueResults(fullTextMatches);

    // Tentativa 4: Busca de Palavras-chave Individuais (Fuzzy Fallback)
    const ignoreWords = ['de', 'da', 'do', 'em', 'no', 'na', 'por', 'para', 'o', 'a', 'os', 'as', 'um', 'uma', 'linhas', 'linha', 'dos'];
    const searchKeywords = correctedTranscript
        .split(/\s+/)
        .map(k => normalizeText(k))
        .filter(k => k && k.length > 0 && !ignoreWords.includes(k));

    if (searchKeywords.length > 0) {
        const flexibleMatches = cache.filter(item => {
            const itemText = item.type === 'fulltext' ? item.text : normalizeText(item.text);
            return searchKeywords.every(keyword => itemText.includes(keyword));
        });
        if (flexibleMatches.length > 0) return getUniqueResults(flexibleMatches);
    }

    // Tentativa 5 (fallback geral, sem números): termo comprimido
    const compressedTerm = normalizeText(correctedTranscript.replace(/\s+/g, ''));
    const compressedMatches = cache.filter(item => {
        if (item.type !== 'keyword') return false;
        const normalizedItem = normalizeText(item.text);
        if (normalizedItem === compressedTerm) return true;
        const at = compressedTerm.indexOf(normalizedItem);
        if (at < 0) return false;
        const next = compressedTerm[at + normalizedItem.length];
        return next === undefined || !/[a-z0-9]/.test(next);
    });
    if (compressedMatches.length > 0) return getUniqueResults(compressedMatches);

    // Tentativa 6: fuzzy (nome ouvido torto: "reclassificassao", "passajero").
    // Só devolve vencedor CLARO; empate retorna vazio aqui e o App pergunta
    // via rankSystemCandidates — nunca executar chute em empate.
    const candidates = cache
        .filter(item => item.type === 'fulltext')
        .map(item => ({ id: item.systemId, label: item.text }));
    const decision = decideAmbiguity(rankCandidates(correctedTranscript, candidates));
    if (decision.kind === 'clear') {
        return getUniqueResults(cache.filter(item => item.systemId === decision.winner.id));
    }
    return [];
}

/**
 * Ranking de sistemas pra decisão de ambiguidade no App: nome + satélites.
 * Código exato (número/TP/P) pontua 1 e vence claro; nome genérico
 * ("oficina") empata entre vários e vira pergunta, não chute.
 */
export function rankSystemCandidates(transcript: string, systems: OrbitalSystem[]): RankedCandidate[] {
    // Código exato de satélite vence direto, sem disputar margem com nome
    // parecido. Se o mesmo código existe em 2+ sistemas, só eles entram no
    // ranking (todos com score 1) e aí sim o App pergunta entre eles.
    const exactIds = exactSatelliteSystemIds(transcript, systems);
    if (exactIds.length > 0) {
        const code = exactCodeFromTranscript(transcript);
        return exactIds.map(id => {
            const system = systems.find(s => s.id === id)!;
            const satellite = (Array.isArray(system.satellites) ? system.satellites : [])
                .find(sat => normalizeText(sat?.name) === code);
            return { id: system.id, label: system.name, score: 1, matchedText: satellite?.name ?? code };
        });
    }
    const corrected = applyPhoneticCorrections(transcript);
    const candidates = systems.map(system => ({
        id: system.id,
        label: system.name,
        aliases: (Array.isArray(system.satellites) ? system.satellites : [])
            .map(sat => sat?.name)
            .filter((name): name is string => typeof name === 'string' && name.length > 0),
    }));
    return rankCandidates(corrected, candidates);
}

export function parseFromToCommand(text: string): { from: string, to: string } | null {
    if (!text) return null;
    
    // Normalizar conectores comuns
    const normalized = text.toLowerCase()
        .replace(/\bpara a\b/g, 'para')
        .replace(/\bpro\b/g, 'para')
        .replace(/\bpra\b/g, 'para')
        .replace(/\bindon\b/g, 'indo')
        .replace(/\bda\b/g, 'de')
        .replace(/\bdo\b/g, 'de');

    // Padrão: "de [ORIGEM] para [DESTINO]" ou "[ORIGEM] para [DESTINO]"
    // O Whisper costuma colocar pontuação no final, então removemos no final se houver.
    const cleanText = normalized.replace(/[.?!]$/, '').trim();
    
    // Regex para capturar os dois grupos
    const fromToRegex = /(?:de\s+)?(.+?)\s+para\s+(.+)/i;
    const match = cleanText.match(fromToRegex);

    if (match) {
        const fromRaw = match[1].trim();
        const toRaw = match[2].trim();

        // Aplicar correções fonéticas em cada parte
        const from = applyPhoneticCorrections(fromRaw);
        const to = applyPhoneticCorrections(toRaw);

        if (from && to) {
            console.log(`🧭 [SearchService] Comando De-Para detectado: "${from}" -> "${to}"`);
            return { from, to };
        }
    }

    return null;
}

/**
 * Tour só com intenção clara: "vamos para a oficina", "tour do freio",
 * nome completo. Palavra única ("oficina", "freio", "passageiro") é busca,
 * não tour — e transcript vazio nunca casa com tour nenhum.
 */
export function matchTourByVoice(transcript: string, tours: Tour[]): Tour | null {
    if (!transcript || !Array.isArray(tours)) return null;
    const words = transcript
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9 ]/g, ' ')
        .split(/\s+/)
        .filter(Boolean);
    if (words.length < 2) return null; // palavra única vai pra busca
    if (words.some(w => /\d/.test(w))) return null; // "oficina 01" é sistema

    const hasIntent = words.includes('tour')
        || words.includes('vamos') || words.includes('vamu') || words.includes('vamus')
        || words.includes('bora')
        || (words.includes('ir') && words.includes('para'));
    if (!hasIntent) return null;

    const stopWords = new Set(['vamos', 'vamu', 'vamus', 'bora', 'para', 'pra', 'pro', 'a', 'o', 'ao', 'tour', 'ir']);
    for (const tour of tours) {
        const destinationWords = tour.name
            .toLowerCase()
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .replace(/[^a-z0-9 ]/g, ' ')
            .split(/\s+/)
            .filter(w => w && !stopWords.has(w));
        if (destinationWords.length === 0) continue;
        // Cabeça do destino ("oficina", "freio"...) precisa estar na fala.
        if (words.includes(destinationWords[0])) return tour;
    }
    return null;
}
