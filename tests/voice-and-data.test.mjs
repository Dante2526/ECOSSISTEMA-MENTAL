import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideVoiceMode, pickBestAlternative, pickBestPosition, crossedDistanceThreshold, shouldRearmDistanceAlert } from '../services/voiceLogic.ts';
import { applyPhoneticCorrections, matchTourByVoice, buildSearchCache, findMatchingItems } from '../services/searchService.ts';
import { mergeSystems, mergeTours, sanitizeSystem } from '../services/dataMerge.ts';

// ---------- decisão de modo online/offline ----------
test('modo: online com Web Speech vai online', () => {
  assert.equal(decideVoiceMode({ isOnline: true, hasWebSpeechAPI: true, lastNetworkFailureAt: 0, now: 1000 }), 'online');
});
test('modo: offline ou sem Web Speech vai offline', () => {
  assert.equal(decideVoiceMode({ isOnline: false, hasWebSpeechAPI: true, lastNetworkFailureAt: 0, now: 1000 }), 'offline');
  assert.equal(decideVoiceMode({ isOnline: true, hasWebSpeechAPI: false, lastNetworkFailureAt: 0, now: 1000 }), 'offline');
});
test('modo: falha de rede recente não queima outra tentativa (Wi-Fi sem internet)', () => {
  const now = 1_000_000;
  assert.equal(decideVoiceMode({ isOnline: true, hasWebSpeechAPI: true, lastNetworkFailureAt: now - 5_000, now }), 'offline');
  assert.equal(decideVoiceMode({ isOnline: true, hasWebSpeechAPI: true, lastNetworkFailureAt: now - 120_000, now }), 'online');
});

// ---------- alternativas de transcrição ----------
test('alternativas: quem casa com comando conhecido ganha da 1ª hipótese', () => {
  const alts = [
    { transcript: 'cento e cinquenta', confidence: 0.9 },
    { transcript: '151', confidence: 0.4 },
  ];
  const best = pickBestAlternative(alts, (t) => (t === '151' ? 2 : 0));
  assert.equal(best.transcript, '151');
});
test('alternativas: sem score vale confiança, não só a primeira', () => {
  const best = pickBestAlternative([
    { transcript: 'freio', confidence: 0.3 },
    { transcript: 'oficina', confidence: 0.8 },
  ]);
  assert.equal(best.transcript, 'oficina');
  assert.equal(pickBestAlternative([]), null);
  assert.equal(pickBestAlternative([{ transcript: '  ', confidence: 1 }]), null);
});

// ---------- parser fonético × catálogo real ----------
test('parser: 11–17 e 87 são intencionais (curtas não existem, 161–167/187 existem)', () => {
  assert.equal(applyPhoneticCorrections('11'), '161');
  assert.equal(applyPhoneticCorrections('17'), '167');
  assert.equal(applyPhoneticCorrections('87'), '187');
});
test('parser: 18 não vira 168 (nenhum dos dois existe no catálogo)', () => {
  assert.equal(applyPhoneticCorrections('18'), '18');
});
test('parser: palavra comum não vira código (sim/oi/em)', () => {
  assert.equal(applyPhoneticCorrections('sim'), 'sim');
  assert.equal(applyPhoneticCorrections('oi'), 'oi');
  assert.ok(!applyPhoneticCorrections('linhas em oficina').includes('1'));
  assert.equal(applyPhoneticCorrections('em'), '1'); // transcript inteiro: Whisper ouviu "um"
  assert.ok(!applyPhoneticCorrections('passagem em nível 201').startsWith('passagem 1'));
});
test('parser: troca 150→160 com fronteira de palavra e todas as ocorrências', () => {
  assert.equal(applyPhoneticCorrections('1500'), '1500');
  const both = applyPhoneticCorrections('150 para 153');
  assert.ok(both.includes('160') && both.includes('163'), both);
  assert.equal(applyPhoneticCorrections('151'), '151');
});

// ---------- tour só com intenção clara ----------
const tours = [
  { id: 'tour-oficina', name: 'Vamos para a Oficina Central!', steps: [] },
  { id: 'tour-freio', name: 'Vamos para o Freio!', steps: [] },
  { id: 'tour-passageiro', name: 'Vamos para o Passageiro!', steps: [] },
];
test('tour: palavra única vai pra busca, não inicia tour', () => {
  assert.equal(matchTourByVoice('oficina', tours), null);
  assert.equal(matchTourByVoice('freio', tours), null);
  assert.equal(matchTourByVoice('passageiro', tours), null);
  assert.equal(matchTourByVoice('', tours), null);
  assert.equal(matchTourByVoice('...', tours), null);
});
test('tour: intenção clara inicia o tour certo', () => {
  assert.equal(matchTourByVoice('vamos para a oficina', tours)?.id, 'tour-oficina');
  assert.equal(matchTourByVoice('tour do freio', tours)?.id, 'tour-freio');
  assert.equal(matchTourByVoice('bora pro passageiro', tours)?.id, 'tour-passageiro');
  assert.equal(matchTourByVoice('vamos para a oficina 01', tours), null);
});

// ---------- busca não quebra com dado torto ----------
test('busca: sistema sem satellites/modalUrls não derruba o cache', () => {
  const cache = buildSearchCache([
    { id: 'a', name: 'OFICINA', iconUrl: '', modalUrls: undefined, satellites: undefined },
    { id: 'b', name: 'FREIO', iconUrl: '', modalUrls: ['/x.png'], satellites: [{ name: '65B' }, { name: null }] },
  ]);
  assert.ok(cache.length >= 2);
  assert.equal(findMatchingItems('65b', cache)[0]?.systemId, 'b');
});

// ---------- mescla de dados salvos ----------
const initial = [
  { id: 'watchSystem1', name: 'UM', iconUrl: '/1.png', modalUrls: ['/1.png'], satellites: [{ name: '151' }] },
  { id: 'watchSystem2', name: 'DOIS', iconUrl: '/2.png', modalUrls: ['/2.png'], satellites: [{ name: '201' }] },
];
test('merge: sistema novo do catálogo aparece pra quem tinha salvo', () => {
  const saved = [{ id: 'watchSystem1', name: 'UM EDITADO', iconUrl: '/1.png', modalUrls: ['/1.png'], satellites: [{ name: '151' }] }];
  const merged = mergeSystems(saved, initial);
  assert.equal(merged.length, 2);
  assert.equal(merged.find(s => s.id === 'watchSystem1').name, 'UM EDITADO');
  assert.ok(merged.some(s => s.id === 'watchSystem2'));
});
test('merge: removido do catálogo some, criado pelo usuário fica', () => {
  const saved = [
    { id: 'watchSystem99', name: 'FANTASMA', iconUrl: '', modalUrls: [], satellites: [] },
    { id: 'sys_123', name: 'MEU SISTEMA', iconUrl: '', modalUrls: [], satellites: [] },
  ];
  const merged = mergeSystems(saved, initial);
  assert.ok(!merged.some(s => s.id === 'watchSystem99'));
  assert.ok(merged.some(s => s.id === 'sys_123'));
});
test('merge: exclusão local (tombstone) não ressuscita', () => {
  const merged = mergeSystems([], initial, ['watchSystem1']);
  assert.ok(!merged.some(s => s.id === 'watchSystem1'));
  assert.ok(merged.some(s => s.id === 'watchSystem2'));
});
test('merge: item quebrado é reparado/descartado sem derrubar', () => {
  const saved = [null, 42, { id: 'watchSystem1' }, { name: 'sem id' }, { id: 'sys_x', name: 'OK', satellites: 'lixo', modalUrls: 'lixo' }];
  const merged = mergeSystems(saved, initial);
  const repaired = merged.find(s => s.id === 'watchSystem1');
  assert.equal(repaired.name, 'UM');
  assert.deepEqual(repaired.satellites, [{ name: '151' }]);
  assert.ok(merged.some(s => s.id === 'sys_x'));
});
test('sanitize: sem id e sem fallback retorna null', () => {
  assert.equal(sanitizeSystem({ name: 'x' }), null);
  assert.equal(sanitizeSystem(null), null);
});
test('merge tours: etapa pra sistema inexistente sai, tour novo entra', () => {
  const saved = [{ id: 'tour_1', name: 'Meu tour', steps: [{ systemId: 'watchSystem1' }, { systemId: 'sumiu' }, { lixo: true }] }];
  const defaults = [{ id: 'tour-oficina', name: 'Vamos para a Oficina!', steps: [{ systemId: 'watchSystem2' }] }];
  const merged = mergeTours(saved, defaults, new Set(['watchSystem1', 'watchSystem2']));
  assert.deepEqual(merged.find(t => t.id === 'tour_1').steps, [{ systemId: 'watchSystem1' }]);
  assert.ok(merged.some(t => t.id === 'tour-oficina'));
});

// ---------- GPS fresco ----------
test('GPS: posição velha nunca vence fresca', () => {
  const now = 1_000_000;
  const best = pickBestPosition([
    { accuracy: 3, timestamp: now - 10 * 60_000 },
    { accuracy: 12, timestamp: now - 2_000 },
  ], now);
  assert.equal(best.accuracy, 12);
  assert.equal(pickBestPosition([{ accuracy: 3, timestamp: now - 10 * 60_000 }], now), null);
});

// ---------- alertas de distância ----------
test('distância: pulo de GPS anuncia limiar cruzado, não fica mudo', () => {
  assert.equal(crossedDistanceThreshold(30, null), 50);
  assert.equal(crossedDistanceThreshold(8, 50), 0);
  assert.equal(crossedDistanceThreshold(90, null), 100);
  assert.equal(crossedDistanceThreshold(90, 100), null);
  assert.equal(crossedDistanceThreshold(150, null), null);
});
test('distância: afastar rearma o alerta', () => {
  assert.equal(shouldRearmDistanceAlert(90, 50), true);
  assert.equal(shouldRearmDistanceAlert(60, 50), false);
  assert.equal(shouldRearmDistanceAlert(90, null), false);
});

// ---------- fuzzy / ambiguidade / números por extenso ----------
import { similarity, rankCandidates, decideAmbiguity, parseConfirmation, parseNumberWords } from '../services/fuzzySearch.ts';
import { rankSystemCandidates } from '../services/searchService.ts';

test('fuzzy: nome ouvido torto casa (reclassificassao/passajero)', () => {
  assert.ok(similarity('reclassificassao', 'RECLASSIFICAÇÃO') > 0.85);
  assert.ok(similarity('passajero', 'PASSAGEIRO') > 0.8);
  assert.ok(similarity('oficina', 'FREIO') < 0.5);
});
test('ambiguidade: empate pergunta, claro executa, fraco é nada', () => {
  const tie = rankCandidates('freio', [
    { id: 'a', label: 'LINHA DO FREIO' },
    { id: 'b', label: 'LINHAS DO FREIO 02' },
  ]);
  assert.equal(decideAmbiguity(tie).kind, 'ambiguous');
  const clear = rankCandidates('reclassificassao', [
    { id: 'a', label: 'RECLASSIFICAÇÃO' },
    { id: 'b', label: 'PASSAGEIRO 01' },
  ]);
  const d = decideAmbiguity(clear);
  assert.equal(d.kind, 'clear');
  assert.equal(d.winner.id, 'a');
  assert.equal(decideAmbiguity(rankCandidates('xyzabc', [{ id: 'a', label: 'FREIO' }])).kind, 'none');
});
test('ambiguidade: código exato vence claro sem perguntar', () => {
  const systems = [
    { id: 'a', name: 'POR CIMA DO GALPÃO', satellites: [{ name: '151' }] },
    { id: 'b', name: 'OFICINA', satellites: [{ name: '152' }] },
  ];
  const d = decideAmbiguity(rankSystemCandidates('151', systems));
  assert.equal(d.kind, 'clear');
  assert.equal(d.winner.id, 'a');
});
test('confirmação falada: primeiro/segundo/sim/não', () => {
  assert.equal(parseConfirmation('primeiro'), 'first');
  assert.equal(parseConfirmation('o segundo'), 'second');
  assert.equal(parseConfirmation('sim'), 'first');
  assert.equal(parseConfirmation('não'), 'second');
  assert.equal(parseConfirmation('oficina'), null);
});
test('números por extenso: gramática completa, código dígito a dígito intacto', () => {
  assert.equal(parseNumberWords('vinte e um'), '21');
  assert.equal(parseNumberWords('cento e sessenta e sete'), '167');
  assert.equal(parseNumberWords('duzentos e um bê'), '201 bê');
  assert.equal(parseNumberWords('noventa e nove'), '99');
  assert.equal(parseNumberWords('um cinco um'), 'um cinco um');
  assert.equal(applyPhoneticCorrections('vinte e um'), '21');
  assert.ok(applyPhoneticCorrections('de vinte e um para noventa e nove').includes('21'));
});
test('fuzzy na busca: nome torto encontra sistema, empate não chuta', () => {
  const cache = buildSearchCache([
    { id: 'a', name: 'RECLASSIFICAÇÃO', iconUrl: '', modalUrls: ['/a.png'], satellites: [] },
    { id: 'b', name: 'PASSAGEIRO 01', iconUrl: '', modalUrls: ['/b.png'], satellites: [] },
  ]);
  assert.equal(findMatchingItems('reclassificassao', cache)[0]?.systemId, 'a');
});

// ---------- decisão de modelo offline (tiny × base) ----------
import { decideWhisperModel, planModelPreload, isSlowConnection } from '../services/voiceLogic.ts';

test('modelo: aparelho capaz em rede boa usa base', () => {
  assert.equal(decideWhisperModel({ deviceMemory: 8, hardwareConcurrency: 8, effectiveType: '4g' }).model, 'base');
  assert.equal(decideWhisperModel({ hasWebGPU: true, hardwareConcurrency: 4, effectiveType: '4g' }).model, 'base');
});
test('modelo: aparelho fraco ou sem prova de capacidade fica no tiny', () => {
  assert.equal(decideWhisperModel({ deviceMemory: 2, hardwareConcurrency: 8 }).model, 'tiny');
  assert.equal(decideWhisperModel({}).model, 'tiny'); // Safari: sem deviceMemory/WebGPU
  assert.equal(decideWhisperModel({ deviceMemory: 8, hardwareConcurrency: 2 }).model, 'tiny');
});
test('modelo: conexão lenta/medida não baixa base novo; em cache pode', () => {
  assert.equal(decideWhisperModel({ deviceMemory: 8, hardwareConcurrency: 8, saveData: true }).model, 'tiny');
  assert.equal(decideWhisperModel({ deviceMemory: 8, hardwareConcurrency: 8, effectiveType: '3g' }).model, 'tiny');
  assert.equal(decideWhisperModel({ deviceMemory: 8, hardwareConcurrency: 8, effectiveType: '3g', baseAlreadyCached: true }).model, 'base');
});
test('preload: lento sem cache adia, com cache carrega do disco', () => {
  assert.equal(planModelPreload({ saveData: true }), 'defer-slow-connection');
  assert.equal(planModelPreload({ saveData: true, modelAlreadyCached: true }), 'from-cache');
  assert.equal(planModelPreload({ effectiveType: '4g' }), 'download');
  assert.equal(isSlowConnection({ effectiveType: 'slow-2g' }), true);
  assert.equal(isSlowConnection({ effectiveType: '4g' }), false);
});

// ---------- código exato executa direto (bug 201B no aparelho) ----------
import { orbitalSystemsData } from '../data/initialData.ts';
import { exactSatelliteSystemIds, exactCodeFromTranscript, normalizeText, parseFromToCommand } from '../services/searchService.ts';

test('201B: todas as variantes vão direto pro PIAL X OFICINA 01, sem pergunta', () => {
  const variants = ['201B', '201 B', '201-B', 'linha 201B', 'dois zero um b',
    'duzentos e um b', '201 bê', '201 be', 'dois zero um bê', 'orbe 201b'];
  for (const v of variants) {
    const d = decideAmbiguity(rankSystemCandidates(v, orbitalSystemsData));
    assert.equal(d.kind, 'clear', `${v} -> ${d.kind}`);
    assert.equal(d.winner.id, 'watchSystem19', v);
    assert.deepEqual(exactSatelliteSystemIds(v, orbitalSystemsData), ['watchSystem19'], v);
  }
});

test('código exato duplicado pergunta só entre quem tem o código exato', () => {
  for (const code of ['201', '201A', '105B', '106B', 'P13B', '109A']) {
    const exactIds = exactSatelliteSystemIds(code, orbitalSystemsData);
    assert.ok(exactIds.length > 1, code);
    const d = decideAmbiguity(rankSystemCandidates(code, orbitalSystemsData));
    assert.equal(d.kind, 'ambiguous', code);
    for (const option of d.options) {
      assert.ok(exactIds.includes(option.id), `${code}: opção ${option.id} sem código exato`);
      assert.equal(option.score, 1, code);
    }
  }
});

test('código exato único com letra/número em nome de sistema não pergunta', () => {
  for (const [code, id] of [['65B', 'watchSystem3'], ['P15A', 'watchSystem19'],
    ['TP3B', 'watchSystem13'], ['01', 'watchSystem5'], ['02', 'watchSystem5']]) {
    const d = decideAmbiguity(rankSystemCandidates(code, orbitalSystemsData));
    assert.equal(d.kind, 'clear', code);
    assert.equal(d.winner.id, id, code);
  }
});

test('varredura do catálogo: todo satélite exato resolve direto ou só entre exatos', () => {
  const cache = buildSearchCache(orbitalSystemsData);
  let checked = 0;
  for (const system of orbitalSystemsData) {
    for (const satellite of system.satellites ?? []) {
      const code = normalizeText(satellite.name);
      const exactIds = exactSatelliteSystemIds(satellite.name, orbitalSystemsData);
      assert.ok(exactIds.includes(system.id), `${satellite.name} não reconhece o próprio sistema`);
      const d = decideAmbiguity(rankSystemCandidates(satellite.name, orbitalSystemsData));
      if (exactIds.length === 1) {
        assert.equal(d.kind, 'clear', `${satellite.name} (${code}) deveria ir direto`);
        assert.equal(d.winner.id, system.id, satellite.name);
      } else {
        assert.equal(d.kind, 'ambiguous', `${satellite.name} (${code}) duplicado deveria perguntar`);
        for (const option of d.options) assert.ok(exactIds.includes(option.id), satellite.name);
      }
      // A busca (De-Para/quick) também só pode devolver sistema com o código.
      for (const item of findMatchingItems(satellite.name, cache)) {
        assert.ok(exactIds.includes(item.systemId), `${satellite.name} achou ${item.systemId} sem código exato`);
      }
      checked++;
    }
  }
  assert.ok(checked >= 130, `catálogo varrido: ${checked} satélites`);
});

test('De-Para com código exato não cai no número puro', () => {
  const cache = buildSearchCache(orbitalSystemsData);
  const parsed = parseFromToCommand('de linha 201 bê para 151');
  assert.ok(parsed);
  assert.deepEqual(findMatchingItems(parsed.from, cache).map(i => i.systemId), ['watchSystem19']);
  assert.ok(findMatchingItems(parsed.to, cache).length > 0);
  // Código inexistente com letra não abre o sistema do número puro.
  assert.deepEqual(findMatchingItems('999b', cache), []);
  assert.equal(exactCodeFromTranscript('linha 201B'), '201b');
  assert.equal(exactCodeFromTranscript('oficina 01'), 'oficina1'); // frase não vira código
});
