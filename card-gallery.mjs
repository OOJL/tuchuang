import { cleanProfile, mergeCategories, mediaType } from './core.mjs';

export const CARD_KEY = 'st_cg_manager_gallery';
export const CARD_VERSION = 2;

export function packGallery(profile) {
    const categories=cleanProfile(profile).categories;
    return { version: categories.some(c=>mediaType(c.type)!=='CG')?CARD_VERSION:1, categories };
}
export function unpackGallery(value) {
    if (!value || ![1,CARD_VERSION].includes(value.version) || !Array.isArray(value.categories)) return null;
    return packGallery(value);
}
export function readGallery(character) {
    const field = character?.data?.extensions?.[CARD_KEY];
    if (field !== undefined) return unpackGallery(field);
    if (typeof character?.json_data !== 'string') return null;
    try { return unpackGallery(JSON.parse(character.json_data)?.data?.extensions?.[CARD_KEY]); }
    catch { return null; }
}
export function gallerySignature(profile) {
    const text = JSON.stringify(packGallery(profile));
    let a = 2166136261, b = 0x9e3779b9;
    for (let i = 0; i < text.length; i++) {
        const v = text.charCodeAt(i);
        a = Math.imul(a ^ v, 16777619);
        b = Math.imul(b + v, 1597334677);
    }
    return `${text.length}:${a >>> 0}:${b >>> 0}`;
}
// Card snapshots are imported once per revision; local deletions must not be
// undone by repeatedly merging the same card on each generation.
export function hydrateGallery(local, embedded, name) {
    if (!embedded) return { profile: local, changed: false };
    const base = gallerySignature(embedded);
    if (!local) return { profile: { name, categories: embedded.categories, cardBase: base, cardAuto: true }, changed: true };
    if (local.cardBase === base) return { profile: local, changed: false };
    const localSig = gallerySignature(local);
    const conflict = Boolean(local.cardBase && localSig !== local.cardBase && localSig !== base);
    const useCard = localSig === local.cardBase || localSig === base;
    const categories = useCard ? embedded.categories : mergeCategories(local.categories, embedded.categories);
    const merged = { ...local, name, categories, cardBase: base,
        cardAuto: conflict ? false : (local.cardAuto ?? true) };
    return { profile: merged, changed: true, conflict };
}
export async function persistGallery(context, avatar, profile, fetcher = globalThis.fetch) {
    if (typeof avatar !== 'string' || !avatar || !/\.png$/i.test(avatar)) throw new Error('Invalid character avatar');
    if (typeof context.writeExtensionFieldBulk !== 'function') throw new Error('SillyTavern 1.18+ character extension write API is required');
    const payload = packGallery(profile);
    const result = await context.writeExtensionFieldBulk([avatar], CARD_KEY, payload);
    if (!Array.isArray(result?.updated) || !result.updated.includes(avatar)) throw new Error('Character card write failed');
    // The server merge endpoint may report success without a disk write. Read
    // the exported card to confirm the actual persisted extension data.
    const response = await fetcher('/api/characters/export', {
        method: 'POST', headers: context.getRequestHeaders(), credentials: 'same-origin',
        body: JSON.stringify({ avatar_url: avatar, format: 'json' }),
    });
    if (!response.ok) throw new Error(`Character export verification failed (HTTP ${response.status})`);
    const actual = readGallery(await response.json());
    if (!actual || JSON.stringify(actual) !== JSON.stringify(payload)) throw new Error('Exported card gallery does not match saved gallery');
    return gallerySignature(payload);
}
