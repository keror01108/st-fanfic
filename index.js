// Fanfic Feed for SillyTavern
// Lists of fictional fanfiction / parody works (AO3, LOFTER, Postype, pixiv, Joara) that fans would post
// about the current chat — read either as a fictional work (its fandom) or as real events (people of that world).
// This version generates the listings only (titles, summaries, tags, stats), not the works' text.

const MODULE = 'st_fanfic';

const defaultSettings = Object.freeze({
    profileId: '',               // '' main API · ST connection profile id · 'api:<id>' an API added in the panel
    customApis: [],              // [{ id, name, kind, url, key, model, vxMode, vxRegion, vxProject }]
    modelOverrides: {},          // ST profile id → model used here
    language: 'native',          // 'native' (each site's own language) | a language name (English) | 'custom'
    customLanguage: '',
    translateTo: '',             // '' (off) | a language name | 'custom'
    customTranslate: '',
    translateConn: '',           // '' = translate in the same call · 'main' · ST profile id · 'api:<id>'
    translateModel: '',
    trDisplay: 'replace',        // 'replace' | 'both'
    listCount: 5,
    contextMessages: 20,
    storyMsgChars: 1500,         // longest part of one chat message sent (0 = no limit)
    includeCard: true,
    excludeTags: 'status, statusbar, status_bar, status-bar, statusblock, statuspanel, state, stats, hud, infobar, info_bar, details, UpdateVariable, update_variable, variable, variables, vars, mvu, thinking, think, reasoning, analysis, cot, options, choices, 상태창, 상태, 状态栏, 状态, 变量更新',
    excludeSkipNarrator: true,
    includeWorldInfo: true,      // default WI mode for new chats: true → auto, false → off
    wiMaxChars: 12000,
    extMemory: true,             // read memory / summaries other extensions inject (Memoria, Horae, …)
    extMemoryChoice: {},         // injection key → true/false (unset: memory-looking keys on, others off)
    extMemoryMax: 8000,
    presetSource: 'current',     // 'off' | 'current' | 'name:<preset name>'
    presetPicks: {},             // preset name → [prompt identifiers sent with every request]
    useSlopKiller: false,        // when Slop-killer is installed: put its saved banned phrases into list (and later text) requests
    maxTokens: 4000,
    lastSite: 'ao3',
    lastMode: 'work',
});

// Languages shown in the selectors. Value = English name used in prompts.
const LANGUAGES = [
    ['Korean', '한국어'],
    ['English', '영어'],
    ['Japanese', '일본어'],
    ['Simplified Chinese', '중국어 (간체)'],
    ['Traditional Chinese', '중국어 (번체)'],
    ['Spanish', '스페인어'],
    ['Russian', '러시아어'],
    ['French', '프랑스어'],
    ['German', '독일어'],
    ['Portuguese (Brazilian)', '포르투갈어 (브라질)'],
    ['Italian', '이탈리아어'],
    ['Vietnamese', '베트남어'],
    ['Thai', '태국어'],
    ['Indonesian', '인도네시아어'],
    ['Turkish', '튀르키예어'],
    ['Arabic', '아랍어'],
    ['Polish', '폴란드어'],
    ['Ukrainian', '우크라이나어'],
    ['Hindi', '힌디어'],
];

// ---------------------------------------------------------------------------
// Sites and modes
// ---------------------------------------------------------------------------
const SITES = {
    ao3: { name: 'Archive of Our Own (AO3)', label: 'AO3', lang: 'English', code: 'en', unit: 'words' },
    lofter: { name: 'LOFTER (乐乎)', label: 'LOFTER', lang: 'Simplified Chinese', code: 'zh', unit: 'characters' },
    postype: { name: 'Postype (포스타입)', label: '포스타입', lang: 'Korean', code: 'ko', unit: 'characters' },
    pixiv: { name: 'pixiv novels (pixiv小説)', label: 'pixiv', lang: 'Japanese', code: 'ja', unit: 'characters' },
    joara: { name: 'Joara (조아라)', label: '조아라', lang: 'Korean', code: 'ko', unit: 'characters' },
};

const MODES = {
    work: { label: '작품 모드', hint: '채팅을 가상의 작품으로 보고, 그 작품의 팬들이 쓴 팬픽' },
    real: { label: '현실 모드', hint: '채팅 내용을 현실로 보고, 그 세계 사람들이 쓴 팬픽·실존 인물 픽션' },
};

const LANG_LABEL = { ko: 'Korean', en: 'English', ja: 'Japanese', zh: 'Chinese' };

function langCode(name) {
    const s = String(name ?? '').toLowerCase();
    if (!s) return '';
    if (/korean|한국|조선/.test(s)) return 'ko';
    if (/japanese|日本|일본/.test(s)) return 'ja';
    if (/chinese|中文|汉语|漢語|중국|mandarin|cantonese/.test(s)) return 'zh';
    if (/english|영어/.test(s)) return 'en';
    return 'other';
}

// ---------------------------------------------------------------------------
// Prompts (everything the model reads is English)
// ---------------------------------------------------------------------------
const PROMPTS = {
    system: `You are an expert simulator of online fandom culture. You invent realistic, varied listings of fanfiction and parody works exactly as they would appear on {{site}}: titles, author names, summaries, tags and the other listing details. You write listing details only — never the text of the works themselves. Follow the requested JSON format strictly.
Content rules: romantic or sexual works only pair adult characters, and nothing sexualizes anyone under 18. Never write about real people of the actual, real world.`,

    mode_work: `MODE: FANDOM OF A FICTIONAL WORK.
Treat the story in <story_context> as a published work of fiction (a web novel, webtoon, manga, game, anime or similar) that has a fandom. {{user}} is the protagonist and {{char}} a main character. Fans of this work write fanfiction and parodies about it on {{site}}.
- Fans know everything shown in the story so far and nothing beyond it. They may read characters differently from the story (fanon), exaggerate traits, and speculate about what comes next.
- Vary the kinds of works: canon-compliant missing scenes and continuations, what-ifs, fix-its, pre-canon and post-canon, character studies, alternate universes (modern, school, office, coffee shop, fantasy, role swap, reincarnation, idol and so on), crack and parody, crossovers, and works about side characters. Mix popular pairings with rarer ones and with gen (no romance) works.
- {{fandom_rule}}`,

    mode_real: `MODE: REAL WORLD.
Treat the story in <story_context> as real events that happen in a real world. {{site}} (or the equivalent this world would have) exists in this world, and its people write fiction there.
- Writers only know what is public in this world: news, rumors, broadcasts, public appearances, posts online, and what they saw themselves. Private scenes of the story stay private, or appear only as distorted rumors and guesses.
- If {{char}} or {{user}} is publicly known (a celebrity, idol, athlete, streamer, noble, hero, public figure, or someone who went viral), some works are real-person fiction (RPF) about them, with RPF conventions: disclaimers that the work has nothing to do with the real people, and initials, nicknames or thin aliases instead of full names. If they are private persons, works may instead be inspired by publicly known incidents, rumors or local legends they were part of.
- The other works are fanfiction of this world's own popular novels, dramas, games, groups or public figures, consistent with the setting's culture, era and technology.
- At least one work, and about half of them, should connect to {{char}}, {{user}} or events of the story.
- If the setting has no internet, keep {{site}}'s listing format but adapt it to the world (for example a hand-copied manuscript circle or an in-world archive).
- Nobody in this world knows they are in a story. Never mention readers of the story, roleplay, or the story's own chapters.
- Each work's "fandom" is what it is filed under: a public figure's name, an RPF category, or the title of an in-world novel, drama, game or group. Set the top-level "fandom" to "".`,

    fandom_known: `The fandom (the work's title) is "{{fandom}}". Use exactly this name for "fandom" (top-level and in every work, except crossovers, which add the other fandom).`,
    fandom_new: `Give the work a plausible title that fits the story, and use it as the fandom name: set the top-level "fandom" to it and use it in every work (crossovers add the other fandom).`,

    task: `Write {{count}} new work listings that fans on {{site}} would plausibly have posted.
- Make every work clearly different: different authors, premises, pairings or focus characters, tones (fluff, angst, humor, hurt/comfort, dark, slice of life), lengths (from drabbles and one-shots to long multi-chapter works) and statuses (complete, still updating, abandoned).
- Base the premises on concrete details of the story — its characters, relationships, events, lines and unresolved questions — so a reader of the story would recognize what each work riffs on.
- Each author has their own voice, which shows in the title, the summary and the way they tag.`,

    existing: `These works are already listed on this page. Do not repeat or closely imitate them (the same authors may post again, with new works):`,

    site_ao3: `Archive of Our Own (AO3), the fan-run fanfiction archive.
- Rating: General Audiences (G), Teen And Up Audiences (T), Mature (M), Explicit (E) or Not Rated (NR). Archive warnings, and categories (F/F, F/M, Gen, M/M, Multi, Other) based on the relationships.
- Relationship tags use "A/B" for romantic and "A & B" for platonic relationships. Character tags list the main characters.
- Additional (freeform) tags are many and in AO3 style: tropes and AU names ("Alternate Universe - Coffee Shop", "Canon Compliant", "Fix-It", "Hurt/Comfort", "Slow Burn", "Angst with a Happy Ending", "Fluff", "Missing Scene", "Post-Canon", "Character Study", "Tags May Change"), and often chatty or joking tags ("i'm just here to make them suffer", "no beta we die like men").
- The summary is a short blurb: a teaser, a quote from the work, or a casual note ("i'm bad at summaries", "updates on fridays"). Authors are usernames (for example moonlitquill or saltandsorrow). Length counts words.`,

    site_lofter: `LOFTER (乐乎), the Chinese platform where fans post 同人 (fan) works.
- Titles are short and literary, sometimes with a 【】 prefix naming the pairing or the work.
- Tags are hashtags: the fandom (the work's title), the pairing tag written in Chinese fandom style (for example "A×B" in 攻×受 order, or a combined pairing name), character names, and tags such as 原著向, 现代AU, 私设如山, OOC预警, 一发完, 中长篇, 连载中, 甜文, 刀子, HE, BE.
- The summary is the opening lines of the post or a short 简介 with warnings (for example "*OOC预警 *私设有"). Real-person works carry notes like "勿上升真人".
- Long works are grouped into a 合集 (collection): use "series" for its name. Authors use pen names (for example 一只咸鱼 or 月下听风). Length counts characters.`,

    site_postype: `Postype (포스타입), the Korean creator platform where fans post 2차 창작 (fan works) in channels and series.
- Titles are often poetic or casual. The summary is the preview text shown on the card: a line from the story or a short note with warnings ("※ 캐붕 주의", "※ 날조 있음", "※ 유혈 묘사").
- Tags are hashtags: the fandom, the pairing written in Korean fandom style (for example "AB" in 공수 order, "A×B", or "드림" for self-insert works), characters, and tags like 현대AU, 학원AU, 짝사랑, 쌍방구원, 피폐, 달달, 단편, 장편, 완결.
- Long works belong to a series ("series" is the series name). Some posts are paid: a free preview, then the rest for points ("paid": true). Authors are channel names. Length counts characters including spaces.`,

    site_pixiv: `pixiv novels (pixiv小説), the Japanese creator site.
- Titles are short. The summary is the caption (キャプション): a short intro, the author's comments and warnings such as "※捏造注意", "※キャラ崩壊", "※死ネタ", "※なんでも許せる方向け".
- Tags: the fandom (work title), the pairing in Japanese fandom style (a combined name or "A×B", or "A夢" for dream works), character names, and tags such as 腐向け, 夢小説, 現パロ, 学パロ, 転生パロ, ハッピーエンド, 切ない. Explicit works are R-18.
- Works may belong to a series ("series" is the series name). Authors are user names. Length counts characters (文字数).`,

    site_joara: `Joara (조아라), a Korean web novel platform with a parody / fan fiction (패러디) section next to original serials.
- Works are serialized in episodes (회차). Titles are web-novel style: often long and catchy, with genre hooks (for example "…인데 …하게 되었다" or "[패러디] …").
- The summary is the work introduction (작품 소개): a hook paragraph, sometimes with keywords, warnings ("※ 원작 날조 주의", "※ 캐붕") and an update schedule note ("매일 오후 6시 연재").
- "genre" is one of 로맨스, 로맨스판타지, 판타지, 현대판타지, 무협, BL, 라이트노벨, 드라마 (pick what fits). Tags are keywords like 빙의, 회귀, 환생, 책빙의, 원작비틀기, 구원서사, 후회물, 착각계, 성장물.
- Authors use pen names. Length counts characters.`,

    language_native: `Write titles, summaries, tags, series names and author names in {{language}}, the way {{site}} users write them.`,
    language_fixed: `Write titles, summaries, tags, series names and the fandom, relationship and character names in {{language}}, keeping {{site}}'s conventions naturally adapted into {{language}}. Use only {{language}}; personal names and brand names may stay as they are. Author names may use any script a {{language}}-speaking user would pick.`,
    language_foreign: `This is a {{language}}-localized version of {{site}}, whose users normally write in {{native}}. The site guide's example tags and phrases are written in {{native}} — never copy them; use natural {{language}} equivalents with the same meaning.`,
    translation_same: `ALSO fill "title_tr" and "summary_tr" with natural {{translation}} translations, and "tags_tr" with the {{translation}} translation of each tag (same order and number as "tags"). Leave a field empty ("" or []) when the original is already in {{translation}}.`,
    translation_none: `Leave "title_tr", "summary_tr" and "tags_tr" empty.`,

    format: `OUTPUT FORMAT: Return ONLY a JSON object, with no code fences and no commentary, matching:
{
  "fandom": "",
  "fics": [
    {
      "title": "", "title_tr": "",
      "author": "",
      "summary": "use \\n for line breaks", "summary_tr": "",
      "fandom": "",
      "rating": "G",
      "warnings": ["none"],
      "category": [],
      "relationships": [],
      "characters": [],
      "tags": [], "tags_tr": [],
      "series": "",
      "genre": "",
      "kind": "oneshot",
      "chapters": 1,
      "total": 1,
      "status": "complete",
      "length": 0,
      "paid": false,
      "popularity": 3
    }
  ]
}
Field rules:
- "rating": one of "G", "T", "M", "E", "NR".
- "warnings": a list of "none" (no warnings apply), "unwarned" (the author chose not to warn), "violence" (graphic violence), "death" (major character death).
- "category": AO3 only, a list of "F/F", "F/M", "Gen", "M/M", "Multi", "Other"; on other sites [].
- "relationships" and "characters": names the way fans of this site write them.
- "tags": 3 to 12 tags in the order the site would show them, without "#".
- "kind": "oneshot" or "series" (multi-chapter or multi-part). "chapters": chapters or episodes posted so far. "total": planned total, or 0 when unknown. A one-shot has chapters 1 and total 1.
- "status": "complete", "ongoing" (still updating) or "abandoned" (unfinished and not updated for a long time).
- "length": total length posted so far, in the site's unit ({{unit}}), as a plain integer.
- "series": the series or collection name, or "". "genre": Joara only, else "". "paid": Postype only, else false.
- "popularity": 1 (barely noticed) to 5 (one of the most popular works of the fandom).
Escape double quotes inside strings.`,

    translate_system: `You are a professional translator of fandom and web fiction text.`,
    translate: `Translate the "text" of every item into natural {{translation}}, the way {{translation}}-speaking fans would write it. Keep the tone, line breaks (\\n), fandom slang and formatting. Keep personal names as they are, or transliterate them only when that is how {{translation}} speakers would write them. Tags stay short like tags. If a text is already in {{translation}}, return "" for it. Reply with JSON only, in this exact shape: {"items":[{"id":0,"text":"..."}]}`,

    banned_phrases: `The user keeps a list of phrases they never want to see. Do not use any of them anywhere in what you write (titles, summaries, tags, series and author names) — not in another language, not with a different ending, and not reworded so that it says the same thing. Find a different way to put it.
Phrases: {{list}}`,
};

// ---------------------------------------------------------------------------
// Basics
// ---------------------------------------------------------------------------
function ctx() {
    return SillyTavern.getContext();
}

function esc(str) {
    return String(str ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function fillTpl(template, vars) {
    return String(template ?? '').replace(/\{\{(\w+)\}\}/g, (m, k) => (Object.hasOwn(vars, k) ? String(vars[k]) : m));
}

function truncate(text, n) {
    text = String(text ?? '');
    if (text.length <= n) return text;
    return Array.from(text.slice(0, n + 1)).slice(0, n).join('') + '…';
}

function randomId(len = 10) {
    const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let out = '';
    const buf = crypto.getRandomValues(new Uint8Array(len));
    for (const b of buf) out += abc[b % abc.length];
    return out;
}

function hashStr(str) {
    let h = 2166136261;
    for (const ch of String(str ?? '')) {
        h ^= ch.codePointAt(0);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

const clampInt = (v, lo, hi, def) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def;
};

function getSettings() {
    const { extensionSettings } = ctx();
    if (!extensionSettings[MODULE]) extensionSettings[MODULE] = structuredClone(defaultSettings);
    const s = extensionSettings[MODULE];
    for (const key of Object.keys(defaultSettings)) {
        if (!Object.hasOwn(s, key)) s[key] = structuredClone(defaultSettings[key]);
    }
    if (!Array.isArray(s.customApis)) s.customApis = [];
    for (const k of ['modelOverrides', 'extMemoryChoice', 'presetPicks']) {
        if (!s[k] || typeof s[k] !== 'object' || Array.isArray(s[k])) s[k] = {};
    }
    delete s.slopKiller;   // 0.1.0 setting, replaced by useSlopKiller (off unless chosen)
    if (!SITES[s.lastSite]) s.lastSite = 'ao3';
    if (!MODES[s.lastMode]) s.lastMode = 'work';
    return s;
}

function saveSettings() {
    ctx().saveSettingsDebounced();
}

function currentChatId() {
    try { return ctx().getCurrentChatId?.() ?? null; } catch { return null; }
}

function hasChat() {
    return !!currentChatId();
}

/** This chat's data (lists, world info picks, fandom name). Lives in the chat file, so branches take it along. */
function getChatStore() {
    const { chatMetadata } = ctx();
    if (!chatMetadata || !hasChat()) return null;
    const st = (chatMetadata[MODULE] ??= {});
    if (!st.lists || typeof st.lists !== 'object') st.lists = {};
    for (const k of Object.keys(st.lists)) if (!Array.isArray(st.lists[k])) st.lists[k] = [];
    st.wi ??= { mode: getSettings().includeWorldInfo === false ? 'off' : 'auto', picks: {} };
    st.wi.picks ??= {};
    if (typeof st.fandom !== 'string') st.fandom = '';
    return st;
}

function saveChatStoreSoon() {
    ctx().saveMetadataDebounced?.();
}

async function saveChatStoreNow() {
    try {
        await ctx().saveMetadata();
    } catch (e) {
        console.warn(`[${MODULE}] saving chat metadata failed`, e);
        saveChatStoreSoon();
    }
}

// ---------------------------------------------------------------------------
// Languages
// ---------------------------------------------------------------------------
function resolvedLanguage() {
    const s = getSettings();
    if (s.language === 'native') return null;
    if (s.language === 'custom') return s.customLanguage?.trim() || null;
    return s.language || null;
}

function resolvedTranslation() {
    const s = getSettings();
    if (!s.translateTo) return null;
    if (s.translateTo === 'custom') return s.customTranslate?.trim() || null;
    return s.translateTo;
}

function languageBlock(site, fixed, translation, sameCall) {
    const vars = { site: SITES[site].name };
    const parts = [];
    if (!fixed) {
        parts.push(fillTpl(PROMPTS.language_native, { ...vars, language: SITES[site].lang }));
    } else {
        parts.push(fillTpl(PROMPTS.language_fixed, { ...vars, language: fixed }));
        const native = SITES[site].code;
        if (langCode(fixed) !== native) parts.push(fillTpl(PROMPTS.language_foreign, { ...vars, language: fixed, native: LANG_LABEL[native] }));
    }
    parts.push(translation && sameCall ? fillTpl(PROMPTS.translation_same, { translation }) : PROMPTS.translation_none);
    return parts.join('\n');
}

// ---------------------------------------------------------------------------
// Story text
// ---------------------------------------------------------------------------
function escapeRegex(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

let excludeCache = { key: null, value: null };
function excludeRegexes() {
    const raw = String(getSettings().excludeTags ?? '');
    if (excludeCache.key === raw) return excludeCache.value;
    const tags = raw.split(/[,\n]/).map(t => t.trim()).filter(Boolean).map(escapeRegex);
    const value = tags.length
        ? {
            re: new RegExp(`<(${tags.join('|')})(\\s[^>]*)?>[\\s\\S]*?</\\1\\s*>`, 'gi'),
            selfRe: new RegExp(`<(${tags.join('|')})(\\s[^>]*)?/>`, 'gi'),
            openRe: new RegExp(`<(${tags.join('|')})(\\s[^>]*)?>[\\s\\S]*$`, 'gi'),
        }
        : {};
    excludeCache = { key: raw, value };
    return value;
}

function stripMarkup(text) {
    return String(text ?? '')
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function cleanStoryText(text) {
    let t = String(text ?? '');
    t = t.replace(/<!--[\s\S]*?-->/g, ' ');
    t = t.replace(/```[\s\S]*?```/g, ' ');
    const { re, selfRe, openRe } = excludeRegexes();
    if (re) {
        for (let i = 0; i < 8; i++) {
            const before = t;
            t = t.replace(re, ' ');
            if (t === before) break;
        }
        t = t.replace(selfRe, ' ');
        t = t.replace(openRe, ' ');
    }
    return stripMarkup(t);
}

function isReadableMessage(m) {
    if (!m || !m.mes) return false;
    if (m.is_system) return false;
    if (m.extra?.isSmallSys) return false;
    if (getSettings().excludeSkipNarrator && m.extra?.type === 'narrator') return false;
    return true;
}

// ---------------------------------------------------------------------------
// Macros: SillyTavern macros, ST-Prompt-Template (EJS) and Tavern Helper's variable macros
// ---------------------------------------------------------------------------
function substitute(text) {
    try {
        const c = ctx();
        return typeof c.substituteParams === 'function' ? c.substituteParams(text) : text;
    } catch (e) {
        console.warn(`[${MODULE}] macro substitution failed`, e);
        return text;
    }
}

const TH_VAR_TYPES = 'message|chat|character|preset|global';
const TH_GET_RE = new RegExp(`\\{\\{get_(${TH_VAR_TYPES})_variable::(.*?)\\}\\}`, 'gi');
const TH_FORMAT_RE = new RegExp(`^(.*?)\\{\\{format_(${TH_VAR_TYPES})_variable(_quoted)?::(.*?)\\}\\}`, 'gim');

/** Variables Tavern Helper keeps, the way its {{get_…_variable}} macros read them. */
function thVariables(type) {
    const th = globalThis.TavernHelper;
    if (typeof th?.getVariables !== 'function') return null;
    try {
        if (type !== 'message') return th.getVariables({ type });
        const chat = ctx().chat ?? [];
        for (let i = chat.length - 1; i >= 0; i--) {
            const m = chat[i];
            const v = m?.variables?.[m.swipe_id ?? 0];
            if (v && typeof v === 'object') return th.getVariables({ type: 'message', message_id: i });
        }
        return {};
    } catch (e) {
        console.warn(`[${MODULE}] reading Tavern Helper variables failed`, e);
        return null;
    }
}

function unescapeHtml(s) {
    return String(s).replace(/&(amp|lt|gt|quot|#39);/g, (m, k) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }[k]));
}

function readPath(obj, path) {
    const parts = unescapeHtml(path).replace(/\[(\w+)\]/g, '.$1').split('.').map(p => p.trim()).filter(Boolean);
    let cur = obj;
    for (const p of parts) {
        if (cur == null || typeof cur !== 'object') return null;
        cur = cur[p];
    }
    return cur === undefined ? null : cur;
}

function withoutDollarKeys(v) {
    if (Array.isArray(v)) return v.map(withoutDollarKeys);
    if (v && typeof v === 'object') {
        const out = {};
        for (const [k, val] of Object.entries(v)) if (!k.startsWith('$')) out[k] = withoutDollarKeys(val);
        return out;
    }
    return v;
}

function toYaml(value, quoted) {
    const yaml = globalThis.SillyTavern?.libs?.yaml;
    try {
        if (yaml?.stringify) {
            return yaml.stringify(value, quoted
                ? { blockQuote: 'literal', defaultKeyType: 'PLAIN', defaultStringType: 'QUOTE_DOUBLE' }
                : { blockQuote: 'literal' }).trimEnd();
        }
    } catch { /* fall back to JSON */ }
    return JSON.stringify(value, null, 2);
}

function applyTavernHelperMacros(text) {
    if (!globalThis.TavernHelper) return text;
    const cache = {};
    const vars = (type) => (cache[type] ??= thVariables(type.toLowerCase()));
    let out = text.replace(TH_FORMAT_RE, (match, prefix, type, quoted, path) => {
        const v = vars(type);
        if (v == null) return match;
        const value = withoutDollarKeys(readPath(v, path));
        const body = typeof value === 'string' ? value : toYaml(value, !!quoted);
        return prefix + body.replaceAll('\n', '\n' + ' '.repeat(prefix.length));
    });
    out = out.replace(TH_GET_RE, (match, type, path) => {
        const v = vars(type);
        if (v == null) return match;
        const value = withoutDollarKeys(readPath(v, path));
        return typeof value === 'string' ? value : JSON.stringify(value);
    });
    return out;
}

/**
 * Runs a preset prompt (or a world info entry) through the same macro layers SillyTavern's own generation uses:
 * SillyTavern macros ({{user}}, {{char}}, {{getvar::…}} …), then ST-Prompt-Template's EJS (<% … %>) when that
 * extension is on, then Tavern Helper's {{get_message_variable::…}} family, then SillyTavern macros once more for
 * whatever the templates printed.
 */
async function runMacros(text) {
    let t = String(text ?? '');
    if (!t.trim()) return '';
    t = substitute(t);
    const ejs = globalThis.EjsTemplate;
    if (t.includes('<%') && typeof ejs?.evalTemplate === 'function') {
        try {
            const env = typeof ejs.prepareContext === 'function' ? await ejs.prepareContext({}) : {};
            t = String(await ejs.evalTemplate(t, env) ?? '');
        } catch (e) {
            console.warn(`[${MODULE}] EJS template failed`, e);
        }
    }
    if (/\{\{(get|format)_/i.test(t)) t = applyTavernHelperMacros(t);
    if (t.includes('{{')) t = substitute(t);
    return t;
}

// ---------------------------------------------------------------------------
// Memory from other extensions (Memoria, Horae, 코끼리를 생각하지마, VectFox, Summarize, Vector Storage…)
// They hand their text to SillyTavern with setExtensionPrompt; this reads the same slots.
// ---------------------------------------------------------------------------
const EXT_MEMORY_LABELS = {
    memoria_ledger: 'Memoria — 장기기억',
    long_memory_main: '코끼리를 생각하지마 — 기억',
    long_memory_anchor: '코끼리를 생각하지마 — 앵커',
    long_memory_recall: '코끼리를 생각하지마 — 회상',
    '3_vectfox': 'VectFox — 채팅 검색',
    '3_vectfox_lorebook': 'VectFox — 로어북',
    '3_vectfox_eventbase': 'VectFox — 이벤트',
    '3_vectfox_summarizer': 'VectFox — 요약',
    '1_memory': '요약 (Summarize)',
    '3_vectors': '벡터 저장소 — 채팅',
    '4_vectors_data_bank': '벡터 저장소 — 데이터 뱅크',
    '2_floating_prompt': "작가 노트 (Author's Note)",
    DEPTH_PROMPT: '캐릭터 노트',
};
const EXT_MEMORY_PATTERN = /memor|summar|vector|vectfox|long_memory|ledger|recall|horae|chroma|rag\b|lore/i;

function extMemoryLabel(key) {
    if (EXT_MEMORY_LABELS[key]) return EXT_MEMORY_LABELS[key];
    for (const [k, v] of Object.entries(EXT_MEMORY_LABELS)) if (key.startsWith(`${k}_`)) return `${v} (${key})`;
    return key;
}

function extMemoryChosen(key) {
    const v = getSettings().extMemoryChoice[key];
    if (typeof v === 'boolean') return v;
    return EXT_MEMORY_PATTERN.test(key) && !/^2_floating_prompt|^DEPTH_PROMPT/.test(key);
}

/** Non-empty injection slots of other extensions right now: [{ key, label, text, on }]. */
async function extMemorySlots() {
    const slots = ctx().extensionPrompts ?? {};
    const out = [];
    for (const [key, p] of Object.entries(slots)) {
        if (key.startsWith(MODULE)) continue;
        if (SLOP_KILLER_NAME.test(key)) continue;   // Slop-killer only reaches the request through its own option
        const raw = typeof p?.value === 'string' ? p.value.trim() : '';
        if (!raw) continue;
        if (typeof p.filter === 'function') {
            try { if (!(await p.filter())) continue; } catch { /* keep it */ }
        }
        const text = cleanStoryText(substitute(raw)).trim();
        if (text) out.push({ key, label: extMemoryLabel(key), text, on: extMemoryChosen(key) });
    }
    return out;
}

async function buildExtMemoryBlock() {
    const s = getSettings();
    if (!s.extMemory) return '';
    const picked = (await extMemorySlots()).filter(x => x.on);
    if (!picked.length) return '';
    const max = Math.max(500, Number(s.extMemoryMax) || 8000);
    const per = Math.max(400, Math.floor(max / picked.length));
    return truncate(picked.map(x => `(${x.label})\n${truncate(x.text, per)}`).join('\n\n'), max);
}

// ---------------------------------------------------------------------------
// World info
// ---------------------------------------------------------------------------
const WI_MODES = {
    off: '사용 안 함',
    auto: '자동 (채팅에서 지금 켜지는 항목)',
    manual: '직접 고른 항목만',
    both: '자동 + 직접 고른 항목',
};

function getWorldNames() {
    try {
        const names = ctx().getWorldInfoNames?.();
        if (Array.isArray(names)) return names;
    } catch { /* fall through */ }
    const opts = [...document.querySelectorAll('#world_editor_select option, #world_info option')]
        .map(o => o.textContent.trim())
        .filter(t => t && t !== '--- None ---' && t !== '--- Pick to Edit ---');
    return [...new Set(opts)];
}

/** Books linked to the current chat / character / global selection, for labels. */
function linkedBooks() {
    const c = ctx();
    const out = {};
    const add = (name, tag) => { if (name) (out[name] ??= []).push(tag); };
    add(c.chatMetadata?.world_info, '채팅');
    if (c.characterId !== undefined && c.characterId !== null) {
        add(c.characters?.[c.characterId]?.data?.extensions?.world, '캐릭터');
    } else if (c.groupId) {
        const group = c.groups?.find(g => g.id === c.groupId);
        for (const av of group?.members ?? []) add(c.characters.find(ch => ch.avatar === av)?.data?.extensions?.world, '캐릭터');
    }
    document.querySelectorAll('#world_info option:checked').forEach(o => add(o.textContent.trim(), '전역'));
    for (const k of Object.keys(out)) out[k] = [...new Set(out[k])];
    return out;
}

function entryLabel(e) {
    const keys = Array.isArray(e.key) ? e.key.filter(Boolean).join(', ') : '';
    return e.comment?.trim() || keys || `#${e.uid}`;
}

async function loadBookEntries(name) {
    const data = await ctx().loadWorldInfo(name);
    const entries = Object.values(data?.entries ?? {});
    entries.sort((a, b) => (a.displayIndex ?? a.order ?? 0) - (b.displayIndex ?? b.order ?? 0));
    return entries;
}

async function collectPickedWorldInfo() {
    const picks = getChatStore()?.wi?.picks ?? {};
    const out = [];
    for (const [book, uids] of Object.entries(picks)) {
        if (!uids?.length) continue;
        try {
            const entries = await loadBookEntries(book);
            const set = new Set(uids.map(String));
            for (const e of entries) {
                if (!set.has(String(e.uid)) || !e.content?.trim()) continue;
                const text = stripMarkup(await runMacros(e.content));
                if (text) out.push(text);
            }
        } catch (err) {
            console.warn(`[${MODULE}] failed to load world info "${book}"`, err);
        }
    }
    return out;
}

function wiPickCount() {
    const picks = getChatStore()?.wi?.picks ?? {};
    return Object.values(picks).reduce((a, u) => a + (u?.length ?? 0), 0);
}

// ---------------------------------------------------------------------------
// Story context sent with every request
// ---------------------------------------------------------------------------
async function buildContextBlock() {
    const c = ctx();
    const s = getSettings();
    const parts = [];
    const charName = c.name2 || 'Character';
    const userName = c.name1 || 'User';

    if (s.includeCard) {
        try {
            const f = c.getCharacterCardFields?.() ?? {};
            if (c.groupId) {
                const group = c.groups?.find(g => g.id === c.groupId);
                const names = (group?.members ?? []).map(av => c.characters.find(ch => ch.avatar === av)?.name).filter(Boolean);
                if (names.length) parts.push(`[Group members]\n${names.join(', ')}`);
            }
            if (f.description) parts.push(`[Character: ${charName}]\n${truncate(f.description, 4000)}`);
            if (f.personality) parts.push(`[${charName}'s personality]\n${truncate(f.personality, 1500)}`);
            if (f.scenario) parts.push(`[Scenario]\n${truncate(f.scenario, 2000)}`);
            if (f.persona) parts.push(`[Protagonist / user persona: ${userName}]\n${truncate(f.persona, 2000)}`);
        } catch (e) {
            console.warn(`[${MODULE}] card fields failed`, e);
        }
    }

    const want = Math.max(1, clampInt(s.contextMessages, 1, 10000, 20));
    const limit = clampInt(s.storyMsgChars, 0, 1000000, 1500);
    const recent = [];
    const all = c.chat ?? [];
    for (let i = all.length - 1; i >= 0 && recent.length < want; i--) {
        const m = all[i];
        if (!isReadableMessage(m)) continue;
        const text = cleanStoryText(m.mes);
        if (text) recent.push({ name: m.name, text });
    }
    recent.reverse();

    const wiParts = [];
    const wiMode = getChatStore()?.wi?.mode ?? (s.includeWorldInfo ? 'auto' : 'off');
    if ((wiMode === 'auto' || wiMode === 'both') && typeof c.getWorldInfoPrompt === 'function') {
        try {
            const f = c.getCharacterCardFields?.() ?? {};
            const chatForWI = recent.map(m => `${m.name}: ${m.text}`).reverse();
            const wi = await c.getWorldInfoPrompt(chatForWI, c.maxContext || 8192, true, {
                personaDescription: f.persona ?? '',
                characterDescription: f.description ?? '',
                characterPersonality: f.personality ?? '',
                characterDepthPrompt: f.charDepthPrompt ?? '',
                scenario: f.scenario ?? '',
                creatorNotes: f.creatorNotes ?? '',
                trigger: 'quiet',
            });
            const wiText = stripMarkup(await runMacros(wi?.worldInfoString ?? ''));
            if (wiText) wiParts.push(wiText);
        } catch (e) {
            console.warn(`[${MODULE}] world info scan failed`, e);
        }
    }
    if (wiMode === 'manual' || wiMode === 'both') {
        for (const t of await collectPickedWorldInfo()) {
            if (!wiParts.some(x => x.includes(t))) wiParts.push(t);
        }
    }
    if (wiParts.length) parts.push(`[World information]\n${truncate(wiParts.join('\n\n'), clampInt(s.wiMaxChars, 500, 1000000, 12000))}`);

    try {
        const mem = await buildExtMemoryBlock();
        if (mem) parts.push(`[Long-term memory — summaries and recalled past events of the story (from memory extensions)]\n${mem}`);
    } catch (e) {
        console.warn(`[${MODULE}] memory slots failed`, e);
    }

    const log = recent.map(m => `${m.name}: ${limit ? truncate(m.text, limit) : m.text}`).join('\n\n');
    parts.push(`[Story so far — most recent messages, oldest first]\n${log || '(no messages yet)'}`);
    return parts.join('\n\n');
}

// ---------------------------------------------------------------------------
// Preset prompts: the user picks which toggles of a Chat Completion preset go into the request
// ---------------------------------------------------------------------------
const GLOBAL_ORDER_ID = '100001';   // prompt_order entry SillyTavern uses for the global prompt order

function presetManager() {
    try { return ctx().getPresetManager?.('openai') ?? null; } catch { return null; }
}

function presetNames() {
    try { return (presetManager()?.getAllPresets?.() ?? []).filter(Boolean); } catch { return []; }
}

function currentPresetName() {
    try { return presetManager()?.getSelectedPresetName?.() || ''; } catch { return ''; }
}

/** { key, name, current } of the chosen preset, or null when preset prompts are off. */
function presetChoice() {
    const v = String(getSettings().presetSource ?? 'current');
    if (v === 'off') return null;
    if (v.startsWith('name:')) {
        const name = v.slice(5);
        return { key: name, name, current: false };
    }
    const name = currentPresetName();
    return { key: name || '(current)', name, current: true };
}

/** The preset's prompt toggles in the preset's own order: [{ id, name, role, content, enabled, absolute, afterHistory } | { history: true }]. */
function readPresetBlocks(choice) {
    if (!choice) return null;
    let data;
    try {
        data = choice.current ? ctx().chatCompletionSettings : presetManager()?.getCompletionPresetByName?.(choice.name);
    } catch { data = null; }
    if (!data) return null;
    const prompts = Array.isArray(data.prompts) ? data.prompts.filter(p => p?.identifier) : [];
    const orders = Array.isArray(data.prompt_order) ? data.prompt_order : [];
    const ord = orders.find(o => String(o?.character_id) === GLOBAL_ORDER_ID && Array.isArray(o.order))
        ?? orders.find(o => Array.isArray(o?.order) && o.order.length);
    const order = Array.isArray(ord?.order) ? ord.order : prompts.map(p => ({ identifier: p.identifier, enabled: true }));
    const byId = new Map(prompts.map(p => [p.identifier, p]));
    const list = [];
    let afterHistory = false;
    for (const o of order) {
        if (o?.identifier === 'chatHistory') {
            afterHistory = true;
            list.push({ history: true });
            continue;
        }
        const p = byId.get(o?.identifier);
        if (!p || p.marker) continue;   // markers (character card, world info, …) are filled by this extension itself
        list.push({
            id: p.identifier,
            name: p.name || p.identifier,
            role: ['system', 'user', 'assistant'].includes(p.role) ? p.role : 'system',
            content: String(p.content ?? ''),
            enabled: o.enabled !== false,
            absolute: Number(p.injection_position) === 1,
            depth: Number(p.injection_depth) || 0,
            afterHistory,
        });
    }
    return list;
}

function presetPicks(key) {
    const arr = getSettings().presetPicks[key];
    return new Set(Array.isArray(arr) ? arr.map(String) : []);
}

/** Picked toggles as messages: before the story request (where the preset has them before the chat history) and after it. */
async function buildPresetMessages() {
    const out = { before: [], after: [] };
    const choice = presetChoice();
    const blocks = readPresetBlocks(choice);
    if (!blocks) return out;
    const picks = presetPicks(choice.key);
    if (!picks.size) return out;
    for (const b of blocks) {
        if (b.history || !picks.has(b.id)) continue;
        const text = (await runMacros(b.content)).trim();
        if (!text) continue;
        (b.afterHistory || b.absolute ? out.after : out.before).push({ role: b.role, content: text });
    }
    return out;
}

// ---------------------------------------------------------------------------
// Slop-killer (AI 반복 킬러). Only when it is installed and the user chose to use it, the banned phrases saved
// there (global + current character) go into the request; the instruction around them is this extension's own.
// Nothing else of Slop-killer is used.
const SLOP_KILLER_NAME = /slop[-_ ]?killer/i;
let slopKillerFound = null;   // null = not checked yet · true / false

/** Is a Slop-killer extension folder installed in SillyTavern? (asked once per page; again when the settings open) */
async function slopKillerInstalled(refresh = false) {
    if (slopKillerFound !== null && !refresh) return slopKillerFound;
    try {
        const res = await fetch('/api/extensions/discover', { headers: ctx().getRequestHeaders() });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const list = await res.json();
        slopKillerFound = Array.isArray(list) && list.some(x => SLOP_KILLER_NAME.test(String(x?.name ?? '')));
    } catch (e) {
        console.warn(`[${MODULE}] could not list installed extensions`, e);
        slopKillerFound = false;
    }
    return slopKillerFound;
}

/** The banned phrases saved in Slop-killer for the current chat: global list + the current character's list. */
function slopKillerPhrases() {
    const c = ctx();
    const sk = c.extensionSettings?.slop_killer;
    const charName = c.name2 || '';
    const g = Array.isArray(sk?.global?.banned) ? sk.global.banned : [];
    const ch = charName && Array.isArray(sk?.characters?.[charName]?.banned) ? sk.characters[charName].banned : [];
    const seen = new Set();
    const banned = [];
    for (const p of [...g, ...ch]) {
        const t = String(p ?? '').trim();
        const k = t.toLowerCase();
        if (t && !seen.has(k)) { seen.add(k); banned.push(t); }
    }
    return { banned, globalCount: g.length, charCount: ch.length, charName };
}

/** <banned_phrases> block for a generation request ('' unless Slop-killer is installed and its use is chosen). */
async function bannedPhrasesBlock() {
    if (!getSettings().useSlopKiller) return '';
    if (!(await slopKillerInstalled())) return '';
    const { banned } = slopKillerPhrases();
    if (!banned.length) return '';
    const list = banned.map(p => JSON.stringify(p)).join(', ');
    return `<banned_phrases>\n${fillTpl(PROMPTS.banned_phrases, { list })}\n</banned_phrases>`;
}

// ---------------------------------------------------------------------------
// Connections: main API · SillyTavern connection profile · API added here (through ST's own proxy route)
// ---------------------------------------------------------------------------
const API_KINDS = {
    openai: {
        label: 'OpenAI 호환', source: 'openai', example: 'https://api.openai.com/v1',
        hint: 'OpenAI 공식, 리버스 프록시, OpenRouter, DeepSeek, 로컬 서버 등 /v1/chat/completions 형식이면 다 돼요. 주소는 /v1 까지만 적어 주세요.',
        strip: /\/(chat\/)?completions\/?$/i,
    },
    claude: {
        label: 'Claude (Anthropic) 호환', source: 'claude', example: 'https://api.anthropic.com/v1',
        hint: 'Anthropic 공식 API 또는 Claude 리버스 프록시 (/v1/messages 형식). 주소는 /v1 까지만 적어 주세요.',
        strip: /\/messages\/?$/i,
    },
    google: {
        label: 'Gemini (Google) 호환', source: 'makersuite', example: 'https://generativelanguage.googleapis.com',
        hint: 'Google AI Studio 또는 Gemini 리버스 프록시. 주소는 도메인(또는 프록시 기본 주소)까지만 적어 주세요.',
        strip: /\/v1(beta|alpha)?(\/models.*)?\/?$/i,
    },
    vertex: {
        label: 'Vertex AI (Google Cloud)', source: 'vertexai', example: 'https://프록시 주소 (리버스 프록시 방식일 때만)',
        hint: '실리태번의 API 연결 화면(Chat Completion → Google Vertex AI)에 저장해 둔 키나 서비스 계정 JSON을 그대로 써요. Vertex 리버스 프록시라면 인증 방식을 "리버스 프록시"로 고르세요.',
        strip: /(?!)/,
    },
};
const VERTEX_MODES = {
    express: 'Express — 실리태번에 저장한 Vertex API 키',
    full: 'Full — 실리태번에 저장한 서비스 계정 JSON',
    proxy: '리버스 프록시 — 주소 + 비밀번호',
};
// ST has no model list for Vertex, so offer common Gemini names (any other name can be typed)
const VERTEX_MODELS = ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash', 'gemini-2.0-flash-lite'];

function vertexUsesProxy(a) {
    return a?.kind === 'vertex' && a.vxMode === 'proxy';
}

function apiHost(url) {
    try { return new URL(url).host; } catch { return String(url ?? ''); }
}

function apiWhere(a) {
    if (a?.kind === 'vertex' && !vertexUsesProxy(a)) return `${a.vxMode === 'full' ? '서비스 계정' : 'Express'} · ${a.vxRegion || 'us-central1'}`;
    return apiHost(a?.url);
}

function normalizeApiUrl(kind, url) {
    const k = API_KINDS[kind] ?? API_KINDS.openai;
    return String(url ?? '').trim().replace(/\/+$/, '').replace(k.strip, '').replace(/\/+$/, '');
}

function validApiUrl(url) {
    try {
        const u = new URL(url);
        return u.protocol === 'http:' || u.protocol === 'https:';
    } catch { return false; }
}

function connectionManagerOn() {
    const c = ctx();
    if (!c.ConnectionManagerRequestService) return false;
    return !(c.extensionSettings?.disabledExtensions ?? []).includes('connection-manager');
}

function connectionProfiles() {
    if (!connectionManagerOn()) return [];
    const svc = ctx().ConnectionManagerRequestService;
    const all = ctx().extensionSettings?.connectionManager?.profiles ?? [];
    const ok = (p) => {
        try { return typeof svc.isProfileSupported === 'function' ? !!svc.isProfileSupported(p) : !!p?.api; } catch { return false; }
    };
    return all.filter(p => p?.id && ok(p)).sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? '')));
}

function customApis() {
    return getSettings().customApis;
}

/** What a connection value points at: '' main API · '<uuid>' an ST profile · 'api:<id>' an API added here. */
function resolveConnection(value) {
    const id = value === 'main' ? '' : (value || '');
    if (!id) return { type: 'main' };
    if (id.startsWith('api:')) return { type: 'api', api: customApis().find(a => a.id === id.slice(4)) ?? null };
    return { type: 'profile', profile: connectionProfiles().find(p => p.id === id) ?? null };
}

function connectionSummary(conn) {
    const s = getSettings();
    if (conn.type === 'main') return '지금 실리태번에 연결된 API와 모델을 그대로 써요.';
    if (conn.type === 'api') {
        if (!conn.api) return '고른 API가 지워졌어요. 다른 연결을 골라 주세요.';
        const a = conn.api;
        return `${API_KINDS[a.kind]?.label ?? a.kind} · ${apiWhere(a)} · 모델: ${a.model || '(정해지지 않음)'}`;
    }
    if (!conn.profile) {
        return connectionManagerOn()
            ? '고른 프로필이 없어졌어요. 다른 연결을 골라 주세요.'
            : '프로필을 쓰려면 Connection Manager 확장을 켜 주세요.';
    }
    const p = conn.profile;
    const override = String(s.modelOverrides[p.id] ?? '').trim();
    return [p.api && `API: ${p.api}`, `모델: ${override ? `${override} (따로 지정)` : (p.model || '프로필 기본')}`, p.preset && `프리셋(샘플링 값): ${p.preset}`].filter(Boolean).join(' · ');
}

function connOptionsHtml(cur, { translation = false } = {}) {
    const profiles = connectionProfiles();
    const apis = customApis();
    const known = cur === '' || cur === 'main' || apis.some(a => `api:${a.id}` === cur) || profiles.some(p => p.id === cur);
    const first = translation
        ? `<option value="" ${cur === '' ? 'selected' : ''}>(따로 안 함 — 목록 만들 때 같이 번역)</option>
           <option value="main" ${cur === 'main' ? 'selected' : ''}>(메인 API로 따로 번역)</option>`
        : `<option value="" ${cur === '' ? 'selected' : ''}>(메인 API 사용)</option>`;
    return `${first}
        ${known ? '' : `<option value="${esc(cur)}" selected>(지워진 연결 — 다시 골라 주세요)</option>`}
        ${apis.length ? `<optgroup label="직접 추가한 API">${apis.map(a => `<option value="api:${esc(a.id)}" ${cur === `api:${a.id}` ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</optgroup>` : ''}
        ${profiles.length ? `<optgroup label="실리태번 연결 프로필">${profiles.map(p => `<option value="${esc(p.id)}" ${cur === p.id ? 'selected' : ''}>${esc(p.name || p.id)}</option>`).join('')}</optgroup>` : ''}`;
}

// ---- requests -------------------------------------------------------------
function apiErrorText(json) {
    const e = json?.error;
    if (!e) return '';
    if (typeof e === 'string') return e;
    if (e === true) return typeof json?.message === 'string' ? json.message : '요청 실패 — 주소와 키를 확인해 주세요';
    return e.message || e.error?.message || JSON.stringify(e).slice(0, 200);
}

function replyText(json) {
    const ch = json?.choices?.[0];
    let out = ch?.message?.content ?? ch?.text;
    if (out == null && Array.isArray(json?.content)) out = json.content;
    if (Array.isArray(out)) out = out.map(x => (typeof x === 'string' ? x : x?.text ?? '')).join('');
    return typeof out === 'string' ? out : null;
}

async function postBackend(path, body, signal) {
    const res = await fetch(path, { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify(body), signal });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    const err = apiErrorText(json);
    if (!res.ok || err) throw new Error(truncate(err || (text && !json ? text : `HTTP ${res.status}`), 300));
    return json;
}

async function callCustomApi(api, messages, signal) {
    const kind = API_KINDS[api.kind] ?? API_KINDS.openai;
    if (!String(api.model ?? '').trim()) throw new Error(`"${api.name}"에 모델이 정해지지 않았어요. 팬픽 창 설정의 연결에서 모델을 적어 주세요.`);
    const body = {
        chat_completion_source: kind.source,
        reverse_proxy: api.url,
        proxy_password: api.key || '',
        model: String(api.model).trim(),
        messages,
        max_tokens: clampInt(getSettings().maxTokens, 256, 200000, 4000),
        stream: false,
    };
    if (api.kind === 'claude') body.use_sysprompt = true;
    if (api.kind === 'google' || api.kind === 'vertex') body.use_makersuite_sysprompt = true;
    if (api.kind === 'vertex') {
        body.vertexai_auth_mode = api.vxMode === 'full' ? 'full' : 'express';
        body.vertexai_region = api.vxRegion || 'us-central1';
        if (api.vxProject) body.vertexai_express_project_id = api.vxProject;
        if (!vertexUsesProxy(api)) { delete body.reverse_proxy; delete body.proxy_password; }   // ST's stored key / account
    }
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    let json;
    try {
        json = await postBackend('/api/backends/chat-completions/generate', body, signal);
    } catch (e) {
        if (e?.name === 'AbortError') throw e;
        const msg = String(e?.message ?? e);
        const hint = api.kind === 'vertex' && !vertexUsesProxy(api) && /key is required|Service Account|not found|credentials|401|403/i.test(msg)
            ? ' — 실리태번 API 연결 화면(Chat Completion → Google Vertex AI)에 Vertex 키나 서비스 계정 JSON을 저장했는지, 인증 방식이 맞는지 확인해 주세요.'
            : '';
        throw new Error(`${api.name}: ${msg}${hint}`);
    }
    const out = replyText(json);
    if (out == null) throw new Error(`${api.name}: 응답에서 글을 찾지 못했어요.`);
    return out;
}

function modelIds(json) {
    const arr = Array.isArray(json) ? json : (json?.data ?? json?.models ?? []);
    const ids = (Array.isArray(arr) ? arr : [])
        .map(m => (typeof m === 'string' ? m : (m?.id ?? m?.name ?? '')))
        .map(x => String(x).replace(/^models\//, '').trim())
        .filter(Boolean);
    return [...new Set(ids)].sort((a, b) => a.localeCompare(b)).slice(0, 500);
}

async function listApiModels({ kind, url, key }) {
    if (kind === 'vertex') return [...VERTEX_MODELS];
    const k = API_KINDS[kind] ?? API_KINDS.openai;
    const json = await postBackend('/api/backends/chat-completions/status', { chat_completion_source: k.source, reverse_proxy: url, proxy_password: key || '' });
    return modelIds(json);
}

function presetFitsProfile(profile) {
    try {
        const source = ctx().CONNECT_API_MAP?.[profile?.api]?.source;
        if (!profile?.preset || !source) return true;
        const preset = presetManager()?.getCompletionPresetByName?.(profile.preset);
        if (!preset) return true;
        const presetSource = preset.chat_completion_source ?? ctx().chatCompletionSettings?.chat_completion_source;
        return !presetSource || presetSource === source;
    } catch {
        return true;
    }
}

/** Vertex AI profile → the sign-in fields SillyTavern's server needs (it defaults to express mode without them). */
function vertexProfileFields(profile) {
    if (ctx().CONNECT_API_MAP?.[profile?.api]?.source !== 'vertexai') return null;
    const cc = ctx().chatCompletionSettings ?? {};
    return {
        vertexai_auth_mode: ['express', 'full'].includes(cc.vertexai_auth_mode) ? cc.vertexai_auth_mode : 'express',
        vertexai_region: String(profile['api-url'] || cc.vertexai_region || 'us-central1').trim(),
        vertexai_express_project_id: String(cc.vertexai_express_project_id ?? '').trim(),
    };
}

async function listProfileModels(profile) {
    const map = ctx().CONNECT_API_MAP?.[profile.api];
    if (!map || map.selected !== 'openai' || !map.source) throw new Error('이 프로필은 목록을 불러올 수 없어요. 모델 이름을 직접 적어 주세요.');
    if (map.source === 'vertexai') return [...VERTEX_MODELS];
    if (profile.proxy && profile.proxy !== 'None') throw new Error('프록시를 쓰는 프로필이라 목록을 불러올 수 없어요. 모델 이름을 직접 적어 주세요.');
    const body = { chat_completion_source: map.source };
    if (profile['api-url']) body.custom_url = profile['api-url'];
    if (profile['secret-id']) body.secret_id = profile['secret-id'];
    return modelIds(await postBackend('/api/backends/chat-completions/status', body));
}

/** Sends a list of { role, content } messages through the chosen connection and returns the reply text. */
async function callModel(messages, signal, connValue, modelOverride = '') {
    const c = ctx();
    const s = getSettings();
    const conn = resolveConnection(connValue);
    const forced = String(modelOverride ?? '').trim();
    const maxTokens = clampInt(s.maxTokens, 256, 200000, 4000);

    if (conn.type === 'api') {
        if (!conn.api) throw new Error('골라 둔 API가 지워졌어요. 팬픽 창 설정의 연결에서 다시 골라 주세요.');
        return callCustomApi(forced ? { ...conn.api, model: forced } : conn.api, messages, signal);
    }
    if (conn.type === 'profile') {
        if (!connectionManagerOn()) throw new Error('Connection Manager 확장이 꺼져 있어요. 다른 연결을 고르거나 확장을 다시 켜 주세요.');
        if (!conn.profile) throw new Error('골라 둔 연결 프로필이 없어졌어요. 팬픽 창 설정의 연결에서 다시 골라 주세요.');
        const svc = c.ConnectionManagerRequestService;
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const model = forced || String(s.modelOverrides[conn.profile.id] ?? '').trim();
        const prompt = svc.constructPrompt(messages, conn.profile.id);
        const vertex = vertexProfileFields(conn.profile);
        let res;
        try {
            res = await svc.sendRequest(conn.profile.id, prompt, maxTokens, {
                stream: false,
                signal,
                extractData: true,
                // Merging the preset rebuilds the request from the preset's settings; Vertex loses its sign-in fields that way
                includePreset: !vertex && presetFitsProfile(conn.profile),
                includeInstruct: true,
            }, { ...(vertex ?? {}), ...(model ? { model } : {}) });
        } catch (e) {
            if (e?.name === 'AbortError' || e?.cause?.name === 'AbortError' || signal?.aborted) throw new DOMException('Aborted', 'AbortError');
            const msg = String(e?.cause?.message || e?.message || e);
            throw new Error(`${conn.profile.name ?? '연결 프로필'}: ${msg}`, { cause: e });
        }
        if (typeof res === 'string') return res;
        return res?.content ?? '';
    }

    // Main API (generateRaw takes no AbortSignal, so check afterwards)
    const out = await c.generateRaw({ prompt: messages, responseLength: maxTokens, trimNames: false });
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return out;
}

// ---------------------------------------------------------------------------
// JSON from model replies
// ---------------------------------------------------------------------------
function escapeControlCharsInStrings(json) {
    let out = '';
    let inStr = false;
    let escaped = false;
    for (const ch of json) {
        if (inStr) {
            if (escaped) { out += ch; escaped = false; continue; }
            if (ch === '\\') { out += ch; escaped = true; continue; }
            if (ch === '"') { inStr = false; out += ch; continue; }
            if (ch === '\n') { out += '\\n'; continue; }
            if (ch === '\r') continue;
            if (ch === '\t') { out += '\\t'; continue; }
            out += ch;
        } else {
            if (ch === '"') inStr = true;
            out += ch;
        }
    }
    return out;
}

function stripThinking(raw) {
    return String(raw ?? '').replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '');
}

function extractJson(raw) {
    let text = stripThinking(raw).replace(/```(?:json)?/gi, '');
    try { return JSON.parse(text.trim()); } catch { /* text around it, or slightly broken */ }
    const tryRange = (open, close) => {
        const start = text.indexOf(open);
        const end = text.lastIndexOf(close);
        if (start < 0 || end <= start) return undefined;
        const json = text.slice(start, end + 1);
        try { return JSON.parse(json); } catch { /* fall through */ }
        try { return JSON.parse(escapeControlCharsInStrings(json).replace(/,\s*([}\]])/g, '$1')); } catch { return undefined; }
    };
    const o = text.indexOf('{');
    const a = text.indexOf('[');
    const order = a >= 0 && (o < 0 || a < o) ? [['[', ']'], ['{', '}']] : [['{', '}'], ['[', ']']];
    for (const [open, close] of order) {
        const v = tryRange(open, close);
        if (v !== undefined) return v;
    }
    if (o < 0 && a < 0) throw new Error('응답에서 JSON을 찾지 못했어요.');
    throw new SyntaxError('응답의 JSON 형식이 깨졌어요.');
}

/** When the reply was cut off (token limit), pull every complete object out of the array under `key`. */
function salvageArray(raw, key) {
    const text = stripThinking(raw);
    const m = new RegExp(`"${key}"\\s*:\\s*\\[`).exec(text);
    if (!m) return [];
    const out = [];
    let depth = 0;
    let inStr = false;
    let escaped = false;
    let start = -1;
    for (let i = m.index + m[0].length; i < text.length; i++) {
        const ch = text[i];
        if (inStr) {
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === '"') inStr = false;
            continue;
        }
        if (ch === '"') { inStr = true; continue; }
        if (ch === '{') { if (depth === 0) start = i; depth++; continue; }
        if (ch === '}') {
            depth--;
            if (depth === 0 && start >= 0) {
                const chunk = text.slice(start, i + 1);
                try { out.push(JSON.parse(chunk)); } catch {
                    try { out.push(JSON.parse(escapeControlCharsInStrings(chunk).replace(/,\s*([}\]])/g, '$1'))); } catch { /* skip */ }
                }
                start = -1;
            }
            continue;
        }
        if (ch === ']' && depth === 0) break;
    }
    return out;
}

// ---------------------------------------------------------------------------
// Fic records
// ---------------------------------------------------------------------------
const RATINGS = ['G', 'T', 'M', 'E', 'NR'];
const WARNINGS = ['none', 'unwarned', 'violence', 'death'];
const CATEGORIES = ['F/F', 'F/M', 'Gen', 'M/M', 'Multi', 'Other'];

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

function normFic(o, site, mode, lang, trLang) {
    o = o && typeof o === 'object' ? o : {};
    const rating = RATINGS.includes(String(o.rating ?? '').toUpperCase()) ? String(o.rating).toUpperCase() : 'NR';
    let warnings = strList(o.warnings, 4).map(w => w.toLowerCase()).filter(w => WARNINGS.includes(w));
    if (warnings.length > 1) warnings = warnings.filter(w => w !== 'none');
    if (!warnings.length) warnings = ['none'];
    const status = ['complete', 'ongoing', 'abandoned'].includes(o.status) ? o.status : 'complete';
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

// ---------------------------------------------------------------------------
// Generation
// ---------------------------------------------------------------------------
let busy = null;      // { controller, chatId, site, mode, what: 'list' | 'translate' }

async function buildListRequest(site, mode, count) {
    const c = ctx();
    const s = getSettings();
    const st = getChatStore();
    const vars = { char: c.name2 || 'Character', user: c.name1 || 'User', site: SITES[site].name, count, unit: SITES[site].unit };
    const lang = resolvedLanguage();
    const translation = resolvedTranslation();
    const sameCall = !!translation && !s.translateConn;
    const story = await buildContextBlock();
    const banned = await bannedPhrasesBlock();

    let modeText;
    if (mode === 'work') {
        const known = st.fandom?.trim();
        const rule = known ? fillTpl(PROMPTS.fandom_known, { fandom: known }) : PROMPTS.fandom_new;
        modeText = fillTpl(PROMPTS.mode_work, { ...vars, fandom_rule: rule });
    } else {
        modeText = fillTpl(PROMPTS.mode_real, vars);
    }

    const existing = (st.lists[site] ?? []).filter(f => f.mode === mode).slice(0, 40)
        .map(f => `- "${f.title}" by ${f.author}`);

    const user = [
        `<story_context>\n${story}\n</story_context>`,
        `<task>\n${modeText}\n\n${fillTpl(PROMPTS.task, vars)}\n</task>`,
        `<site_style>\n${PROMPTS[`site_${site}`]}\n</site_style>`,
        existing.length ? `<already_listed>\n${PROMPTS.existing}\n${existing.join('\n')}\n</already_listed>` : '',
        `<language>\n${languageBlock(site, lang, translation, sameCall)}\n</language>`,
        banned,
        fillTpl(PROMPTS.format, vars),
    ].filter(Boolean).join('\n\n');

    const preset = await buildPresetMessages();
    const messages = [
        ...preset.before,
        { role: 'system', content: fillTpl(PROMPTS.system, vars) },
        { role: 'user', content: user },
        ...preset.after,
    ];
    return { messages, lang: lang ?? '', translation, sameCall };
}

async function generateList() {
    if (busy) return;
    if (!hasChat()) { toastr.warning('먼저 채팅을 열어 주세요.'); return; }
    const s = getSettings();
    const site = selSite;
    const mode = selMode;
    const count = clampInt(s.listCount, 1, 15, 5);
    const chatId = currentChatId();
    const controller = new AbortController();
    busy = { controller, chatId, site, mode, what: 'list' };
    renderBar();
    renderList();
    let made = [];
    let req = null;
    try {
        req = await buildListRequest(site, mode, count);
        const raw = await callModel(req.messages, controller.signal, s.profileId);
        let json;
        try {
            json = extractJson(raw);
        } catch (e) {
            const salvaged = salvageArray(raw, 'fics');
            if (!salvaged.length) throw e;
            json = { fics: salvaged };
            toastr.info('응답이 중간에 끊겨서, 완성된 작품만 가져왔어요.');
        }
        const arr = Array.isArray(json) ? json : (Array.isArray(json?.fics) ? json.fics : (Array.isArray(json?.works) ? json.works : null));
        if (!arr?.length) throw new Error('응답에서 팬픽 목록을 찾지 못했어요.');
        if (currentChatId() !== chatId) {
            toastr.warning('만드는 동안 채팅이 바뀌어서 결과를 저장하지 않았어요.');
            return;
        }
        made = arr.map(o => normFic(o, site, mode, req.lang, req.sameCall ? req.translation : '')).filter(f => f.title);
        if (!made.length) throw new Error('응답에 제목이 있는 작품이 없었어요.');
        const st = getChatStore();
        const fandom = String(json?.fandom ?? '').trim();
        if (mode === 'work' && !st.fandom && fandom) st.fandom = fandom.slice(0, 200);
        st.lists[site] = [...made, ...(st.lists[site] ?? [])];
        await saveChatStoreNow();
    } catch (e) {
        if (e?.name === 'AbortError') toastr.info('생성을 멈췄어요.');
        else {
            console.error(`[${MODULE}] list generation failed`, e);
            toastr.error(esc(e?.message ?? e), '팬픽 목록을 만들지 못했어요', { timeOut: 8000 });
        }
    } finally {
        busy = null;
        renderBar();
        renderList();
    }
    if (made.length && req?.translation && !req.sameCall) await translateFics(site, made.map(f => f.id));
}

/** Translates title, summary and tags of the given fics (or every untranslated one of the open page) with the translation connection. */
async function translateFics(site, ids = null) {
    if (busy) return;
    const s = getSettings();
    const translation = resolvedTranslation();
    if (!translation) { toastr.info('번역할 언어를 먼저 골라 주세요 (⚙ 설정 → 번역).'); return; }
    if (!hasChat()) return;
    const chatId = currentChatId();
    const st = getChatStore();
    const pool = (st.lists[site] ?? []).filter(f => (ids ? ids.includes(f.id) : f.mode === selMode && f.trLang !== translation));
    if (!pool.length) return;
    const controller = new AbortController();
    busy = { controller, chatId, site, mode: selMode, what: 'translate' };
    renderBar();
    renderList();
    let done = 0;
    try {
        for (let i = 0; i < pool.length; i += 8) {
            const batch = pool.slice(i, i + 8);
            const items = [];
            const where = [];
            for (const f of batch) {
                items.push({ id: items.length, text: f.title }); where.push([f, 'title']);
                if (f.summary) { items.push({ id: items.length, text: f.summary }); where.push([f, 'summary']); }
                f.tags.forEach((t, k) => { items.push({ id: items.length, text: t }); where.push([f, 'tag', k]); });
            }
            const messages = [
                { role: 'system', content: PROMPTS.translate_system },
                { role: 'user', content: `${fillTpl(PROMPTS.translate, { translation })}\n\n${JSON.stringify({ items })}` },
            ];
            const conn = s.translateConn === 'main' ? '' : s.translateConn;
            const raw = await callModel(messages, controller.signal, conn, s.translateModel);
            let json;
            try { json = extractJson(raw); } catch { json = { items: salvageArray(raw, 'items') }; }
            const got = Array.isArray(json?.items) ? json.items : (Array.isArray(json) ? json : []);
            if (!got.length) throw new Error('번역 응답에서 결과를 찾지 못했어요.');
            if (currentChatId() !== chatId) { toastr.warning('번역하는 동안 채팅이 바뀌어서 결과를 저장하지 않았어요.'); return; }
            const byId = new Map(got.map(x => [Number(x?.id), String(x?.text ?? '').trim()]));
            for (const f of batch) { f.tags_tr = f.tags.map(() => ''); }
            where.forEach(([f, field, k], n) => {
                const t = byId.get(n) ?? '';
                if (field === 'title') f.title_tr = t.slice(0, 300);
                else if (field === 'summary') f.summary_tr = t.slice(0, 3000);
                else f.tags_tr[k] = t.slice(0, 120);
            });
            for (const f of batch) {
                if (!f.tags_tr.some(Boolean)) f.tags_tr = [];
                f.trLang = translation;
            }
            done += batch.length;
            saveChatStoreSoon();
            renderList();
        }
        await saveChatStoreNow();
    } catch (e) {
        if (e?.name === 'AbortError') toastr.info('번역을 멈췄어요.');
        else {
            console.error(`[${MODULE}] translation failed`, e);
            toastr.error(esc(e?.message ?? e), done ? `${done}편까지 번역했어요` : '번역하지 못했어요', { timeOut: 8000 });
        }
    } finally {
        busy = null;
        renderBar();
        renderList();
    }
}

// ---------------------------------------------------------------------------
// Site pages
// ---------------------------------------------------------------------------
const AO3_RATING = { G: 'General Audiences', T: 'Teen And Up Audiences', M: 'Mature', E: 'Explicit', NR: 'Not Rated' };
const AO3_WARNING = {
    none: 'No Archive Warnings Apply',
    unwarned: 'Creator Chose Not To Use Archive Warnings',
    violence: 'Graphic Depictions Of Violence',
    death: 'Major Character Death',
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const num = (n) => Number(n || 0).toLocaleString('en-US');
const pad2 = (n) => String(n).padStart(2, '0');

function fmtDate(ts, style) {
    const d = new Date(ts || Date.now());
    const y = d.getFullYear(); const m = d.getMonth() + 1; const day = d.getDate();
    switch (style) {
        case 'ao3': return `${pad2(day)} ${MONTHS[m - 1]} ${y}`;
        case 'lofter': return y === new Date().getFullYear() ? `${pad2(m)}-${pad2(day)}` : `${y}-${pad2(m)}-${pad2(day)}`;
        case 'pixiv': return `${y}年${m}月${day}日 ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
        default: return `${y}.${pad2(m)}.${pad2(day)}`;
    }
}

/** Shown text of a field: the translation, the original, or both (per the 번역 표시 setting). */
function shown(f, field, { block = false } = {}) {
    const orig = String(f[field] ?? '');
    const tr = String(f[`${field}_tr`] ?? '');
    const br = (t) => esc(t).replace(/\n/g, '<br>');
    if (!tr || tr === orig) return br(orig);
    if (getSettings().trDisplay === 'both') {
        return block ? `${br(orig)}<div class="stff-tr">${br(tr)}</div>` : `${br(orig)} <span class="stff-tr-inline">${br(tr)}</span>`;
    }
    return `<span title="${esc(orig)}">${br(tr)}</span>`;
}

function shownTag(f, i) {
    const orig = f.tags[i];
    const tr = f.tags_tr?.[i];
    if (!tr || tr === orig) return esc(orig);
    if (getSettings().trDisplay === 'both') return `${esc(orig)} <span class="stff-tr-inline">(${esc(tr)})</span>`;
    return `<span title="${esc(orig)}">${esc(tr)}</span>`;
}

function coverStyle(f) {
    const h = hashStr(f.title + f.author);
    const a = h % 360;
    const b = (a + 40 + (h >> 9) % 80) % 360;
    return `background: linear-gradient(135deg, hsl(${a} 55% 62%), hsl(${b} 50% 42%));`;
}

function delBtn(f) {
    return `<button class="stff-del" data-act="del" data-id="${esc(f.id)}" title="이 작품 지우기"><i class="fa-solid fa-xmark"></i></button>`;
}

function fandomName(st) {
    return st?.fandom?.trim() || '';
}

// ---- AO3 -------------------------------------------------------------------
function ao3Squares(f) {
    const ratingCls = { G: 'g', T: 't', M: 'm', E: 'e', NR: 'nr' }[f.rating];
    const cat = f.category.length > 1 ? 'multi' : ({ 'F/F': 'ff', 'F/M': 'fm', Gen: 'gen', 'M/M': 'mm', Multi: 'multi', Other: 'other' }[f.category[0]] ?? 'none');
    const catLabel = f.category.length ? f.category.join(', ') : 'No category';
    const warn = f.warnings.includes('none') ? 'none' : (f.warnings.includes('unwarned') && f.warnings.length === 1 ? 'unwarned' : 'yes');
    const complete = f.status === 'complete';
    return `<ul class="stff-ao3-req">
        <li class="r-${ratingCls}" title="${esc(AO3_RATING[f.rating])}">${esc(f.rating === 'NR' ? '' : f.rating)}</li>
        <li class="c-${cat}" title="${esc(catLabel)}"></li>
        <li class="w-${warn}" title="${esc(f.warnings.map(w => AO3_WARNING[w]).join(', '))}">${warn === 'yes' ? '!' : (warn === 'unwarned' ? '?' : '')}</li>
        <li class="s-${complete ? 'done' : 'wip'}" title="${complete ? 'Complete Work' : 'Work in Progress'}">${complete ? '✓' : ''}</li>
    </ul>`;
}

function renderAo3(f) {
    const tag = (t) => `<li><a>${t}</a></li>`;
    const warnTags = f.warnings.map(w => `<li class="warn"><strong><a>${esc(AO3_WARNING[w])}</a></strong></li>`).join('');
    const rels = f.relationships.map(r => tag(esc(r))).join('');
    const chars = f.characters.map(r => tag(esc(r))).join('');
    const free = f.tags.map((_, i) => tag(shownTag(f, i))).join('');
    const chapters = `${f.chapters}/${f.total || '?'}`;
    const language = f.lang || SITES.ao3.lang;
    return `<li class="stff-ao3-work">
        ${delBtn(f)}
        <div class="stff-ao3-head">
            ${ao3Squares(f)}
            <h4 class="stff-ao3-heading"><a class="stff-ao3-title">${shown(f, 'title')}</a> by <a class="stff-ao3-author">${esc(f.author)}</a></h4>
            <h5 class="stff-ao3-fandoms"><a>${esc(f.fandom || 'Original Work')}</a></h5>
            <p class="stff-ao3-date">${fmtDate(f.stats.updated, 'ao3')}</p>
        </div>
        <ul class="stff-ao3-tags">${warnTags}${rels}${chars}${free}</ul>
        ${f.summary ? `<blockquote class="stff-ao3-summary">${shown(f, 'summary', { block: true })}</blockquote>` : ''}
        ${f.series ? `<h6 class="stff-ao3-series">Part ${Math.max(1, (hashStr(f.id) % 4) + 1)} of <a>${esc(f.series)}</a></h6>` : ''}
        <dl class="stff-ao3-stats">
            <dt>Language:</dt><dd>${esc(language)}</dd>
            <dt>Words:</dt><dd>${num(f.length)}</dd>
            <dt>Chapters:</dt><dd>${chapters}</dd>
            ${f.stats.comments ? `<dt>Comments:</dt><dd><a>${num(f.stats.comments)}</a></dd>` : ''}
            <dt>Kudos:</dt><dd><a>${num(f.stats.likes)}</a></dd>
            ${f.stats.bookmarks ? `<dt>Bookmarks:</dt><dd><a>${num(f.stats.bookmarks)}</a></dd>` : ''}
            <dt>Hits:</dt><dd>${num(f.stats.views)}</dd>
        </dl>
    </li>`;
}

function ao3Page(fics, st, loading) {
    const fandom = selMode === 'work' ? fandomName(st) : '';
    const heading = `${num(fics.length)} Work${fics.length === 1 ? '' : 's'}${fandom ? ` in <a>${esc(fandom)}</a>` : ''}`;
    return `<div class="stff-ao3">
        <div class="stff-ao3-banner"><span class="stff-ao3-logo">Archive of Our Own</span><span class="stff-ao3-beta">beta</span></div>
        <div class="stff-ao3-nav"><span>Fandoms</span><span>Browse</span><span>Search</span><span>About</span></div>
        <div class="stff-ao3-main">
            <h2 class="stff-ao3-h2">${heading}</h2>
            ${loading}
            <ol class="stff-ao3-list">${fics.map(renderAo3).join('')}</ol>
        </div>
    </div>`;
}

// ---- LOFTER ----------------------------------------------------------------
function renderLofter(f) {
    const tags = [f.fandom, ...f.relationships].filter(Boolean).map(t => `<span>#${esc(t)}</span>`).join('')
        + f.tags.map((_, i) => `<span>#${shownTag(f, i)}</span>`).join('');
    const heat = f.stats.likes + f.stats.recommends + f.stats.comments;
    const coll = f.kind === 'series' || f.series
        ? `<div class="stff-lof-coll"><i class="fa-solid fa-layer-group"></i> 合集 · ${esc(f.series || f.title)} <span>${f.status === 'complete' ? `已完结 · 共${f.chapters}篇` : `更新至第${f.chapters}篇`}</span></div>`
        : '';
    return `<div class="stff-lof-card">
        ${delBtn(f)}
        <div class="stff-lof-user">
            <span class="stff-lof-avatar" style="${coverStyle({ title: f.author, author: '' })}">${esc(Array.from(f.author)[0] ?? '?')}</span>
            <span class="stff-lof-name">${esc(f.author)}</span>
            <span class="stff-lof-time">${fmtDate(f.stats.updated, 'lofter')}</span>
        </div>
        <div class="stff-lof-title">${shown(f, 'title')}</div>
        ${f.summary ? `<div class="stff-lof-text">${shown(f, 'summary', { block: true })}</div>` : ''}
        ${coll}
        <div class="stff-lof-tags">${tags}</div>
        <div class="stff-lof-foot">
            <span>热度 ${num(heat)}</span>
            <span class="stff-lof-icons"><i class="fa-regular fa-comment"></i> ${num(f.stats.comments)} <i class="fa-solid fa-share-nodes"></i> ${num(f.stats.recommends)} <i class="fa-regular fa-heart"></i> ${num(f.stats.likes)}</span>
        </div>
    </div>`;
}

function lofterPage(fics, st, loading) {
    const fandom = selMode === 'work' ? fandomName(st) : '';
    return `<div class="stff-lof">
        <div class="stff-lof-top"><span class="stff-lof-logo">LOFTER</span><span class="stff-lof-search"><i class="fa-solid fa-magnifying-glass"></i> ${esc(fandom || '同人')}</span></div>
        ${fandom ? `<div class="stff-lof-taghead"><b>#${esc(fandom)}</b><span>${num(fics.length)} 篇内容</span></div>` : ''}
        <div class="stff-lof-tabs"><span class="on">最新</span><span>热门</span><span>文章</span></div>
        ${loading}
        <div class="stff-lof-list">${fics.map(renderLofter).join('')}</div>
    </div>`;
}

// ---- Postype ---------------------------------------------------------------
function renderPostype(f) {
    const tags = [f.fandom, ...f.relationships].filter(Boolean).map(t => `<span>#${esc(t)}</span>`).join('')
        + f.tags.map((_, i) => `<span>#${shownTag(f, i)}</span>`).join('');
    const adult = f.rating === 'E';
    return `<div class="stff-pt-card">
        ${delBtn(f)}
        <div class="stff-pt-body">
            ${f.series ? `<div class="stff-pt-series">${esc(f.series)} · ${f.chapters}화${f.status === 'complete' ? ' (완결)' : ''}</div>` : ''}
            <div class="stff-pt-title">${adult ? '<span class="stff-pt-adult">성인</span>' : ''}${shown(f, 'title')}</div>
            ${f.summary ? `<div class="stff-pt-sub">${shown(f, 'summary', { block: true })}</div>` : ''}
            ${f.paid ? `<div class="stff-pt-paid"><i class="fa-solid fa-lock"></i> 이 아래로 유료 포스트예요 · <b>${num(f.stats.price)} P</b></div>` : ''}
            <div class="stff-pt-tags">${tags}</div>
            <div class="stff-pt-meta">
                <span class="stff-pt-ch"><span class="stff-pt-chav" style="${coverStyle({ title: f.author, author: 'x' })}"></span>${esc(f.author)}</span>
                <span>${fmtDate(f.stats.updated)}</span>
                <span><i class="fa-regular fa-heart"></i> ${num(f.stats.likes)}</span>
                <span><i class="fa-regular fa-comment"></i> ${num(f.stats.comments)}</span>
            </div>
        </div>
        <div class="stff-pt-thumb" style="${coverStyle(f)}"><span>${esc(truncate(f.title, 18))}</span></div>
    </div>`;
}

function postypePage(fics, st, loading) {
    const fandom = selMode === 'work' ? fandomName(st) : '';
    return `<div class="stff-pt">
        <div class="stff-pt-top"><span class="stff-pt-logo">POSTYPE</span><span class="stff-pt-search"><i class="fa-solid fa-magnifying-glass"></i> ${esc(fandom ? `#${fandom}` : '2차 창작')}</span></div>
        <div class="stff-pt-tabs"><span class="on">포스트</span><span>시리즈</span><span>채널</span></div>
        ${fandom ? `<div class="stff-pt-count">#${esc(fandom)} 포스트 ${num(fics.length)}개</div>` : ''}
        ${loading}
        <div class="stff-pt-list">${fics.map(renderPostype).join('')}</div>
    </div>`;
}

// ---- pixiv -----------------------------------------------------------------
function renderPixiv(f) {
    const tags = [f.fandom, ...f.relationships].filter(Boolean).map(t => `<span>#${esc(t)}</span>`).join('')
        + f.tags.map((_, i) => `<span>#${shownTag(f, i)}</span>`).join('');
    const minutes = Math.max(1, Math.round(f.length / 500));
    const r18 = f.rating === 'E' ? '<span class="stff-px-r18">R-18</span>' : '';
    return `<div class="stff-px-card">
        ${delBtn(f)}
        <div class="stff-px-cover" style="${coverStyle(f)}">
            ${r18}
            <span class="stff-px-covertitle">${esc(truncate(f.title, 24))}</span>
            ${f.series ? `<span class="stff-px-coverseries"><i class="fa-solid fa-book"></i> ${f.chapters}</span>` : ''}
        </div>
        <div class="stff-px-main">
            ${f.series ? `<div class="stff-px-series"><i class="fa-solid fa-book"></i> ${esc(f.series)} #${f.chapters}</div>` : ''}
            <div class="stff-px-title">${shown(f, 'title')}</div>
            <div class="stff-px-author"><span class="stff-px-av" style="${coverStyle({ title: f.author, author: 'p' })}"></span>${esc(f.author)}</div>
            <div class="stff-px-len">${num(f.length)}文字 · 約${minutes}分</div>
            <div class="stff-px-tags">${tags}</div>
            ${f.summary ? `<div class="stff-px-caption">${shown(f, 'summary', { block: true })}</div>` : ''}
            <div class="stff-px-stats">
                <span><i class="fa-solid fa-face-smile"></i> ${num(f.stats.likes)}</span>
                <span><i class="fa-solid fa-heart"></i> ${num(f.stats.bookmarks)}</span>
                <span><i class="fa-solid fa-eye"></i> ${num(f.stats.views)}</span>
                <span class="stff-px-date">${fmtDate(f.stats.updated, 'pixiv')}</span>
            </div>
        </div>
    </div>`;
}

function pixivPage(fics, st, loading) {
    const fandom = selMode === 'work' ? fandomName(st) : '';
    return `<div class="stff-px">
        <div class="stff-px-top"><span class="stff-px-logo">pixiv</span><span class="stff-px-search"><i class="fa-solid fa-magnifying-glass"></i> ${esc(fandom || '小説')}</span></div>
        <div class="stff-px-tabs"><span>トップ</span><span>イラスト</span><span>マンガ</span><span class="on">小説</span></div>
        ${fandom ? `<div class="stff-px-head"><b>${esc(fandom)}</b>の小説 <span>${num(fics.length)}件</span></div>` : ''}
        ${loading}
        <div class="stff-px-list">${fics.map(renderPixiv).join('')}</div>
    </div>`;
}

// ---- Joara -----------------------------------------------------------------
function renderJoara(f) {
    const tags = f.tags.map((_, i) => `<span>#${shownTag(f, i)}</span>`).join('');
    const status = f.status === 'complete' ? '<span class="stff-jr-done">완결</span>' : f.status === 'abandoned' ? '<span class="stff-jr-stop">연재중단</span>' : '<span class="stff-jr-on">연재중</span>';
    return `<div class="stff-jr-row">
        ${delBtn(f)}
        <div class="stff-jr-cover" style="${coverStyle(f)}"><span>${esc(truncate(f.title, 20))}</span>${f.rating === 'E' ? '<b class="stff-jr-19">19</b>' : ''}</div>
        <div class="stff-jr-info">
            <div class="stff-jr-badges"><span class="stff-jr-parody">패러디</span>${f.genre ? `<span>${esc(f.genre)}</span>` : ''}${status}</div>
            <div class="stff-jr-title">${shown(f, 'title')}</div>
            <div class="stff-jr-author">${esc(f.author)}${f.fandom ? ` · <span class="stff-jr-orig">원작 ${esc(f.fandom)}</span>` : ''}</div>
            ${f.summary ? `<div class="stff-jr-intro">${shown(f, 'summary', { block: true })}</div>` : ''}
            ${tags ? `<div class="stff-jr-tags">${tags}</div>` : ''}
            <div class="stff-jr-stats">
                <span>총 ${num(f.chapters)}회</span>
                <span>조회 ${num(f.stats.views)}</span>
                <span>선호 ${num(f.stats.bookmarks)}</span>
                <span>추천 ${num(f.stats.likes)}</span>
                <span>최근 ${fmtDate(f.stats.updated)}</span>
            </div>
        </div>
    </div>`;
}

function joaraPage(fics, st, loading) {
    const fandom = selMode === 'work' ? fandomName(st) : '';
    return `<div class="stff-jr">
        <div class="stff-jr-top"><span class="stff-jr-logo">JOARA</span><span class="stff-jr-search"><i class="fa-solid fa-magnifying-glass"></i> ${esc(fandom || '패러디')}</span></div>
        <div class="stff-jr-tabs"><span>노블레스</span><span>프리미엄</span><span class="on">패러디</span><span>일반연재</span></div>
        <div class="stff-jr-head">패러디${fandom ? ` · ${esc(fandom)}` : ''} <span>작품 ${num(fics.length)}개</span></div>
        ${loading}
        <div class="stff-jr-list">${fics.map(renderJoara).join('')}</div>
    </div>`;
}

const SITE_PAGES = { ao3: ao3Page, lofter: lofterPage, postype: postypePage, pixiv: pixivPage, joara: joaraPage };

// ---------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------
let selSite = 'ao3';
let selMode = 'work';
let view = 'list';         // list | settings | wi
let apiEdit = null;        // null | { id } ('' = new)
let apiTesting = false;
const apiModelCache = new Map();
let wiOpenBooks = new Set();
let wiFilter = '';

const $id = (id) => document.getElementById(id);

function isOpen() {
    return $id('stff_overlay')?.classList.contains('open');
}

function buildOverlay() {
    if ($id('stff_overlay')) return;
    const siteBtns = Object.entries(SITES).map(([id, si]) => `<button class="stff-site" data-site="${id}">${esc(si.label)}</button>`).join('');
    document.body.insertAdjacentHTML('beforeend', `
    <div id="stff_overlay" class="stff-overlay">
        <div class="stff-window" role="dialog" aria-label="팬픽 피드">
            <div class="stff-top">
                <b class="stff-brand"><i class="fa-solid fa-book-open"></i> 팬픽</b>
                <div class="stff-sites">${siteBtns}</div>
                <div class="stff-topbtns">
                    <button data-act="settings" title="설정"><i class="fa-solid fa-gear"></i></button>
                    <button data-act="close" title="닫기"><i class="fa-solid fa-xmark"></i></button>
                </div>
            </div>
            <div class="stff-bar" id="stff_bar"></div>
            <div class="stff-body" id="stff_body"></div>
        </div>
    </div>`);
    const ov = $id('stff_overlay');
    ov.addEventListener('click', onClick);
    ov.addEventListener('change', onChange);
    ov.addEventListener('input', onInput);
    // <details> sections remember whether they are open across re-renders ('toggle' does not bubble)
    ov.addEventListener('toggle', (e) => {
        const d = e.target;
        if (!d?.dataset?.sec) return;
        if (d.open) secOpen.add(d.dataset.sec); else secOpen.delete(d.dataset.sec);
    }, true);
    ov.addEventListener('mousedown', (e) => { if (e.target === ov) ov.dataset.downOutside = '1'; else delete ov.dataset.downOutside; });
    ov.addEventListener('click', (e) => { if (e.target === ov && ov.dataset.downOutside) closePanel(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && isOpen() && !document.querySelector('.popup[open], dialog[open]')) closePanel(); });
}

function openPanel() {
    buildOverlay();
    const s = getSettings();
    selSite = s.lastSite;
    selMode = s.lastMode;
    view = 'list';
    $id('stff_overlay').classList.add('open');
    renderAll();
}

function closePanel() {
    $id('stff_overlay')?.classList.remove('open');
    apiEdit = null;
}

function renderAll() {
    if (!$id('stff_overlay')) return;
    document.querySelectorAll('#stff_overlay .stff-site').forEach(b => b.classList.toggle('on', b.dataset.site === selSite && view === 'list'));
    renderBar();
    if (view === 'settings') renderSettings();
    else if (view === 'wi') renderWorldInfo();
    else renderList();
}

function renderBar() {
    const bar = $id('stff_bar');
    if (!bar) return;
    if (view !== 'list') {
        const title = view === 'wi' ? '참고할 월드 인포 (이 채팅)' : '설정';
        bar.innerHTML = `<button data-act="${view === 'wi' ? 'settings' : 'back'}"><i class="fa-solid fa-arrow-left"></i> 돌아가기</button><span class="stff-bar-title">${title}</span>`;
        return;
    }
    const s = getSettings();
    const st = hasChat() ? getChatStore() : null;
    const count = st ? (st.lists[selSite] ?? []).filter(f => f.mode === selMode).length : 0;
    const translation = resolvedTranslation();
    const untranslated = st && translation ? (st.lists[selSite] ?? []).filter(f => f.mode === selMode && f.trLang !== translation).length : 0;
    const counts = [3, 5, 8, 10, 15];
    const cur = clampInt(s.listCount, 1, 15, 5);
    if (!counts.includes(cur)) counts.push(cur);
    counts.sort((a, b) => a - b);
    bar.innerHTML = `
        <select id="stff_mode" title="${esc(MODES[selMode].hint)}">${Object.entries(MODES).map(([k, m]) => `<option value="${k}" ${k === selMode ? 'selected' : ''}>${m.label}</option>`).join('')}</select>
        <select id="stff_count" title="한 번에 만들 작품 수">${counts.map(n => `<option value="${n}" ${n === cur ? 'selected' : ''}>${n}편</option>`).join('')}</select>
        ${busy
            ? `<button class="stff-primary" data-act="stop"><i class="fa-solid fa-stop"></i> 중지</button><span class="stff-bar-info"><i class="fa-solid fa-spinner fa-spin"></i> ${busy.what === 'translate' ? '번역 중' : '만드는 중'}</span>`
            : `<button class="stff-primary" data-act="generate" ${hasChat() ? '' : 'disabled'}><i class="fa-solid fa-wand-magic-sparkles"></i> 목록 생성</button>`}
        <span class="stff-bar-gap"></span>
        ${!busy && untranslated ? `<button data-act="translate" title="번역 안 된 작품 ${untranslated}편 번역"><i class="fa-solid fa-language"></i> 번역 ${untranslated}</button>` : ''}
        <span class="stff-bar-info" title="${esc(MODES[selMode].hint)}">${count}편</span>
        ${count && !busy ? '<button data-act="clear" title="이 사이트·모드의 목록 비우기"><i class="fa-solid fa-trash-can"></i></button>' : ''}`;
}

function renderList() {
    if (view !== 'list') return;
    const body = $id('stff_body');
    if (!body) return;
    if (!hasChat()) {
        body.innerHTML = '<div class="stff-empty">채팅을 열면 그 채팅의 팬픽 목록이 여기에 나와요.</div>';
        return;
    }
    const st = getChatStore();
    const fics = (st.lists[selSite] ?? []).filter(f => f.mode === selMode);
    const loading = busy && busy.what === 'list' && busy.site === selSite && busy.mode === selMode
        ? '<div class="stff-loading"><i class="fa-solid fa-spinner fa-spin"></i> 팬들이 글을 올리는 중…</div>'
        : '';
    const empty = !fics.length && !loading
        ? `<div class="stff-page-empty">아직 목록이 없어요.<br>위의 <b>목록 생성</b>을 누르면 ${esc(MODES[selMode].hint)} 목록을 만들어요.</div>`
        : '';
    const scroll = body.scrollTop;
    body.innerHTML = `<div class="stff-page stff-site-${selSite}">${SITE_PAGES[selSite](fics, st, loading + empty)}</div>`;
    body.scrollTop = scroll;
}

// ---- settings view ---------------------------------------------------------
function langOptions(cur, firstLabel, firstValue) {
    return `<option value="${firstValue}" ${cur === firstValue ? 'selected' : ''}>${firstLabel}</option>
        ${LANGUAGES.map(([v, l]) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${l}</option>`).join('')}
        <option value="custom" ${cur === 'custom' ? 'selected' : ''}>직접 입력</option>`;
}

function modelPickerHtml(cls, key, current) {
    const ids = apiModelCache.get(key) ?? [];
    if (!ids.length) return `<div class="stff-modelpick" data-key="${esc(key)}"></div>`;
    return `<div class="stff-modelpick" data-key="${esc(key)}">
        <select class="${cls}">
            <option value="">▼ 불러온 모델에서 고르기 (${ids.length}개)</option>
            ${ids.map(m => `<option value="${esc(m)}" ${m === current ? 'selected' : ''}>${esc(m)}</option>`).join('')}
        </select>
    </div>`;
}

function apiFormHtml() {
    const a = apiEdit?.id ? customApis().find(x => x.id === apiEdit.id) : null;
    const kind = a?.kind ?? 'openai';
    return `<div class="stff-api-form" data-id="${esc(a?.id ?? '')}">
        <b>${a ? 'API 수정' : '새 API 추가'}</b>
        <input class="stff-af-name" type="text" maxlength="40" placeholder="이름 (예: 내 프록시, OpenAI)" value="${esc(a?.name ?? '')}">
        <select class="stff-af-kind">${Object.entries(API_KINDS).map(([k, v]) => `<option value="${k}" ${k === kind ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select>
        <p class="stff-hint stff-af-kindhint">${esc(API_KINDS[kind].hint)}</p>
        <div class="stff-af-vertex ${kind === 'vertex' ? '' : 'stff-hide'}">
            <select class="stff-af-vxmode">${Object.entries(VERTEX_MODES).map(([k, v]) => `<option value="${k}" ${k === (a?.vxMode ?? 'express') ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>
            <div class="stff-row">
                <input class="stff-af-vxregion" type="text" maxlength="40" placeholder="리전 (기본 us-central1, global도 돼요)" value="${esc(a?.vxRegion ?? '')}">
                <input class="stff-af-vxproject" type="text" maxlength="64" placeholder="프로젝트 ID (Express, 선택)" value="${esc(a?.vxProject ?? '')}">
            </div>
        </div>
        <input class="stff-af-url ${kind === 'vertex' && (a?.vxMode ?? 'express') !== 'proxy' ? 'stff-hide' : ''}" type="url" maxlength="500" placeholder="${esc(API_KINDS[kind].example)}" value="${esc(a?.url ?? '')}">
        <div class="stff-row stff-af-keyrow ${kind === 'vertex' && (a?.vxMode ?? 'express') !== 'proxy' ? 'stff-hide' : ''}">
            <input class="stff-af-key" type="password" autocomplete="off" maxlength="500" placeholder="API 키 / 프록시 비밀번호 (없으면 비워 두기)" value="${esc(a?.key ?? '')}">
            <button data-act="af-eye" title="키 보기/숨기기"><i class="fa-solid fa-eye"></i></button>
        </div>
        <div class="stff-row">
            <input class="stff-af-model" type="text" maxlength="200" placeholder="모델 이름 (예: gpt-4o-mini)" value="${esc(a?.model ?? '')}">
            <button data-act="af-models"><i class="fa-solid fa-list"></i> 목록 불러오기</button>
        </div>
        ${modelPickerHtml('stff-af-modelsel', a ? `api:${a.id}` : 'form', a?.model)}
        <p class="stff-hint">키는 실리태번 설정 파일(settings.json)에 저장되고, 요청은 실리태번 서버를 거쳐 그 주소로 가요. 설정 파일을 다른 사람과 공유하지 마세요.</p>
        <div class="stff-row stff-right">
            <span class="stff-af-result"></span>
            <button data-act="af-test"><i class="fa-solid fa-plug-circle-check"></i> 테스트</button>
            <button data-act="af-cancel">취소</button>
            <button class="stff-primary" data-act="af-save"><i class="fa-solid fa-floppy-disk"></i> 저장</button>
        </div>
    </div>`;
}

function modelRowHtml(which) {
    const s = getSettings();
    if (which === 'gen') {
        const conn = resolveConnection(s.profileId);
        if (conn.type !== 'profile' || !conn.profile) return '';
        const key = `p:${conn.profile.id}`;
        const cur = String(s.modelOverrides[conn.profile.id] ?? '');
        return `<label>모델 <small>비워 두면 프로필의 모델 (${esc(conn.profile.model || '기본')})</small></label>
            <div class="stff-row">
                <input id="stff_s_genmodel" type="text" maxlength="200" placeholder="${esc(conn.profile.model || '모델 이름')}" value="${esc(cur)}">
                <button data-act="gen-models"><i class="fa-solid fa-list"></i> 목록 불러오기</button>
            </div>${modelPickerHtml('stff-genmodelsel', key, cur || conn.profile.model)}`;
    }
    if (!s.translateConn || s.translateConn === 'main') return '';
    const conn = resolveConnection(s.translateConn);
    if ((conn.type === 'api' && !conn.api) || (conn.type === 'profile' && !conn.profile)) return '';
    const key = conn.type === 'api' ? `api:${conn.api.id}` : `p:${conn.profile.id}`;
    const def = conn.type === 'api' ? conn.api.model : (String(s.modelOverrides[conn.profile.id] ?? '').trim() || conn.profile.model || '');
    return `<label>번역 모델 <small>비워 두면 ${def ? `그 연결의 모델 (${esc(def)})` : '그 연결의 기본 모델'}</small></label>
        <div class="stff-row">
            <input id="stff_s_trmodel" type="text" maxlength="200" placeholder="${esc(def || '모델 이름')}" value="${esc(s.translateModel ?? '')}">
            <button data-act="tr-models"><i class="fa-solid fa-list"></i> 목록 불러오기</button>
        </div>${modelPickerHtml('stff-trmodelsel', key, s.translateModel || def)}`;
}

function section(id, title, inner) {
    return `<details class="stff-sec" data-sec="${id}" ${secOpen.has(id) ? 'open' : ''}><summary>${title}</summary><div class="stff-sec-body">${inner}</div></details>`;
}

const secOpen = new Set(['conn']);

function presetSectionHtml() {
    const s = getSettings();
    const names = presetNames();
    const cur = String(s.presetSource ?? 'current');
    const curName = currentPresetName();
    const choice = presetChoice();
    const blocks = readPresetBlocks(choice);
    const picks = choice ? presetPicks(choice.key) : new Set();
    let list = '';
    if (choice && !blocks) list = '<p class="stff-hint">이 프리셋을 찾지 못했어요.</p>';
    else if (choice) {
        const rows = blocks.map(b => {
            if (b.history) return '<div class="stff-pre-divider">— 채팅 기록 자리 (여기부터 아래 토글은 요청 뒤쪽에 들어가요) —</div>';
            const empty = !b.content.trim();
            return `<label class="stff-check stff-pre-item ${empty ? 'empty' : ''}">
                <input type="checkbox" class="stff-pre-check" data-id="${esc(b.id)}" ${picks.has(b.id) ? 'checked' : ''} ${empty ? 'disabled' : ''}>
                <span><b>${esc(b.name)}</b> <small>${b.enabled ? '프리셋에서 켜짐' : '프리셋에서 꺼짐'} · ${esc(b.role)}${b.absolute ? ` · 깊이 ${b.depth}` : ''}${empty ? ' · 내용 없음' : ''}</small>
                ${empty ? '' : `<small class="stff-pre-preview">${esc(truncate(b.content.replace(/\s+/g, ' '), 110))}</small>`}</span>
            </label>`;
        }).join('');
        list = `<div class="stff-row">
                <button data-act="pre-enabled">프리셋에서 켜진 것 모두</button>
                <button data-act="pre-none">모두 해제</button>
                <span class="stff-hint">${picks.size}개 고름</span>
            </div>
            <div class="stff-pre-list">${rows || '<p class="stff-hint">토글이 없어요.</p>'}</div>`;
    }
    return `<label>프리셋</label>
        <select id="stff_s_preset">
            <option value="off" ${cur === 'off' ? 'selected' : ''}>(쓰지 않음)</option>
            <option value="current" ${cur === 'current' ? 'selected' : ''}>지금 쓰는 프리셋${curName ? ` (${esc(curName)})` : ''}</option>
            ${names.map(n => `<option value="name:${esc(n)}" ${cur === `name:${n}` ? 'selected' : ''}>${esc(n)}</option>`).join('')}
        </select>
        <p class="stff-hint">고른 토글만 목록 생성 요청에 들어가요. 실리태번 본편의 켜짐/꺼짐은 바뀌지 않아요. {{user}}, {{char}}, {{getvar::…}} 같은 매크로와 프롬프트 템플릿(EJS) 확장의 &lt;% %&gt;, 주점 도우미의 {{get_message_variable::…}}도 생성할 때 풀어서 넣어요. 롤플레이 답변 형식·상태창·사고 과정 토글은 목록 생성과 부딪칠 수 있으니 빼는 게 좋아요.</p>
        ${list}`;
}

function slopSectionHtml() {
    const s = getSettings();
    const { banned, globalCount, charCount, charName } = slopKillerPhrases();
    const count = `저장된 금지어 ${banned.length}개 (전체 ${globalCount}개${charName ? ` + ${esc(charName)} ${charCount}개` : ''})`;
    return `<label class="stff-check"><input type="checkbox" data-set="useSlopKiller" ${s.useSlopKiller ? 'checked' : ''}><span>목록·본문을 만들 때 Slop-killer 금지어 목록 반영</span></label>
        <p class="stff-hint">${count}. 고르면 이 금지어를 피해서 쓰게 해요. 고르지 않으면 Slop-killer의 금지어 목록이나 다른 설정은 생성에 전혀 들어가지 않아요.</p>`;
}

async function memoryListHtml() {
    const slots = await extMemorySlots();
    if (!slots.length) return '<p class="stff-hint">지금은 다른 확장이 넣은 기억이 없어요. 본 채팅에서 답변을 한 번 받으면 (기억 확장이 작동하면) 여기에 나타나요.</p>';
    return slots.map(x => `<label class="stff-check"><input type="checkbox" class="stff-mem-check" data-key="${esc(x.key)}" ${x.on ? 'checked' : ''}><span><b>${esc(x.label)}</b> <small>${esc(truncate(x.text.replace(/\s+/g, ' '), 90))} · ${x.text.length.toLocaleString()}자</small></span></label>`).join('');
}

async function renderSettings() {
    const body = $id('stff_body');
    if (!body || view !== 'settings') return;
    const s = getSettings();
    const st = hasChat() ? getChatStore() : null;
    const conn = resolveConnection(s.profileId);
    const apis = customApis();
    const slopInstalled = await slopKillerInstalled(true);
    if (view !== 'settings') return;

    const connHtml = `
        <label>팬픽 목록을 만들 연결</label>
        <select id="stff_s_conn">${connOptionsHtml(s.profileId || '')}</select>
        <p class="stff-hint">${esc(connectionSummary(conn))}</p>
        ${modelRowHtml('gen')}
        <label>직접 추가한 API <small>리버스 프록시·Vertex AI 포함</small></label>
        <div class="stff-api-list">${apis.length ? apis.map(a => `<div class="stff-api-item">
            <span><b>${esc(a.name)}</b> <small>${esc(API_KINDS[a.kind]?.label ?? a.kind)} · ${esc(apiWhere(a))} · ${esc(a.model || '모델 없음')}</small></span>
            <button data-act="af-edit" data-id="${esc(a.id)}" title="수정"><i class="fa-solid fa-pen"></i></button>
            <button data-act="af-del" data-id="${esc(a.id)}" title="지우기"><i class="fa-solid fa-trash-can"></i></button>
        </div>`).join('') : '<p class="stff-hint">아직 없어요. 실리태번 연결 프로필을 고르거나 여기서 추가하세요.</p>'}</div>
        ${apiEdit ? apiFormHtml() : '<button data-act="af-new"><i class="fa-solid fa-plus"></i> API 추가</button>'}
        <label>최대 응답 토큰</label>
        <input type="number" min="256" max="200000" step="256" data-set="maxTokens" value="${esc(s.maxTokens)}">`;

    const langHtml = `
        <label>생성 언어</label>
        <select id="stff_s_lang">${langOptions(s.language, '사이트 기본 언어 (AO3 영어 · LOFTER 중국어 · 포스타입 한국어 · pixiv 일본어 · 조아라 한국어)', 'native')}</select>
        <input type="text" id="stff_s_langcustom" class="${s.language === 'custom' ? '' : 'stff-hide'}" maxlength="60" placeholder="언어 이름 (예: 스페인어, Español)" value="${esc(s.customLanguage)}">
        <label>번역</label>
        <select id="stff_s_tr">${langOptions(s.translateTo, '(번역 안 함)', '')}</select>
        <input type="text" id="stff_s_trcustom" class="${s.translateTo === 'custom' ? '' : 'stff-hide'}" maxlength="60" placeholder="언어 이름" value="${esc(s.customTranslate)}">
        <label>번역할 연결</label>
        <select id="stff_s_trconn">${connOptionsHtml(s.translateConn || '', { translation: true })}</select>
        ${modelRowHtml('tr')}
        <label>번역 표시</label>
        <select data-set="trDisplay">
            <option value="replace" ${s.trDisplay === 'replace' ? 'selected' : ''}>번역만 (원문은 마우스를 올리면)</option>
            <option value="both" ${s.trDisplay === 'both' ? 'selected' : ''}>원문 + 번역</option>
        </select>`;

    const refHtml = `
        <label>읽을 최근 메시지 수</label>
        <input type="number" min="1" max="10000" data-set="contextMessages" value="${esc(s.contextMessages)}">
        <label>메시지 하나에서 읽을 최대 글자 수 <small>0 = 자르지 않음</small></label>
        <input type="number" min="0" max="1000000" step="100" data-set="storyMsgChars" value="${esc(s.storyMsgChars)}">
        <label class="stff-check"><input type="checkbox" data-set="includeCard" ${s.includeCard ? 'checked' : ''}><span>캐릭터 카드·페르소나 설명 넣기</span></label>
        <label class="stff-check"><input type="checkbox" data-set="excludeSkipNarrator" ${s.excludeSkipNarrator ? 'checked' : ''}><span>내레이터(/sys) 메시지 빼기</span></label>
        <label>메시지에서 빼는 태그 <small>쉼표로 구분, 태그와 안의 내용이 통째로 빠져요</small></label>
        <textarea data-set="excludeTags" rows="3">${esc(s.excludeTags)}</textarea>
        <label>작품 모드에서 쓰는 작품 제목 <small>이 채팅 · 비워 두면 처음 만들 때 정해져요</small></label>
        <input type="text" id="stff_s_fandom" maxlength="200" ${st ? '' : 'disabled'} placeholder="${st ? '예: 별의 노래' : '채팅을 열어 주세요'}" value="${esc(st?.fandom ?? '')}">`;

    const memHtml = `
        <label class="stff-check"><input type="checkbox" data-set="extMemory" ${s.extMemory ? 'checked' : ''}><span>다른 확장의 기억·요약 넣기 (Memoria, Horae 등)</span></label>
        <p class="stff-hint">기억 확장이 실리태번 프롬프트에 넣어 둔 내용을 그대로 읽어요. 넣을 것만 고르세요.</p>
        <div id="stff_mem_list" class="stff-mem-list">불러오는 중…</div>
        <div class="stff-row"><button data-act="mem-refresh"><i class="fa-solid fa-rotate"></i> 새로 고침</button></div>
        <label>기억 최대 글자 수</label>
        <input type="number" min="500" max="1000000" step="500" data-set="extMemoryMax" value="${esc(s.extMemoryMax)}">`;

    const wiHtml = st
        ? `<label>참고 방식 <small>이 채팅</small></label>
            <select id="stff_s_wimode">${Object.entries(WI_MODES).map(([k, l]) => `<option value="${k}" ${st.wi.mode === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
            <div class="stff-row"><button data-act="wi-open"><i class="fa-solid fa-book-atlas"></i> 항목 고르기</button><span class="stff-hint">고른 항목 ${wiPickCount()}개</span></div>
            <label>월드 인포 최대 글자 수</label>
            <input type="number" min="500" max="1000000" step="500" data-set="wiMaxChars" value="${esc(s.wiMaxChars)}">`
        : '<p class="stff-hint">채팅을 열면 이 채팅에서 참고할 월드 인포를 고를 수 있어요.</p>';

    body.innerHTML = `<div class="stff-settings">
        ${section('conn', '<i class="fa-solid fa-plug"></i> 연결', connHtml)}
        ${section('lang', '<i class="fa-solid fa-language"></i> 언어·번역', langHtml)}
        ${section('preset', '<i class="fa-solid fa-sliders"></i> 프리셋 프롬프트', presetSectionHtml())}
        ${section('ref', '<i class="fa-solid fa-scroll"></i> 참고할 채팅', refHtml)}
        ${section('mem', '<i class="fa-solid fa-brain"></i> 장기기억 확장', memHtml)}
        ${section('wi', '<i class="fa-solid fa-book-atlas"></i> 월드 인포', wiHtml)}
        ${slopInstalled ? section('slop', '<i class="fa-solid fa-ban"></i> Slop-killer 금지어', slopSectionHtml()) : ''}
    </div>`;
    const memBox = $id('stff_mem_list');
    if (memBox) memBox.innerHTML = await memoryListHtml();
}

function rerenderSettingsKeepScroll() {
    const body = $id('stff_body');
    const top = body?.scrollTop ?? 0;
    renderSettings().then(() => { if (body) body.scrollTop = top; });
}

// ---- world info picker -----------------------------------------------------
async function renderWorldInfo() {
    const body = $id('stff_body');
    if (!body || view !== 'wi') return;
    if (!hasChat()) { view = 'settings'; renderAll(); return; }
    const store = getChatStore();
    const names = getWorldNames();
    const linked = linkedBooks();
    const sorted = [...names].sort((a, b) => (linked[b] ? 1 : 0) - (linked[a] ? 1 : 0) || a.localeCompare(b));
    const filter = wiFilter.trim().toLowerCase();
    const books = await Promise.all(sorted.map(async (name) => {
        const open = wiOpenBooks.has(name) || !!filter;
        let entries = null;
        if (open) {
            try { entries = await loadBookEntries(name); } catch { entries = []; }
        }
        return { name, open, entries };
    }));
    if (view !== 'wi') return;
    const picks = store.wi.picks;
    const rows = books.map(({ name, open, entries }) => {
        const picked = new Set((picks[name] ?? []).map(String));
        let list = entries ?? [];
        if (filter) list = list.filter(e => (`${name} ${entryLabel(e)} ${e.content ?? ''}`).toLowerCase().includes(filter));
        if (filter && !list.length && !name.toLowerCase().includes(filter)) return '';
        const tags = (linked[name] ?? []).map(t => `<span class="stff-wi-tag">${esc(t)}</span>`).join('');
        return `<div class="stff-wi-book" data-book="${esc(name)}">
            <div class="stff-wi-head" data-act="wi-book">
                <i class="fa-solid ${open ? 'fa-chevron-down' : 'fa-chevron-right'}"></i>
                <b>${esc(name)}</b>${tags}
                <span class="stff-wi-count">${picked.size ? `${picked.size}개 선택` : ''}</span>
            </div>
            ${open ? `<div class="stff-wi-entries">
                <div class="stff-row">
                    <button data-act="wi-all" data-book="${esc(name)}">전체 선택</button>
                    <button data-act="wi-enabled" data-book="${esc(name)}">켜진 항목만</button>
                    <button data-act="wi-none" data-book="${esc(name)}">선택 해제</button>
                </div>
                ${list.length ? list.map(e => `<label class="stff-check stff-wi-entry ${e.disable ? 'disabled' : ''}">
                    <input type="checkbox" class="stff-wi-check" data-book="${esc(name)}" data-uid="${esc(e.uid)}" ${picked.has(String(e.uid)) ? 'checked' : ''}>
                    <span><b>${e.constant ? '<i class="fa-solid fa-circle stff-wi-const" title="상시"></i> ' : ''}${esc(entryLabel(e))}</b>${e.disable ? ' <small>(꺼짐)</small>' : ''}
                    <small class="stff-pre-preview">${esc(truncate(stripMarkup(e.content), 120))}</small></span>
                </label>`).join('') : '<p class="stff-hint">항목이 없어요.</p>'}
            </div>` : ''}
        </div>`;
    }).join('');
    const top = body.scrollTop;
    body.innerHTML = `<div class="stff-settings stff-wi">
        <label>참고 방식</label>
        <select id="stff_s_wimode">${Object.entries(WI_MODES).map(([k, l]) => `<option value="${k}" ${store.wi.mode === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <p class="stff-hint">고른 항목은 키워드와 상관없이 내용 전체가 들어가요(매크로도 풀어서). 실리태번 본편의 켜짐/꺼짐은 바뀌지 않아요.</p>
        <input id="stff_wi_filter" type="text" placeholder="책·항목 검색 후 Enter" value="${esc(wiFilter)}">
        ${names.length ? rows : '<p class="stff-hint">월드 인포 목록을 찾지 못했어요.</p>'}
    </div>`;
    body.scrollTop = top;
    const f = $id('stff_wi_filter');
    f?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing) { wiFilter = f.value; renderWorldInfo(); }
    });
}

function setBookPicks(book, uids) {
    const store = getChatStore();
    if (uids.length) store.wi.picks[book] = uids.map(String);
    else delete store.wi.picks[book];
}

/** A pick turns picking on (auto → both, off → manual). Returns a note when the mode changed. */
function wiModeAfterPick() {
    const store = getChatStore();
    if (store.wi.mode === 'auto') { store.wi.mode = 'both'; return '참고 방식을 "자동 + 직접 고른 항목"으로 바꿨어요.'; }
    if (store.wi.mode === 'off') { store.wi.mode = 'manual'; return '참고 방식을 "직접 고른 항목만"으로 바꿨어요.'; }
    return '';
}

// ---- API form ------------------------------------------------------------------
function readApiForm(box) {
    const kind = box.querySelector('.stff-af-kind').value;
    const vxMode = box.querySelector('.stff-af-vxmode')?.value ?? 'express';
    return {
        name: box.querySelector('.stff-af-name').value.trim(),
        kind,
        url: normalizeApiUrl(kind, box.querySelector('.stff-af-url').value),
        key: box.querySelector('.stff-af-key').value.trim(),
        model: box.querySelector('.stff-af-model').value.trim(),
        vxMode,
        vxRegion: box.querySelector('.stff-af-vxregion')?.value.trim() ?? '',
        vxProject: box.querySelector('.stff-af-vxproject')?.value.trim() ?? '',
    };
}

function apiFormProblem(a) {
    if (!a.name) return '이름을 적어 주세요.';
    if (a.kind !== 'vertex' || a.vxMode === 'proxy') {
        if (!validApiUrl(a.url)) return '주소를 http:// 또는 https:// 로 시작하게 적어 주세요.';
    }
    return '';
}

function syncApiFormKind(box) {
    const kind = box.querySelector('.stff-af-kind').value;
    const vxMode = box.querySelector('.stff-af-vxmode').value;
    const k = API_KINDS[kind];
    box.querySelector('.stff-af-kindhint').textContent = k.hint;
    box.querySelector('.stff-af-url').placeholder = k.example;
    box.querySelector('.stff-af-vertex').classList.toggle('stff-hide', kind !== 'vertex');
    const noUrl = kind === 'vertex' && vxMode !== 'proxy';
    box.querySelector('.stff-af-url').classList.toggle('stff-hide', noUrl);
    box.querySelector('.stff-af-keyrow').classList.toggle('stff-hide', noUrl);
}

async function onApiAction(act, el) {
    const s = getSettings();
    const box = el.closest('.stff-api-form');
    if (act === 'af-new') { apiEdit = { id: '' }; rerenderSettingsKeepScroll(); return; }
    if (act === 'af-edit') { apiEdit = { id: el.dataset.id }; rerenderSettingsKeepScroll(); return; }
    if (act === 'af-cancel') { apiEdit = null; rerenderSettingsKeepScroll(); return; }
    if (act === 'af-del') {
        const a = customApis().find(x => x.id === el.dataset.id);
        if (!a) return;
        const ok = await confirmBox(`"${a.name}" API를 지울까요?`);
        if (!ok) return;
        s.customApis = customApis().filter(x => x.id !== a.id);
        if (s.profileId === `api:${a.id}`) s.profileId = '';
        if (s.translateConn === `api:${a.id}`) s.translateConn = '';
        saveSettings();
        rerenderSettingsKeepScroll();
        return;
    }
    if (act === 'af-eye') {
        const input = box.querySelector('.stff-af-key');
        input.type = input.type === 'password' ? 'text' : 'password';
        return;
    }
    if (act === 'af-models') {
        const a = readApiForm(box);
        if (a.kind !== 'vertex' && !validApiUrl(a.url)) { toastr.warning('주소를 먼저 적어 주세요.'); return; }
        try {
            el.disabled = true;
            const ids = await listApiModels(a);
            const key = box.dataset.id ? `api:${box.dataset.id}` : 'form';
            apiModelCache.set(key, ids);
            const holder = box.querySelector('.stff-modelpick');
            if (holder) holder.outerHTML = modelPickerHtml('stff-af-modelsel', key, a.model);
            toastr.success(`모델 ${ids.length}개를 불러왔어요.`);
        } catch (e) {
            toastr.error(esc(e?.message ?? e), '모델 목록을 불러오지 못했어요');
        } finally { el.disabled = false; }
        return;
    }
    if (act === 'af-test') {
        if (apiTesting) return;
        const a = readApiForm(box);
        const problem = apiFormProblem(a);
        const out = box.querySelector('.stff-af-result');
        if (problem) { out.textContent = problem; return; }
        if (!a.model) { out.textContent = '모델 이름을 적어 주세요.'; return; }
        apiTesting = true;
        out.textContent = '테스트 중…';
        try {
            const reply = await callCustomApi({ ...a, id: 'test' }, [{ role: 'user', content: 'Reply with the single word: OK' }], null);
            out.textContent = `성공: ${truncate(String(reply).trim(), 40)}`;
        } catch (e) {
            out.textContent = `실패: ${truncate(String(e?.message ?? e), 160)}`;
        } finally { apiTesting = false; }
        return;
    }
    if (act === 'af-save') {
        const a = readApiForm(box);
        const problem = apiFormProblem(a);
        if (problem) { box.querySelector('.stff-af-result').textContent = problem; return; }
        const id = box.dataset.id;
        if (id) {
            const old = customApis().find(x => x.id === id);
            if (old) Object.assign(old, a);
        } else {
            const nid = randomId(8);
            s.customApis.push({ id: nid, ...a });
            const formModels = apiModelCache.get('form');
            if (formModels) apiModelCache.set(`api:${nid}`, formModels);
            if (!s.profileId) s.profileId = `api:${nid}`;
        }
        apiEdit = null;
        saveSettings();
        rerenderSettingsKeepScroll();
    }
}

async function loadModelsInto(which, el) {
    const s = getSettings();
    const connValue = which === 'gen' ? s.profileId : s.translateConn;
    const conn = resolveConnection(connValue);
    try {
        el.disabled = true;
        let ids;
        let key;
        if (conn.type === 'api' && conn.api) {
            ids = await listApiModels(conn.api);
            key = `api:${conn.api.id}`;
        } else if (conn.type === 'profile' && conn.profile) {
            ids = await listProfileModels(conn.profile);
            key = `p:${conn.profile.id}`;
        } else return;
        apiModelCache.set(key, ids);
        toastr.success(`모델 ${ids.length}개를 불러왔어요.`);
        rerenderSettingsKeepScroll();
    } catch (e) {
        toastr.error(esc(e?.message ?? e), '모델 목록을 불러오지 못했어요');
    } finally { el.disabled = false; }
}

async function confirmBox(text) {
    const c = ctx();
    try {
        if (c.Popup?.show?.confirm) return !!(await c.Popup.show.confirm(text, ''));
        if (c.callGenericPopup && c.POPUP_TYPE) return !!(await c.callGenericPopup(text, c.POPUP_TYPE.CONFIRM));
    } catch { /* fall through */ }
    return window.confirm(text);
}

// ---- events ------------------------------------------------------------------
async function onClick(e) {
    const site = e.target.closest('.stff-site');
    if (site) {
        selSite = site.dataset.site;
        getSettings().lastSite = selSite;
        saveSettings();
        view = 'list';
        renderAll();
        $id('stff_body').scrollTop = 0;
        return;
    }
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    const act = el.dataset.act;
    if (act.startsWith('af-')) { e.preventDefault(); await onApiAction(act, el); return; }
    switch (act) {
        case 'close': closePanel(); return;
        case 'settings': view = 'settings'; renderAll(); return;
        case 'back': view = 'list'; apiEdit = null; renderAll(); return;
        case 'generate': generateList(); return;
        case 'stop': busy?.controller.abort(); return;
        case 'translate': translateFics(selSite); return;
        case 'clear': {
            const ok = await confirmBox(`${SITES[selSite].label} · ${MODES[selMode].label} 목록을 모두 지울까요?`);
            if (!ok || !hasChat()) return;
            const st = getChatStore();
            st.lists[selSite] = (st.lists[selSite] ?? []).filter(f => f.mode !== selMode);
            await saveChatStoreNow();
            renderBar();
            renderList();
            return;
        }
        case 'del': {
            if (!hasChat()) return;
            const st = getChatStore();
            st.lists[selSite] = (st.lists[selSite] ?? []).filter(f => f.id !== el.dataset.id);
            saveChatStoreSoon();
            renderBar();
            renderList();
            return;
        }
        case 'gen-models': loadModelsInto('gen', el); return;
        case 'tr-models': loadModelsInto('tr', el); return;
        case 'mem-refresh': {
            const box = $id('stff_mem_list');
            if (box) box.innerHTML = await memoryListHtml();
            return;
        }
        case 'pre-enabled':
        case 'pre-none': {
            const choice = presetChoice();
            const blocks = readPresetBlocks(choice);
            if (!choice || !blocks) return;
            const s = getSettings();
            s.presetPicks[choice.key] = act === 'pre-none' ? [] : blocks.filter(b => !b.history && b.enabled && b.content.trim()).map(b => b.id);
            saveSettings();
            rerenderSettingsKeepScroll();
            return;
        }
        case 'wi-open': view = 'wi'; renderAll(); return;
        case 'wi-book': {
            const name = el.closest('.stff-wi-book').dataset.book;
            if (wiOpenBooks.has(name)) wiOpenBooks.delete(name); else wiOpenBooks.add(name);
            renderWorldInfo();
            return;
        }
        case 'wi-all':
        case 'wi-none':
        case 'wi-enabled': {
            const book = el.dataset.book;
            const entries = await loadBookEntries(book);
            const uids = act === 'wi-none' ? [] : entries.filter(x => act === 'wi-all' || !x.disable).map(x => x.uid);
            setBookPicks(book, uids);
            const note = uids.length ? wiModeAfterPick() : '';
            saveChatStoreSoon();
            if (note) toastr.info(note);
            renderWorldInfo();
            return;
        }
        default:
    }
}

let inputTimer = null;
function onInput(e) {
    const t = e.target;
    if (t.dataset.set && (t.tagName === 'TEXTAREA' || t.type === 'text')) {
        clearTimeout(inputTimer);
        inputTimer = setTimeout(() => applySetting(t), 400);
        return;
    }
    if (t.id === 'stff_s_langcustom') { getSettings().customLanguage = t.value; saveSettings(); return; }
    if (t.id === 'stff_s_trcustom') { getSettings().customTranslate = t.value; saveSettings(); return; }
    if (t.id === 'stff_s_genmodel') {
        const s = getSettings();
        const conn = resolveConnection(s.profileId);
        if (conn.type === 'profile' && conn.profile) { s.modelOverrides[conn.profile.id] = t.value.trim(); saveSettings(); }
        return;
    }
    if (t.id === 'stff_s_trmodel') { getSettings().translateModel = t.value.trim(); saveSettings(); return; }
    if (t.id === 'stff_s_fandom' && hasChat()) { getChatStore().fandom = t.value.trim(); saveChatStoreSoon(); }
}

function applySetting(t) {
    const s = getSettings();
    const key = t.dataset.set;
    if (!Object.hasOwn(defaultSettings, key)) return;
    if (t.type === 'checkbox') s[key] = t.checked;
    else if (t.type === 'number') {
        const n = Number(t.value);
        if (!Number.isFinite(n)) return;
        s[key] = Math.max(Number(t.min || 0), Math.min(Number(t.max || 1e9), Math.round(n)));
    } else s[key] = t.value;
    saveSettings();
}

async function onChange(e) {
    const t = e.target;
    const s = getSettings();
    if (t.dataset.set) {
        applySetting(t);
        if (t.dataset.set === 'trDisplay') renderList();
        return;
    }
    if (t.classList.contains('stff-af-kind') || t.classList.contains('stff-af-vxmode')) { syncApiFormKind(t.closest('.stff-api-form')); return; }
    if (t.classList.contains('stff-af-modelsel')) {
        if (t.value) t.closest('.stff-api-form').querySelector('.stff-af-model').value = t.value;
        return;
    }
    switch (t.id) {
        case 'stff_mode':
            selMode = MODES[t.value] ? t.value : 'work';
            s.lastMode = selMode;
            saveSettings();
            renderBar();
            renderList();
            return;
        case 'stff_count':
            s.listCount = clampInt(t.value, 1, 15, 5);
            saveSettings();
            return;
        case 'stff_s_conn':
            s.profileId = t.value;
            saveSettings();
            rerenderSettingsKeepScroll();
            return;
        case 'stff_s_lang':
            s.language = t.value;
            saveSettings();
            $id('stff_s_langcustom')?.classList.toggle('stff-hide', t.value !== 'custom');
            return;
        case 'stff_s_tr':
            s.translateTo = t.value;
            saveSettings();
            $id('stff_s_trcustom')?.classList.toggle('stff-hide', t.value !== 'custom');
            return;
        case 'stff_s_trconn':
            if (s.translateConn !== t.value) s.translateModel = '';
            s.translateConn = t.value;
            saveSettings();
            rerenderSettingsKeepScroll();
            return;
        case 'stff_s_preset':
            s.presetSource = t.value;
            saveSettings();
            rerenderSettingsKeepScroll();
            return;
        case 'stff_s_wimode':
            if (!hasChat()) return;
            getChatStore().wi.mode = WI_MODES[t.value] ? t.value : 'auto';
            saveChatStoreSoon();
            if (view === 'wi') renderWorldInfo();
            return;
        default:
    }
    if (t.classList.contains('stff-genmodelsel') && t.value) {
        const conn = resolveConnection(s.profileId);
        if (conn.type === 'profile' && conn.profile) { s.modelOverrides[conn.profile.id] = t.value; saveSettings(); rerenderSettingsKeepScroll(); }
        return;
    }
    if (t.classList.contains('stff-trmodelsel') && t.value) {
        s.translateModel = t.value;
        saveSettings();
        rerenderSettingsKeepScroll();
        return;
    }
    if (t.classList.contains('stff-pre-check')) {
        const choice = presetChoice();
        if (!choice) return;
        const set = presetPicks(choice.key);
        if (t.checked) set.add(t.dataset.id); else set.delete(t.dataset.id);
        s.presetPicks[choice.key] = [...set];
        saveSettings();
        return;
    }
    if (t.classList.contains('stff-mem-check')) {
        s.extMemoryChoice[t.dataset.key] = t.checked;
        saveSettings();
        return;
    }
    if (t.classList.contains('stff-wi-check')) {
        if (!hasChat()) return;
        const store = getChatStore();
        const book = t.dataset.book;
        const set = new Set((store.wi.picks[book] ?? []).map(String));
        if (t.checked) set.add(String(t.dataset.uid)); else set.delete(String(t.dataset.uid));
        setBookPicks(book, [...set]);
        const note = t.checked ? wiModeAfterPick() : '';
        saveChatStoreSoon();
        if (note) { toastr.info(note); renderWorldInfo(); return; }
        const head = t.closest('.stff-wi-book')?.querySelector('.stff-wi-count');
        if (head) head.textContent = set.size ? `${set.size}개 선택` : '';
    }
}

// ---------------------------------------------------------------------------
// Menu + extension drawer
// ---------------------------------------------------------------------------
function addWandButton() {
    const menu = $id('extensionsMenu');
    if (!menu || $id('stff_wand')) return;
    menu.insertAdjacentHTML('beforeend', `
        <div id="stff_wand" class="list-group-item flex-container flexGap5 interactable" tabindex="0">
            <div class="fa-solid fa-book-open extensionsMenuExtensionButton"></div>
            팬픽
        </div>`);
    $id('stff_wand').addEventListener('click', () => openPanel());
}

function addSettingsDrawer() {
    const host = $id('extensions_settings2') ?? $id('extensions_settings');
    if (!host || $id('stff_drawer')) return;
    host.insertAdjacentHTML('beforeend', `
    <div id="stff_drawer" class="extension_settings">
      <div class="inline-drawer">
        <div class="inline-drawer-toggle inline-drawer-header">
          <b>팬픽 피드</b>
          <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content">
          <div class="menu_button" id="stff_drawer_open"><i class="fa-solid fa-book-open"></i> 팬픽 창 열기</div>
          <small>설정은 팬픽 창의 ⚙ 버튼에 있어요. 마법봉 메뉴의 "팬픽"으로도 열 수 있어요.</small>
        </div>
      </div>
    </div>`);
    $id('stff_drawer_open').addEventListener('click', () => openPanel());
}

function onChatChanged() {
    if (!isOpen()) return;
    if (busy && busy.chatId !== currentChatId()) busy.controller.abort();
    if (view === 'wi') view = 'settings';
    renderAll();
}

(function init() {
    const { eventSource, event_types } = ctx();
    eventSource.on(event_types.APP_READY, () => {
        getSettings();
        addWandButton();
        addSettingsDrawer();
        buildOverlay();
    });
    eventSource.on(event_types.CHAT_CHANGED, onChatChanged);
    for (const k of ['CONNECTION_PROFILE_CREATED', 'CONNECTION_PROFILE_UPDATED', 'CONNECTION_PROFILE_DELETED']) {
        if (event_types[k]) eventSource.on(event_types[k], () => { if (isOpen() && view === 'settings' && !apiEdit) rerenderSettingsKeepScroll(); });
    }
})();
