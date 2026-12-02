// Data of the panel: where it is kept, loading and saving it, and the shape of works, chapters and comments

// ---------------------------------------------------------------------------
// Where the data lives
// ---------------------------------------------------------------------------
// SillyTavern writes the whole chat file again after every message, so the fanfic data is kept out of it. The chat's
// metadata only holds a small pointer { store, owner }. The data is in SillyTavern's user files on the server
// (data/<user>/user/files): the lists, world info picks and fandom name in stff-<store>.json; each work's setup, canon
// brief and outline in stff-<store>-<work id>.json and every chapter (its text and comments) in
// stff-<store>-<work id>-<n>.json, read only when that work is opened. Nothing is read until the panel is used in a
// chat, and a save only writes the files that changed — writing a part rewrites one chapter, not the whole work.
// A branch of a chat starts with its own copy of the data (made the first time the panel is used in it).
import { MODULE, SITES } from './config.js';
import { chatKey, clampInt, ctx, currentChatId, getSettings, postBackend, randomId, resolvedTranslation } from './core.js';
import { hooks } from './state.js';

const FILE_PREFIX = 'stff-';
const LIST_FORMAT = 'st-fanfic-store';
const WORK_FORMAT = 'st-fanfic-work-data';
const CHAPTER_FORMAT = 'st-fanfic-chapter';
const COPY_PREFIX = 'st_fanfic_copy:';
const SAVE_DELAY = 800;
const SLOT_GUESS = 200;   // chapter files looked for when a deleted work's own file (which names them) is already gone

const listFileName = (storeId) => `${FILE_PREFIX}${storeId}.json`;
const workFileName = (storeId, ficId) => `${FILE_PREFIX}${storeId}-${ficId}.json`;
const chapterFileName = (head, i) => head.replace(/\.json$/, `-${i}.json`);
const ownedFile = (c, name) => !!c.storeId && String(name ?? '').startsWith(`${FILE_PREFIX}${c.storeId}-`);
const byteLength = (text) => new TextEncoder().encode(text).length;
const allFics = (st) => Object.values(st.lists).flat();

function newCache(key, chatId) {
    return {
        key,                  // which chat this is: its character (or group) and chat file name (see chatKey)
        chatId,               // the chat file's name (kept in the pointer as its owner)
        storeId: null,
        store: null,          // { lists, wi, fandom, rev }
        ready: false,         // loaded, and moved out of the chat file / copied for a branch: only then shown and saved
        loading: null,        // promise while the list file is read
        error: '',            // why loading failed (shown with a retry button)
        inline: false,        // data still inside the chat file (0.3.0 and older): moved out on the next save
        pointed: false,       // the chat file is known to hold the pointer to this data
        savedList: '',        // the list as last written (unchanged lists are not written again)
        listBytes: null,      // size of the list file (null = not worked out yet)
        savedWorks: new Map(),// 'work id' (head) / 'work id#n' (chapter n) → { text, bytes } as last written (text null: write it again)
        workLoads: new Map(), // work id → promise while its file is read
        deletes: new Set(),   // files removed after the next save
        dropWorks: new Map(), // own file of a deleted work → chapter slots it had; its chapter files are looked up when it is removed
        timer: null,          // a save waiting to run
        saving: null,
        failedAt: 0,          // time of the last failed save (0 = saved)
        dead: false,          // its data was deleted: a save still waiting must not bring it back
    };
}
let cache = newCache(null, null);
let kept = null;   // data of the chat the last task was started in (opened again as is when that chat is opened again)

function emptyStore() {
    return { lists: {}, wi: { mode: getSettings().includeWorldInfo === false ? 'off' : 'auto', picks: {} }, fandom: '', rev: 0 };
}

function normalizeStore(o) {
    const st = o && typeof o === 'object' ? o : {};
    const lists = {};
    for (const [k, v] of Object.entries(st.lists && typeof st.lists === 'object' ? st.lists : {})) {
        if (Array.isArray(v)) lists[k] = v.filter(f => f && typeof f === 'object' && f.id);
    }
    const wi = st.wi && typeof st.wi === 'object' ? st.wi : {};
    return {
        lists,
        wi: {
            mode: typeof wi.mode === 'string' ? wi.mode : (getSettings().includeWorldInfo === false ? 'off' : 'auto'),
            picks: wi.picks && typeof wi.picks === 'object' && !Array.isArray(wi.picks) ? wi.picks : {},
        },
        fandom: typeof st.fandom === 'string' ? st.fandom : '',
        rev: Number(st.rev) || 0,
    };
}

/** This chat's data (lists, world info picks, fandom name), or null while it is not loaded (see ensureStore). */
export function getChatStore() {
    const key = chatKey();
    return key && cache.key === key && cache.ready ? cache.store : null;
}

/** 'none' (no chat) · 'loading' · 'ready' · 'error' */
export function storeState() {
    const key = chatKey();
    if (!key) return 'none';
    if (cache.key !== key) return 'loading';
    if (cache.ready) return 'ready';
    return cache.error ? 'error' : 'loading';
}

export function storeError() {
    return cache.key === chatKey() ? cache.error : '';
}

/** Loads this chat's data (once per chat); resolves with it (null when there is no chat). */
export async function ensureStore() {
    const key = chatKey();
    if (!key) return null;
    if (cache.key === key) {
        if (cache.ready) return cache.store;
        if (cache.loading) return cache.loading;
    } else {
        const earlier = cache;
        // back in the chat of a task that was started there (it may still be running): its data, as the task left it
        cache = kept && kept.key === key && kept.ready && !kept.dead ? kept : newCache(key, currentChatId());
        flushSave(earlier);   // a save still waiting for the earlier chat runs now, with its own data
        if (cache.ready) {
            // a task's results that could not be saved while another chat was open (no pointer there yet)
            if (cache.failedAt) runSave(cache);
            return cache.store;
        }
    }
    const c = cache;
    c.error = '';
    c.loading = loadStore(c).catch((e) => {
        c.error = String(e?.message ?? e);
        throw e;
    }).finally(() => { c.loading = null; });
    return c.loading;
}

// ---- files on the server --------------------------------------------------------
function toBase64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
}

/** A file of ours as text; null when it does not exist. Throws when the server can't be reached. */
async function readTextFile(name) {
    const res = await fetch(`/user/files/${encodeURIComponent(name)}`, { cache: 'no-store' });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`팬픽 데이터 파일을 읽지 못했어요 (HTTP ${res.status}).`);
    return res.text();
}

/** A file of ours as JSON; null when it does not exist. Throws when the server can't be reached. */
async function readJsonFile(name) {
    const text = await readTextFile(name);
    if (text === null) return null;
    try { return JSON.parse(text); } catch { throw new Error(`팬픽 데이터 파일(${name})이 깨져서 읽지 못했어요.`); }
}

/** Writes a file; resolves with its size in bytes. */
async function writeFile(name, text) {
    const bytes = new TextEncoder().encode(text);
    await postBackend('/api/files/upload', { name, data: toBase64(bytes) });
    return bytes.length;
}

/** Removes a file. True when it is gone (removed now, or not there); false when the server could not be asked. */
async function deleteFile(name) {
    try {
        const res = await fetch('/api/files/delete', { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({ path: `user/files/${name}` }) });
        return res.ok || res.status === 404;
    } catch {
        return false;
    }
}

// ---- loading ------------------------------------------------------------------------
async function loadStore(c) {
    const meta = ctx().chatMetadata?.[MODULE];
    let store;
    let owner = '';
    if (meta && typeof meta === 'object' && !meta.store && (meta.lists || meta.wi || meta.fandom)) {
        // kept inside the chat file by 0.3.0 and older: moved into files right away
        store = normalizeStore(meta);
        c.inline = true;
    } else if (meta?.store) {
        c.storeId = String(meta.store).replace(/[^\w-]/g, '');
        const file = await readJsonFile(listFileName(c.storeId));
        if (file === null) {
            store = emptyStore();
            toastr.warning('이 채팅의 팬픽 데이터 파일을 서버에서 찾지 못했어요. 비어 있는 목록으로 시작해요.', '팬픽 피드', { timeOut: 8000 });
        } else {
            store = normalizeStore(file);
            c.savedList = listCore(store);
        }
        owner = String(meta.owner ?? '');
        c.pointed = owner === c.chatId;
    } else {
        store = emptyStore();
    }
    if (cache !== c) return null;
    c.store = store;
    if (c.inline) {
        if (await runSave(c)) console.info(`[${MODULE}] moved this chat's fanfic data out of the chat file`);
    } else if (owner && owner !== c.chatId) {
        await adoptOrCopy(c, owner);
    }
    if (cache !== c) return null;
    c.ready = true;
    return store;
}

/** Is there still a chat with this id (of the open character or group)? */
async function chatExists(chatId) {
    const x = ctx();
    if (x.groupId) return !!x.groups?.find(g => g.id === x.groupId)?.chats?.includes(chatId);
    const ch = x.characters?.[x.characterId];
    if (!ch?.avatar) return true;
    const list = await postBackend('/api/characters/chats', { avatar_url: ch.avatar, simple: true });
    if (!Array.isArray(list)) return true;
    return list.some(v => String(v?.file_name ?? '').replace(/\.jsonl$/, '') === chatId);
}

/**
 * The pointer names another chat. When that chat still exists this one is a branch of it and gets its own copy
 * (so changes here don't show up there); when it is gone the chat was renamed and simply takes the files over.
 */
async function adoptOrCopy(c, owner) {
    let branch = true;
    try { branch = await chatExists(owner); } catch { /* unsure: a copy loses nothing */ }
    if (cache !== c) return;
    if (branch) {
        c.storeId = randomId(12);
        c.pointed = false;
        c.savedList = '';
        c.listBytes = null;
        c.savedWorks.clear();
        const made = [];
        for (const f of allFics(c.store)) {
            if (!f.workFile) continue;
            // a work that can't be copied now keeps naming the other chat's files; it is copied when it is opened and saved
            try { await copyWork(c, f, made); } catch (e) { console.warn(`[${MODULE}] copying "${f.title}" for the branch failed`, e); }
            if (cache !== c) {   // another chat was opened meanwhile: this copy will never get its pointer
                await inBatches(made, 6, deleteFile);
                return;
            }
        }
    }
    await runSave(c, true);
}

/** Copies a work's files, as they are, to this chat's own names (nothing of it is kept in memory). */
async function copyWork(c, f, made) {
    const head = await readJsonFile(f.workFile);
    if (!head?.work || typeof head.work !== 'object') { f.workFile = ''; f.written = 0; return; }
    const to = workFileName(c.storeId, f.id);
    const work = { ...head.work };
    if (Array.isArray(work.chapterFiles)) {
        const from = work.chapterFiles.map(x => String(x ?? ''));
        work.chapterFiles = from.map(() => '');
        await inBatches(from.map((name, i) => [name, i]).filter(([name]) => name), 4, async ([name, i]) => {
            const text = await readTextFile(name);
            if (text === null) return;   // already missing there: the chapter stays empty here
            const copy = chapterFileName(to, i);
            made.push(copy);
            await writeFile(copy, text);
            work.chapterFiles[i] = copy;
        });
    }
    made.push(to);
    await writeFile(to, JSON.stringify({ ...head, work }));
    f.workFile = to;
}

/** Runs `fn` over `items`, a few at a time. */
async function inBatches(items, size, fn) {
    for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(x => fn(x)));
}

/** Reads a work's setup, chapters and comments when it is opened. */
export async function loadWork(f, c = cache) {
    if (!f || f.work || !f.workFile) return f?.work ?? null;
    if (c.workLoads.has(f.id)) return c.workLoads.get(f.id);
    const p = (async () => {
        const head = await readJsonFile(f.workFile);
        if (f.work) return f.work;
        if (head === null || !head.work || typeof head.work !== 'object') {
            toastr.warning(`"${f.title}"의 본문 파일을 서버에서 찾지 못했어요. 빈 상태로 시작해요.`);
            f.workFile = '';
            f.written = 0;
            return null;
        }
        // version 1 kept the chapters inside the work's own file
        const inline = !Array.isArray(head.work.chapterFiles) && Array.isArray(head.work.chapters);
        const names = inline ? [] : (Array.isArray(head.work.chapterFiles) ? head.work.chapterFiles.map(x => String(x ?? '')) : []);
        const chapters = names.map(() => null);
        let missing = 0;
        await inBatches(names.map((name, i) => [name, i]).filter(([name]) => name), 6, async ([name, i]) => {
            const file = await readJsonFile(name);
            if (file?.chapter && typeof file.chapter === 'object') chapters[i] = file.chapter;
            else missing++;
        });
        if (f.work) return f.work;
        const w = cleanWork(inline ? head.work : { ...head.work, chapters: chapters.map(ch => ch ?? { parts: [], done: false, comments: [] }) });
        if (!w) { f.workFile = ''; return null; }
        if (missing) toastr.warning(`"${f.title}"의 화 ${missing}개 파일을 서버에서 찾지 못해서 그 화는 비어 있어요.`);
        f.work = w;
        if (inline) c.savedWorks.set(f.id, { text: null, bytes: null });   // every file is written (in today's layout) with the next save
        else rememberSaved(c, f);
        // its own file still names the missing chapter files: written again with the next save
        if (missing) c.savedWorks.get(f.id).text = null;
        return w;
    })().finally(() => c.workLoads.delete(f.id));
    c.workLoads.set(f.id, p);
    return p;
}

// ---- saving -------------------------------------------------------------------------
const chapterHasData = (ch) => !!(ch && (ch.parts?.length || ch.comments?.length || ch.done));

/** Files of a work: its head (setup, canon brief, outline, names of the chapter files) and one per chapter. */
function workFiles(f, head) {
    const w = f.work;
    const out = [];
    const chapterFiles = w.chapters.map((ch, i) => (chapterHasData(ch) ? chapterFileName(head, i) : ''));
    w.chapters.forEach((ch, i) => {
        if (!chapterFiles[i]) return;
        out.push({ key: `${f.id}#${i}`, name: chapterFiles[i], text: JSON.stringify({ format: CHAPTER_FORMAT, ficId: f.id, index: i, chapter: ch }) });
    });
    const rest = { ...w };
    delete rest.chapters;
    delete rest.rev;
    out.push({ key: f.id, name: head, text: JSON.stringify({ format: WORK_FORMAT, version: 2, ficId: f.id, work: { ...rest, chapterFiles } }) });
    return out;
}

/** After reading a work: what its files hold now, so an unchanged work is not written again. */
function rememberSaved(c, f) {
    for (const x of workFiles(f, f.workFile)) c.savedWorks.set(x.key, { text: x.text, bytes: null });
}

const writtenCount = (w) => (w?.chapters ?? []).filter(ch => ch?.parts?.length).length;

/** The list as written: works without their chapters (those are in their own files). */
function listData(st, sizes = false) {
    const lists = {};
    for (const [k, list] of Object.entries(st.lists)) {
        lists[k] = list.map((f) => {
            const rest = { ...f };
            delete rest.work;
            if (!sizes) delete rest.workSize;
            return rest;
        });
    }
    return { wi: st.wi, fandom: st.fandom, lists };
}

/**
 * For telling whether the list changed: the works' file sizes are left out (they are refreshed whenever the list is
 * written for another reason).
 */
const listCore = (st) => JSON.stringify(listData(st));

/** Writes what changed: the works opened and changed, then the list. Returns false when something failed. */
async function saveStore(c, pointerToo = false) {
    const st = c.store;
    if (!st || c.dead) return true;
    // the chat file gets the pointer on the first save, for a branch's copy and for data moved out of the chat file.
    // A save that runs after another chat was opened can't write it: it only goes on when the pointer is already there
    // (without its pointer the data could never be found again, so nothing is written then)
    const live = () => chatKey() === c.key && !!ctx().chatMetadata;
    const meta = live() ? ctx().chatMetadata[MODULE] : null;
    const needPointer = pointerToo || c.inline || !c.storeId
        || (live() ? meta?.store !== c.storeId || meta?.owner !== c.chatId : !c.pointed);
    if (needPointer && !live()) return false;
    if (!c.storeId) c.storeId = randomId(12);
    let ok = true;
    for (const f of allFics(st)) {
        if (!f.work) continue;
        const head = workFileName(c.storeId, f.id);
        const moved = f.workFile !== head;
        const files = workFiles(f, head);
        f.written = writtenCount(f.work);
        let wrote = moved;
        let workOk = true;
        // chapters first, the head (which names them) last
        for (const x of files) {
            const rec = c.savedWorks.get(x.key);
            if (!moved && rec?.text === x.text) continue;
            try {
                c.savedWorks.set(x.key, { text: x.text, bytes: await writeFile(x.name, x.text) });
                wrote = true;
            } catch (e) {
                console.warn(`[${MODULE}] saving "${f.title}" failed`, e);
                ok = false;
                workOk = false;
                if (rec) rec.text = null;   // the file may still be there with what it had before
                break;
            }
        }
        if (!workOk) continue;
        // chapters that became empty (text and comments deleted): their files go
        for (const key of [...c.savedWorks.keys()]) {
            const m = key.startsWith(`${f.id}#`) ? Number(key.slice(f.id.length + 1)) : -1;
            if (m >= 0 && !files.some(x => x.key === key)) {
                c.savedWorks.delete(key);
                c.deletes.add(chapterFileName(head, m));
                wrote = true;
            }
        }
        f.workFile = head;
        f.chapterSlots = f.work.chapters.length;
        // size on the server: worked out again only when a file of the work changed
        if (wrote || f.workSize == null) f.workSize = files.reduce((a, x) => { const r = c.savedWorks.get(x.key); return a + (r.bytes ??= byteLength(r.text)); }, 0);
    }
    const core = listCore(st);
    let listSaved = core === c.savedList;
    if (!listSaved) {
        const file = JSON.stringify({ format: LIST_FORMAT, version: 1, storeId: c.storeId, chatId: c.chatId, rev: st.rev, savedAt: Date.now(), ...listData(st, true) });
        try {
            c.listBytes = await writeFile(listFileName(c.storeId), file);
            c.savedList = core;
            listSaved = true;
        } catch (e) {
            console.warn(`[${MODULE}] saving the list failed`, e);
            ok = false;
        }
    }
    if (listSaved && needPointer) {
        if (live()) {
            ctx().chatMetadata[MODULE] = { store: c.storeId, owner: c.chatId };
            await ctx().saveMetadata();
            c.inline = false;
            c.pointed = true;
        } else {
            ok = false;
        }
    }
    if (ok) await removeQueued(c);
    return ok;
}

/** Queues the files of a work for removal (with the next save) and forgets what was saved of it. */
function queueWorkDelete(c, f) {
    const head = f.workFile;
    const mine = ownedFile(c, head);   // never the files of the chat a branch was copied from
    if (mine) c.dropWorks.set(head, Number(f.chapterSlots) || 0);
    for (const key of [...c.savedWorks.keys()]) {
        if (key !== f.id && !key.startsWith(`${f.id}#`)) continue;
        if (mine && key !== f.id) c.deletes.add(chapterFileName(head, Number(key.slice(f.id.length + 1))));
        c.savedWorks.delete(key);
    }
}

/**
 * Removes the files of deleted works and of emptied chapters. A deleted work's own file names its chapter files, so
 * only files that exist are asked for. What can't be removed now stays queued for the next save.
 */
async function removeQueued(c) {
    for (const [head, slots] of [...c.dropWorks]) {
        let text;
        try { text = await readTextFile(head); } catch { continue; }
        let listed = null;
        try { listed = JSON.parse(text ?? 'null')?.work?.chapterFiles; } catch { /* broken file: only itself is removed */ }
        const names = Array.isArray(listed) ? listed.map(x => String(x ?? ''))
            : text === null ? Array.from({ length: Math.min(slots, SLOT_GUESS) }, (_, i) => chapterFileName(head, i)) : [];
        c.dropWorks.delete(head);
        c.deletes.add(head);
        for (const name of names) if (name && ownedFile(c, name)) c.deletes.add(name);
    }
    await inBatches([...c.deletes], 6, async (name) => { if (await deleteFile(name)) c.deletes.delete(name); });
}

async function runSave(c, pointerToo = false) {
    while (c.saving) await c.saving;
    if (c.dead) return true;
    c.saving = (async () => {
        let ok;
        try { ok = await saveStore(c, pointerToo); } catch (e) { console.warn(`[${MODULE}] saving failed`, e); ok = false; }
        if (c.dead) return true;
        if (ok) {
            const was = c.failedAt;
            c.failedAt = 0;
            dropLocalCopy(copyName(c.key));
            if (was) hooks.renderBar();
        } else {
            c.failedAt = Date.now();
            keepLocalCopy(c);
            hooks.renderBar();
        }
        return ok;
    })();
    try { return await c.saving; } finally { c.saving = null; }
}

/** Runs a save that is waiting right away. */
function flushSave(c) {
    if (!c.timer) return;
    clearTimeout(c.timer);
    c.timer = null;
    runSave(c);
}

/** Saves what is waiting now (the page is being hidden or closed). */
export function flushChatStore() {
    flushSave(cache);
}

/** Did the last save of this chat's data fail (and nothing has been saved since)? */
export function saveFailed() {
    return cache.key === chatKey() && !!cache.failedAt;
}

/** Saves a moment later (changes made meanwhile go into the same save). */
/**
 * The data of the open chat, as a handle a task keeps: when another chat is opened while it runs, its results still
 * go into (and are saved with) the chat it was started in.
 */
export function dataHandle() {
    const c = cache;
    if (!c.ready || c.key !== chatKey()) return null;
    kept = c;
    return c;
}

/** Is this work still in that chat's data (not deleted meanwhile)? */
export function ficAlive(c, f) {
    return !!c && !c.dead && allFics(c.store).includes(f);
}

/** The lists of a handle's chat. */
export function handleStore(c) {
    return c?.ready && !c.dead ? c.store : null;
}

/** Is a handle's chat the one open now? */
export function handleIsOpen(c) {
    return !!c && c.key === chatKey() && cache === c;
}

export function saveChatStoreSoon(c = cache) {
    if (!c.ready) return;
    c.store.rev++;
    clearTimeout(c.timer);
    c.timer = setTimeout(() => { c.timer = null; runSave(c); }, SAVE_DELAY);
}

/** Saves now. Returns false when the save failed. */
export async function saveChatStoreNow(c = cache) {
    if (!c.ready) return true;
    c.store.rev++;
    clearTimeout(c.timer);
    c.timer = null;
    return runSave(c);
}

export function warnNotSaved() {
    toastr.error('만든 내용이 화면에는 있지만 서버에 저장되지 않았어요. 이 기기에 임시로 남겨 뒀으니, 서버 연결을 확인한 뒤 위의 "저장 안 됨 · 다시 저장"을 눌러 주세요.', '저장하지 못했어요', { timeOut: 12000 });
}

/** Takes works out of a list; their files are removed with the next save. Returns the removed works. */
export function removeFics(site, pred) {
    const st = getChatStore();
    if (!st) return [];
    const list = st.lists[site] ?? [];
    const gone = list.filter(pred);
    st.lists[site] = list.filter(f => !pred(f));
    for (const f of gone) queueWorkDelete(cache, f);
    return gone;
}

/**
 * Removes every file of this chat's data and the pointer in the chat file. Resolves with the number of files that
 * could not be removed (0 = all gone), or null when there was nothing loaded to delete.
 */
export async function deleteAllData() {
    const c = cache;
    if (!getChatStore()) return null;
    c.dead = true;   // from here on no save of this data runs (one waiting, or one asked for meanwhile)
    clearTimeout(c.timer);
    c.timer = null;
    while (c.saving) await c.saving;
    if (c.storeId) {
        for (const f of allFics(c.store)) queueWorkDelete(c, f);
        c.deletes.add(listFileName(c.storeId));
        await removeQueued(c);
    }
    if (chatKey() === c.key && ctx().chatMetadata) {
        delete ctx().chatMetadata[MODULE];
        await ctx().saveMetadata();
    }
    dropLocalCopy(copyName(c.key));
    dropLocalCopy(copyName(c.chatId));   // one kept under the older name
    if (cache === c) {
        cache = newCache(c.key, c.chatId);
        cache.store = emptyStore();
        cache.ready = true;
    }
    return c.deletes.size + c.dropWorks.size;
}

/** Bytes of this chat's data on the server (as last saved): the list file and the works' files. */
export function storeSizes() {
    const st = getChatStore();
    if (!st) return null;
    const fics = allFics(st);
    cache.listBytes ??= byteLength(JSON.stringify(listData(st, true)));
    return {
        count: fics.length,
        list: cache.listBytes,
        works: fics.reduce((a, f) => a + workSize(f), 0),
        chatFile: byteLength(JSON.stringify(ctx().chatMetadata?.[MODULE] ?? {})),
    };
}

/** Bytes of a work's files on the server, as last saved (also known for works whose file is not read yet). */
export function workSize(f) {
    return Number(f.workSize) || 0;
}

/** Number of chapters with text (also known for works whose file is not read yet). */
export function writtenChapters(f) {
    return f.work ? writtenCount(f.work) : (Number(f.written) || 0);
}

// ---- copy on this device (after a failed save) ---------------------------------------------
const copyName = (key) => COPY_PREFIX + key;

function forage() {
    return SillyTavern?.libs?.localforage ?? null;
}

async function keepLocalCopy(c) {
    const lf = forage();
    if (!lf || !c?.store || !c.key) return;
    try {
        await lf.setItem(copyName(c.key), { at: Date.now(), rev: Number(c.store.rev) || 0, storeId: c.storeId ?? '', data: structuredClone(c.store) });
    } catch (e) {
        console.warn(`[${MODULE}] keeping a copy on this device failed`, e);
    }
}

async function dropLocalCopy(name) {
    try { await forage()?.removeItem(name); } catch { /* nothing to drop */ }
}

/** A copy kept on this device that is newer than what the server has (after a failed save), or null. */
export async function newerLocalCopy() {
    const lf = forage();
    const key = chatKey();
    const st = getChatStore();
    if (!lf || !key || !st) return null;
    // the second name: copies kept by versions that named them after the chat file alone
    for (const name of [copyName(key), copyName(cache.chatId)]) {
        let copy = null;
        try { copy = await lf.getItem(name); } catch { return null; }
        if (!copy?.data || typeof copy.data !== 'object') continue;
        if ((Number(copy.rev) || 0) <= (Number(st.rev) || 0)) {
            if (!saveFailed()) dropLocalCopy(name);
            continue;
        }
        return { name, key, at: Number(copy.at) || 0, rev: Number(copy.rev) || 0, storeId: String(copy.storeId ?? ''), data: copy.data };
    }
    return null;
}

/** Puts a copy from this device back and saves it. */
export async function restoreLocalCopy(copy) {
    const c = cache;
    if (!copy || copy.key !== chatKey() || c.key !== copy.key || !c.ready) return false;
    const st = normalizeStore(copy.data);
    for (const f of allFics(st)) {
        if (f.work) f.work = cleanWork(f.work) ?? undefined;
    }
    st.rev = copy.rev;
    // files written by the save that failed are used again instead of being left behind under another name
    if (!c.storeId && copy.storeId) c.storeId = copy.storeId.replace(/[^\w-]/g, '');
    // works the copy does not have: their files go
    const kept = new Set(allFics(st).map(f => f.id));
    for (const f of allFics(c.store)) if (!kept.has(f.id)) queueWorkDelete(c, f);
    c.store = st;
    c.savedList = '';
    for (const rec of c.savedWorks.values()) rec.text = null;   // every file of the copy's works is written again
    const ok = await saveChatStoreNow();
    if (ok) dropLocalCopy(copy.name);
    return ok;
}

export async function discardLocalCopy(copy) {
    if (copy?.name) await dropLocalCopy(copy.name);
}

export function fmtBytes(n) {
    if (n < 1024) return `${n}B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)}KB`;
    return `${(n / 1024 / 1024).toFixed(2)}MB`;
}

// ---------------------------------------------------------------------------
// Fic records
// ---------------------------------------------------------------------------
const RATINGS = ['G', 'T', 'M', 'E', 'NR'];
const WARNINGS = ['none', 'unwarned', 'violence', 'death'];
const CATEGORIES = ['F/F', 'F/M', 'Gen', 'M/M', 'Multi', 'Other'];
export const STATUSES = ['complete', 'ongoing', 'abandoned'];

const strList = (v, max = 30, len = 200) => (Array.isArray(v) ? v : (typeof v === 'string' && v.trim() ? v.split(/[,，、]/) : []))
    .map(x => String(x ?? '').replace(/^#+/, '').trim().slice(0, len))
    .filter(Boolean)
    .slice(0, max);

const nonNeg = (v) => {
    const n = Math.round(Number(String(v ?? '').replace(/[^\d.]/g, '')));
    return Number.isFinite(n) && n >= 0 ? Math.min(n, 1e9) : 0;
};

const rnd = (a, b) => a + Math.random() * (b - a);

/** Numbers the model doesn't need to spend tokens on: views, likes, dates… from popularity, length and status. */
function makeStats(f) {
    const pop = f.popularity;
    const day = 86400000;
    const now = Date.now();
    const views = Math.round([60, 300, 1200, 5000, 20000][pop - 1] * rnd(0.6, 1.6) * (1 + Math.min(f.chapters, 60) * 0.06));
    let updated;
    if (f.status === 'abandoned') updated = now - rnd(300, 1400) * day;
    else if (f.status === 'ongoing') updated = now - rnd(0, 45) * day;
    else updated = now - rnd(1, 500) * day;
    const published = f.chapters > 1 ? updated - rnd(f.chapters * 3, f.chapters * 18) * day : updated;
    const likes = Math.round(views * rnd(0.04, 0.12));
    return {
        views,
        likes,
        bookmarks: Math.round(likes * rnd(0.08, 0.3)),
        recommends: Math.round(likes * rnd(0.05, 0.2)),
        comments: Math.round(Math.max(0, f.chapters * rnd(0.3, 2.5) * pop + rnd(-1, 3))),
        published: Math.round(published),
        updated: Math.round(updated),
        price: f.paid ? Math.round(rnd(1, 6)) * 100 : 0,
    };
}

export function normFic(o, site, mode, lang, trLang) {
    o = o && typeof o === 'object' ? o : {};
    const rating = RATINGS.includes(String(o.rating ?? '').toUpperCase()) ? String(o.rating).toUpperCase() : 'NR';
    let warnings = strList(o.warnings, 4).map(w => w.toLowerCase()).filter(w => WARNINGS.includes(w));
    if (warnings.length > 1) warnings = warnings.filter(w => w !== 'none');
    if (!warnings.length) warnings = ['none'];
    const status = STATUSES.includes(o.status) ? o.status : 'complete';
    const kind = o.kind === 'series' ? 'series' : 'oneshot';
    let chapters = Math.max(1, nonNeg(o.chapters) || 1);
    let total = nonNeg(o.total);
    if (kind === 'oneshot') { chapters = 1; total = 1; }
    if (status === 'complete' && kind === 'series') total = Math.max(total, chapters);
    if (total && total < chapters) total = chapters;
    const tags = strList(o.tags, 16, 120);
    const tagsTr = strList(o.tags_tr, 16, 120);
    const f = {
        id: randomId(),
        site,
        mode,
        lang: lang || '',
        trLang: trLang || '',
        at: Date.now(),
        title: String(o.title ?? '').trim().slice(0, 300),
        title_tr: String(o.title_tr ?? '').trim().slice(0, 300),
        author: String(o.author ?? '').trim().slice(0, 100) || 'anonymous',
        summary: String(o.summary ?? '').trim().slice(0, 3000),
        summary_tr: String(o.summary_tr ?? '').trim().slice(0, 3000),
        fandom: String(o.fandom ?? '').trim().slice(0, 200),
        rating,
        warnings,
        category: strList(o.category, 6).filter(x => CATEGORIES.includes(x)),
        relationships: strList(o.relationships, 12, 120),
        characters: strList(o.characters, 16, 80),
        tags,
        tags_tr: tagsTr.length === tags.length ? tagsTr : [],
        series: String(o.series ?? '').trim().slice(0, 200),
        genre: String(o.genre ?? '').trim().slice(0, 40),
        kind,
        chapters,
        total,
        status,
        length: nonNeg(o.length),
        paid: o.paid === true || o.paid === 'true',
        popularity: clampInt(o.popularity, 1, 5, 3),
    };
    if (!f.length) f.length = Math.round(chapters * (site === 'ao3' ? rnd(1500, 4000) : rnd(3000, 8000)));
    f.stats = makeStats(f);
    return f;
}

export function findFic(id) {
    const st = getChatStore();
    if (!st || !id) return null;
    for (const list of Object.values(st.lists)) {
        const f = list.find(x => x.id === id);
        if (f) return f;
    }
    return null;
}

/** The language a work (and its comments) is written in. */
export function ficLanguage(f) {
    return f.lang || SITES[f.site]?.lang || 'Korean';
}

/** Language of working notes (canon brief, chapter plans): the reading language, else Korean (the panel's language). */
export function notesLanguage() {
    return resolvedTranslation() || 'Korean';
}


export const STATUS_LABEL = { complete: '완결', ongoing: '연재 중', abandoned: '미완 (연재 중단)' };
export const RATING_TEXT = { G: 'General Audiences', T: 'Teen And Up Audiences', M: 'Mature', E: 'Explicit', NR: 'Not Rated' };
export const WARNING_TEXT = { none: 'No Archive Warnings Apply', unwarned: 'Creator Chose Not To Use Archive Warnings', violence: 'Graphic Depictions Of Violence', death: 'Major Character Death' };

function defaultSetup(f) {
    const d = getSettings().workDefaults;
    const total = f.kind === 'oneshot' ? 1 : Math.max(1, f.status === 'complete' ? (f.total || f.chapters) : f.chapters);
    return {
        kind: f.kind,
        total: clampInt(total, 1, Number.MAX_SAFE_INTEGER, 1),
        status: f.status,
        chapterChars: clampInt(d.chapterChars, 500, 50000, 5000),
        partChars: clampInt(d.partChars, 300, 10000, 2000),
        commentCount: clampInt(d.commentCount, 1, 30, 6),
        plot: '',
        aiChars: false,      // the outline also decides each chapter's length
    };
}

/** The work data of a listing (made on first open; not saved until something changes). */
export function workOf(f) {
    if (!f.work && f.workFile) throw new Error('이 작품의 본문을 아직 불러오지 않았어요. 목록에서 작품을 다시 열어 주세요.');
    if (!f.work || typeof f.work !== 'object') f.work = { setup: defaultSetup(f), brief: '', outline: [], chapters: [] };
    const w = f.work;
    w.setup = { ...defaultSetup(f), ...(w.setup ?? {}) };
    if (w.setup.kind === 'oneshot') w.setup.total = 1;
    if (!Array.isArray(w.outline)) w.outline = [];
    if (!Array.isArray(w.chapters)) w.chapters = [];
    if (typeof w.brief !== 'string') w.brief = '';
    return w;
}

export function chapterOf(w, ci) {
    const ch = (w.chapters[ci] ??= { parts: [], done: false, comments: [] });
    if (!Array.isArray(ch.parts)) ch.parts = [];
    if (!Array.isArray(ch.comments)) ch.comments = [];
    return ch;
}

export const charCount = (t) => Array.from(String(t ?? '')).length;

/** A chapter length as typed or as the model gave it: 500–50000 characters, 0 = not set. */
export function chapterCharsValue(v) {
    const n = Math.round(Number(String(v ?? '').replace(/[^\d.]/g, '')));
    return Number.isFinite(n) && n > 0 ? Math.min(50000, Math.max(500, n)) : 0;
}

/** Length of chapter `ci`: the one its outline row gives (decided by the model or typed), else the setup's. */
export function chapterSize(w, ci) {
    return chapterCharsValue(w?.outline?.[ci]?.chars) || w.setup.chapterChars;
}

/** Does any outline row give its own length? */
export function outlineHasChars(w) {
    return !!w?.outline?.some(x => chapterCharsValue(x?.chars));
}

/**
 * How much the next part of a chapter asks for (`written` = characters it has so far, `size` = the chapter's length),
 * and whether it ends the chapter.
 */
export function nextPart(setup, written, size = setup.chapterChars) {
    const remaining = size - written;
    const last = remaining <= setup.partChars * 1.25;
    return { last, target: Math.max(200, last ? Math.max(remaining, Math.round(setup.partChars * 0.5)) : setup.partChars) };
}
export const chapterChars = (ch) => (ch?.parts ?? []).reduce((a, p) => a + charCount(p.text), 0);
export const hasText = (w) => w.chapters.some(ch => ch?.parts?.length);

/** Keeps the listing (chapter count, status) in step with the work's setup. */
export function syncListing(f) {
    const st = f.work.setup;
    f.kind = st.kind;
    f.status = st.status;
    f.chapters = st.kind === 'oneshot' ? 1 : st.total;
    if (st.kind === 'oneshot') f.total = 1;
    else if (st.status === 'complete') f.total = st.total;
    else if (st.status === 'ongoing') f.total = 0;
    else if (f.total && f.total < st.total) f.total = 0;
}

/** The user changed a work's setup, canon brief or outline (a result made before the change is not applied). */
export function touchWork(f) {
    if (f?.work) f.work.rev = (Number(f.work.rev) || 0) + 1;
}

export const str = (v, max) => String(v ?? '').slice(0, max);

/** A work's setup, notes, chapters and comments with every field checked (from a file of any version). */
export function cleanWork(w) {
    if (!w || typeof w !== 'object') return null;
    const st = w.setup && typeof w.setup === 'object' ? w.setup : {};
    const setup = {
        kind: st.kind === 'oneshot' ? 'oneshot' : 'series',
        total: clampInt(st.total, 1, Number.MAX_SAFE_INTEGER, 1),
        status: STATUSES.includes(st.status) ? st.status : 'complete',
        chapterChars: clampInt(st.chapterChars, 500, 50000, 5000),
        partChars: clampInt(st.partChars, 300, 10000, 2000),
        commentCount: clampInt(st.commentCount, 1, 30, 6),
        plot: str(st.plot, 20000),
        aiChars: st.aiChars === true,
    };
    if (setup.kind === 'oneshot') setup.total = 1;
    const outline = (Array.isArray(w.outline) ? w.outline : []).filter(x => x && typeof x === 'object')
        .map((x) => {
            const row = { title: str(x.title, 200), title_tr: str(x.title_tr, 200), plan: str(x.plan, 2000) };
            const chars = chapterCharsValue(x.chars);
            if (chars) row.chars = chars;
            return row;
        });
    const chapters = (Array.isArray(w.chapters) ? w.chapters : []).map((ch) => {
        if (!ch || typeof ch !== 'object') return { parts: [], done: false, comments: [] };
        const parts = (Array.isArray(ch.parts) ? ch.parts : []).filter(p => p && typeof p.text === 'string' && p.text.trim()).map(p => ({
            text: str(p.text, 200000),
            recap: str(p.recap, 600),
            at: Number(p.at) || Date.now(),
            ...(typeof p.text_tr === 'string' && p.text_tr ? { text_tr: str(p.text_tr, 400000), trLang: str(p.trLang, 60) } : {}),
        }));
        const comments = (Array.isArray(ch.comments) ? ch.comments : []).filter(x => x && typeof x.body === 'string' && x.body.trim());
        return {
            parts,
            done: ch.done === true && parts.length > 0,
            comments: comments.map((x, k) => {
                const r = Number(x.reply_to);
                return {
                    author: str(x.author, 100) || 'Guest',
                    body: str(x.body, 4000),
                    body_tr: str(x.body_tr, 4000),
                    reply_to: Number.isInteger(r) && r >= 0 && r < k ? r : -1,
                    time: str(x.time, 60),
                    trLang: x.body_tr ? str(x.trLang, 60) : '',
                };
            }),
        };
    });
    return { setup, brief: str(w.brief, 12000), outline, chapters, rev: 0 };
}

// ---------------------------------------------------------------------------
// Edits by hand
// ---------------------------------------------------------------------------
/** A listing's fields as the listing editor shows them (tags one per line, "tag = translation"). */
export function listingDraft(f) {
    const hasTr = !!(f.title_tr || f.summary_tr || f.tags_tr?.some(Boolean));
    const d = {
        title: f.title ?? '',
        author: f.author ?? '',
        fandom: f.fandom ?? '',
        summary: f.summary ?? '',
        tags: (f.tags ?? []).map((t, i) => (hasTr && f.tags_tr?.[i] ? `${t} = ${f.tags_tr[i]}` : t)).join('\n'),
        relationships: (f.relationships ?? []).join(', '),
        characters: (f.characters ?? []).join(', '),
        series: f.series ?? '',
        genre: f.genre ?? '',
        rating: f.rating ?? 'NR',
    };
    if (hasTr) Object.assign(d, { title_tr: f.title_tr ?? '', summary_tr: f.summary_tr ?? '' });
    return d;
}

/** Tag lines → [{ tag, tr }]: one tag per line ("tag = translation"); a line without "=" may list tags with commas. */
function parseTagLines(text) {
    const out = [];
    for (const line of String(text ?? '').split('\n')) {
        const l = line.trim();
        if (!l) continue;
        const eq = l.indexOf('=');
        if (eq > 0) out.push({ tag: l.slice(0, eq), tr: l.slice(eq + 1) });
        else for (const t of l.split(/[,，、]/)) out.push({ tag: t, tr: '' });
    }
    return out
        .map(x => ({ tag: x.tag.replace(/^#+/, '').trim().slice(0, 120), tr: x.tr.replace(/^#+/, '').trim().slice(0, 120) }))
        .filter(x => x.tag)
        .slice(0, 30);
}

/** Puts the listing editor's fields in. Returns a problem, or ''. */
export function editListing(f, d) {
    const title = str(d.title, 300).trim();
    if (!title) return '제목을 비울 수는 없어요.';
    f.title = title;
    f.author = str(d.author, 100).trim() || f.author;
    f.fandom = str(d.fandom, 200).trim();
    f.summary = str(d.summary, 3000).trim();
    f.series = str(d.series, 200).trim();
    f.genre = str(d.genre, 40).trim();
    if (RATINGS.includes(d.rating)) f.rating = d.rating;
    f.relationships = strList(d.relationships, 12, 120);
    f.characters = strList(d.characters, 16, 80);
    const tags = parseTagLines(d.tags);
    f.tags = tags.map(x => x.tag);
    if ('title_tr' in d) {
        f.title_tr = str(d.title_tr, 300).trim();
        f.summary_tr = str(d.summary_tr, 3000).trim();
        f.tags_tr = tags.some(x => x.tr) ? tags.map(x => x.tr) : [];
    } else {
        f.tags_tr = [];
    }
    return '';
}

/** Puts an edited part of the text in. Returns a problem, or ''. */
export function editPart(p, d) {
    const text = String(d.text ?? '').replace(/\n{3,}/g, '\n\n').trim();
    if (!text) return '본문을 비울 수는 없어요. 이 부분을 없애려면 "이 부분 지우기"를 눌러 주세요.';
    p.text = text.slice(0, 200000);
    p.recap = str(d.recap, 600).trim();
    if ('text_tr' in d) {
        const tr = String(d.text_tr ?? '').trim();
        if (tr) p.text_tr = tr.slice(0, 400000);
        else { delete p.text_tr; p.trLang = ''; }
    }
    return '';
}

/** Puts an edited comment in. Returns a problem, or ''. */
export function editComment(x, d) {
    const body = String(d.body ?? '').trim();
    if (!body) return '댓글을 비울 수는 없어요. 없애려면 댓글의 ✕를 눌러 주세요.';
    x.body = body.slice(0, 4000);
    x.author = str(d.author, 100).trim() || x.author;
    if ('body_tr' in d) {
        const tr = String(d.body_tr ?? '').trim();
        x.body_tr = tr.slice(0, 4000);
        if (!tr) x.trLang = '';
    }
    return '';
}

/** Takes comment k out of a chapter: replies to it become comments of their own, later numbers move up. */
export function removeComment(ch, k) {
    if (!ch?.comments?.[k]) return;
    ch.comments.splice(k, 1);
    for (const x of ch.comments) {
        if (x.reply_to === k) x.reply_to = -1;
        else if (x.reply_to > k) x.reply_to--;
    }
}

/** Takes part i out of a chapter (a chapter left without text is no longer finished). */
export function removePart(ch, i) {
    if (!ch?.parts?.[i]) return;
    ch.parts.splice(i, 1);
    if (!ch.parts.length) ch.done = false;
}
