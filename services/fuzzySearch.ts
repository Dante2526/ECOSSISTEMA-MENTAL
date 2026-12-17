/**
 * Busca fuzzy + ambiguidade + números por extenso (lógica pura, testável).
 * Regra de ouro: claro executa direto; empate NUNCA vira chute — pergunta.
 */

export function normalizeForFuzzy(text: string | null | undefined): string {
    if (!text) return '';
    return text
        .toLowerCase()
        .replace(/ç/g, 's')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/<br>/g, ' ')
        // Equivalências fonéticas pt-BR do que o reconhecedor confunde:
        .replace(/j(?=[ei])/g, 'g') // passajero ≈ passageiro
        .replace(/ph/g, 'f')
        .replace(/y/g, 'i')
        .replace(/w/g, 'v')
        .replace(/([^0-9])\1+/g, '$1') // letra dobrada não muda o som
        .replace(/[^a-z0-9 ]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/** Distância de edição (Levenshtein) com teto pra não custar caro em texto longo. */
export function editDistance(a: string, b: string): number {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const curr = [i];
        for (let j = 1; j <= b.length; j++) {
            curr[j] = Math.min(
                prev[j] + 1,
                curr[j - 1] + 1,
                prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
            );
        }
        prev = curr;
    }
    return prev[b.length];
}

/** Similaridade 0..1 entre dois textos já normalizados (sem acento/caixa). */
export function similarity(aRaw: string, bRaw: string): number {
    const a = normalizeForFuzzy(aRaw).replace(/ /g, '');
    const b = normalizeForFuzzy(bRaw).replace(/ /g, '');
    if (!a || !b) return 0;
    if (a === b) return 1;
    if (b.includes(a) || a.includes(b)) {
        // Contenção vale muito, mas penaliza diferença de tamanho:
        // "oficina" dentro de "linhasabaixodogalpaodaoficina" não é empate com "oficina".
        return 0.55 + 0.45 * (Math.min(a.length, b.length) / Math.max(a.length, b.length));
    }
    const dist = editDistance(a, b);
    return Math.max(0, 1 - dist / Math.max(a.length, b.length));
}

export interface FuzzyCandidate {
    id: string;
    label: string;
    /** Nomes alternativos (satélites/códigos) que também identificam o item. */
    aliases?: string[];
}

export interface RankedCandidate extends FuzzyCandidate {
    score: number;
    matchedText: string;
}

/**
 * Pontua cada candidato pelo melhor casamento (nome ou alias), palavra a
 * palavra quando a fala é curta: "reclassificassao" casa com
 * "RECLASSIFICAÇÃO 02" pela palavra principal, sem exigir o nome inteiro.
 */
export function rankCandidates(query: string, candidates: FuzzyCandidate[]): RankedCandidate[] {
    const q = normalizeForFuzzy(query);
    if (!q) return [];
    const qWords = q.split(' ').filter(w => w.length > 2);
    const ranked: RankedCandidate[] = [];
    for (const candidate of candidates) {
        let best = 0;
        let matchedText = candidate.label;
        const texts = [candidate.label, ...(candidate.aliases ?? [])];
        for (const text of texts) {
            let score = similarity(q, text);
            // Fala curta × nome longo: compara com cada palavra do nome.
            if (qWords.length <= 2) {
                for (const word of normalizeForFuzzy(text).split(' ')) {
                    if (word.length > 2) score = Math.max(score, similarity(q, word) * 0.98);
                }
            }
            if (score > best) { best = score; matchedText = text; }
        }
        if (best > 0) ranked.push({ ...candidate, score: best, matchedText });
    }
    return ranked.sort((x, y) => y.score - x.score);
}

export type AmbiguityDecision =
    | { kind: 'clear'; winner: RankedCandidate }
    | { kind: 'ambiguous'; options: [RankedCandidate, RankedCandidate] }
    | { kind: 'none' };

export const FUZZY_CLEAR_SCORE = 0.82;
export const FUZZY_MIN_SCORE = 0.62;
export const FUZZY_CLEAR_MARGIN = 0.12;

/**
 * Claro só com score alto E margem sobre o segundo. Dois candidatos
 * próximos acima do piso = ambíguo (perguntar). Abaixo do piso = nada.
 */
export function decideAmbiguity(ranked: RankedCandidate[]): AmbiguityDecision {
    const [top, second] = ranked;
    if (!top || top.score < FUZZY_MIN_SCORE) return { kind: 'none' };
    // Casamento perfeito (código exato "201B" = satélite "201 - B") nunca
    // empata com casamento imperfeito ("201" contido, 0.888): margem de
    // 0.112 < 0.12 fazia o app perguntar em vez de executar o exato.
    // Perfeito × perfeito (mesmo código em 2 sistemas) segue ambíguo.
    if (top.score >= 0.999 && (!second || second.score < 0.999)) {
        return { kind: 'clear', winner: top };
    }
    if (!second || second.score < FUZZY_MIN_SCORE || top.score - second.score >= FUZZY_CLEAR_MARGIN) {
        return top.score >= FUZZY_CLEAR_SCORE || !second || second.score < FUZZY_MIN_SCORE
            ? { kind: 'clear', winner: top }
            : { kind: 'ambiguous', options: [top, second] };
    }
    return { kind: 'ambiguous', options: [top, second] };
}

/** Resposta falada à pergunta de ambiguidade. */
export function parseConfirmation(transcript: string): 'first' | 'second' | null {
    const t = normalizeForFuzzy(transcript);
    if (!t) return null;
    if (/\b(primeiro|primeira|um|1|sim|esse|essa|o de cima)\b/.test(t) && !/\bsegund/.test(t)) return 'first';
    if (/\b(segundo|segunda|dois|2|nao|outro|outra|o de baixo)\b/.test(t)) return 'second';
    return null;
}

// ---------- números por extenso (gramática pt-BR, não lista de casos) ----------
const UNITS: Record<string, number> = {
    zero: 0, um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5,
    seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12,
    treze: 13, quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16,
    dezessete: 17, dezoito: 18, dezenove: 19,
};
const TENS: Record<string, number> = {
    vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60,
    setenta: 70, oitenta: 80, noventa: 90,
};
const HUNDREDS: Record<string, number> = {
    cem: 100, cento: 100, duzentos: 200, duzentas: 200, trezentos: 300,
    quatrocentos: 400, quinhentos: 500, seiscentos: 600, setecentos: 700,
    oitocentos: 800, novecentos: 900,
};

/**
 * Converte sequências válidas de número por extenso em dígitos:
 * "vinte e um"→21, "cento e sessenta e sete"→167, "duzentos e um"→201.
 * Sequência inválida ("um cinco um" = código falado dígito a dígito)
 * fica intacta — quem trata é o mapa fonético de códigos.
 */
export function parseNumberWords(text: string): string {
    // Preserva o texto original fora dos números (acentos do nome ficam).
    const tokens = text.split(/\s+/).filter(w => w.length > 0);
    const out: string[] = [];
    let i = 0;
    while (i < tokens.length) {
        const parsed = parseNumberAt(tokens, i);
        if (parsed && parsed.consumed >= 2) {
            out.push(String(parsed.value));
            i += parsed.consumed;
        } else {
            out.push(tokens[i]);
            i++;
        }
    }
    return out.join(' ');
}

function parseNumberAt(tokens: string[], start: number): { value: number; consumed: number } | null {
    let i = start;
    let value = 0;
    let consumed = 0;
    const norm = (w?: string) => (w ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z]/g, '');
    const word = () => norm(tokens[i]);

    if (word() in HUNDREDS) {
        value += HUNDREDS[word()];
        i++; consumed++;
        if (word() === 'e') { i++; consumed++; }
        else return consumed >= 1 && value % 100 === 0 && norm(tokens[start]) === 'cem'
            ? { value, consumed } : null;
    }
    if (word() in TENS) {
        value += TENS[word()];
        i++; consumed++;
        if (word() === 'e') {
            const next = norm(tokens[i + 1]);
            if (next in UNITS && UNITS[next] >= 1 && UNITS[next] <= 9) {
                value += UNITS[next];
                i += 2; consumed += 2;
            } else if (consumed >= 3) {
                // "cento e vinte e" — consome só até a dezena
                return { value, consumed: consumed - 1 };
            } else {
                return null;
            }
        }
        return { value, consumed };
    }
    if (word() in UNITS && consumed > 0) {
        // unidade depois de centena: "cento e sete" (o 'e' já foi consumido)
        value += UNITS[word()];
        i++; consumed++;
        return { value, consumed };
    }
    return consumed >= 3 ? { value, consumed } : null;
}
