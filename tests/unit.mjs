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
    const body = init.body ? JSON.parse(init.body) : {};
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
        const list = server.secrets[body.key] ?? [];
        list.forEach(x => { x.active = x.id === body.id; });
        return reply(204);
    }
    if (path === '/api/secrets/delete') {
        const list = server.secrets[body.key] ?? [];
        server.secrets[body.key] = list.filter(x => x.id !== body.id);
        return reply(204);
    }
    if (path === '/api/files/upload') {
        if (!server.filesOk) return reply(500, { error: 'disk full' });
        server.files.set(body.name, Buffer.from(body.data, 'base64').toString('utf8'));
        server.uploads.push(body.name);
        return reply(200, { path: `user/files/${body.name}` });
    }
    if (path === '/api/files/delete') {
        const name = String(body.path).replace(/^user\/files\//, '');
        server.deleteCalls.push(name);
        if (!server.deleteOk) return reply(500);
        if (!server.files.has(name)) return reply(404);
        server.files.delete(name);
        return reply(200);
    }
    if (path.startsWith('/user/files/')) {
        const name = decodeURIComponent(path.slice('/user/files/'.length));
        if (!server.files.has(name)) return reply(404);
        const text = server.files.get(name);
        return Promise.resolve({ ok: true, status: 200, text: async () => text });
    }
    if (path === '/api/characters/chats') return reply(200, server.chats.map(id => ({ file_name: `${id}.jsonl` })));
    if (path === '/api/backends/chat-completions/generate') {
        server.requests.push(body);
        let r = server.replies.shift();
        if (typeof r === 'function') r = await r(body);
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
    substituteParams: (t) => String(t).replaceAll('{{char}}', 'Seraphina').replaceAll('{{user}}', 'User'),
    saveMetadata: async () => { server.metaSaves++; },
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
const { ui } = await import('../src/state.js');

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
const copyKey = (id, avatar = 'sera.png') => `st_fanfic_copy:c:${avatar}|${id}`;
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
    assert.deepEqual(Object.keys(p).sort(), ['owner', 'store']);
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
    assert.deepEqual(server.uploads, [`stff-${pointer().store}-${a.id}.json`], 'only the head of the changed work');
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
    assert.deepEqual(server.uploads, [`stff-${id}-${f.id}-1.json`]);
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
    const copy = forageData.get(copyKey('chat-save'));
    assert.ok(copy?.data?.lists?.ao3?.length === 1, 'copy kept');
    server.filesOk = true;
    assert.equal(await store.saveChatStoreNow(), true);
    assert.ok(!store.saveFailed());
    await new Promise(r => setTimeout(r, 0));
    assert.ok(!forageData.has(copyKey('chat-save')), 'copy dropped');
});

await test('a newer copy on this device is offered and can be restored', async () => {
    freshSettings();
    const st = await freshChat('chat-copy');
    st.rev = 3;
    const data = structuredClone(st);
    data.lists.ao3 = [ficWithText('Only in the copy')];
    forageData.set(copyKey('chat-copy'), { at: 1, rev: 9, data });
    const copy = await store.newerLocalCopy();
    assert.ok(copy && copy.rev === 9);
    assert.ok(await store.restoreLocalCopy(copy));
    assert.equal(store.getChatStore().lists.ao3[0].title, 'Only in the copy');
    assert.equal(fileJson(`stff-${pointer().store}.json`).lists.ao3[0].title, 'Only in the copy');
    // an older copy is not offered
    forageData.set(copyKey('chat-copy'), { at: 1, rev: 1, data });
    assert.equal(await store.newerLocalCopy(), null);
});

await test('a copy kept under the old name (chat file only) is still found', async () => {
    freshSettings();
    const st = await freshChat('chat-oldcopy');
    const data = structuredClone(st);
    data.lists.ao3 = [ficWithText('Kept by an older version')];
    forageData.set('st_fanfic_copy:chat-oldcopy', { at: 1, rev: 5, data });
    const copy = await store.newerLocalCopy();
    assert.ok(copy && copy.rev === 5);
    assert.ok(await store.restoreLocalCopy(copy));
    assert.ok(!forageData.has('st_fanfic_copy:chat-oldcopy'), 'dropped once it is back');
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
    assert.ok(!forageData.has(copyKey('chat-wait')), 'no copy kept as if the save had failed');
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
    assert.equal(forageData.get(copyKey('chat-nopointer'))?.data?.lists?.ao3?.[0]?.title, 'Never pointed');
    // back in the chat the copy is offered and can be put back
    await freshChat('chat-nopointer', {});
    const copy = await store.newerLocalCopy();
    assert.ok(copy);
    assert.ok(await store.restoreLocalCopy(copy));
    assert.equal(fileJson(`stff-${pointer().store}.json`).lists.ao3[0].title, 'Never pointed');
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
    assert.deepEqual(w.outline.map(x => x.chars), [1500, 4000, 500]);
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

// ---- report -----------------------------------------------------------------------------------------------------
let failed = 0;
for (const [ok, name, e] of results) {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
    if (!ok) { failed++; console.log(`     ${e?.stack ?? e}`); }
}
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
