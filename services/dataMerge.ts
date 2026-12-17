import type { OrbitalSystem, Tour } from '../types';

/**
 * Validação e mescla dos dados salvos (localStorage) com o catálogo inicial.
 * Regras:
 * - Item salvo com forma inválida é descartado/reparado, nunca derruba o app.
 * - Sistema novo do catálogo aparece pra quem já tinha dados salvos.
 * - Sistema removido do catálogo (id watchSystem* que não existe mais) some.
 * - Edição local (admin) vence o catálogo no mesmo id.
 * - Sistema criado pelo usuário (sys_*) é mantido.
 * - Exclusão local de sistema do catálogo é respeitada via tombstone
 *   (lista de ids excluídos), senão a mescla ressuscitaria o excluído.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asStringArray(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

export function normalizeImageUrl(url: string): string {
    if (url && url.includes('ibb.co')) {
        const parts = url.split('/');
        return `/images/${parts[parts.length - 1]}`;
    }
    return url;
}

/** Valida/repara um sistema salvo. Retorna null se irrecuperável (sem id/nome). */
export function sanitizeSystem(raw: unknown, fallback?: OrbitalSystem): OrbitalSystem | null {
    if (!isRecord(raw)) return null;
    const id = typeof raw.id === 'string' && raw.id ? raw.id : fallback?.id;
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name : fallback?.name;
    if (!id || !name) return null;

    const satellitesRaw = Array.isArray(raw.satellites) ? raw.satellites : fallback?.satellites ?? [];
    const satellites = satellitesRaw
        .filter(isRecord)
        .filter(s => typeof s.name === 'string' && s.name.length > 0)
        .map(s => ({
            name: s.name as string,
            ...(typeof s.style === 'string' ? { style: s.style } : {}),
        }));

    const modalUrls = asStringArray(raw.modalUrls).map(normalizeImageUrl);
    const system: OrbitalSystem = {
        id,
        name,
        iconUrl: normalizeImageUrl(typeof raw.iconUrl === 'string' && raw.iconUrl ? raw.iconUrl : fallback?.iconUrl ?? ''),
        modalUrls: modalUrls.length > 0 ? modalUrls : [...(fallback?.modalUrls ?? [])],
        satellites: satellites.length > 0 ? satellites : [...(fallback?.satellites ?? [])],
    };
    if (isRecord(raw.mapCoordinates)
        && Number.isFinite(raw.mapCoordinates.x) && Number.isFinite(raw.mapCoordinates.y)) {
        system.mapCoordinates = { x: raw.mapCoordinates.x as number, y: raw.mapCoordinates.y as number };
    } else if (fallback?.mapCoordinates) {
        system.mapCoordinates = fallback.mapCoordinates;
    }
    if (isRecord(raw.locationData)
        && Number.isFinite(raw.locationData.latitude) && Number.isFinite(raw.locationData.longitude)) {
        system.locationData = raw.locationData as unknown as OrbitalSystem['locationData'];
    } else if (fallback?.locationData) {
        system.locationData = fallback.locationData;
    }
    if (Array.isArray(raw.path)) {
        const path = raw.path.filter(isRecord)
            .filter(p => Number.isFinite(p.latitude) && Number.isFinite(p.longitude));
        if (path.length > 0) system.path = path as unknown as OrbitalSystem['path'];
    } else if (fallback?.path) {
        system.path = fallback.path;
    }
    return system;
}

export function mergeSystems(
    saved: unknown,
    initial: OrbitalSystem[],
    deletedIds: string[] = [],
): OrbitalSystem[] {
    const deleted = new Set(deletedIds);
    const initialById = new Map(initial.map(s => [s.id, s]));
    const result: OrbitalSystem[] = [];
    const seen = new Set<string>();

    if (Array.isArray(saved)) {
        for (const raw of saved) {
            const rawId = isRecord(raw) && typeof raw.id === 'string' ? raw.id : null;
            if (!rawId || seen.has(rawId) || deleted.has(rawId)) continue;
            const fallback = initialById.get(rawId);
            // Sistema do catálogo que não existe mais no inicial foi removido
            // numa atualização: não fica fantasma. Criado pelo usuário fica.
            if (!fallback && /^watchSystem\d+$/.test(rawId)) continue;
            const system = sanitizeSystem(raw, fallback);
            if (!system) continue;
            seen.add(system.id);
            result.push(system);
        }
    }

    // Sistema novo do catálogo entra pra quem já tinha dados salvos.
    for (const system of initial) {
        if (seen.has(system.id) || deleted.has(system.id)) continue;
        seen.add(system.id);
        result.push(system);
    }

    return result.length > 0 ? result : [...initial];
}

export function sanitizeTour(raw: unknown, validSystemIds?: Set<string>): Tour | null {
    if (!isRecord(raw)) return null;
    if (typeof raw.id !== 'string' || !raw.id) return null;
    if (typeof raw.name !== 'string' || !raw.name.trim()) return null;
    const stepsRaw = Array.isArray(raw.steps) ? raw.steps : [];
    const steps = stepsRaw
        .filter(isRecord)
        .filter(s => typeof s.systemId === 'string' && s.systemId.length > 0)
        .filter(s => !validSystemIds || validSystemIds.has(s.systemId as string))
        .map(s => ({ systemId: s.systemId as string }));
    return { id: raw.id, name: raw.name, steps };
}

export function mergeTours(
    saved: unknown,
    defaults: Tour[],
    validSystemIds?: Set<string>,
    deletedIds: string[] = [],
): Tour[] {
    const deleted = new Set(deletedIds);
    const result: Tour[] = [];
    const seen = new Set<string>();

    if (Array.isArray(saved)) {
        for (const raw of saved) {
            const tour = sanitizeTour(raw, validSystemIds);
            if (!tour || seen.has(tour.id) || deleted.has(tour.id)) continue;
            seen.add(tour.id);
            result.push(tour);
        }
    }
    for (const tour of defaults) {
        if (seen.has(tour.id) || deleted.has(tour.id)) continue;
        const clean = sanitizeTour(tour, validSystemIds);
        if (!clean) continue;
        seen.add(clean.id);
        result.push(clean);
    }
    return result;
}
