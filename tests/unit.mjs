// Unit tests: `node tests/unit.mjs` (Node 18+). SillyTavern, its server and the browser are replaced by small fakes,
// so the modules in ../src run as they would in the page.
import assert from 'node:assert/strict';

// ---- fakes -----------------------------------------------------------------------------------------------
const server = {
    version: '1.19.1',
    saveOk: true,
    saves: 0,
    secrets: {},            // slot → [{ id, value, label, active }]
    requests: [],           // bodies sent to chat-completions/generate
    replies: [],            // reply texts (or functions) handed out in order
    failSecretWrite: false,
    files: new Map(),       // user files: name → text
    filesOk: true,          // false: uploads fail (server full, offline…)
    uploads: [],            // names written
    deleteCalls: [],        // names asked to be deleted
    deleteOk: true,         // false: deletes fail (server can't be reached)
    chats: [],              // chat files of the open character
    metaSaves: 0,
};
let nextSecret = 1;

function reply(status, obj) {
    const text = obj === undefined ? '' : JSON.stringify(obj);
    return Promise.resolve({ ok: status < 400, status, text: async () => text, json: async () => JSON.parse(text) });
}

globalThis.window = globalThis;
// the code's own warnings and errors are expected in some tests; keep the report readable
const logged = [];
console.warn = (...a) => logged.push(a.join(' '));
console.error = (...a) => logged.push(a.join(' '));
console.info = (...a) => logged.push(a.join(' '));
const fakeFetch = async (url, init = {}) => {
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : {};
    const path = String(url);
    if (path === '/version') return reply(200, { pkgVersion: server.version });
    if (path === '/api/secrets/read') {
        const state = {};
        for (const [k, v] of Object.entries(server.secrets)) state[k] = v.length ? v.map(x => ({ id: x.id, value: '***', label: x.label, active: x.active })) : null;
        return reply(200, state);
    }
    if (path === '/api/secrets/write') {
        if (server.failSecretWrite) return reply(500, { error: 'write failed' });
        const list = (server.secrets[body.key] ??= []);
        list.forEach(x => { x.active = false; });
        const id = `s${nextSecret++}`;
        list.push({ id, value: body.value, label: body.label, active: true });
        return reply(200, { id });
    }
    if (path === '/api/secrets/rotate') {
        if (server.rotateFails > 0) { server.rotateFails--; return reply(500, { error: 'rotate failed' }); }
        const list = server.secrets[body.key] ?? [];
        list.forEach(x => { x.active = x.id === body.id; });
        return reply(204);
    }
    if (path === '/api/secrets/delete') {
        const list = server.secrets[body.key] ?? [];
        server.secrets[body.key] = list.filter(x => x.id !== body.id);
        return reply(204);
    }
    if (path === '/api/chats/save') {
        server.metaSaves++;
        return server.saveOk ? reply(200, { result: 'ok' }) : reply(500, { error: 'disk full' });
    }
    if (path === '/api/files/upload') {
        if (!server.filesOk || server.failUpload?.(body.name)) return reply(500, { error: 'disk full' });
        server.files.set(body.name, Buffer.from(body.data, 'base64').toString('utf8'));
        server.uploads.push(body.name);
        server.afterUpload?.(body.name);   // e.g. another device writing the same file right after
        return reply(200, { path: `user/files/${body.name}` });
    }
    if (path === '/api/files/verify') {
        return reply(200, Object.fromEntries((body.urls ?? []).map(u => [u, server.files.has(String(u).replace(/^user\/files\//, ''))])));
    }
    if (path === '/api/files/delete') {
        const name = String(body.path).replace(/^user\/files\//, '');
        server.deleteCalls.push(name);
        if (!server.deleteOk || server.failDelete?.has(name)) return reply(500);
        if (!server.files.has(name)) return reply(404);
        server.files.delete(name);
        return reply(200);
    }
    if (path.startsWith('/user/files/')) {
        const name = decodeURIComponent(path.slice('/user/files/'.length));
        if (!server.files.has(name) || server.unreadable?.has(name)) return reply(404);   // unreadable: there, but 404 for now
        const text = server.files.get(name);
        return Promise.resolve({ ok: true, status: 200, text: async () => text });
    }
    if (path === '/api/characters/chats') {
        if (server.noFolder?.includes(body.avatar_url)) return reply(200, { error: true });   // that character has no chats folder
        if (body.metadata) return reply(200, (server.looseMeta?.[body.avatar_url] ?? []).map(([id, meta]) => ({ file_name: `${id}.jsonl`, chat_metadata: meta })));
        const list = server.chatsOf?.[body.avatar_url] ?? server.chats;
        return reply(200, list.map(id => ({ file_name: `${id}.jsonl` })));
    }
    // every chat on the server with its metadata (server.allChats: [{ avatar | group, id, meta }])
    if (path === '/api/chats/recent') {
        if (server.recentFails) return reply(500);
        return reply(200, (server.allChats ?? []).map(c => ({ file_name: `${c.id}.jsonl`, avatar: c.avatar, group: c.group, chat_metadata: c.meta })));
    }
    // Data Maid: the user files no chat attachment uses (all of ours), and chats of deleted characters
    if (path === '/api/data-maid/report') {
        server.maidTokens = (server.maidTokens ?? 0) + 1;
        const files = [...server.files.keys()].map(name => ({ name, hash: 'h', size: server.files.get(name).length, mtime: server.fileTimes?.get(name) ?? 1e12 }));   // written long ago unless a test says otherwise
        const text = JSON.stringify({ report: { files, chats: server.looseChats ?? [], groupChats: (server.looseGroupChats ?? []).map(([id]) => ({ name: `${id}.jsonl` })) }, token: `t${server.maidTokens}` });
        return { ok: true, status: 200, headers: { get: k => (k === 'Date' ? new Date().toUTCString() : null) }, text: async () => text, json: async () => JSON.parse(text) };
    }
    if (path === '/api/chats/group/get') {
        const c = (server.looseGroupChats ?? []).find(([id]) => id === body.id);
        return reply(200, c ? [{ chat_metadata: c[1] }, { name: 'A', mes: 'hi' }] : []);
    }
    if (path === '/api/data-maid/finalize') {
        (server.maidFinalized ??= []).push(body.token);
        return reply(204);
    }
    if (path === '/api/backends/chat-completions/generate') {
        server.requests.push(body);
        let r = server.replies.shift();
        if (typeof r === 'function') r = await r(body);
        // a reply can also be { content, finish } (finish_reason of an OpenAI-style reply)
        if (r && typeof r === 'object') return reply(200, { choices: [{ message: { role: 'assistant', content: r.content }, finish_reason: r.finish }] });
        return reply(200, { choices: [{ message: { role: 'assistant', content: r ?? '' } }] });
    }
    if (path === '/api/backends/chat-completions/status') return reply(200, { data: [{ id: 'model-a' }, { id: 'model-b' }] });
    return reply(404, { error: `no route ${path}` });
};
globalThis.fetch = fakeFetch;

const forageData = new Map();
const toasts = [];
globalThis.toastr = Object.fromEntries(['info', 'warning', 'error', 'success'].map(k => [k, (msg) => { toasts.push([k, String(msg)]); }]));

const context = {
    extensionSettings: {},
    chatMetadata: {},
    chat: [{ name: 'User', mes: 'Hello there.', is_user: true }, { name: 'Seraphina', mes: 'Welcome to the forest.', is_user: false }],
    characters: [{ name: 'Seraphina', avatar: 'sera.png' }, { name: 'Other', avatar: 'other.png' }],
    characterId: 0,
    name1: 'User',
    name2: 'Seraphina',
    chatId: 'chat-1',
    getCurrentChatId: () => context.chatId,
    getRequestHeaders: () => ({ 'Content-Type': 'application/json' }),
    saveSettingsDebounced: () => {},
    variables: {},          // {{getvar::…}} of the open chat
    substituteParams: (t) => String(t).replaceAll('{{char}}', 'Seraphina').replaceAll('{{user}}', 'User')
        .replace(/\{\{getvar::(\w+)\}\}/g, (m, k) => String(context.variables[k] ?? '')).replace(/\{\{time\}\}/g, '12:00'),
    // like SillyTavern: it may first wait for a save already running (beforeSave), then saves the chat open by then
    // with a request (compressed when compressSaves is on), and a failed save is only shown, never thrown
    beforeSave: null,
    compressSaves: false,
    saveMetadata: async () => {
        if (context.beforeSave) await context.beforeSave();
        const ch = context.characters[context.characterId];
        const json = JSON.stringify({ ch_name: ch?.name, file_name: context.chatId, chat: [{ chat_metadata: context.chatMetadata }], avatar_url: ch?.avatar });
        const body = context.compressSaves ? new TextEncoder().encode(json) : json;
        try { await fetch('/api/chats/save', { method: 'POST', body }); } catch { /* shown by SillyTavern */ }
    },
    saveMetadataDebounced: () => {},
    eventSource: { on: () => {} },
    event_types: {},
    extensionPrompts: {},
};
globalThis.SillyTavern = {
    getContext: () => context,
    libs: {
        localforage: {
            getItem: async (k) => (forageData.has(k) ? structuredClone(forageData.get(k)) : null),
            setItem: async (k, v) => { forageData.set(k, structuredClone(v)); return v; },
            removeItem: async (k) => { forageData.delete(k); },
            keys: async () => [...forageData.keys()],
        },
    },
};

const config = await import('../src/config.js');
const parse = await import('../src/parse.js');
const store = await import('../src/store.js');
const backup = await import('../src/backup.js');
const secrets = await import('../src/secrets.js');
const connect = await import('../src/connect.js');
const generate = await import('../src/generate.js');
const { ui, taskState } = await import('../src/state.js');
const gather = await import('../src/gather.js');

// ---- runner ----------------------------------------------------------------------------------------------
const results = [];
async function test(name, fn) {
    try {
        await fn();
        results.push([true, name]);
    } catch (e) {
        results.push([false, name, e]);
    }
}
const settings = () => context.extensionSettings.st_fanfic;
async function freshChat(id = 'chat-1', meta = {}, character = 0) {
    context.chatId = id;
    context.chatMetadata = meta;
    context.characterId = character;
    return store.ensureStore();
}
const settle = (ms = 20) => new Promise(r => setTimeout(r, ms));
const copyKey = (id, avatar = 'sera.png') => `st_fanfic_copy:c:${avatar}|${id}`;   // the name 0.6.2 used
const holdKey = (id, avatar = 'sera.png') => `st_fanfic_copy:hold:c:${avatar}|${id}`;
/** Copies this page load keeps of a chat (while its saves fail). */
const sessionCopies = (id, avatar = 'sera.png') => [...forageData.keys()].filter(k => k.startsWith(`${copyKey(id, avatar)}#`)).map(k => forageData.get(k));
const fileJson = (name) => JSON.parse(server.files.get(name));
const pointer = () => context.chatMetadata.st_fanfic;
function freshSettings(extra = {}) {
    context.extensionSettings = {
        st_fanfic: {
            customApis: [{ id: 'mock', name: 'Mock', kind: 'openai', url: 'http://mock/v1', secretId: 'sx', secretSlot: 'api_key_custom', model: 'm' }],
            profileId: 'api:mock',
            includeCard: false,
            extMemory: false,
            includeWorldInfo: false,
            ...extra,
        },
    };
    server.secrets = { api_key_custom: [{ id: 'sx', value: 'sk-stored', label: '팬픽 피드 · Mock', active: false }, { id: 'user', value: 'sk-user', label: 'mine', active: true }] };
}
const FIC = {
    title: 'Tea in the Forest', author: 'leafy', summary: 'A quiet story.', fandom: 'Song of Stars', rating: 't', warnings: ['none'],
    category: ['F/M'], relationships: ['Seraphina/User'], characters: ['Seraphina'], tags: ['Fluff', 'Slow Burn'], kind: 'series',
    chapters: 3, total: 0, status: 'ongoing', popularity: 4,
};

// ---- languages, replies --------------------------------------------------------------------------------
await test('same language by any name', () => {
    assert.ok(config.sameLanguage('Korean', '한국어'));
    assert.ok(config.sameLanguage('Simplified Chinese', '中文'));
    assert.ok(!config.sameLanguage('Simplified Chinese', 'Traditional Chinese'));
    assert.ok(!config.sameLanguage('Japanese', 'Korean'));
});

await test('JSON pulled out of a reply with thinking, fences and trailing commas', () => {
    const raw = '<think>plan</think>Here:\n```json\n{"fics": [{"title": "A",}, {"title": "B\nline"}],}\n```';
    const j = parse.extractJson(raw);
    assert.equal(j.fics.length, 2);
    assert.equal(j.fics[1].title, 'B\nline');
});

await test('complete items of a cut-off array are kept', () => {
    const raw = '{"comments": [{"author": "a", "body": "one"}, {"author": "b", "body": "two"}, {"author": "c", "bo';
    assert.deepEqual(parse.salvageArray(raw, 'comments').map(x => x.body), ['one', 'two']);
    assert.throws(() => parse.extractJson('no json at all'));
});

// ---- fic records, no chapter limit ---------------------------------------------------------------------
await test('listing fields are cleaned', () => {
    freshSettings();
    const f = store.normFic({ ...FIC, rating: 'x', tags: '#a, b', popularity: 99 }, 'ao3', 'work', '', '');
    assert.equal(f.rating, 'NR');
    assert.deepEqual(f.tags, ['a', 'b']);
    assert.equal(f.popularity, 5);
    const one = store.normFic({ ...FIC, kind: 'oneshot', chapters: 9 }, 'ao3', 'work', '', '');
    assert.equal(one.chapters, 1);
});

await test('no chapter limit: a work keeps thousands of chapters', () => {
    freshSettings();
    const f = store.normFic({ ...FIC, kind: 'series', status: 'complete', chapters: 5000, total: 5000 }, 'ao3', 'work', '', '');
    const w = store.workOf(f);
    assert.equal(w.setup.total, 5000);
    w.setup.total = 123456;
    store.syncListing(f);
    assert.equal(f.chapters, 123456);
    assert.equal(store.workOf(f).setup.total, 123456);
});

await test('a user edit raises the work revision', () => {
    freshSettings();
    const f = store.normFic(FIC, 'ao3', 'work', '', '');
    store.workOf(f);
    store.touchWork(f);
    store.touchWork(f);
    assert.equal(f.work.rev, 2);
});

// ---- where the data is kept ------------------------------------------------------------------------------
function ficWithText(title = 'Tea in the Forest') {
    const f = store.normFic({ ...FIC, title }, 'ao3', 'work', 'English', '');
    const w = store.workOf(f);
    w.brief = 'canon notes';
    w.chapters = [{ parts: [{ text: 'A long passage. '.repeat(200), recap: 'r', at: 1 }], done: true, comments: [{ author: 'r', body: 'Nice', reply_to: -1 }] }];
    return f;
}

await test('the chat file only keeps a pointer; lists and works are separate files', async () => {
    freshSettings();
    const st = await freshChat('chat-files');
    const f = ficWithText();
    st.lists.ao3 = [f];
    assert.equal(await store.saveChatStoreNow(), true);
    const p = pointer();
    assert.deepEqual(Object.keys(p).sort(), ['owner', 'ownerKey', 'store']);
    assert.equal(p.ownerKey, 'c:sera.png|chat-files', 'the character is part of the owner');
    assert.equal(p.owner, 'chat-files');
    const list = fileJson(`stff-${p.store}.json`);
    assert.equal(list.lists.ao3[0].title, f.title);
    assert.ok(!('work' in list.lists.ao3[0]), 'no chapters in the list file');
    assert.equal(list.lists.ao3[0].written, 1);
    const work = fileJson(`stff-${p.store}-${f.id}.json`);
    assert.equal(work.work.brief, 'canon notes');
    assert.ok(JSON.stringify(context.chatMetadata).length < 120, 'chat metadata stays tiny');
});

await test('only changed files are written again', async () => {
    freshSettings();
    const st = await freshChat('chat-delta');
    const a = ficWithText('A');
    const b = ficWithText('B');
    st.lists.ao3 = [a, b];
    await store.saveChatStoreNow();
    server.uploads = [];
    await store.saveChatStoreNow();
    assert.deepEqual(server.uploads, [], 'nothing changed, nothing written');
    a.work.brief = 'changed';
    await store.saveChatStoreNow();
    // the list goes with it: it marks that the work changed (for other tabs)
    assert.deepEqual(server.uploads, [`stff-${pointer().store}-${a.id}.json`, `stff-${pointer().store}.json`], 'only the head of the changed work (and the list)');
});

await test('writing a part rewrites only that chapter; an emptied chapter loses its file', async () => {
    freshSettings();
    const st = await freshChat('chat-chapters');
    const f = ficWithText();
    f.work.chapters.push({ parts: [{ text: 'Second chapter.', recap: '', at: 1 }], done: false, comments: [] });
    st.lists.ao3 = [f];
    await store.saveChatStoreNow();
    const id = pointer().store;
    const head = fileJson(`stff-${id}-${f.id}.json`);
    assert.deepEqual(head.work.chapterFiles, [`stff-${id}-${f.id}-0.json`, `stff-${id}-${f.id}-1.json`]);
    assert.ok(!('chapters' in head.work), 'no chapter text in the head file');
    server.uploads = [];
    f.work.chapters[1].parts.push({ text: 'More.', recap: '', at: 2 });
    await store.saveChatStoreNow();
    assert.deepEqual(server.uploads, [`stff-${id}-${f.id}-1.json`, `stff-${id}.json`]);
    f.work.chapters[1].parts = [];
    await store.saveChatStoreNow();
    assert.ok(!server.files.has(`stff-${id}-${f.id}-1.json`), 'empty chapter file removed');
    assert.deepEqual(fileJson(`stff-${id}-${f.id}.json`).work.chapterFiles, [`stff-${id}-${f.id}-0.json`, '']);
});

await test('a work is read only when it is opened', async () => {
    freshSettings();
    let st = await freshChat('chat-lazy');
    const f = ficWithText();
    st.lists.ao3 = [f];
    await store.saveChatStoreNow();
    const meta = structuredClone(context.chatMetadata);
    await freshChat('chat-other');
    st = await freshChat('chat-lazy', meta);
    const g = st.lists.ao3[0];
    assert.equal(g.work, undefined);
    assert.equal(store.writtenChapters(g), 1, 'written count known without the file');
    assert.throws(() => store.workOf(g), /불러오지/);
    await store.loadWork(g);
    assert.equal(store.workOf(g).chapters[0].comments[0].body, 'Nice');
    server.uploads = [];
    await store.saveChatStoreNow();
    assert.deepEqual(server.uploads, [], 'reading does not write');
});

await test('data kept in the chat file by older versions moves into files', async () => {
    freshSettings();
    const f = ficWithText('Old one');
    const st = await freshChat('chat-old', { st_fanfic: { lists: { ao3: [f] }, wi: { mode: 'both', picks: { Book: ['1'] } }, fandom: 'Song of Stars' } });
    assert.equal(st.lists.ao3[0].title, 'Old one');
    const p = pointer();
    assert.ok(p.store && !p.lists, 'chat file now only has the pointer');
    const list = fileJson(`stff-${p.store}.json`);
    assert.equal(list.fandom, 'Song of Stars');
    assert.deepEqual(list.wi.picks, { Book: ['1'] });
    assert.ok(server.files.has(`stff-${p.store}-${f.id}.json`));
});

await test('when moving out fails, the data stays in the chat file', async () => {
    freshSettings();
    server.filesOk = false;
    const f = ficWithText('Stays');
    await freshChat('chat-old2', { st_fanfic: { lists: { ao3: [f] }, wi: { mode: 'auto', picks: {} }, fandom: '' } });
    assert.ok(Array.isArray(pointer().lists.ao3), 'still inside the chat file');
    assert.ok(store.saveFailed());
    server.filesOk = true;
    assert.equal(await store.saveChatStoreNow(), true);
    assert.ok(pointer().store && !pointer().lists);
});

await test('a branch gets its own copy; a renamed chat takes its files over', async () => {
    freshSettings();
    const st = await freshChat('chat-main');
    const f = ficWithText('Shared');
    st.lists.ao3 = [f];
    await store.saveChatStoreNow();
    const meta = structuredClone(context.chatMetadata);
    const mainStore = meta.st_fanfic.store;
    // branch: the chat it came from still exists
    server.chats = ['chat-main', 'chat-branch'];
    const b = await freshChat('chat-branch', structuredClone(meta));
    assert.notEqual(pointer().store, mainStore);
    assert.equal(pointer().owner, 'chat-branch');
    const bf = b.lists.ao3[0];
    assert.equal(bf.work, undefined, 'copied as files, not read into memory');
    assert.ok(server.files.has(`stff-${pointer().store}-${f.id}-0.json`), 'the chapter file was copied');
    await store.loadWork(bf);
    assert.equal(bf.work.brief, 'canon notes', 'copy has the setup and notes');
    assert.equal(bf.work.chapters[0].comments[0].body, 'Nice', 'copy has the chapters');
    bf.work.brief = 'changed in the branch';
    await store.saveChatStoreNow();
    assert.equal(fileJson(`stff-${mainStore}-${f.id}.json`).work.brief, 'canon notes', 'the original is untouched');
    // renamed: the old chat id is gone
    server.chats = ['chat-renamed'];
    await freshChat('chat-renamed', structuredClone(meta));
    assert.equal(pointer().store, mainStore);
    assert.equal(pointer().owner, 'chat-renamed');
});

await test('deleting works removes their files; deleting all removes everything', async () => {
    freshSettings();
    const st = await freshChat('chat-del');
    const a = ficWithText('A');
    const b = ficWithText('B');
    st.lists.ao3 = [a, b];
    await store.saveChatStoreNow();
    const id = pointer().store;
    store.removeFics('ao3', x => x.id === a.id);
    await store.saveChatStoreNow();
    assert.ok(!server.files.has(`stff-${id}-${a.id}.json`) && !server.files.has(`stff-${id}-${a.id}-0.json`));
    assert.ok(server.files.has(`stff-${id}-${b.id}.json`) && server.files.has(`stff-${id}-${b.id}-0.json`));
    await store.deleteAllData();
    assert.ok(![...server.files.keys()].some(k => k.startsWith(`stff-${id}`)));
    assert.equal(pointer(), undefined);
    assert.deepEqual(store.getChatStore().lists, {});
});

await test('a failed save is noticed, kept on this device and cleared by a later save', async () => {
    freshSettings();
    const st = await freshChat('chat-save');
    st.lists.ao3 = [store.normFic(FIC, 'ao3', 'work', '', '')];
    server.filesOk = false;
    assert.equal(await store.saveChatStoreNow(), false);
    assert.ok(store.saveFailed());
    await new Promise(r => setTimeout(r, 0));
    const [copy] = sessionCopies('chat-save');
    assert.ok(copy?.data?.lists?.ao3?.length === 1, 'copy kept');
    server.filesOk = true;
    assert.equal(await store.saveChatStoreNow(), true);
    assert.ok(!store.saveFailed());
    await new Promise(r => setTimeout(r, 0));
    assert.equal(sessionCopies('chat-save').length, 0, 'copy dropped');
});

await test('a newer copy on this device is offered and can be restored', async () => {
    freshSettings();
    const st = await freshChat('chat-copy');
    st.rev = 2;
    st.lists.ao3 = [ficWithText('On the server')];
    await store.saveChatStoreNow();
    const meta = structuredClone(context.chatMetadata);
    const data = structuredClone(st);
    data.lists.ao3 = [ficWithText('Only in the copy')];
    // kept by an earlier page load: held when the chat's data is read again
    forageData.set(copyKey('chat-copy'), { at: 1, rev: 9, data });
    await freshChat('chat-copy-other');
    await freshChat('chat-copy', structuredClone(meta));
    assert.ok(!forageData.has(copyKey('chat-copy')) && forageData.has(holdKey('chat-copy')));
    const copy = await store.newerLocalCopy();
    assert.ok(copy && copy.rev === 9);
    assert.ok(await store.restoreLocalCopy(copy));
    assert.equal(store.getChatStore().lists.ao3[0].title, 'Only in the copy');
    assert.equal(fileJson(`stff-${pointer().store}.json`).lists.ao3[0].title, 'Only in the copy');
    assert.ok(!forageData.has(holdKey('chat-copy')), 'dropped once it is back');
    // an older copy is not offered
    forageData.set(copyKey('chat-copy'), { at: 1, rev: 1, data });
    await freshChat('chat-copy-other');
    await freshChat('chat-copy', structuredClone(context.chatMetadata.st_fanfic ? context.chatMetadata : meta));
    assert.equal(await store.newerLocalCopy(), null);
    assert.ok(!forageData.has(copyKey('chat-copy')));
});

await test('a copy kept under the old name (chat file only) is still found', async () => {
    freshSettings();
    const st = await freshChat('chat-oldcopy');
    const data = structuredClone(st);
    data.lists.ao3 = [ficWithText('Kept by an older version')];
    forageData.set('st_fanfic_copy:chat-oldcopy', { at: 1, rev: 5, data });
    await freshChat('chat-oldcopy-other');
    await freshChat('chat-oldcopy');
    const copy = await store.newerLocalCopy();
    assert.ok(copy && copy.rev === 5);
    assert.ok(await store.restoreLocalCopy(copy));
    assert.ok(!forageData.has('st_fanfic_copy:chat-oldcopy') && !forageData.has(holdKey('chat-oldcopy')), 'dropped once it is back');
});

await test('two characters with a chat of the same name keep their own data', async () => {
    freshSettings();
    const a = await freshChat('main', {}, 0);
    a.lists.ao3 = [ficWithText('Of the first character')];
    await store.saveChatStoreNow();
    const metaA = structuredClone(context.chatMetadata);
    const b = await freshChat('main', {}, 1);
    assert.notEqual(b, a, 'not the data of the other character');
    assert.deepEqual(b.lists, {});
    b.lists.ao3 = [ficWithText('Of the second character')];
    await store.saveChatStoreNow();
    assert.notEqual(pointer().store, metaA.st_fanfic.store);
    assert.equal(fileJson(`stff-${metaA.st_fanfic.store}.json`).lists.ao3[0].title, 'Of the first character');
    const back = await freshChat('main', metaA, 0);
    assert.equal(back.lists.ao3[0].title, 'Of the first character');
});

await test('a save still waiting when another chat is opened runs, and is not taken for a failed one', async () => {
    freshSettings();
    const st = await freshChat('chat-wait');
    const a = ficWithText('A');
    const b = ficWithText('B');
    st.lists.ao3 = [a, b];
    await store.saveChatStoreNow();
    const meta = structuredClone(context.chatMetadata);
    const id = meta.st_fanfic.store;
    st.fandom = 'Changed just before leaving';
    store.removeFics('ao3', x => x.id === a.id);
    store.saveChatStoreSoon();
    const other = await freshChat('chat-wait-other');
    await settle();
    assert.equal(fileJson(`stff-${id}.json`).fandom, 'Changed just before leaving');
    assert.ok(!server.files.has(`stff-${id}-${a.id}.json`) && !server.files.has(`stff-${id}-${a.id}-0.json`), 'the deleted work is gone from the server');
    assert.equal(sessionCopies('chat-wait').length, 0, 'no copy kept as if the save had failed');
    assert.equal(pointer(), undefined, 'the other chat got no pointer');
    // a save asked for in the other chat does not cancel one of the first chat
    const back = await freshChat('chat-wait', meta);
    back.fandom = 'Second change';
    store.saveChatStoreSoon();
    await freshChat('chat-wait-other', {});
    other.fandom = 'x';
    store.saveChatStoreSoon();
    await settle();
    assert.equal(fileJson(`stff-${id}.json`).fandom, 'Second change');
});

await test('a first save that can no longer write its pointer writes nothing, and keeps a copy on this device', async () => {
    freshSettings();
    const st = await freshChat('chat-nopointer');
    st.lists.ao3 = [ficWithText('Never pointed')];
    server.uploads = [];
    store.saveChatStoreSoon();
    await freshChat('chat-nopointer-other');
    await settle();
    assert.deepEqual(server.uploads, [], 'no files that nothing points to');
    assert.equal(sessionCopies('chat-nopointer')[0]?.data?.lists?.ao3?.[0]?.title, 'Never pointed');
    // after a reload of the page, back in the chat: the copy is offered and can be put back
    const reloaded = await import('../src/store.js?reload=nopointer');
    context.chatId = 'chat-nopointer';
    context.chatMetadata = {};
    await reloaded.ensureStore();
    const copy = await reloaded.newerLocalCopy();
    assert.ok(copy);
    assert.ok(await reloaded.restoreLocalCopy(copy));
    assert.equal(fileJson(`stff-${pointer().store}.json`).lists.ao3[0].title, 'Never pointed');
    // without a reload, back in the chat: the data is still there as it was left, and is saved now
    const st2 = await freshChat('chat-nopointer2');
    st2.lists.ao3 = [ficWithText('Left unsaved')];
    store.saveChatStoreSoon();
    await freshChat('chat-nopointer2-other');
    await settle();
    const back = await freshChat('chat-nopointer2', {});
    assert.equal(back.lists.ao3[0].title, 'Left unsaved');
    await settle();
    assert.equal(fileJson(`stff-${pointer().store}.json`).lists.ao3[0].title, 'Left unsaved');
});

await test('deleting all data: a save still waiting does not bring it back', async () => {
    freshSettings();
    const st = await freshChat('chat-delall');
    st.lists.ao3 = [ficWithText('Gone')];
    await store.saveChatStoreNow();
    const id = pointer().store;
    st.fandom = 'typed a moment before deleting';
    store.saveChatStoreSoon();
    assert.equal(await store.deleteAllData(), 0);
    await settle(900);   // longer than the save delay
    assert.ok(![...server.files.keys()].some(k => k.startsWith(`stff-${id}`)), 'no file came back');
    assert.equal(pointer(), undefined);
});

await test('a deleted work that was not opened: only the files it has are asked for', async () => {
    freshSettings();
    let st = await freshChat('chat-sparse');
    const f = ficWithText('Far chapter');
    f.work.setup.total = 400;
    f.work.chapters[300] = { parts: [{ text: 'Chapter 301.', recap: '', at: 1 }], done: false, comments: [] };
    st.lists.ao3 = [f];
    await store.saveChatStoreNow();
    const meta = structuredClone(context.chatMetadata);
    const id = meta.st_fanfic.store;
    await freshChat('chat-sparse-other');
    st = await freshChat('chat-sparse', meta);
    assert.equal(st.lists.ao3[0].work, undefined);
    server.deleteCalls = [];
    store.removeFics('ao3', x => x.id === f.id);
    await store.saveChatStoreNow();
    assert.deepEqual([...server.deleteCalls].sort(), [`stff-${id}-${f.id}-0.json`, `stff-${id}-${f.id}-300.json`, `stff-${id}-${f.id}.json`].sort());
    assert.ok(![...server.files.keys()].some(k => k.startsWith(`stff-${id}-${f.id}`)));
});

await test('files that could not be removed are tried again with the next save', async () => {
    freshSettings();
    const st = await freshChat('chat-delretry');
    const a = ficWithText('A');
    st.lists.ao3 = [a];
    await store.saveChatStoreNow();
    const id = pointer().store;
    store.removeFics('ao3', x => x.id === a.id);
    server.deleteOk = false;
    assert.equal(await store.saveChatStoreNow(), true, 'the data itself is saved');
    assert.ok(server.files.has(`stff-${id}-${a.id}.json`));
    server.deleteOk = true;
    await store.saveChatStoreNow();
    assert.ok(!server.files.has(`stff-${id}-${a.id}.json`) && !server.files.has(`stff-${id}-${a.id}-0.json`));
});

await test('putting a copy back removes the files of works it does not have', async () => {
    freshSettings();
    const st = await freshChat('chat-restore');
    const a = ficWithText('In both');
    const b = ficWithText('Only on the server');
    st.lists.ao3 = [a, b];
    await store.saveChatStoreNow();
    const id = pointer().store;
    const data = structuredClone(st);
    data.lists.ao3 = data.lists.ao3.filter(x => x.id === a.id);
    data.lists.ao3[0].work.brief = 'from the copy';
    forageData.set(copyKey('chat-restore'), { at: 1, rev: st.rev + 5, storeId: id, data });
    const meta = structuredClone(context.chatMetadata);
    await freshChat('chat-restore-other');
    await freshChat('chat-restore', meta);
    assert.ok(await store.restoreLocalCopy(await store.newerLocalCopy()));
    assert.equal(pointer().store, id, 'same files, not a second set');
    assert.equal(fileJson(`stff-${id}-${a.id}.json`).work.brief, 'from the copy');
    assert.ok(!server.files.has(`stff-${id}-${b.id}.json`) && !server.files.has(`stff-${id}-${b.id}-0.json`));
});

await test('a work file of the first layout (chapters inside it) keeps its chapters', async () => {
    freshSettings();
    let st = await freshChat('chat-v1');
    const f = ficWithText('First layout');
    st.lists.ao3 = [f];
    await store.saveChatStoreNow();
    const meta = structuredClone(context.chatMetadata);
    const id = meta.st_fanfic.store;
    const head = `stff-${id}-${f.id}.json`;
    const work = { ...structuredClone(f.work) };
    delete work.rev;
    server.files.set(head, JSON.stringify({ format: 'st-fanfic-work-data', version: 1, ficId: f.id, work }));
    server.files.delete(`stff-${id}-${f.id}-0.json`);
    await freshChat('chat-v1-other');
    st = await freshChat('chat-v1', meta);
    const g = st.lists.ao3[0];
    await store.loadWork(g);
    assert.equal(g.work.chapters[0].parts.length, 1, 'chapter text read from the work file');
    assert.equal(g.work.chapters[0].comments[0].body, 'Nice');
    await store.saveChatStoreNow();
    assert.ok(server.files.has(`stff-${id}-${f.id}-0.json`), 'written in today\'s layout');
    assert.ok(!('chapters' in fileJson(head).work));
});

await test('a work\'s size is known from its saved files, without reading them again', async () => {
    freshSettings();
    const st = await freshChat('chat-size');
    const f = ficWithText();
    st.lists.ao3 = [f];
    assert.equal(store.workSize(f), 0, 'nothing saved yet');
    await store.saveChatStoreNow();
    const id = pointer().store;
    const bytes = (name) => Buffer.byteLength(server.files.get(name), 'utf8');
    assert.equal(store.workSize(f), bytes(`stff-${id}-${f.id}.json`) + bytes(`stff-${id}-${f.id}-0.json`));
    const sizes = store.storeSizes();
    assert.equal(sizes.works, store.workSize(f));
    assert.equal(sizes.list, bytes(`stff-${id}.json`));
    f.work.chapters[0].parts.push({ text: '한글 본문 한 줄.', recap: '', at: 2 });
    await store.saveChatStoreNow();
    assert.equal(store.workSize(f), bytes(`stff-${id}-${f.id}.json`) + bytes(`stff-${id}-${f.id}-0.json`));
});

await test('a branch whose copy fails part-way keeps the text, and never touches the original\'s files', async () => {
    freshSettings();
    const st = await freshChat('chat-main2');
    const f = ficWithText('Shared');
    st.lists.ao3 = [f];
    await store.saveChatStoreNow();
    const meta = structuredClone(context.chatMetadata);
    const mainStore = meta.st_fanfic.store;
    server.chats = ['chat-main2', 'chat-branch2'];
    // the work's own file can't be written while the branch is made
    const realFetch = globalThis.fetch;
    let fail = true;
    globalThis.fetch = async (url, init = {}) => {
        if (fail && String(url) === '/api/files/upload' && /-\w{10}\.json$/.test(JSON.parse(init.body).name)) return reply(500, { error: 'disk full' });
        return realFetch(url, init);
    };
    let b;
    try { b = await freshChat('chat-branch2', structuredClone(meta)); } finally { globalThis.fetch = realFetch; fail = false; }
    const bf = b.lists.ao3[0];
    assert.equal(bf.workFile, `stff-${mainStore}-${f.id}.json`, 'still read from where it is');
    await store.loadWork(bf);
    assert.equal(bf.work.chapters[0].comments[0].body, 'Nice');
    bf.work.brief = 'changed in the branch';
    await store.saveChatStoreNow();
    assert.equal(bf.workFile, `stff-${pointer().store}-${f.id}.json`, 'now in the branch\'s own files');
    assert.equal(fileJson(`stff-${mainStore}-${f.id}.json`).work.brief, 'canon notes', 'the original is untouched');
    store.removeFics('ao3', x => x.id === bf.id);
    await store.saveChatStoreNow();
    assert.ok(server.files.has(`stff-${mainStore}-${f.id}.json`) && server.files.has(`stff-${mainStore}-${f.id}-0.json`), 'deleting in the branch leaves the original');
});

// ---- edits by hand ------------------------------------------------------------------------------------------
await test('listing edits: fields cleaned, tags with their translations', () => {
    freshSettings();
    const f = store.normFic({ ...FIC, title_tr: '숲속의 차', tags: ['Fluff', 'Slow Burn'], tags_tr: ['달달', '느린 전개'] }, 'ao3', 'work', 'English', 'Korean');
    const d = store.listingDraft(f);
    assert.equal(d.tags, 'Fluff = 달달\nSlow Burn = 느린 전개');
    d.title = '  New Title ';
    d.tags = 'Fluff = 달달\n#Angst\nA, B';
    d.relationships = 'X/Y, Z';
    d.rating = 'E';
    assert.equal(store.editListing(f, d), '');
    assert.equal(f.title, 'New Title');
    assert.deepEqual(f.tags, ['Fluff', 'Angst', 'A', 'B']);
    assert.deepEqual(f.tags_tr, ['달달', '', '', '']);
    assert.deepEqual(f.relationships, ['X/Y', 'Z']);
    assert.equal(f.rating, 'E');
    assert.match(store.editListing(f, { ...d, title: ' ' }), /제목/);
    const plain = store.normFic(FIC, 'ao3', 'work', '', '');
    assert.ok(!('title_tr' in store.listingDraft(plain)), 'no translation fields without a translation');
});

await test('part and comment edits; emptied translations can be made again', () => {
    const p = { text: 'Old text.', recap: 'old', text_tr: '옛 글', trLang: 'Korean' };
    assert.match(store.editPart(p, { text: '   ', recap: '' }), /비울 수는/);
    assert.equal(store.editPart(p, { text: 'New text.\n\n\n\nMore.', recap: 'new', text_tr: '' }), '');
    assert.equal(p.text, 'New text.\n\nMore.');
    assert.equal(p.recap, 'new');
    assert.ok(!('text_tr' in p) && p.trLang === '');
    const x = { author: 'a', body: 'hi', body_tr: '안녕', trLang: 'Korean', reply_to: -1 };
    assert.equal(store.editComment(x, { author: '', body: 'hello', body_tr: '반가워' }), '');
    assert.deepEqual([x.author, x.body, x.body_tr, x.trLang], ['a', 'hello', '반가워', 'Korean']);
});

await test('deleting a comment keeps the replies in place', () => {
    const ch = { parts: [{ text: 'x' }], comments: [
        { body: 'c0', reply_to: -1 }, { body: 'c1', reply_to: 0 }, { body: 'c2', reply_to: -1 }, { body: 'c3', reply_to: 2 }, { body: 'c4', reply_to: 1 },
    ] };
    store.removeComment(ch, 1);
    assert.deepEqual(ch.comments.map(x => [x.body, x.reply_to]), [['c0', -1], ['c2', -1], ['c3', 1], ['c4', -1]]);
    store.removePart(ch, 0);
    assert.equal(ch.parts.length, 0);
    assert.equal(ch.done, false);
});

// ---- export / import ---------------------------------------------------------------------------------------
await test('a work exported as JSON comes back with a new id, and broken parts are cleaned', () => {
    freshSettings();
    const f = store.normFic(FIC, 'pixiv', 'real', 'Japanese', '');
    const w = store.workOf(f);
    w.brief = 'notes';
    w.outline = [{ title: 'One', title_tr: '', plan: 'p' }];
    w.chapters = [{ parts: [{ text: '本文', recap: 'r', at: 1 }], done: true, comments: [{ author: 'x', body: 'hi', reply_to: 5, time: '1h' }] },
        { parts: [], done: true, comments: [] }];
    const text = JSON.stringify({ format: 'st-fanfic-work', version: 1, fic: f });
    const g = backup.readWorkFile(text);
    assert.notEqual(g.id, f.id);
    assert.equal(g.site, 'pixiv');
    assert.equal(g.mode, 'real');
    assert.equal(g.work.chapters[0].parts[0].text, '本文');
    assert.equal(g.work.chapters[0].comments[0].reply_to, -1);
    assert.equal(g.work.chapters[1].done, false);
    assert.throws(() => backup.readWorkFile('{"a":1}'), /내보낸 작품 파일/);
    assert.throws(() => backup.readWorkFile('not json'), /JSON/);
});

await test('Markdown of a work has the listing, text and comments', () => {
    freshSettings();
    const f = store.normFic(FIC, 'ao3', 'work', '', '');
    const w = store.workOf(f);
    w.outline = [{ title: 'Arrival', plan: '' }];
    w.chapters = [{ parts: [{ text: 'The kettle sang.' }], done: true, comments: [{ author: 'r1', body: 'Lovely', reply_to: -1 }, { author: 'leafy', body: 'Thanks!', reply_to: 0 }] }];
    const md = backup.workMarkdown(f);
    assert.ok(md.startsWith('# Tea in the Forest'));
    assert.ok(md.includes('## Chapter 1: Arrival'));
    assert.ok(md.includes('The kettle sang.'));
    assert.ok(md.includes('↳ **leafy**'));
});

// ---- keys ----------------------------------------------------------------------------------------------------
await test('where each kind of API can keep its key', () => {
    assert.equal(secrets.secretTarget({ kind: 'openai', url: 'https://x.example/v1' }).slot, 'api_key_custom');
    assert.equal(secrets.secretTarget({ kind: 'claude', url: 'https://api.anthropic.com/v1' }).source, 'claude');
    assert.equal(secrets.secretTarget({ kind: 'google', url: 'https://generativelanguage.googleapis.com' }).slot, 'api_key_makersuite');
    assert.equal(secrets.secretTarget({ kind: 'claude', url: 'https://my-proxy.example/v1' }), null);
    assert.equal(secrets.secretTarget({ kind: 'vertex', vxMode: 'proxy', url: 'https://p.example' }), null);
});

await test('storing a key keeps the key SillyTavern itself uses', async () => {
    server.secrets = { api_key_custom: [{ id: 'mine', value: 'sk-user', label: 'mine', active: true }] };
    const id = await secrets.storeSecret('api_key_custom', 'sk-new', '팬픽 피드 · A');
    const list = server.secrets.api_key_custom;
    assert.equal(list.find(x => x.active).id, 'mine');
    assert.equal(list.find(x => x.id === id).value, 'sk-new');
    // nothing stored before: an empty entry stays active, so SillyTavern still sends no key
    server.secrets = {};
    const id2 = await secrets.storeSecret('api_key_claude', 'sk-c', '팬픽 피드 · B');
    const active = server.secrets.api_key_claude.find(x => x.active);
    assert.notEqual(active.id, id2);
    assert.equal(active.value, '');
});

await test('form keys: typed, kept, moved from plaintext, refused after a change of kind', async () => {
    server.version = '1.19.1';
    server.secrets = {};
    const form = { name: 'A', kind: 'openai', url: 'https://x.example/v1' };
    const typed = await secrets.settleApiKey(form, null, 'sk-1');
    assert.ok(typed.fields.secretId && !typed.fields.key);
    const old = { ...form, ...typed.fields };
    const kept = await secrets.settleApiKey(form, old, '');
    assert.equal(kept.fields.secretId, old.secretId);
    assert.equal(kept.drop, null);
    const changed = await secrets.settleApiKey(form, old, 'sk-2');
    assert.notEqual(changed.fields.secretId, old.secretId);
    assert.equal(changed.drop.id, old.secretId);
    const moved = await secrets.settleApiKey(form, { ...form, key: 'sk-plain' }, '');
    assert.ok(moved.fields.secretId && !moved.fields.key);
    await assert.rejects(secrets.settleApiKey({ name: 'A', kind: 'claude', url: 'https://proxy.example' }, old, ''), /다시 입력/);
    const proxy = await secrets.settleApiKey({ name: 'P', kind: 'claude', url: 'https://proxy.example' }, null, 'pw');
    assert.deepEqual(proxy.fields, { key: 'pw' });
});

await test('older keys move into key storage, and stay put when that fails', async () => {
    server.secrets = {};
    context.extensionSettings = { st_fanfic: { customApis: [
        { id: 'a', name: 'A', kind: 'openai', url: 'https://x.example/v1', key: 'sk-a', model: 'm' },
        { id: 'b', name: 'B', kind: 'claude', url: 'https://proxy.example', key: 'pw', model: 'm' },
    ] } };
    server.failSecretWrite = true;
    assert.equal(await secrets.migrateApiKeys(), 0);
    assert.equal(settings().customApis[0].key, 'sk-a');
    server.failSecretWrite = false;
    assert.equal(await secrets.migrateApiKeys(), 1);
    const [a, b] = settings().customApis;
    assert.ok(!('key' in a) && a.secretId && a.secretSlot === 'api_key_custom');
    assert.equal(server.secrets.api_key_custom.find(x => x.id === a.secretId).value, 'sk-a');
    assert.equal(b.key, 'pw');
});

await test('SillyTavern older than 1.18 keeps keys in the settings', async () => {
    // the version is asked once per page, so a fresh copy of the module is used here
    server.version = '1.17.0';
    const old = await import(`../src/secrets.js?v=old`);
    const r = await old.settleApiKey({ name: 'A', kind: 'openai', url: 'https://x.example/v1' }, null, 'sk-x');
    assert.deepEqual(r.fields, { key: 'sk-x' });
    server.version = '1.19.1';
});

await test('requests use the stored key by id, proxies their password', async () => {
    const r1 = connect.apiRoute({ kind: 'openai', url: 'https://x.example/v1', secretId: 's1', secretSlot: 'api_key_custom' });
    assert.deepEqual(r1, { chat_completion_source: 'custom', custom_url: 'https://x.example/v1', secret_id: 's1' });
    const r2 = connect.apiRoute({ kind: 'claude', url: 'https://api.anthropic.com/v1', secretId: 's2', secretSlot: 'api_key_claude' });
    assert.deepEqual(r2, { chat_completion_source: 'claude', secret_id: 's2' });
    const r3 = connect.apiRoute({ kind: 'claude', url: 'https://proxy.example', key: 'pw' });
    assert.equal(r3.reverse_proxy, 'https://proxy.example');
    assert.equal(r3.proxy_password, 'pw');
    const r4 = connect.apiRoute({ kind: 'vertex', vxMode: 'full', vxRegion: 'global' });
    assert.equal(r4.vertexai_auth_mode, 'full');
    assert.ok(!('reverse_proxy' in r4));
});

// ---- generation: checked replies, guarded work tasks, comment translation ------------------------------------
const LIST = JSON.stringify({ fandom: 'Song of Stars', fics: [{ ...FIC, title: 'Listed' }] });

await test('an unreadable reply is asked for once more', async () => {
    freshSettings();
    await freshChat('chat-gen');
    ui.selSite = 'ao3';
    ui.selMode = 'work';
    ui.topicText = '';
    server.requests = [];
    server.replies = ['no json here', LIST];
    assert.equal(await generate.generateList(), true);
    assert.equal(server.requests.length, 2);
    assert.match(server.requests[1].messages.at(-1).content, /could not be used/);
    assert.equal(server.requests[0].chat_completion_source, 'custom');
    assert.equal(server.requests[0].secret_id, 'sx');
    assert.equal(store.getChatStore().lists.ao3[0].title, 'Listed');
});

await test('two unreadable replies: an error, and the raw reply is kept', async () => {
    freshSettings();
    await freshChat('chat-gen2');
    server.requests = [];
    server.replies = ['broken one', 'broken two'];
    toasts.length = 0;
    assert.equal(await generate.generateList(), false);
    assert.equal(server.requests.length, 2);
    const bad = generate.failedReply();
    assert.equal(bad.raw, 'broken two');
    assert.ok(toasts.some(([k, m]) => k === 'error' && m.includes('응답 원문')));
    generate.markFailedReplySeen();
    assert.equal(generate.failedReply(), null);
});

await test('a work task drops its result when the work was edited meanwhile', async () => {
    freshSettings();
    const st = await freshChat('chat-work');
    const f = store.normFic({ ...FIC, kind: 'oneshot' }, 'ao3', 'work', 'English', '');
    st.lists.ao3 = [f];
    const w = store.workOf(f);
    w.brief = 'canon notes';
    let release;
    const gate = new Promise(r => { release = r; });
    server.replies = [async () => { await gate; return 'A new passage of the story.\n<recap>Recap.</recap>'; }];
    toasts.length = 0;
    const task = generate.workTask(f, 'part', '쓰는 중', (signal, same) => generate.writePart(f, 0, {}, signal, same));
    await new Promise(r => setTimeout(r, 10));
    store.touchWork(f);   // what an edit of the setup does
    release();
    await task;
    assert.equal(store.chapterOf(w, 0).parts.length, 0);
    assert.ok(toasts.some(([k, m]) => k === 'warning' && m.includes('바뀌어서')));
    // without an edit the part is written
    server.replies = ['A new passage of the story.\n<recap>Recap.</recap>'];
    assert.equal(await generate.workTask(f, 'part', '쓰는 중', (signal, same) => generate.writePart(f, 0, {}, signal, same)), true);
    assert.equal(store.chapterOf(w, 0).parts[0].recap, 'Recap.');
});

await test('comments made before translation was on get translated afterwards', async () => {
    freshSettings({ translateTo: 'Korean', translateConn: 'api:mock' });
    const st = await freshChat('chat-tr');
    const f = store.normFic(FIC, 'ao3', 'work', 'English', '');
    st.lists.ao3 = [f];
    const w = store.workOf(f);
    w.chapters = [{ parts: [{ text: 'x' }], done: true, comments: [{ author: 'a', body: 'Nice', reply_to: -1 }, { author: 'b', body: 'Cute', reply_to: 0, trLang: 'Japanese', body_tr: 'かわいい' }] }];
    server.replies = [(body) => {
        const items = JSON.parse(body.messages.at(-1).content.slice(body.messages.at(-1).content.lastIndexOf('{"items":'))).items;
        return JSON.stringify({ items: items.map(x => ({ id: x.id, text: `번역:${x.text}` })) });
    }];
    assert.equal(await generate.workTask(f, 'trcomments', '댓글 번역 중', (signal, same) => generate.translateComments(f, 0, signal, same)), true);
    assert.deepEqual(w.chapters[0].comments.map(x => [x.body_tr, x.trLang]), [['번역:Nice', 'Korean'], ['번역:Cute', 'Korean']]);
});

// ---- tasks keep going when another chat is opened ------------------------------------------------------------
await test('a work keeps being written after another chat is opened, into its own chat', async () => {
    freshSettings();
    const st = await freshChat('chat-away');
    const f = ficWithText('Away');
    st.lists.ao3 = [f];
    await store.saveChatStoreNow();
    const meta = structuredClone(context.chatMetadata);
    let release;
    const gate = new Promise(r => { release = r; });
    let asked = null;
    server.replies = [async (body) => { asked = body; await gate; return 'Written while away.\n<recap>Away recap.</recap>'; }];
    toasts.length = 0;
    const task = generate.workTask(f, 'part', '쓰는 중', (signal, same) => generate.writePart(f, 0, {}, signal, same));
    await settle();
    // the user opens another character's chat while the part is being written
    context.name2 = 'Other';
    await freshChat('chat-elsewhere', {}, 1);
    release();
    assert.equal(await task, true);
    assert.match(JSON.stringify(asked.messages), /Seraphina/);
    assert.equal(f.work.chapters[0].parts.at(-1).recap, 'Away recap.');
    const file = fileJson(`stff-${meta.st_fanfic.store}-${f.id}-0.json`);
    assert.equal(file.chapter.parts.at(-1).text, 'Written while away.', 'saved into the first chat\'s files');
    assert.deepEqual(store.getChatStore().lists, {}, 'the other chat is untouched');
    assert.ok(toasts.some(([k, m]) => k === 'success' && m.includes('돌아가면')));
    // back in the first chat: the result is there
    context.name2 = 'Seraphina';
    const back = await freshChat('chat-away', meta, 0);
    assert.equal(back.lists.ao3[0].work.chapters[0].parts.at(-1).text, 'Written while away.');
});

await test('a list made for a chat that had no data yet is saved when that chat is opened again', async () => {
    freshSettings();
    await freshChat('chat-new');
    const meta = context.chatMetadata;   // this chat's metadata (still without a pointer)
    let release;
    const gate = new Promise(r => { release = r; });
    server.replies = [async () => { await gate; return LIST; }];
    ui.selSite = 'ao3';
    ui.selMode = 'work';
    ui.topicText = '';
    const task = generate.generateList();
    await settle();
    await freshChat('chat-other2', {}, 1);
    release();
    await task;
    assert.ok(!meta.st_fanfic, 'no pointer could be written while away');
    const back = await freshChat('chat-new', meta, 0);
    assert.equal(back.lists.ao3[0].title, 'Listed', 'the list is there');
    await settle(50);
    assert.ok(meta.st_fanfic?.store, 'saved with its pointer once the chat is open again');
    assert.equal(fileJson(`stff-${meta.st_fanfic.store}.json`).lists.ao3[0].title, 'Listed');
});

// ---- chapter lengths decided with the outline --------------------------------------------------------------------
await test('the outline can decide each chapter\'s length, and writing follows it', async () => {
    freshSettings();
    const st = await freshChat('chat-chars');
    const f = store.normFic({ ...FIC, kind: 'series', status: 'complete', chapters: 3, total: 3, length: 9000 }, 'pixiv', 'work', 'Japanese', '');
    st.lists.pixiv = [f];
    const w = store.workOf(f);
    w.brief = 'notes';
    w.setup.aiChars = true;
    let asked = '';
    server.replies = [(body) => {
        asked = JSON.stringify(body.messages);
        return JSON.stringify({ chapters: [{ title: 'A', plan: 'a', chars: 1500 }, { title: 'B', plan: 'b', chars: '4,000자' }, { title: 'C', plan: 'c', chars: 99 }] });
    }];
    assert.equal(await generate.workTask(f, 'outline', '개요', (signal, same) => generate.makeOutline(f, {}, signal, same)), true);
    assert.match(asked, /9,000 characters over 3 chapter/);
    assert.match(asked, /about 3000 characters per chapter/);
    assert.deepEqual(w.outline.map(x => x.chars), [1500, 4000, 99]);
    assert.equal(store.chapterSize(w, 1), 4000);
    // the part asks for the chapter's own length, and the chapter ends there
    server.replies = [(body) => { asked = JSON.stringify(body.messages); return `${'あ'.repeat(1500)}\n<recap>r</recap>`; }];
    assert.equal(await generate.workTask(f, 'part', '쓰는 중', (signal, same) => generate.writePart(f, 0, {}, signal, same)), true);
    assert.match(asked, /about 1500 characters/);
    assert.ok(w.chapters[0].done, 'chapter 1 (1500 characters) is finished');
    assert.match(asked, /\(about 4000 characters\)/, 'the outline tells each chapter\'s length');
    // without the box: no lengths asked for, the setup's length is used
    w.setup.aiChars = false;
    server.replies = [(body) => { asked = JSON.stringify(body.messages); return JSON.stringify({ chapters: [{ title: 'A', plan: 'a', chars: 1500 }] }); }];
    await generate.workTask(f, 'outline', '개요', (signal, same) => generate.makeOutline(f, {}, signal, same));
    assert.ok(!/decide how long each chapter/.test(asked));
    assert.equal(w.outline[0].chars, undefined);
    assert.equal(store.chapterSize(w, 0), w.setup.chapterChars);
});

await test('chapter lengths survive saving and reading back', () => {
    const w = store.cleanWork({ setup: { aiChars: true }, outline: [{ title: 'A', chars: 2500 }, { title: 'B', chars: 'x' }], chapters: [] });
    assert.equal(w.setup.aiChars, true);
    assert.deepEqual(w.outline.map(x => x.chars), [2500, undefined]);
    assert.deepEqual(store.nextPart({ chapterChars: 5000, partChars: 2000 }, 0, 2500), { last: true, target: 2500 });
});

// ---- regressions of the 0.6.0 review ------------------------------------------------------------------------
await test('moving old data out: a work file that fails keeps the data in the chat file, and the copy is offered', async () => {
    freshSettings();
    const f = ficWithText('Old body');
    const inline = { lists: { ao3: [f] }, wi: { mode: 'auto', picks: {} }, fandom: '', rev: 4 };
    server.failUpload = (name) => name.endsWith(`-${f.id}-0.json`);
    await freshChat('chat-mig', { st_fanfic: structuredClone(inline) });
    server.failUpload = null;
    const meta = pointer();
    assert.ok(Array.isArray(meta.lists?.ao3) && meta.lists.ao3[0].work.chapters[0].parts.length, 'the body is still in the chat file');
    assert.ok(!meta.store, 'no pointer yet');
    assert.ok(store.saveFailed());
    await settle();
    await freshChat('chat-mig-other');
    // after a reload of the page (the server still failing) the copy kept on this device is offered, even at the same revision
    server.failUpload = () => true;
    const reloaded = await import('../src/store.js?reload=mig');
    context.chatId = 'chat-mig';
    context.chatMetadata = { st_fanfic: structuredClone(meta) };
    await reloaded.ensureStore();
    const copy = await reloaded.newerLocalCopy();
    assert.ok(copy, 'copy offered');
    // with the server fine again everything goes out, then the pointer
    server.failUpload = null;
    assert.equal(await reloaded.saveChatStoreNow(), true);
    assert.ok(pointer().store && !pointer().lists);
    assert.ok(server.files.has(`stff-${pointer().store}-${f.id}-0.json`));
});

await test('다시 저장 really saves the chat file again when saving the pointer failed', async () => {
    freshSettings();
    const st = await freshChat('chat-ptr');
    st.lists.ao3 = [ficWithText('P')];
    server.saveOk = false;
    const before = server.metaSaves;
    assert.equal(await store.saveChatStoreNow(), false, 'the chat file was not saved');
    assert.ok(store.saveFailed());
    server.saveOk = true;
    assert.equal(await store.saveChatStoreNow(), true);
    assert.equal(server.metaSaves - before, 2, 'the chat file was saved again');
    assert.ok(!store.saveFailed());
    const n = server.metaSaves;
    await store.saveChatStoreNow();
    assert.equal(server.metaSaves, n, 'not again once it is saved');
});

await test('opening another chat while a task reads its chat: it stops instead of mixing', async () => {
    freshSettings({ extMemory: true, extMemoryChoice: { memoria_x: true } });
    await freshChat('chat-mixA');
    let release;
    const gate = new Promise(r => { release = r; });
    context.getWorldInfoPrompt = async () => { await gate; return { worldInfoString: '' }; };
    store.getChatStore().wi.mode = 'auto';
    server.requests = [];
    server.replies = [LIST];
    toasts.length = 0;
    ui.selSite = 'ao3'; ui.selMode = 'work'; ui.topicText = '';
    const task = generate.generateList();
    await settle();
    // the other chat is opened while world info is read: its memory is in the prompt slots now
    await freshChat('chat-mixB', {}, 1);
    context.extensionPrompts = { memoria_x: { value: 'MEMORY OF B', position: 1, depth: 2 } };
    release();
    assert.equal(await task, false);
    assert.equal(server.requests.length, 0, 'nothing was sent');
    assert.ok(toasts.some(([k, m]) => k === 'warning' && m.includes('섞이지')));
    delete context.getWorldInfoPrompt;
    context.extensionPrompts = {};
    server.replies = [];
});

await test('when the earlier key can\'t be made active again, the new key is taken out', async () => {
    server.secrets = { api_key_custom: [{ id: 'mine', value: 'sk-user', label: 'mine', active: true }] };
    server.rotateFails = 99;
    await assert.rejects(secrets.storeSecret('api_key_custom', 'sk-new', 'A'), /되돌리지/);
    assert.ok(!server.secrets.api_key_custom.some(x => x.value === 'sk-new'), 'the new key is gone');
    // a single failed answer is tried again
    server.secrets = { api_key_custom: [{ id: 'mine', value: 'sk-user', label: 'mine', active: true }] };
    server.rotateFails = 1;
    const id = await secrets.storeSecret('api_key_custom', 'sk-new', 'A');
    assert.equal(server.secrets.api_key_custom.find(x => x.active).id, 'mine');
    assert.ok(server.secrets.api_key_custom.some(x => x.id === id));
    server.rotateFails = 0;
});

await test('a list translated in the same reply: missing tag translations leave it untranslated', async () => {
    freshSettings({ translateTo: 'Korean' });
    await freshChat('chat-trlist');
    const full = { ...FIC, title: 'Full', title_tr: '전부', summary_tr: '요약', tags: ['Fluff', 'Slow Burn'], tags_tr: ['달달', '느린 전개'] };
    const noTags = { ...FIC, title: 'NoTags', title_tr: '태그없음', summary_tr: '요약', tags: ['Fluff', 'Slow Burn'], tags_tr: [] };
    server.replies = [JSON.stringify({ fandom: 'F', fics: [full, noTags] })];
    server.replies.push(JSON.stringify({ items: [] }));
    ui.selSite = 'ao3'; ui.selMode = 'work'; ui.topicText = '';
    await generate.generateList();
    const [a, b] = store.getChatStore().lists.ao3;
    assert.equal(a.trLang, 'Korean');
    assert.equal(b.trLang, '', 'shows up in 번역 N');
    server.replies = [];
});

await test('a part cut off by the token limit does not finish the chapter', async () => {
    freshSettings();
    const st = await freshChat('chat-cut');
    const f = store.normFic({ ...FIC, kind: 'oneshot' }, 'ao3', 'work', 'English', '');
    st.lists.ao3 = [f];
    const w = store.workOf(f);
    w.brief = 'notes';
    w.setup.chapterChars = 1000;
    w.setup.partChars = 1000;
    server.replies = [{ content: 'x'.repeat(500), finish: 'length' }];
    assert.equal(await generate.workTask(f, 'part', '쓰는 중', (signal, same) => generate.writePart(f, 0, {}, signal, same)), true);
    assert.equal(w.chapters[0].done, false);
    // the same length that stopped on its own does
    server.replies = [{ content: `${'y'.repeat(900)}.\n<recap>r</recap>`, finish: 'stop' }];
    await generate.workTask(f, 'part', '쓰는 중', (signal, same) => generate.writePart(f, 0, { redo: true }, signal, same));
    assert.equal(w.chapters[0].done, true);
});

await test('a chat copied to another character (same chat name) gets its own data', async () => {
    freshSettings();
    const st = await freshChat('chat-same', {}, 0);
    st.lists.ao3 = [ficWithText('Seraphina\'s')];
    await store.saveChatStoreNow();
    const meta = structuredClone(context.chatMetadata);
    const first = meta.st_fanfic.store;
    // the other character has a chat of the same name, carrying the same pointer (copied or imported chat file)
    server.chatsOf = { 'sera.png': ['chat-same'], 'other.png': ['chat-same'] };
    const other = await freshChat('chat-same', structuredClone(meta), 1);
    assert.notEqual(pointer().store, first, 'its own files');
    assert.equal(pointer().ownerKey, 'c:other.png|chat-same');
    other.lists.ao3[0].title = 'Changed for the other character';
    await store.saveChatStoreNow();
    assert.equal(fileJson(`stff-${first}.json`).lists.ao3[0].title, 'Seraphina\'s', 'the first character\'s data is untouched');
    server.chatsOf = null;
});

// ---- review of 0.6.1 ----------------------------------------------------------------------------------------------
await test('a save of another chat (opened while ours waited) is not counted as ours', async () => {
    freshSettings();
    const st = await freshChat('chat-svA');
    st.lists.ao3 = [ficWithText('A')];
    // SillyTavern waits for a save already running; meanwhile chat B is opened, and the save it then makes is B's
    context.beforeSave = async () => {
        context.beforeSave = null;
        context.chatId = 'chat-svB';
        context.chatMetadata = {};
        context.characterId = 1;
    };
    const before = server.metaSaves;
    assert.equal(await store.saveChatStoreNow(), false, 'not saved');
    assert.equal(server.metaSaves - before, 1, 'B was saved (by SillyTavern)');
    context.chatId = 'chat-svA';   // back in A (its data still loaded)
    context.characterId = 0;
    context.chatMetadata = {};
    assert.ok(store.saveFailed(), 'A stays unsaved');
    assert.equal(sessionCopies('chat-svA').length, 1, 'the copy on this device is kept');
    // the same with a compressed request: the chat open as it is sent decides
    const st2 = await freshChat('chat-svC');
    st2.lists.ao3 = [ficWithText('C')];
    context.compressSaves = true;
    assert.equal(await store.saveChatStoreNow(), true, 'own compressed save counts');
    const c2 = await freshChat('chat-svD');
    c2.lists.ao3 = [ficWithText('D')];
    context.beforeSave = async () => {
        context.beforeSave = null;
        context.chatId = 'chat-svE';
        context.chatMetadata = {};
    };
    assert.equal(await store.saveChatStoreNow(), false, 'another chat\'s compressed save does not count');
    context.compressSaves = false;
});

await test('macros of the prompts are not read from another chat opened during a task', async () => {
    freshSettings();
    await freshChat('chat-mcA');
    context.variables = { private: 'SECRET-A' };
    const prompt = (text) => { settings().prompts.translate_system = text; return () => gather.P('translate_system'); };
    taskState.names = { user: 'User', char: 'Seraphina' };
    taskState.chat = 'c:sera.png|chat-mcA';
    try {
        assert.equal(prompt('T {{getvar::private}}')(), 'T SECRET-A', 'in the task\'s chat');
        await freshChat('chat-mcB', {}, 1);
        context.variables = { private: 'SECRET-B' };
        assert.throws(prompt('T {{getvar::private}}'), (e) => e.code === 'context-away');
        assert.equal(prompt('T {{char}} {{user}} {{time}}')(), 'T Seraphina User 12:00', 'names and chat-free macros are fine');
        assert.throws(prompt('T {{random::{{getvar::private}}}}'), (e) => e.code === 'context-away');
    } finally {
        taskState.names = null;
        taskState.chat = null;
    }
    // through a real task: the separate translation after the list stops, nothing with B's value is sent
    freshSettings({ translateTo: 'Korean', translateConn: 'api:mock', prompts: { translate_system: 'Translator for {{getvar::private}}' } });
    await freshChat('chat-mcA');
    context.variables = { private: 'SECRET-A' };
    server.requests = [];
    toasts.length = 0;
    server.replies = [async () => {
        await freshChat('chat-mcB', {}, 1);
        context.variables = { private: 'SECRET-B' };
        return LIST;
    }, JSON.stringify({ items: [] })];
    ui.selSite = 'ao3'; ui.selMode = 'work'; ui.topicText = '';
    assert.equal(await generate.generateList(), false);
    assert.equal(server.requests.length, 1, 'the translation was not sent');
    assert.ok(!JSON.stringify(server.requests).includes('SECRET-B'));
    assert.ok(toasts.some(([k, m]) => k === 'warning' && m.includes('섞이지')));
    context.variables = {};
    server.replies = [];
});

await test('tag translations stay matched to their tags, empty ones included', async () => {
    const f = store.normFic({ ...FIC, tags: ['이미 한국어', 'Fluff'], tags_tr: ['', '달달'] }, 'ao3', 'work', 'English', 'Korean');
    assert.deepEqual(f.tags, ['이미 한국어', 'Fluff']);
    assert.deepEqual(f.tags_tr, ['', '달달']);
    const g = store.normFic({ ...FIC, tags: ['A', '', 'B'], tags_tr: ['a', '', 'b'] }, 'ao3', 'work', 'English', 'Korean');
    assert.deepEqual([g.tags, g.tags_tr], [['A', 'B'], ['a', 'b']], 'a blank tag goes with its translation');
    const h = store.normFic({ ...FIC, tags: ['A', 'B'], tags_tr: ['a'] }, 'ao3', 'work', 'English', 'Korean');
    assert.deepEqual(h.tags_tr, [], 'not one per tag: none kept');
    // in a list made with its translation in the same reply
    freshSettings({ translateTo: 'Korean' });
    await freshChat('chat-trtags');
    const mixed = { ...FIC, title: 'Mixed', title_tr: '섞임', summary_tr: '요약', tags: ['이미 한국어', 'Fluff'], tags_tr: ['', '달달'] };
    const allKo = { ...FIC, title: 'AllKo', title_tr: '모두', summary_tr: '요약', tags: ['가', '나'], tags_tr: ['', ''] };
    server.replies = [JSON.stringify({ fandom: 'F', fics: [mixed, allKo] })];
    ui.selSite = 'ao3'; ui.selMode = 'work'; ui.topicText = '';
    await generate.generateList();
    const [a, b] = store.getChatStore().lists.ao3;
    assert.deepEqual([a.tags_tr, a.trLang], [['', '달달'], 'Korean']);
    assert.equal(b.trLang, 'Korean');
    server.replies = [];
});

await test('맨 밑 프롬프트: last message with its role, kept last on a retry, also in translations', async () => {
    freshSettings({ tailEnabled: true, tailRole: 'assistant', prompts: { tail: 'Sure, {{char}}. Here is the JSON:' } });
    await freshChat('chat-tail');
    server.requests = [];
    server.replies = ['not json at all', LIST];
    ui.selSite = 'ao3'; ui.selMode = 'work'; ui.topicText = '';
    assert.equal(await generate.generateList(), true);
    const [first, second] = server.requests.map(r => r.messages);
    assert.deepEqual(first.at(-1), { role: 'assistant', content: 'Sure, Seraphina. Here is the JSON:' });
    assert.deepEqual(second.at(-1), first.at(-1), 'still last on the retry');
    assert.match(second.at(-2).content, /could not be used/);
    // user role
    settings().tailRole = 'user';
    server.requests = [];
    server.replies = [LIST];
    await generate.generateList();
    assert.deepEqual(server.requests[0].messages.at(-1), { role: 'user', content: 'Sure, Seraphina. Here is the JSON:' });
    // off, or empty: nothing added
    settings().tailEnabled = false;
    server.requests = [];
    server.replies = [LIST];
    await generate.generateList();
    assert.ok(!JSON.stringify(server.requests[0].messages).includes('Here is the JSON'));
    settings().tailEnabled = true;
    settings().prompts.tail = '   ';
    server.requests = [];
    server.replies = [LIST];
    await generate.generateList();
    assert.equal(server.requests[0].messages.at(-1).role, 'user');
    assert.ok(server.requests[0].messages.at(-1).content.length > 40, 'the request itself is last');
    // a separate translation gets it too, after the text to translate
    settings().prompts.tail = 'TAIL-MARK';
    settings().translateTo = 'Korean';
    settings().translateConn = 'api:mock';
    server.requests = [];
    server.replies = [LIST, JSON.stringify({ items: [{ id: 0, text: '번역' }] })];
    await generate.generateList();
    assert.equal(server.requests.length, 2);
    assert.ok(JSON.stringify(server.requests[0].messages).includes('TAIL-MARK'));
    assert.deepEqual(server.requests[1].messages.at(-1), { role: 'user', content: 'TAIL-MARK' }, 'in the translation');
    assert.match(server.requests[1].messages.at(-2).content, /"items"/);
    // a body translation too
    const f = store.getChatStore().lists.ao3[0];
    const w = store.workOf(f);
    w.chapters = [{ parts: [{ text: 'Once upon a time.' }], comments: [], done: true }];
    server.requests = [];
    server.replies = ['옛날 옛적에.'];
    assert.equal(await generate.workTask(f, 'trtext', '번역 중', (signal, same) => generate.translateChapter(f, 0, signal, same)), true);
    assert.equal(w.chapters[0].parts[0].text_tr, '옛날 옛적에.');
    assert.equal(server.requests.length, 1);
    assert.deepEqual(server.requests[0].messages.at(-1), { role: 'user', content: 'TAIL-MARK' });
    // preset prompt mode: none
    settings().promptMode = 'preset';
    w.chapters[0].parts[0].trLang = '';
    server.requests = [];
    server.replies = ['옛날 옛적에.'];
    await generate.workTask(f, 'trtext', '번역 중', (signal, same) => generate.translateChapter(f, 0, signal, same));
    assert.equal(server.requests.length, 1);
    assert.ok(!JSON.stringify(server.requests[0].messages).includes('TAIL-MARK'), 'not in preset mode');
    server.replies = [];
});

// ---- review of 0.6.2 ----------------------------------------------------------------------------------------------
await test('a removal that failed earlier never takes a chapter written again', async () => {
    freshSettings();
    const st = await freshChat('chat-redel');
    const f = ficWithText('Rewritten');
    st.lists.ao3 = [f];
    await store.saveChatStoreNow();
    const id = pointer().store;
    const chapterFile = `stff-${id}-${f.id}-0.json`;
    // the chapter is emptied; the server refuses to remove its file
    f.work.chapters[0] = { parts: [], done: false, comments: [] };
    store.markChapter(f, 0);
    server.deleteOk = false;
    await store.saveChatStoreNow();
    assert.ok(server.files.has(chapterFile), 'still there (removal refused)');
    // new text in the same chapter, the server fine again
    server.deleteOk = true;
    f.work.chapters[0].parts.push({ text: 'Brand new text.', recap: 'n', at: 5 });
    store.markChapter(f, 0);
    assert.equal(await store.saveChatStoreNow(), true);
    assert.equal(fileJson(chapterFile).chapter.parts[0].text, 'Brand new text.', 'the new file stays');
    // and after reading the work again the text is there
    const meta = structuredClone(context.chatMetadata);
    await freshChat('chat-redel-other');
    const back = await freshChat('chat-redel', meta);
    await store.loadWork(back.lists.ao3[0]);
    assert.equal(back.lists.ao3[0].work.chapters[0].parts[0].text, 'Brand new text.');
});

await test('a copy offered back survives other saves until the user picks', async () => {
    freshSettings();
    const st = await freshChat('chat-hold');
    st.lists.ao3 = [ficWithText('Server')];
    await store.saveChatStoreNow();
    const meta = structuredClone(context.chatMetadata);
    const data = structuredClone(st);
    data.lists.ao3 = [ficWithText('Only on this device')];
    forageData.set(copyKey('chat-hold'), { at: 5, rev: 99, data });
    await freshChat('chat-hold-other');
    const back = await freshChat('chat-hold', meta);
    assert.ok(await store.newerLocalCopy(), 'offered');
    // the user changes something else first: that save succeeds
    back.fandom = 'Something else';
    assert.equal(await store.saveChatStoreNow(), true);
    const copy = await store.newerLocalCopy();
    assert.equal(copy?.data?.lists?.ao3?.[0]?.title, 'Only on this device', 'still offered');
    // also after a reload
    await freshChat('chat-hold-other');
    await freshChat('chat-hold', meta);
    assert.ok(await store.newerLocalCopy(), 'offered after a reload too');
    await store.discardLocalCopy(await store.newerLocalCopy());
    assert.equal(await store.newerLocalCopy(), null);
});

await test('two tabs changing the same chapter: nothing is written over, both versions are kept', async () => {
    freshSettings();
    const st = await freshChat('chat-tabs');
    const f = ficWithText('Shared work');
    st.lists.ao3 = [f];
    await store.saveChatStoreNow();
    const meta = structuredClone(context.chatMetadata);
    const id = pointer().store;
    // a second tab: the same modules loaded once more, the same chat open
    const store2 = await import('../src/store.js?tab=2');
    const st2 = await store2.ensureStore();
    const f2 = st2.lists.ao3[0];
    await store2.loadWork(f2);
    await freshChat('chat-tabs-x');
    const st1 = await freshChat('chat-tabs', structuredClone(meta));
    const f1 = st1.lists.ao3[0];
    await store.loadWork(f1);
    // tab 1 adds a paragraph and saves
    f1.work.chapters[0].parts.push({ text: 'Paragraph from tab one.', recap: '', at: 10 });
    store.markChapter(f1, 0);
    assert.equal(await store.saveChatStoreNow(), true);
    // tab 2 adds another one: not written over tab 1's
    f2.work.chapters[0].parts.push({ text: 'Paragraph from tab two.', recap: '', at: 11 });
    store2.markChapter(f2, 0);
    assert.equal(await store2.saveChatStoreNow(), false);
    assert.ok(store2.saveConflict(), 'tab 2 knows why');
    assert.ok(JSON.stringify(fileJson(`stff-${id}-${f.id}-0.json`)).includes('tab one'), 'tab one\'s paragraph stays');
    // tab 2 reads the server again: its own version stays on this device and is offered back
    assert.equal(await store2.reloadFromServer(), true);
    const now = store2.getChatStore().lists.ao3[0];
    await store2.loadWork(now);
    assert.ok(JSON.stringify(now.work.chapters[0]).includes('tab one'));
    const copy = await store2.newerLocalCopy();
    assert.ok(copy?.conflict && JSON.stringify(copy.data).includes('tab two'), 'tab two\'s version is offered');
    // the user picks tab two's version: written over on purpose
    assert.equal(await store2.restoreLocalCopy(copy), true);
    assert.ok(JSON.stringify(fileJson(`stff-${id}-${f.id}-0.json`)).includes('tab two'));
    // 덮어쓰기: the other way round, after another conflict
    f1.work.chapters[0].parts.push({ text: 'Tab one again.', recap: '', at: 12 });
    store.markChapter(f1, 0);
    assert.equal(await store.saveChatStoreNow(), false);
    assert.ok(store.saveConflict());
    assert.equal(await store.forceSave(), true);
    assert.ok(JSON.stringify(fileJson(`stff-${id}-${f.id}-0.json`)).includes('Tab one again'));
    assert.ok(!store.saveConflict());
});

await test('a list changed in another tab is not written over either', async () => {
    freshSettings();
    const st = await freshChat('chat-tabs-list');
    st.lists.ao3 = [ficWithText('First')];
    await store.saveChatStoreNow();
    const id = pointer().store;
    const store3 = await import('../src/store.js?tab=3');
    const other = await store3.ensureStore();
    other.lists.ao3.push(ficWithText('Added in the other tab'));
    assert.equal(await store3.saveChatStoreNow(), true);
    st.fandom = 'Changed here';
    assert.equal(await store.saveChatStoreNow(), false);
    assert.ok(store.saveConflict());
    assert.equal(fileJson(`stff-${id}.json`).lists.ao3.length, 2, 'the other tab\'s work stays');
});

await test('deleting all data acts on the chat that was asked about', async () => {
    freshSettings();
    const a = await freshChat('chat-delA');
    a.lists.ao3 = [ficWithText('A')];
    await store.saveChatStoreNow();
    const idA = pointer().store;
    const h = store.openHandle();
    // the question is open while chat B is opened
    const b = await freshChat('chat-delB', {}, 1);
    b.lists.ao3 = [ficWithText('B')];
    await store.saveChatStoreNow();
    const idB = pointer().store;
    assert.equal(store.handleIsOpen(h), false, 'the panel sees that the chat changed (and does not delete)');
    // the store itself only ever deletes the chat it is given
    await store.deleteAllData(h);
    assert.ok(![...server.files.keys()].some(k => k.startsWith(`stff-${idA}`)), 'A is gone');
    assert.ok(server.files.has(`stff-${idB}.json`) && server.files.has(`stff-${idB}-${b.lists.ao3[0].id}-0.json`), 'B is untouched');
    assert.equal(store.getChatStore(), b);
});

await test('an older pointer (no character in it) copied to another character: the two get separate files', async () => {
    for (const firstOpens of ['copy', 'original']) {
        freshSettings();
        const st = await freshChat('chat-legacy', {}, 0);
        st.lists.ao3 = [ficWithText('Original text')];
        await store.saveChatStoreNow();
        const id = pointer().store;
        // as 0.6.0 wrote them: the pointer and the list file name no character
        const legacy = { st_fanfic: { store: id, owner: 'chat-legacy' } };
        const list = fileJson(`stff-${id}.json`);
        delete list.ownerKey;
        server.files.set(`stff-${id}.json`, JSON.stringify(list));
        server.chatsOf = { 'sera.png': ['chat-legacy'], 'other.png': ['chat-legacy'] };
        await freshChat('chat-legacy-x');
        const order = firstOpens === 'copy' ? [1, 0] : [0, 1];
        const opened = [];
        for (const who of order) {
            await freshChat('chat-legacy-x');
            opened[who] = await freshChat('chat-legacy', structuredClone(legacy), who);
            opened[who].pointerStore = pointer().store;
        }
        assert.notEqual(opened[0].pointerStore, opened[1].pointerStore, `${firstOpens} first: separate files`);
        // a change in the copy does not reach the original
        await freshChat('chat-legacy-x');
        const copy = await freshChat('chat-legacy', { st_fanfic: { store: opened[1].pointerStore, owner: 'chat-legacy', ownerKey: 'c:other.png|chat-legacy' } }, 1);
        await store.loadWork(copy.lists.ao3[0]);
        copy.lists.ao3[0].work.chapters[0].parts[0].text = 'Changed in the copy';
        store.markChapter(copy.lists.ao3[0], 0);
        assert.equal(await store.saveChatStoreNow(), true);
        const origList = fileJson(`stff-${opened[0].pointerStore}.json`);
        const origHead = fileJson(origList.lists.ao3[0].workFile);
        assert.ok(!JSON.stringify(fileJson(origHead.work.chapterFiles[0])).includes('Changed in the copy'), `${firstOpens} first: original untouched`);
        server.chatsOf = null;
    }
});

await test('a chapter file missing for a moment keeps its place, and comes back', async () => {
    freshSettings();
    const st = await freshChat('chat-missing');
    const f = ficWithText('Gap');
    st.lists.ao3 = [f];
    await store.saveChatStoreNow();
    const meta = structuredClone(context.chatMetadata);
    const id = pointer().store;
    const chapterFile = `stff-${id}-${f.id}-0.json`;
    const kept = server.files.get(chapterFile);
    server.files.delete(chapterFile);   // out of reach for a moment
    await freshChat('chat-missing-x');
    const back = await freshChat('chat-missing', meta);
    const g = back.lists.ao3[0];
    await store.loadWork(g);
    assert.equal(g.work.chapters[0].parts.length, 0, 'shows empty');
    server.files.set(chapterFile, kept);
    back.fandom = 'Renamed';
    store.touchWork(g);
    g.work.setup.plot = 'changed setup';
    assert.equal(await store.saveChatStoreNow(), true);
    assert.equal(fileJson(`stff-${id}-${f.id}.json`).work.chapterFiles[0], chapterFile, 'the work still names it');
    assert.ok(server.files.has(chapterFile), 'not removed');
    // opened again: found
    await store.loadWork(g);
    assert.equal(g.work.chapters[0].parts.length, 1);
});

await test('when neither the server nor this device can keep it, the warning says so (and the page asks before closing)', async () => {
    freshSettings();
    const st = await freshChat('chat-nocopy');
    st.lists.ao3 = [ficWithText('Fragile')];
    await store.saveChatStoreNow();
    const lf = SillyTavern.libs.localforage;
    const setItem = lf.setItem;
    lf.setItem = async () => { throw new Error('quota'); };
    server.filesOk = false;
    st.fandom = 'unsaved';
    toasts.length = 0;
    try {
        assert.equal(await store.saveChatStoreNow(), false);
        store.warnNotSaved();
        assert.ok(toasts.some(([, m]) => m.includes('서버에도 이 기기에도')), 'no claim of a copy on this device');
        assert.equal(store.unsavedChanges(), true);
    } finally {
        lf.setItem = setItem;
        server.filesOk = true;
    }
    assert.equal(await store.saveChatStoreNow(), true);
    assert.equal(store.unsavedChanges(), false);
});

await test('saving a long work: chapters that did not change are not even turned into JSON', async () => {
    freshSettings();
    const st = await freshChat('chat-long');
    const f = ficWithText('Long');
    const w = f.work;
    w.setup.total = 100;
    w.chapters = Array.from({ length: 100 }, (_, i) => ({ parts: [{ text: `Chapter ${i} text.`.repeat(50), recap: 'r', at: i }], done: true, comments: [] }));
    st.lists.ao3 = [f];
    await store.saveChatStoreNow();
    const meta = structuredClone(context.chatMetadata);
    await freshChat('chat-long-x');
    const back = await freshChat('chat-long', meta);
    const g = back.lists.ao3[0];
    await store.loadWork(g);
    const stringify = JSON.stringify;
    let chapters = 0;
    JSON.stringify = function (v, ...rest) { if (v?.format === 'st-fanfic-chapter') chapters++; return stringify.call(this, v, ...rest); };
    try {
        back.fandom = 'Only the fandom name';
        server.uploads = [];
        assert.equal(await store.saveChatStoreNow(), true);
        assert.equal(chapters, 0, 'no chapter serialized');
        assert.deepEqual(server.uploads, [`stff-${pointer().store}.json`]);
        // a same-length edit of one chapter, marked: only that one
        const p = g.work.chapters[42].parts[0];
        p.text = p.text.replace('Chapter', 'ChapteR');
        store.markChapter(g, 42);
        await store.saveChatStoreNow();
        assert.equal(chapters, 1);
        // a change that was not marked is still found (its lengths changed)
        g.work.chapters[7].comments.push({ author: 'x', body: 'late comment', body_tr: '', reply_to: -1, time: '', trLang: '' });
        await store.saveChatStoreNow();
        assert.equal(chapters, 2);
    } finally {
        JSON.stringify = stringify;
    }
    assert.equal(fileJson(`stff-${pointer().store}-${f.id}-42.json`).chapter.parts[0].text.slice(0, 7), 'ChapteR');
    assert.equal(fileJson(`stff-${pointer().store}-${f.id}-7.json`).chapter.comments[0].body, 'late comment');
});

await test('real-world mode: writers and readers only know what is public there', async () => {
    freshSettings();
    await freshChat('chat-know');
    server.requests = [];
    server.replies = [LIST];
    ui.selSite = 'ao3'; ui.selMode = 'real'; ui.topicText = '';
    await generate.generateList();
    assert.match(JSON.stringify(server.requests[0].messages), /what_people_know/);
    // a brief in real-world mode leaves private scenes out
    const f = store.getChatStore().lists.ao3[0];
    store.workOf(f);
    server.requests = [];
    server.replies = ['notes'];
    await generate.workTask(f, 'brief', '정리 중', (signal, same) => generate.makeBrief(f, signal, same));
    assert.match(JSON.stringify(server.requests[0].messages), /outsider's point of view/);
    // off: neither
    settings().realKnowledge = false;
    server.requests = [];
    server.replies = [LIST];
    await generate.generateList();
    assert.doesNotMatch(JSON.stringify(server.requests[0].messages), /what_people_know/);
    // the work mode never gets it
    settings().realKnowledge = true;
    ui.selMode = 'work';
    server.requests = [];
    server.replies = [LIST];
    await generate.generateList();
    assert.doesNotMatch(JSON.stringify(server.requests[0].messages), /what_people_know/);
    server.replies = [];
});

// ---- review of 0.7.0 ----------------------------------------------------------------------------------------------
await test('emptying a chapter another tab just wrote into: nothing is removed, the save stops with a conflict', async () => {
    freshSettings();
    const st = await freshChat('chat-tabs-del');
    const f = ficWithText('Shared');
    st.lists.ao3 = [f];
    await store.saveChatStoreNow();
    const id = pointer().store;
    const tab2 = await import('../src/store.js?tab=del2');
    const f2 = (await tab2.ensureStore()).lists.ao3[0];
    await tab2.loadWork(f2);
    await store.loadWork(f);
    // tab 2 adds text, tab 1 (which has not seen it) empties the chapter
    f2.work.chapters[0].parts.push({ text: 'Added in tab two.', recap: '', at: 9 });
    tab2.markChapter(f2, 0);
    assert.equal(await tab2.saveChatStoreNow(), true);
    f.work.chapters[0] = { parts: [], done: false, comments: [] };
    store.markChapter(f, 0);
    assert.equal(await store.saveChatStoreNow(), false);
    assert.ok(store.saveConflict());
    const chapterFile = `stff-${id}-${f.id}-0.json`;
    assert.ok(JSON.stringify(fileJson(chapterFile)).includes('Added in tab two'), 'tab two\'s text stays');
    assert.equal(fileJson(`stff-${id}-${f.id}.json`).work.chapterFiles[0], chapterFile, 'and the work still names it');
});

await test('a queued removal leaves a file that was changed elsewhere in the meantime', async () => {
    freshSettings();
    const st = await freshChat('chat-del-race');
    const f = ficWithText('Race');
    st.lists.ao3 = [f];
    await store.saveChatStoreNow();
    const id = pointer().store;
    const chapterFile = `stff-${id}-${f.id}-0.json`;
    f.work.chapters[0] = { parts: [], done: false, comments: [] };
    store.markChapter(f, 0);
    server.deleteOk = false;
    await store.saveChatStoreNow();   // the work no longer names it; removing it fails
    server.deleteOk = true;
    // someone writes into that file before the removal is tried again
    server.files.set(chapterFile, JSON.stringify({ format: 'st-fanfic-chapter', chapter: { parts: [{ text: 'elsewhere', recap: '', at: 1 }], done: false, comments: [] } }));
    st.fandom = 'next save';
    assert.equal(await store.saveChatStoreNow(), true);
    assert.ok(server.files.has(chapterFile), 'left in place');
});

await test('changes that could be kept neither on the server nor on this device survive opening another chat', async () => {
    freshSettings();
    const st = await freshChat('chat-held');
    st.lists.ao3 = [ficWithText('Saved once')];
    await store.saveChatStoreNow();
    const meta = structuredClone(context.chatMetadata);
    const lf = SillyTavern.libs.localforage;
    const setItem = lf.setItem;
    lf.setItem = async () => { throw new Error('quota'); };
    server.filesOk = false;
    try {
        st.fandom = 'Typed but not saved';
        assert.equal(await store.saveChatStoreNow(), false);
        await freshChat('chat-held-other');
        assert.equal(store.unsavedChanges(), true, 'still warned about while another chat is open');
        const back = await freshChat('chat-held', structuredClone(meta));
        assert.equal(back.fandom, 'Typed but not saved', 'the change is still there');
        assert.ok(store.saveFailed(), 'and still shown as not saved');
    } finally {
        lf.setItem = setItem;
        server.filesOk = true;
    }
    assert.equal(await store.saveChatStoreNow(), true);
    assert.equal(store.unsavedChanges(), false);
});

await test('a save waiting or running counts as unsaved (the page asks before closing)', async () => {
    freshSettings();
    const st = await freshChat('chat-pending');
    st.fandom = 'x';
    store.saveChatStoreSoon();
    assert.equal(store.unsavedChanges(), true, 'waiting');
    store.flushChatStore();
    assert.equal(store.unsavedChanges(), true, 'running');
    await settle(50);
    assert.equal(store.unsavedChanges(), false, 'saved');
});

await test('a work file not found for a moment keeps its link (and can be started anew on purpose)', async () => {
    freshSettings();
    const st = await freshChat('chat-headgone');
    const f = ficWithText('Head');
    st.lists.ao3 = [f];
    await store.saveChatStoreNow();
    const meta = structuredClone(context.chatMetadata);
    const id = pointer().store;
    const headFile = `stff-${id}-${f.id}.json`;
    const kept = server.files.get(headFile);
    server.files.delete(headFile);
    await freshChat('chat-headgone-x');
    const back = await freshChat('chat-headgone', meta);
    const g = back.lists.ao3[0];
    assert.equal(await store.loadWork(g), null);
    assert.ok(store.workFileMissing(g));
    assert.equal(g.workFile, headFile, 'the link stays');
    back.fandom = 'saved meanwhile';
    await store.saveChatStoreNow();
    assert.equal(fileJson(`stff-${id}.json`).lists.ao3[0].workFile, headFile);
    // back on the server: found
    server.files.set(headFile, kept);
    await store.loadWork(g);
    assert.equal(g.work.chapters[0].parts.length, 1);
    // started anew on purpose while the file is away, and the file turns up again: not written over
    const h = ficWithText('Head2');
    back.lists.ao3.push(h);
    await store.saveChatStoreNow();
    const head2 = `stff-${id}-${h.id}.json`;
    const kept2 = server.files.get(head2);
    await freshChat('chat-headgone-x');
    const again = await freshChat('chat-headgone', structuredClone(context.chatMetadata.st_fanfic ? context.chatMetadata : meta));
    const h2 = again.lists.ao3.find(x => x.id === h.id);
    server.files.delete(head2);
    await store.loadWork(h2);
    store.startWorkAnew(h2);
    h2.work.brief = 'new start';
    server.files.set(head2, kept2);
    assert.equal(await store.saveChatStoreNow(), false);
    assert.ok(store.saveConflict());
    assert.equal(fileJson(head2).work.brief, 'canon notes', 'the file that came back is not written over');
});

const exported = (f) => JSON.stringify({ format: 'st-fanfic-work', version: 1, fic: f });

await test('long texts are kept whole, and limits only apply to new text when the user sets them', async () => {
    freshSettings();
    const st = await freshChat('chat-long-text');
    const f = ficWithText('Long');
    const w = f.work;
    w.brief = 'b'.repeat(13000);
    w.setup.plot = 'p'.repeat(21000);
    w.outline = [{ title: 't'.repeat(220), title_tr: '', plan: 'x'.repeat(2100) }];
    st.lists.ao3 = [f];
    await store.saveChatStoreNow();
    const meta = structuredClone(context.chatMetadata);
    await freshChat('chat-long-text-x');
    const back = await freshChat('chat-long-text', meta);
    const g = back.lists.ao3[0];
    await store.loadWork(g);
    assert.deepEqual([g.work.brief.length, g.work.setup.plot.length, g.work.outline[0].title.length, g.work.outline[0].plan.length], [13000, 21000, 220, 2100]);
    // 30 tags survive an export and an import
    const many = store.normFic({ ...FIC, tags: Array.from({ length: 30 }, (_, i) => `tag${i}`) }, 'ao3', 'work', 'English', '');
    assert.equal(many.tags.length, 30);
    store.workOf(many);
    const again = backup.readWorkFile(exported(many));
    assert.equal(again.tags.length, 30);
    // the user sets limits: new and edited text is cut, what is stored stays as it is
    settings().limits = { title: 5, tag: 5, author: 5, tags: 3, summary: 4 };
    const limited = store.normFic({ ...FIC, title: 'A long title', tags: ['a', 'b', 'c', 'd'], summary: 'abcdefgh' }, 'ao3', 'work', 'English', '');
    assert.deepEqual([limited.title, limited.tags, limited.summary], ['A lon', ['a', 'b', 'c'], 'abcd']);
    assert.equal(backup.readWorkFile(exported(many)).tags.length, 30, 'an import keeps everything');
    store.editListing(limited, { ...store.listingDraft(limited), title: '123456789', tags: 'w\nx\ny\nz' });
    assert.deepEqual([limited.title, limited.tags.length], ['12345', 3]);
    assert.equal(g.work.outline[0].title.length, 220, 'stored text untouched');
    settings().limits = { title: 0, tags: 0, summary: 0 };
    assert.equal(store.normFic({ ...FIC, title: 'A long title' }, 'ao3', 'work', 'English', '').title, 'A long title', '0 = no limit');
});

await test('the canon brief is asked for in the length the user set (0 = no length given)', async () => {
    freshSettings();
    await freshChat('chat-brieflen');
    const f = store.normFic(FIC, 'ao3', 'work', 'English', '');
    store.getChatStore().lists.ao3 = [f];
    store.workOf(f);
    for (const [chars, want] of [[3000, /at most about 3000 characters/], [7000, /at most about 7000 characters/], [0, null]]) {
        settings().briefChars = chars;
        server.requests = [];
        server.replies = ['notes'];
        await generate.workTask(f, 'brief', '정리 중', (signal, same) => generate.makeBrief(f, signal, same));
        const text = JSON.stringify(server.requests[0].messages);
        if (want) assert.match(text, want); else assert.doesNotMatch(text, /at most about/);
    }
});

await test('material limits: 0 means everything (card fields, messages, memory, world info)', async () => {
    freshSettings({ includeCard: true, contextMessages: 0, storyMsgChars: 0, limits: { cardDesc: 0, cardPersonality: 0, cardScenario: 0, cardPersona: 0 } });
    await freshChat('chat-material');
    context.getCharacterCardFields = () => ({ description: 'D'.repeat(9000) });
    context.chat = Array.from({ length: 60 }, (_, i) => ({ name: 'User', mes: `message ${i}`, is_user: true }));
    server.requests = [];
    server.replies = [LIST];
    ui.selSite = 'ao3'; ui.selMode = 'work'; ui.topicText = '';
    await generate.generateList();
    const text = JSON.stringify(server.requests[0].messages);
    assert.ok(text.includes('D'.repeat(9000)), 'the whole description');
    assert.ok(text.includes('message 0') && text.includes('message 59'), 'every message');
    settings().limits = { cardDesc: 100 };
    settings().contextMessages = 5;
    server.requests = [];
    server.replies = [LIST];
    await generate.generateList();
    const cut = JSON.stringify(server.requests[0].messages);
    assert.ok(!cut.includes('D'.repeat(101)) && !cut.includes('message 0') && cut.includes('message 59'));
    delete context.getCharacterCardFields;
    context.chat = [{ name: 'User', mes: 'Hello there.', is_user: true }, { name: 'Seraphina', mes: 'Welcome to the forest.', is_user: false }];
    server.replies = [];
});

await test('추론 최소화: the lowest reasoning effort and an instruction in every request (off: neither)', async () => {
    freshSettings({ minReasoning: true, translateTo: 'Korean', translateConn: 'api:mock' });
    await freshChat('chat-minreason');
    server.requests = [];
    server.replies = [LIST, JSON.stringify({ items: [{ id: 0, text: '번역' }] })];
    ui.selSite = 'ao3'; ui.selMode = 'work'; ui.topicText = '';
    await generate.generateList();
    assert.equal(server.requests.length, 2);
    for (const r of server.requests) {
        assert.equal(r.reasoning_effort, 'min');
        assert.equal(r.include_reasoning, false);
        assert.equal(r.messages.filter(m => m.role === 'system').length, 1, 'joins the system message');
        assert.match(r.messages.find(m => m.role === 'system').content, /Answer right away/);
    }
    settings().minReasoning = false;
    server.requests = [];
    server.replies = [LIST, JSON.stringify({ items: [{ id: 0, text: '번역' }] })];
    await generate.generateList();
    for (const r of server.requests) {
        assert.ok(!('reasoning_effort' in r) && !JSON.stringify(r.messages).includes('Answer right away'));
    }
    server.replies = [];
});

// ---- review of 0.8.1 ----------------------------------------------------------------------------------------------
// tabs of one browser share its lock manager (navigator.locks): a fake one that runs requests for one name in turn
let locksUsed = 0;
{
    const chains = new Map();
    const locks = {
        request: async (name, fn) => {
            locksUsed++;
            const before = chains.get(name) ?? Promise.resolve();
            let release;
            const mine = new Promise(r => { release = r; });
            chains.set(name, before.then(() => mine));
            await before;
            try { return await fn(); } finally { release(); }
        },
    };
    Object.defineProperty(globalThis, 'navigator', { value: { ...(globalThis.navigator ?? {}), locks }, configurable: true });
}

await test('deleting a whole work another tab just wrote into (not opened here): nothing is removed', async () => {
    freshSettings();
    const st = await freshChat('chat-delwork-tabs');
    st.lists.ao3 = [ficWithText('Busy elsewhere')];
    await store.saveChatStoreNow();
    const meta = structuredClone(context.chatMetadata);
    const id = pointer().store;
    // tab A: the list only (the work not opened)
    await freshChat('chat-delwork-tabs-x');
    const a = await freshChat('chat-delwork-tabs', structuredClone(meta));
    const fid = a.lists.ao3[0].id;
    // tab B writes into the work
    const tabB = await import('../src/store.js?tab=delwork');
    const fb = (await tabB.ensureStore()).lists.ao3[0];
    await tabB.loadWork(fb);
    fb.work.chapters[0].parts.push({ text: 'Written in tab B.', recap: '', at: 7 });
    tabB.markChapter(fb, 0);
    assert.equal(await tabB.saveChatStoreNow(), true);
    // tab A deletes the work
    store.removeFics('ao3', x => x.id === fid);
    assert.equal(await store.saveChatStoreNow(), false);
    assert.ok(store.saveConflict());
    assert.ok(JSON.stringify(fileJson(`stff-${id}-${fid}-0.json`)).includes('Written in tab B'), 'tab B\'s text stays');
    assert.ok(server.files.has(`stff-${id}-${fid}.json`), 'and its work file');
    assert.equal(fileJson(`stff-${id}.json`).lists.ao3.length, 1, 'still in the list');
});

await test('two tabs saving at the very same moment: one waits for the other, and nothing is lost', async () => {
    freshSettings();
    const st = await freshChat('chat-sametime');
    const f = ficWithText('Same time');
    st.lists.ao3 = [f];
    await store.saveChatStoreNow();
    const id = pointer().store;
    const tabB = await import('../src/store.js?tab=sametime');
    const fb = (await tabB.ensureStore()).lists.ao3[0];
    await tabB.loadWork(fb);
    await store.loadWork(f);
    f.work.chapters[0].parts.push({ text: 'From A.', recap: '', at: 1 });
    store.markChapter(f, 0);
    fb.work.chapters[0].parts.push({ text: 'From B.', recap: '', at: 2 });
    tabB.markChapter(fb, 0);
    const before = locksUsed;
    const [okA, okB] = await Promise.all([store.saveChatStoreNow(), tabB.saveChatStoreNow()]);
    assert.ok(locksUsed > before, 'saves take the lock');
    assert.equal([okA, okB].filter(Boolean).length, 1, 'one saved, the other stopped');
    const saved = JSON.stringify(fileJson(`stff-${id}-${f.id}-0.json`));
    const loser = okA ? tabB : store;
    assert.ok(loser.saveConflict(), 'the other one knows why');
    assert.ok(saved.includes(okA ? 'From A.' : 'From B.'), 'the saved one is on the server');
});

await test('another device writing the same file right after: seen when the write is read back', async () => {
    freshSettings();
    const st = await freshChat('chat-readback');
    const f = ficWithText('Read back');
    st.lists.ao3 = [f];
    await store.saveChatStoreNow();
    const id = pointer().store;
    const chapterFile = `stff-${id}-${f.id}-0.json`;
    f.work.chapters[0].parts.push({ text: 'Mine.', recap: '', at: 3 });
    store.markChapter(f, 0);
    server.afterUpload = (name) => {
        if (name !== chapterFile) return;
        server.afterUpload = null;
        server.files.set(name, JSON.stringify({ format: 'st-fanfic-chapter', chapter: { parts: [{ text: 'Theirs.', recap: '', at: 4 }], done: false, comments: [] } }));
    };
    try {
        assert.equal(await store.saveChatStoreNow(), false);
        assert.ok(store.saveConflict());
        assert.ok(sessionCopies('chat-readback').some(x => JSON.stringify(x.data).includes('Mine.')), 'this version is kept on this device');
    } finally {
        server.afterUpload = null;
    }
});

await test('editing one field keeps the others whole, even past a limit set since', async () => {
    freshSettings();
    const st = await freshChat('chat-editkeep');
    const f = ficWithText('Keep');
    f.work.chapters[0].parts[0].text = 'x'.repeat(3200);
    f.work.chapters[0].comments[0].body = 'c'.repeat(500);
    f.title = 'A rather long title';
    f.tags = ['one', 'two', 'three', 'four'];
    st.lists.ao3 = [f];
    settings().limits = { part: 100, recap: 50, comment: 20, author: 5, title: 5, fandom: 5, tags: 2 };
    try {
        const p = f.work.chapters[0].parts[0];
        assert.equal(store.editPart(p, { text: p.text, recap: 'only the summary changed' }), '');
        assert.equal(p.text.length, 3200, 'the text kept whole');
        assert.equal(p.recap, 'only the summary changed');
        const x = f.work.chapters[0].comments[0];
        store.editComment(x, { author: 'New name', body: x.body });
        assert.equal(x.body.length, 500, 'the comment kept whole');
        assert.equal(x.author, 'New n', 'the changed field is cut');
        store.editListing(f, { ...store.listingDraft(f), fandom: 'Changed' });
        assert.equal(f.title, 'A rather long title');
        assert.deepEqual(f.tags, ['one', 'two', 'three', 'four']);
        assert.equal(f.fandom, 'Chang');
    } finally {
        settings().limits = {};
    }
});

await test('a part cut to the length limit does not end the chapter, and its summary is of what was kept', async () => {
    freshSettings();
    await freshChat('chat-partlimit');
    const f = store.normFic({ ...FIC, kind: 'oneshot' }, 'ao3', 'work', 'English', '');
    store.getChatStore().lists.ao3 = [f];
    const w = store.workOf(f);
    w.brief = 'notes';
    w.setup.chapterChars = 300;
    w.setup.partChars = 300;
    settings().limits = { part: 100 };
    try {
        server.requests = [];
        server.replies = [`${'Long text. '.repeat(100)}\n<recap>Everything happened, including the ending.</recap>`];
        await generate.workTask(f, 'part', '쓰는 중', (signal, same) => generate.writePart(f, 0, {}, signal, same));
        const ch = f.work.chapters[0];
        assert.equal(ch.parts[0].text.length, 100);
        assert.equal(ch.done, false, 'not ended');
        assert.equal(ch.parts[0].recap, '', 'the reply\'s summary is not kept');
        assert.match(JSON.stringify(server.requests[0].messages), /about 100 characters/, 'asked for no more than the limit');
    } finally {
        settings().limits = {};
        server.replies = [];
    }
});

await test('a chapter missing while a branch is copied is found again later', async () => {
    freshSettings();
    const st = await freshChat('chat-branch-gap');
    const f = ficWithText('Gap branch');
    st.lists.ao3 = [f];
    await store.saveChatStoreNow();
    const meta = structuredClone(context.chatMetadata);
    const mainStore = meta.st_fanfic.store;
    const original = `stff-${mainStore}-${f.id}-0.json`;
    const kept = server.files.get(original);
    server.files.delete(original);   // out of reach while the branch is copied
    server.chats = ['chat-branch-gap', 'chat-branch-gap2'];
    const b = await freshChat('chat-branch-gap2', structuredClone(meta));
    const branchStore = pointer().store;
    assert.notEqual(branchStore, mainStore);
    const bf = b.lists.ao3[0];
    assert.equal(fileJson(bf.workFile).work.chapterFiles[0], original, 'the copy still names the original\'s file');
    server.files.set(original, kept);   // back
    await store.loadWork(bf);
    assert.equal(bf.work.chapters[0].parts.length, 1, 'found');
    bf.work.brief = 'changed in the branch';
    assert.equal(await store.saveChatStoreNow(), true);
    const head = fileJson(`stff-${branchStore}-${f.id}.json`);
    assert.equal(head.work.chapterFiles[0], `stff-${branchStore}-${f.id}-0.json`, 'now under the branch\'s own name');
    assert.ok(server.files.has(`stff-${branchStore}-${f.id}-0.json`));
    assert.ok(server.files.has(original), 'the original\'s file untouched');
    server.chats = null;
});

// ---- review of 0.8.2 ----------------------------------------------------------------------------------------------
await test('with a small limit for one part the chapter is written in parts of that size and still ends', async () => {
    assert.deepEqual(store.nextPart({ chapterChars: 300, partChars: 300 }, 0, 300, 100), { last: false, target: 100 });
    assert.deepEqual(store.nextPart({ chapterChars: 300, partChars: 300 }, 200, 300, 100), { last: true, target: 100 });
    assert.deepEqual(store.nextPart({ chapterChars: 300, partChars: 50 }, 0, 300, 0), { last: false, target: 50 }, 'no smallest size of its own');
    freshSettings();
    await freshChat('chat-smallparts');
    const f = store.normFic({ ...FIC, kind: 'oneshot' }, 'ao3', 'work', 'English', '');
    store.getChatStore().lists.ao3 = [f];
    const w = store.workOf(f);
    w.brief = 'notes';
    w.setup.chapterChars = 300;
    w.setup.partChars = 300;
    settings().limits = { part: 100 };
    try {
        const ch = () => f.work.chapters[0];
        for (let i = 0; i < 3; i++) {
            server.replies = [`${'abcdefghij'.repeat(10)}\n<recap>part ${i}</recap>`];   // exactly 100 characters, ended properly
            await generate.workTask(f, 'part', '쓰는 중', (signal, same) => generate.writePart(f, 0, {}, signal, same));
            assert.equal(ch().done, i === 2, `after part ${i + 1}`);
        }
        assert.equal(ch().parts.length, 3);
        assert.equal(ch().parts[2].recap, 'part 2', 'not cut: its summary kept');
    } finally {
        settings().limits = {};
        server.replies = [];
    }
});

await test('length limits: the earlier numbers until the user sets one (0 = none)', async () => {
    freshSettings();
    const big = store.normFic({ ...FIC, title: 't'.repeat(400), summary: 's'.repeat(3500), tags: Array.from({ length: 40 }, (_, i) => `tag${i}`), genre: 'g'.repeat(60), relationships: Array.from({ length: 20 }, (_, i) => `A/B${i}`), characters: Array.from({ length: 20 }, (_, i) => `C${i}`) }, 'ao3', 'work', 'English', '');
    assert.deepEqual([big.title.length, big.summary.length, big.tags.length, big.genre.length, big.relationships.length, big.characters.length], [300, 3000, 30, 40, 12, 16]);
    settings().limits = { title: 0, tags: 0 };
    const free = store.normFic({ ...FIC, title: 't'.repeat(400), tags: Array.from({ length: 40 }, (_, i) => `tag${i}`) }, 'ao3', 'work', 'English', '');
    assert.deepEqual([free.title.length, free.tags.length], [400, 40], '0 = no limit');
    // the card goes in up to the earlier lengths
    freshSettings({ includeCard: true });
    await freshChat('chat-carddefault');
    context.getCharacterCardFields = () => ({ description: 'D'.repeat(5000), personality: 'P'.repeat(2000) });
    server.requests = [];
    server.replies = [LIST];
    ui.selSite = 'ao3'; ui.selMode = 'work'; ui.topicText = '';
    await generate.generateList();
    const text = JSON.stringify(server.requests[0].messages);
    assert.ok(text.includes('D'.repeat(3990)) && !text.includes('D'.repeat(4001)) && !text.includes('P'.repeat(1501)));
    delete context.getCharacterCardFields;
    server.replies = [];
});

// ---- review of 0.9.0 ----------------------------------------------------------------------------------------------
await test('limits set in 0.8.x carry over to the kinds they stood for (0 included)', async () => {
    freshSettings({ limits: { field: 0, card: 0, tags: 2, part: 100 } });
    const f = store.normFic({ ...FIC, title: 't'.repeat(500), relationships: ['a/b', 'c/d', 'e/f', 'g/h'], characters: ['A', 'B', 'C', 'D'], tags: ['1', '2', '3'] }, 'ao3', 'work', 'English', '');
    assert.equal(f.title.length, 500, 'no limit stays no limit');
    assert.deepEqual([f.relationships.length, f.characters.length, f.tags.length], [2, 2, 2]);
    const l = settings().limits;
    assert.deepEqual([l.title, l.author, l.chapterTitle, l.cardDesc, l.cardPersona, l.partTr, l.part, l.tags], [0, 0, 0, 0, 0, 100, 100, 2]);
    assert.ok(!('field' in l) && !('card' in l), 'the old names are gone');
    assert.equal(settings().limitsVersion, 2);
    // a kind already set keeps its own value; moved only once
    freshSettings({ limits: { field: 50, title: 0 } });
    store.normFic(FIC, 'ao3', 'work', 'English', '');
    assert.deepEqual([settings().limits.title, settings().limits.author], [0, 50]);
    freshSettings({ limitsVersion: 2, limits: { tags: 3 } });
    store.normFic(FIC, 'ao3', 'work', 'English', '');
    assert.equal(settings().limits.relationships, undefined, 'settings of this version are left as they are');
});

await test('limits set in 0.9.0 (one kind each already) are not spread to other kinds', async () => {
    // 0.9.0 saved its settings with a screen theme in them; 0.8.x had none
    freshSettings({ theme: 'theme', limits: { tags: 2, part: 100 } });
    const f = store.normFic({ ...FIC, relationships: ['a/b', 'c/d', 'e/f'], characters: ['A', 'B', 'C'], tags: ['1', '2', '3'] }, 'ao3', 'work', 'English', '');
    assert.deepEqual([f.tags.length, f.relationships.length, f.characters.length], [2, 3, 3]);
    const l = settings().limits;
    assert.deepEqual([l.relationships, l.characters, l.partTr], [undefined, undefined, undefined], 'their own (earlier) values stay');
    // the same from 0.8.x (no theme saved): spread as 0.8.x meant it
    freshSettings({ limits: { tags: 2, part: 100 } });
    store.normFic(FIC, 'ao3', 'work', 'English', '');
    assert.deepEqual([settings().limits.relationships, settings().limits.partTr], [2, 100]);
    // 0.8.x settings changed again in 0.9 ("field"/"card" still there, a theme saved): those two are moved, "tags"
    // and "part" are left to their own kind
    freshSettings({ theme: 'dark', limits: { card: 0, field: 0, tags: 2, part: 100 } });
    store.normFic(FIC, 'ao3', 'work', 'English', '');
    const m = settings().limits;
    assert.deepEqual([m.cardDesc, m.title, m.relationships, m.characters, m.partTr], [0, 0, undefined, undefined, undefined]);
});

// ---- pictBLand: passwords ----------------------------------------------------------------------------------
await test('pictBLand lists ask for passwords; 70% of each list is locked, never one without a password', async () => {
    freshSettings();
    await freshChat('chat-locks');
    const fics = Array.from({ length: 12 }, (_, i) => ({ ...FIC, title: `P${i}`, password: i === 11 ? '' : `pw${i}`, password_alts: i === 0 ? ['비번0', 'パス0', 'pw0'] : [], pass_hint: `ヒント${i}` }));
    {
        server.requests = [];
        server.replies = [JSON.stringify({ fandom: 'F', fics })];
        ui.selSite = 'pictbland'; ui.selMode = 'real'; ui.topicText = '';
        await generate.generateList();
        server.replies = [JSON.stringify({ fandom: 'F', fics: [{ ...FIC, title: 'A', password: 'x' }] })];
        ui.selSite = 'ao3';
        await generate.generateList();
    }
    const asked = (i) => server.requests[i].messages.map(m => m.content).join('\n');
    assert.ok(asked(0).includes('PASSWORDS:') && asked(0).includes('nmmn'), 'the pictBLand guide and the password rule are sent');
    assert.ok(asked(0).includes('"password_alts"') && asked(0).includes('language of the story'), 'answers in other languages are asked for');
    assert.ok(!asked(1).includes('PASSWORDS:'), 'not for other sites');
    const list = store.getChatStore().lists.pictbland;
    assert.equal(list.length, 12);
    assert.equal(list.filter(f => f.lock).length, 8, 'of the 11 with a password, 70% (rounded) are locked');
    assert.ok(list.every(f => !f.lock || f.password), 'a work without a password is never locked');
    assert.equal(list.find(f => f.title === 'P11').lock, false);
    assert.equal(list[0].pass_hint, 'ヒント0');
    assert.deepEqual(list[0].password_alts, ['비번0', 'パス0'], 'the password itself is not repeated among the others');
    assert.ok(store.getChatStore().lists.ao3.every(f => !f.lock && !('password' in f)), 'other sites have no password at all');
    // the lock and what the reader did are kept in the list file
    list[0].lock = true;
    list[0].unlocked = true;
    await store.saveChatStoreNow();
    const saved = fileJson(`stff-${pointer().store}.json`).lists.pictbland[0];
    assert.deepEqual([saved.lock, saved.unlocked, saved.password, saved.pass_hint], [true, true, 'pw0', 'ヒント0']);
    server.replies = [];
});

await test('a password is matched without minding full/half width, case or spaces', () => {
    const f = { password: 'Sera0214' };
    assert.ok(store.passwordMatches(f, 'sera0214'));
    assert.ok(store.passwordMatches(f, ' ＳＥＲＡ０２１４ '));
    assert.ok(!store.passwordMatches(f, 'sera021'));
    assert.ok(!store.passwordMatches({ password: 'もり' }, 'モリ'), 'kana stay as they are');
    assert.ok(!store.passwordMatches({ password: '' }, ''), 'no password, nothing opens');
    // the same answer in the chat's or the listing's language
    const g = { password: 'mori', password_alts: ['숲', '森', 'もり'] };
    assert.ok(['MORI', '숲', ' 숲 ', '森', 'もり'].every(t => store.passwordMatches(g, t)));
    assert.ok(!store.passwordMatches(g, '바다') && !store.passwordMatches(g, ''), 'an empty answer never opens it');
    assert.ok(store.isLocked({ lock: true, password: 'a' }) && !store.isLocked({ lock: true, password: 'a', unlocked: true }));
});

await test('a password hint is translated with the listing', async () => {
    freshSettings({ translateTo: 'Korean', translateConn: 'api:mock' });
    await freshChat('chat-hint-tr');
    server.replies = [
        JSON.stringify({ fandom: 'F', fics: [{ ...FIC, title: 'T', summary: 'S', tags: ['A'], password: 'x', pass_hint: '右の誕生日4桁' }] }),
        (body) => {
            const items = JSON.parse(body.messages.at(-1).content.slice(body.messages.at(-1).content.lastIndexOf('{"items":'))).items;
            return JSON.stringify({ items: items.map(x => ({ id: x.id, text: `번역:${x.text}` })) });
        },
    ];
    ui.selSite = 'pictbland'; ui.selMode = 'work'; ui.topicText = '';
    await generate.generateList();
    const f = store.getChatStore().lists.pictbland[0];
    assert.deepEqual([f.pass_hint_tr, f.trLang], ['번역:右の誕生日4桁', 'Korean']);
    server.replies = [];
});

await test('the listing editor changes the password and hint; an emptied password unlocks the work', () => {
    const f = store.normFic({ ...FIC, password: 'abc', password_alts: ['에이비씨'], pass_hint: 'h', lock: true }, 'pictbland', 'real', 'Japanese', '', { limited: false });
    assert.equal(f.lock, true);
    const d = store.listingDraft(f);
    assert.deepEqual([d.password, d.password_alts, d.pass_hint], ['abc', '에이비씨', 'h']);
    assert.equal(store.editListing(f, { ...d, password_alts: '에이비씨, エービーシー' }), '');
    assert.deepEqual(f.password_alts, ['에이비씨', 'エービーシー']);
    assert.ok(store.passwordMatches(f, 'エービーシー'));
    assert.equal(store.editListing(f, { ...d, pass_hint: '新しいヒント' }), '');
    assert.deepEqual([f.password, f.pass_hint, f.lock], ['abc', '新しいヒント', true]);
    store.editListing(f, { ...store.listingDraft(f), password: '' });
    assert.equal(f.lock, false);
    assert.ok(!('password' in store.listingDraft(store.normFic(FIC, 'ao3', 'work', 'English', ''))), 'other sites have no such fields');
});

// ---- data of deleted chats (저장·백업 → 지운 채팅의 팬픽 데이터) ------------------------------------------------
/** A chat of Seraphina with one work in it; returns its pointer. */
async function chatWithData(id, title) {
    const st = await freshChat(id);
    st.lists.ao3 = [ficWithText(title)];
    assert.equal(await store.saveChatStoreNow(), true);
    return structuredClone(pointer());
}
const filesOf = (storeId) => [...server.files.keys()].filter(n => n === `stff-${storeId}.json` || n.startsWith(`stff-${storeId}-`));
async function orphanCase(fn) {
    const saved = { files: server.files, chatsOf: server.chatsOf };
    Object.assign(server, { files: new Map(), chats: [], chatsOf: undefined, allChats: [], looseChats: [], looseGroupChats: [], looseMeta: {}, noFolder: [], fileTimes: new Map(), recentFails: false, unreadable: new Set() });
    freshSettings();
    try { await fn(); } finally { Object.assign(server, saved, { chats: [] }); await freshChat('chat-after-orphans'); }
}

await test('data of a deleted chat is found and deleted; a renamed chat keeps its data', async () => orphanCase(async () => {
    const gone = await chatWithData('chat-gone', 'Gone story');
    const old = await chatWithData('chat-old-name', 'Renamed story');
    const alive = await chatWithData('chat-alive', 'Alive story');
    // chat-gone was deleted; chat-old-name was renamed (its file, and the pointer in it, now has another name)
    server.allChats = [
        { avatar: 'sera.png', id: 'chat-new-name', meta: { st_fanfic: old } },
        { avatar: 'sera.png', id: 'chat-alive', meta: { st_fanfic: alive } },
        { avatar: 'sera.png', id: 'chat-elsewhere', meta: {} },
    ];
    server.chats = ['chat-new-name', 'chat-alive', 'chat-elsewhere'];
    await freshChat('chat-elsewhere');
    const steps = [];
    const r = await store.findOrphanData(s => steps.push(s));
    assert.deepEqual(r.items.map(x => x.id), [gone.store], 'only the deleted chat\'s data');
    const it = r.items[0];
    assert.equal(it.chat, 'chat-gone');
    assert.deepEqual(it.owner, { name: 'Seraphina', gone: false });
    assert.deepEqual([it.count, it.titles], [1, ['Gone story']]);
    assert.deepEqual(it.files.sort(), filesOf(gone.store).sort());
    assert.ok(it.bytes > 0 && steps.length >= 2);
    assert.ok(server.maidFinalized?.includes(`t${server.maidTokens}`), 'the Data Maid report is let go');
    const before = { old: filesOf(old.store), alive: filesOf(alive.store) };
    const d = await store.deleteOrphanData(r.items);
    assert.deepEqual([d.done, d.stayed, d.failed], [[gone.store], [], 0]);
    assert.deepEqual(filesOf(gone.store), [], 'every file of it is gone');
    assert.deepEqual(filesOf(old.store), before.old, 'the renamed chat\'s data is untouched');
    assert.deepEqual(filesOf(alive.store), before.alive);
}));

await test('data still named by another chat\'s data (a branch copy not finished) is never offered', async () => orphanCase(async () => {
    const orig = await chatWithData('chat-orig', 'Shared');
    const fic = fileJson(`stff-${orig.store}.json`).lists.ao3[0];
    const lone = await chatWithData('chat-lone', 'Lone');
    // a branch whose work file could not be copied: its list still names the original's work file
    server.files.set('stff-brancha.json', JSON.stringify({ ownerKey: 'c:sera.png|chat-ba', lists: { ao3: [{ ...fic }] } }));
    // a branch whose chapter could not be copied: its own work file names the original's chapter file
    server.files.set('stff-branchb.json', JSON.stringify({ ownerKey: 'c:sera.png|chat-bb', lists: { ao3: [{ ...fic, workFile: `stff-branchb-${fic.id}.json` }] } }));
    server.files.set(`stff-branchb-${fic.id}.json`, JSON.stringify({ work: { chapterFiles: [`stff-${orig.store}-${fic.id}-0.json`] } }));
    server.chats = ['chat-ba', 'chat-bb'];
    server.allChats = [
        { avatar: 'sera.png', id: 'chat-ba', meta: { st_fanfic: { store: 'brancha' } } },
        { avatar: 'sera.png', id: 'chat-bb', meta: { st_fanfic: { store: 'branchb' } } },
    ];
    await freshChat('chat-ba', { st_fanfic: { store: 'brancha', owner: 'chat-ba', ownerKey: 'c:sera.png|chat-ba' } });
    let r = await store.findOrphanData();
    assert.deepEqual(r.items.map(x => x.id), [lone.store], 'the original stays while the first branch names its work file');
    server.allChats.shift();
    server.files.delete('stff-brancha.json');
    await freshChat('chat-somewhere');
    r = await store.findOrphanData();
    assert.deepEqual(r.items.map(x => x.id), [lone.store], 'and while the second names one of its chapters');
    server.files.set(`stff-branchb-${fic.id}.json`, JSON.stringify({ work: { chapterFiles: [`stff-branchb-${fic.id}-0.json`] } }));
    r = await store.findOrphanData();
    assert.deepEqual(r.items.map(x => x.id).sort(), [lone.store, orig.store].sort(), 'once nothing names it, it is offered');
}));

await test('data changed a moment ago, data whose chat is still there and chats of a deleted character are left alone', async () => orphanCase(async () => {
    const fresh = await chatWithData('chat-fresh', 'Fresh');
    const lost = await chatWithData('chat-lost-pointer', 'Lost pointer');
    const left = await chatWithData('chat-left-behind', 'Left behind');
    const gone = await chatWithData('chat-char-gone', 'Character gone');
    const grouped = await chatWithData('chat-group-left', 'Group chat left behind');
    // fresh: its chat was deleted, but a file of it changed just now (another device may be making it)
    server.fileTimes.set(`stff-${fresh.store}.json`, Date.now() - 1000);
    // lost: its chat is still on the server, but no chat file points to it any more
    server.chats = ['chat-lost-pointer'];
    // left / gone: their character was deleted; left's chats are still on the server (Data Maid lists them), gone's are not
    for (const p of [left, gone]) fileJson(`stff-${p.store}.json`);
    const relist = (p, avatar) => {
        const file = fileJson(`stff-${p.store}.json`);
        server.files.set(`stff-${p.store}.json`, JSON.stringify({ ...file, ownerKey: `c:${avatar}|${p.owner}` }));
    };
    relist(left, 'oldone.png');
    relist(gone, 'nobody.png');
    server.looseChats = [{ name: 'chat-left-behind.jsonl', parent: 'oldone' }];
    server.looseMeta = { 'oldone.png': [['chat-left-behind', { st_fanfic: left }]] };
    server.noFolder = ['nobody.png'];
    // a group chat file no group lists any more
    server.looseGroupChats = [['grp-chat-1', { st_fanfic: grouped }]];
    await freshChat('chat-elsewhere');
    const r = await store.findOrphanData();
    assert.deepEqual(r.items.map(x => x.id), [gone.store]);
    assert.equal(r.recent, 1, 'the fresh one is counted as left for later');
    assert.deepEqual(r.items[0].owner, { name: 'nobody', gone: true });
}));

await test('before deleting, the chats are asked again; nothing is deleted when they can\'t be read', async () => orphanCase(async () => {
    const a = await chatWithData('chat-a', 'A');
    const b = await chatWithData('chat-b', 'B');
    server.chats = [];
    await freshChat('chat-elsewhere');
    const r = await store.findOrphanData();
    assert.deepEqual(r.items.map(x => x.id).sort(), [a.store, b.store].sort());
    // chat-a came back meanwhile (restored or imported): its data stays
    server.allChats = [{ avatar: 'sera.png', id: 'chat-a', meta: { st_fanfic: a } }];
    const d = await store.deleteOrphanData(r.items);
    assert.deepEqual([d.done, d.stayed], [[b.store], [a.store]]);
    assert.ok(filesOf(a.store).length > 0 && filesOf(b.store).length === 0);
    server.recentFails = true;
    await assert.rejects(store.findOrphanData());
    await assert.rejects(store.deleteOrphanData(r.items));
    assert.ok(filesOf(a.store).length > 0, 'still there');
}));

await test('data a finished task left in memory is offered once its chat is gone; a running one\'s is not', async () => orphanCase(async () => {
    const p = await chatWithData('chat-task', 'Made by a task');
    const h = store.dataHandle();   // what a task keeps of its chat
    assert.equal(h.storeId, p.store);
    await freshChat('chat-next');
    let r = await store.findOrphanData();
    assert.deepEqual(r.items.map(x => x.id), [p.store], 'saved with its pointer: deleted chat, deleted data');
    r = await store.findOrphanData(undefined, 'c:sera.png|chat-task');
    assert.deepEqual(r.items, [], 'while a task still runs for it, it is left alone');
    const d = await store.deleteOrphanData([{ id: p.store, files: filesOf(p.store) }], 'c:sera.png|chat-task');
    assert.deepEqual([d.done, d.stayed], [[], [p.store]]);
}));

await test('data kept because its own chat is still there keeps what it names too (and so on)', async () => orphanCase(async () => {
    const a = await chatWithData('chat-a-gone', 'Original');
    const fic = fileJson(`stff-${a.store}.json`).lists.ao3[0];
    const c = await chatWithData('chat-c-gone', 'Grand original');
    const cfic = fileJson(`stff-${c.store}.json`).lists.ao3[0];
    // B: no chat file points to it, but its chat is still there; one work's own file names A's chapter
    server.files.set('stff-bbranch.json', JSON.stringify({ ownerKey: 'c:sera.png|chat-b', lists: { ao3: [{ ...fic, workFile: `stff-bbranch-${fic.id}.json` }] } }));
    server.files.set(`stff-bbranch-${fic.id}.json`, JSON.stringify({ work: { chapterFiles: [`stff-${a.store}-${fic.id}-0.json`] } }));
    // and A (kept for B) names C's work file: C stays as well
    const alist = fileJson(`stff-${a.store}.json`);
    alist.lists.ao3.push({ ...cfic });
    server.files.set(`stff-${a.store}.json`, JSON.stringify(alist));
    server.chats = ['chat-b'];
    await freshChat('chat-elsewhere');
    const r = await store.findOrphanData();
    assert.deepEqual(r.items, [], 'neither B, nor A that B names, nor C that A names');
    server.chats = [];
    // B written a moment ago (being made in another tab or device): it stays for now, and so does what it names
    server.fileTimes.set('stff-bbranch.json', Date.now() - 1000);
    const r1 = await store.findOrphanData();
    assert.deepEqual([r1.items, r1.recent], [[], 1]);
    server.fileTimes.delete('stff-bbranch.json');
    const r2 = await store.findOrphanData();
    assert.deepEqual(r2.items.map(x => x.id).sort(), ['bbranch', a.store, c.store].sort(), 'once B\'s chat is gone too, all three go');
}));

await test('right before deleting, everything is checked again', async () => orphanCase(async () => {
    const a = await chatWithData('chat-a', 'Named by a new branch');
    const fic = fileJson(`stff-${a.store}.json`).lists.ao3[0];
    const d = await chatWithData('chat-d', 'Pointed by a group chat file');
    const e = await chatWithData('chat-e', 'Written meanwhile');
    const g = await chatWithData('chat-g', 'Untouched');
    server.chats = [];
    await freshChat('chat-elsewhere');
    const r = await store.findOrphanData();
    assert.deepEqual(r.items.map(x => x.id).sort(), [a.store, d.store, e.store, g.store].sort());
    // after the list was shown: a branch restored with a pointer, naming A's work file; a group chat file pointing
    // to D; a file of E written again (long enough ago not to count as "a moment ago")
    server.files.set('stff-restored.json', JSON.stringify({ ownerKey: 'c:sera.png|chat-r', lists: { ao3: [{ ...fic }] } }));
    server.allChats = [{ avatar: 'sera.png', id: 'chat-r', meta: { st_fanfic: { store: 'restored' } } }];
    server.looseGroupChats = [['grp-1', { st_fanfic: d }]];
    server.fileTimes.set(`stff-${e.store}.json`, 1e12 + 60_000);
    const before = { a: filesOf(a.store), d: filesOf(d.store), e: filesOf(e.store) };
    // a save of the same data in another tab of this browser waits for the delete: the same locks are held
    const held = [];
    const realNav = globalThis.navigator;
    Object.defineProperty(globalThis, 'navigator', { value: { locks: { request: async (name, fn) => { held.push(name); try { return await fn(); } finally { held.push(`-${name}`); } } } }, configurable: true, writable: true });
    let out;
    try { out = await store.deleteOrphanData(r.items); } finally { Object.defineProperty(globalThis, 'navigator', { value: realNav, configurable: true, writable: true }); }
    assert.deepEqual(out.done, [g.store], 'only the one nothing happened to');
    assert.deepEqual(out.stayed.sort(), [a.store, d.store, e.store].sort());
    assert.deepEqual([filesOf(a.store), filesOf(d.store), filesOf(e.store)], [before.a, before.d, before.e], 'their files are all still there');
    assert.deepEqual(filesOf(g.store), []);
    assert.deepEqual(out.left.map(x => x.id), [e.store], 'E is offered again (as it is now); A and D are in use');
    for (const id of [a.store, d.store, e.store, g.store]) assert.ok(held.includes(`st_fanfic_save:${id}`), 'each one\'s save lock is held');
    assert.ok(held.indexOf(`-st_fanfic_save:${g.store}`) > held.indexOf(`st_fanfic_save:${g.store}`));
}));

await test('data the user leaves (unchecked or changed) keeps what it names when the rest is deleted', async () => orphanCase(async () => {
    // A and its branch B (copy not finished: B's own work file names A's chapter); both chats deleted
    const a = await chatWithData('chat-a', 'Original');
    const fic = fileJson(`stff-${a.store}.json`).lists.ao3[0];
    const chapterA = `stff-${a.store}-${fic.id}-0.json`;
    server.files.set('stff-bbranch.json', JSON.stringify({ ownerKey: 'c:sera.png|chat-b', lists: { ao3: [{ ...fic, workFile: `stff-bbranch-${fic.id}.json` }] } }));
    server.files.set(`stff-bbranch-${fic.id}.json`, JSON.stringify({ work: { chapterFiles: [chapterA] } }));
    server.chats = [];
    await freshChat('chat-elsewhere');
    const r = await store.findOrphanData();
    const byId = new Map(r.items.map(x => [x.id, x]));
    assert.deepEqual([...byId.keys()].sort(), ['bbranch', a.store].sort(), 'both are offered');
    const before = filesOf(a.store);
    // B unchecked, A picked: A's chapter is B's text, so A stays whole
    let out = await store.deleteOrphanData([byId.get(a.store)]);
    assert.deepEqual([out.done, out.stayed], [[], [a.store]]);
    assert.deepEqual(filesOf(a.store), before);
    assert.ok(server.files.has(chapterA));
    assert.deepEqual(out.left.map(x => x.id).sort(), ['bbranch', a.store].sort(), 'both still offered');
    // both picked, but B written since it was shown: B stays, and so does A
    server.fileTimes.set('stff-bbranch.json', 1e12 + 60_000);
    out = await store.deleteOrphanData([byId.get(a.store), byId.get('bbranch')]);
    assert.deepEqual([out.done, out.stayed.sort()], [[], ['bbranch', a.store].sort()]);
    assert.ok(server.files.has(chapterA));
    // both picked, as they are now: both go
    const now = new Map((await store.findOrphanData()).items.map(x => [x.id, x]));
    out = await store.deleteOrphanData([now.get(a.store), now.get('bbranch')]);
    assert.deepEqual(out.done.sort(), ['bbranch', a.store].sort());
    assert.deepEqual([filesOf(a.store), filesOf('bbranch')], [[], []]);
}));

await test('a file of data in use that is there but can\'t be read stops everything: nothing is offered or deleted', async () => orphanCase(async () => {
    const a = await chatWithData('chat-a', 'Original');
    const fic = fileJson(`stff-${a.store}.json`).lists.ao3[0];
    // B is in use (a chat points to it); its own work file names A's chapter
    server.files.set('stff-bbranch.json', JSON.stringify({ ownerKey: 'c:sera.png|chat-b', lists: { ao3: [{ ...fic, workFile: `stff-bbranch-${fic.id}.json` }] } }));
    server.files.set(`stff-bbranch-${fic.id}.json`, JSON.stringify({ work: { chapterFiles: [`stff-${a.store}-${fic.id}-0.json`] } }));
    server.allChats = [{ avatar: 'sera.png', id: 'chat-b', meta: { st_fanfic: { store: 'bbranch' } } }];
    server.chats = ['chat-b'];
    await freshChat('chat-elsewhere');
    assert.deepEqual((await store.findOrphanData()).items, [], 'read as it should: A is B\'s');
    const g = await chatWithData('chat-g', 'Really gone');
    server.chats = ['chat-b'];
    await freshChat('chat-elsewhere');
    const r = await store.findOrphanData();
    assert.deepEqual(r.items.map(x => x.id), [g.store]);
    // B's work file answers 404 for a moment
    server.unreadable.add(`stff-bbranch-${fic.id}.json`);
    await assert.rejects(store.findOrphanData(), /읽지 못해서/);
    const before = [...server.files.keys()].sort();
    await assert.rejects(store.deleteOrphanData([...r.items, { id: a.store, files: filesOf(a.store), mtime: 1e12 }]), /읽지 못해서/);
    assert.deepEqual([...server.files.keys()].sort(), before, 'nothing deleted, not even the data nothing names');
    // the same for a list file of data in use
    server.unreadable = new Set(['stff-bbranch.json']);
    await assert.rejects(store.findOrphanData(), /읽지 못해서/);
    server.unreadable = new Set();
    assert.deepEqual((await store.findOrphanData()).items.map(x => x.id), [g.store], 'readable again: as before');
}));

await test('after a delete that failed in part, the list shows what is left, and trying again deletes it', async () => orphanCase(async () => {
    const a = await chatWithData('chat-a', 'Half gone');
    await freshChat('chat-elsewhere');
    for (const [k, n] of filesOf(a.store).entries()) server.fileTimes.set(n, 1e12 + (n.split('-').length === 3 ? 5 : k));
    const r = await store.findOrphanData();
    const it = r.items[0];
    assert.equal(it.files.length, 3, 'list, work and chapter');
    const fic = fileJson(`stff-${a.store}.json`).lists.ao3[0];
    const chapter = `stff-${a.store}-${fic.id}-0.json`;
    assert.equal(it.mtime, 1e12 + 5, 'the newest file is the work\'s own one');
    server.failDelete = new Set([chapter]);
    let out;
    try { out = await store.deleteOrphanData([it]); } finally { server.failDelete = null; }
    assert.deepEqual([out.done, out.partial, out.removed, out.failed], [[], [a.store], 1, 1]);
    const left = out.left.find(x => x.id === a.store);
    assert.deepEqual(left.files.sort(), filesOf(a.store).sort(), 'the list shows the files that are really left');
    assert.equal(left.bytes, server.files.get(chapter).length + server.files.get(`stff-${a.store}.json`).length);
    // the server lets go again: picked as it is shown now, it goes
    out = await store.deleteOrphanData([left]);
    assert.deepEqual(out.done, [a.store]);
    assert.deepEqual(filesOf(a.store), []);
}));

await test('pictBLand numbers on the author card are never negative', async () => {
    const sites = await import('../src/sites.js');
    for (const author of ['leafy', '米びつ', 'ずきち', 'author_1']) {
        const html = sites.SITE_END.pictbland({ author, title: 't' });
        assert.ok(!/<b>-/.test(html), `${author}: ${html.match(/<b>[^<]*<\/b>/g)}`);
    }
});

await test('data of the open chat that has no pointer saved yet is never offered', async () => orphanCase(async () => {
    const st = await freshChat('chat-new');
    st.fandom = 'Only a fandom name so far';   // no work yet: only the list file
    // the list and work files are written, but the chat file can't take the pointer (its save fails)
    server.saveOk = false;
    await store.saveChatStoreNow();
    server.saveOk = true;
    assert.ok([...server.files.keys()].some(n => n.startsWith('stff-')));
    const r = await store.findOrphanData();
    assert.deepEqual(r.items, []);
}));

// ---- report -----------------------------------------------------------------------------------------------------
let failed = 0;
for (const [ok, name, e] of results) {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
    if (!ok) { failed++; console.log(`     ${e?.stack ?? e}`); }
}
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
