// Keys of the APIs added in the panel. Where SillyTavern's server can use a stored key by its id (1.18 and later),
// the key goes into SillyTavern's own key storage (secrets.json) and the extension settings keep only that id.
// Writing a key there would make it the active key of that kind in SillyTavern itself, so the key that was active
// before is made active again right after (or an empty entry, when there was none).

// Which SillyTavern key slot and request source an API can use: OpenAI-style addresses through the "Custom" source,
// the official Claude and Gemini addresses through their own sources. Claude / Gemini reverse proxies and the Vertex
// reverse proxy only take a password with the request, so those stay in the extension settings.
import { MODULE } from './config.js';
import { apiHost, ctx, getSettings, postBackend, saveSettings } from './core.js';

export function secretTarget(a) {
    if (!a) return null;
    if (a.kind === 'openai') return { slot: 'api_key_custom', source: 'custom' };
    const host = apiHost(a.url).toLowerCase();
    if (a.kind === 'claude' && host === 'api.anthropic.com') return { slot: 'api_key_claude', source: 'claude' };
    if (a.kind === 'google' && host === 'generativelanguage.googleapis.com') return { slot: 'api_key_makersuite', source: 'makersuite' };
    return null;
}

const KEEP_EMPTY_LABEL = '(빈 키) 깡깡 팬픽션 — 실리태번 기본 연결을 키 없이 두려고 만든 항목';

let secretsChecked = null;   // null = not asked yet · true / false

/** Can this SillyTavern keep a key for us and use it by id? (1.18.0 and later) */
async function secretsUsable() {
    if (secretsChecked !== null) return secretsChecked;
    try {
        const res = await fetch('/version', { headers: ctx().getRequestHeaders() });
        const v = String((await res.json())?.pkgVersion ?? '');
        const [major, minor] = v.split('.').map(Number);
        secretsChecked = Number.isFinite(major) && (major > 1 || (major === 1 && minor >= 18));
    } catch {
        secretsChecked = false;
    }
    return secretsChecked;
}

async function secretState() {
    const state = await postBackend('/api/secrets/read', {});
    return state && typeof state === 'object' ? state : {};
}

async function writeSecretRaw(slot, value, label) {
    const res = await postBackend('/api/secrets/write', { key: slot, value, label });
    if (!res?.id) throw new Error('실리태번 키 저장소가 키의 id를 돌려주지 않았어요.');
    return String(res.id);
}

/** Stores a key in SillyTavern's key storage without changing which key SillyTavern itself uses. Returns its id. */
/** Makes `id` the active key of the slot again; true once the key storage says so (tried twice). */
async function makeActive(slot, id) {
    for (let i = 0; i < 2; i++) {
        try { await postBackend('/api/secrets/rotate', { key: slot, id }); } catch { /* checked below */ }
        try {
            const now = (await secretState())[slot];
            if (Array.isArray(now) && now.some(x => x?.id === id && x.active)) return true;
        } catch { /* try again */ }
    }
    return false;
}

/**
 * Stores a key in SillyTavern's key storage without changing which key SillyTavern itself uses. Returns its id.
 * When the earlier key can't be made active again, the new key is taken out again (so SillyTavern does not go on
 * with it) and the error says what to check.
 */
export async function storeSecret(slot, value, label) {
    const before = (await secretState())[slot];
    let keepActive = Array.isArray(before) ? before.find(x => x?.active)?.id ?? null : null;
    if (!keepActive) keepActive = await writeSecretRaw(slot, '', KEEP_EMPTY_LABEL);
    const id = await writeSecretRaw(slot, value, label);
    if (!(await makeActive(slot, keepActive))) {
        await deleteSecret(slot, id);
        const back = await makeActive(slot, keepActive);
        throw new Error(back
            ? '실리태번 키 저장소가 제대로 답하지 않아서 키를 저장하지 않았어요. 잠시 뒤 다시 저장해 주세요.'
            : '키를 저장하다가 실리태번 본편에서 쓰던 키를 되돌리지 못했어요. 실리태번의 API 연결 화면에서 쓰던 키가 골라져 있는지 확인해 주세요.');
    }
    const after = (await secretState())[slot];
    if (!Array.isArray(after) || !after.some(x => x?.id === id)) throw new Error('키를 저장했는데 키 저장소에서 찾지 못했어요.');
    return id;
}

export async function deleteSecret(slot, id) {
    if (!slot || !id) return;
    try {
        await postBackend('/api/secrets/delete', { key: slot, id });
    } catch (e) {
        console.warn(`[${MODULE}] deleting a stored key failed`, e);
    }
}

function secretLabel(a) {
    return `깡깡 팬픽션 · ${a.name || a.id}`;
}

/** The API's key is in SillyTavern's key storage and can be used for its current kind and address. */
export function usesStoredSecret(a) {
    const t = secretTarget(a);
    return !!(t && a.secretId && a.secretSlot === t.slot);
}

/** Where the key of an API (as typed in the form) will be kept, for the note under the key field. */
export async function keyStorageNote(a) {
    if (a.kind === 'vertex' && a.vxMode !== 'proxy') return '';
    if (!secretTarget(a)) {
        return a.kind === 'vertex'
            ? 'Vertex 리버스 프록시의 비밀번호는 실리태번이 따로 보관할 방법이 없어서 실리태번 설정 파일(settings.json)에 저장돼요. 설정 파일을 다른 사람과 공유하지 마세요.'
            : 'Claude·Gemini 리버스 프록시의 비밀번호는 실리태번이 따로 보관할 방법이 없어서 실리태번 설정 파일(settings.json)에 저장돼요. 설정 파일을 다른 사람과 공유하지 마세요. (공식 주소라면 키 저장소에 넣어요.)';
    }
    if (!(await secretsUsable())) return '이 실리태번은 1.18보다 오래돼서 키를 실리태번 설정 파일(settings.json)에 저장해요. 1.18 이상으로 올리면 다음에 열 때 키 저장소로 옮겨요.';
    return '키는 실리태번 키 저장소(secrets.json)에 "깡깡 팬픽션 · 이름"으로 들어가고, 이 확장 설정에는 그 이름표만 남아요. 실리태번 본편에서 쓰던 키는 바뀌지 않아요.';
}

/**
 * Keys of an API record as the form saves it. `typed` = what is in the key field ('' = keep the stored one).
 * Returns the fields to keep ({ key } or { secretId, secretSlot }) and the stored key that is no longer needed.
 */
export async function settleApiKey(form, old, typed) {
    const t = secretTarget(form);
    const canStore = !!t && await secretsUsable();
    const stale = old?.secretId ? { slot: old.secretSlot, id: old.secretId } : null;
    if (form.kind === 'vertex' && form.vxMode !== 'proxy') return { fields: {}, drop: stale };
    if (canStore) {
        if (typed) return { fields: { secretId: await storeSecret(t.slot, typed, secretLabel(form)), secretSlot: t.slot }, drop: stale };
        if (old?.secretId && old.secretSlot === t.slot) return { fields: { secretId: old.secretId, secretSlot: old.secretSlot }, drop: null };
        if (old?.key) return { fields: { secretId: await storeSecret(t.slot, old.key, secretLabel(form)), secretSlot: t.slot }, drop: stale };
        if (old?.secretId) throw new Error('종류나 주소가 바뀌어서 저장된 키를 그대로 쓸 수 없어요. 키를 다시 입력해 주세요.');
        return { fields: {}, drop: null };
    }
    if (typed) return { fields: { key: typed }, drop: stale };
    if (old?.key) return { fields: { key: old.key }, drop: null };
    if (old?.secretId) throw new Error('이 주소는 키 저장소에 든 키를 쓸 수 없어요. 키를 다시 입력해 주세요.');
    return { fields: {}, drop: null };
}

/** Keys kept in the extension settings by an older version: moved into SillyTavern's key storage when possible. */
export async function migrateApiKeys() {
    const s = getSettings();
    const todo = s.customApis.filter(a => a && a.key && !a.secretId && secretTarget(a));
    if (!todo.length || !(await secretsUsable())) return 0;
    let moved = 0;
    for (const a of todo) {
        try {
            const t = secretTarget(a);
            const id = await storeSecret(t.slot, a.key, secretLabel(a));
            a.secretId = id;
            a.secretSlot = t.slot;
            delete a.key;   // only after the key is safely stored
            moved++;
        } catch (e) {
            console.warn(`[${MODULE}] moving the key of "${a.name}" failed; it stays in the settings`, e);
        }
    }
    if (moved) {
        saveSettings();
        toastr.info(`직접 추가한 API ${moved}개의 키를 실리태번 키 저장소로 옮겼어요. 이제 확장 설정 파일에는 키가 남지 않아요.`, '깡깡 팬픽션', { timeOut: 8000 });
    }
    return moved;
}
