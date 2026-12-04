// Settings defaults, sites, modes, languages and the prompts the model reads (all prompts are English)

export const MODULE = 'st_fanfic';

export const defaultSettings = Object.freeze({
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
    promptMode: 'ext',           // 'ext' = this extension's prompts · 'preset' = picked toggles of a SillyTavern preset
    presetSource: 'current',     // 'current' | 'name:<preset name>' (preset mode)
    presetPicks: {},             // preset name → [prompt identifiers sent with every request]
    prompts: {},                 // user edits of DEFAULT_PROMPTS
    promptSaves: [],             // 따로 저장한 프롬프트: [{ id, key, name, text }]
    promptUse: {},               // item key → id of the saved prompt used instead of it
    tailEnabled: false,          // 맨 밑 프롬프트: one more message at the very end of every generation request (extension prompt mode)
    tailRole: 'user',            // 'user' | 'assistant'
    extraWork: '',               // 추가 지시 · 작품 모드 (every generation in that mode)
    extraReal: '',               // 추가 지시 · 현실 모드
    excludeContent: '',          // 넣지 않을 것 (every generation)
    mentionScope: 'all',         // 현실 모드 언급 범위: all | char (only {{char}}) | npc (side characters too) | none (no story people)
    realKnowledge: true,         // 현실 모드: writers and readers only know what is public in their world (knowledge_real, brief_real)
    useSlopKiller: false,        // when Slop-killer is installed: put its saved banned phrases into list (and later text) requests
    maxTokens: 4000,
    theme: 'theme',              // 화면 테마: theme (follow SillyTavern) | light | dark
    minReasoning: false,         // 추론 최소화: ask reasoning models to think as little as possible (every request)
    briefChars: 3000,            // how long the canon brief is asked to be (0 = no length given)
    limits: {},                  // 길이 제한 the user set (a kind not in it: LIMIT_DEFAULTS); 0 = none
    workDefaults: { chapterChars: 5000, partChars: 2000, commentCount: 6 },   // last values used in a work's setup
    lastSite: 'ao3',
    lastMode: 'work',
});

// Languages shown in the selectors. Value = English name used in prompts.
export const LANGUAGES = [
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
export const SITES = {
    ao3: { name: 'Archive of Our Own (AO3)', label: 'AO3', lang: 'English', code: 'en', unit: 'words' },
    lofter: { name: 'LOFTER (乐乎)', label: 'LOFTER', lang: 'Simplified Chinese', code: 'zh', unit: 'characters' },
    postype: { name: 'Postype (포스타입)', label: '포스타입', lang: 'Korean', code: 'ko', unit: 'characters' },
    pixiv: { name: 'pixiv novels (pixiv小説)', label: 'pixiv', lang: 'Japanese', code: 'ja', unit: 'characters' },
    joara: { name: 'Joara (조아라)', label: '조아라', lang: 'Korean', code: 'ko', unit: 'characters' },
    pictbland: { name: 'pictBLand (ピクブラ)', label: 'pictBLand', lang: 'Japanese', code: 'ja', unit: 'characters' },
};

/** Sites where most works are locked with a password (the model makes one, with its hint, for every work). */
export const LOCK_SITES = new Set(['pictbland']);
/** Share of works locked on those sites, and of works for followers only (shown, never enforced). */
export const LOCK_SHARE = 0.7;
export const FOLLOWERS_SHARE = { pictbland: 0.35 };

export const MODES = {
    work: { label: '작품 모드', hint: '채팅을 가상의 작품으로 보고, 그 작품의 팬들이 쓴 팬픽' },
    real: { label: '현실 모드', hint: '채팅 내용을 현실로 보고, 그 세계 사람들이 쓴 팬픽·실존 인물 픽션' },
};

export const LANG_LABEL = { ko: 'Korean', en: 'English', ja: 'Japanese', zh: 'Chinese' };

/** Identity of a language name (for "is this the same language?"): English names, the panel's Korean names and
 *  common native names map to one key; simplified and traditional Chinese stay apart; anything else is compared as typed. */
function langKey(name) {
    const s = String(name ?? '').trim().toLowerCase();
    if (!s) return '';
    if (/traditional|繁體|繁体|번체/.test(s)) return 'zh-hant';
    if (/chinese|中文|汉语|漢語|简体|중국|mandarin/.test(s)) return 'zh-hans';
    if (/korean|한국|조선/.test(s)) return 'ko';
    if (/japanese|日本|일본/.test(s)) return 'ja';
    if (/^english$|영어/.test(s)) return 'en';
    for (const [v, l] of LANGUAGES) {
        if (s === v.toLowerCase() || s === l.toLowerCase() || s === l.replace(/\s*\(.*\)$/, '').toLowerCase()) return v.toLowerCase();
    }
    return s;
}

export const sameLanguage = (a, b) => langKey(a) === langKey(b);

/** Script family (for counting length and the site's native language): ko · ja · zh · en · other. */
export function langCode(name) {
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
// Fixed rule added to every request; not editable.
export const SAFETY_RULE = 'Content rules: romantic or sexual content only involves adult characters, and nothing sexualizes anyone under 18. Never write about real people of the actual, real world.';

/**
 * 길이 제한 when the user has not set one (the limits the extension had before they could be set). 0 = none.
 * Applied only where text is made or typed, never to what is stored or imported.
 */
export const LIMIT_DEFAULTS = {
    title: 300,            // a work's title (and its translation)
    author: 100,           // an author's or a commenter's name
    fandom: 200,           // canon name, series
    genre: 40,
    tag: 120,              // one tag or relationship (and its translation)
    character: 80,         // one character's name
    tags: 30,              // tags of a work
    relationships: 12,
    characters: 16,
    summary: 3000,         // a work's summary (and its translation)
    brief: 12000,          // canon brief
    plot: 20000,           // 대략적인 전개
    chapterTitle: 200,
    plan: 2000,            // one chapter's plan in the outline
    part: 200000,          // one part of the text
    partTr: 400000,        // its translation
    recap: 600,            // a part's summary for writing on
    comment: 4000,         // a comment (and its translation)
    cardDesc: 4000,        // sent to the model: the character card's description,
    cardPersonality: 1500, // personality,
    cardScenario: 2000,    // scenario
    cardPersona: 2000,     // and the user's persona
};

export const DEFAULT_PROMPTS = {
    // ---- roles (extension prompt mode only)
    system_list: `You are an expert simulator of online fandom culture. You invent realistic, varied listings of fanfiction and parody works exactly as they would appear on {{site}}: titles, author names, summaries, tags and the other listing details. You write listing details only, not the works themselves. Follow the requested JSON format strictly.`,
    system_write: `You are a skilled fan fiction writer. You write the work described in <work> the way its fan author would — in their voice, with the tone, tropes and rating its listing promises — in vivid, natural prose with dialogue and inner life. You follow the length and format instructions exactly.`,
    system_brief: `You are a careful reader who prepares concise reference notes on a story for a fan fiction writer.`,
    system_comments: `You simulate the comment sections of fan works on {{site}}. You write realistic, varied reader comments exactly as they appear there, and you follow the requested JSON format strictly.`,

    // ---- listings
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

    topic: `The user asked for works that fit the following request (it may be written in any language; follow its intent):
{{topic}}`,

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
- Works are serialized in episodes (회차). A parody title starts with the original work's name in square brackets, then the work's own title, web-novel style: often catchy, with genre hooks (for example "[원작명] 외계탐사기록" or "[원작명] …인데 …하게 되었다").
- The summary is the work introduction (작품 소개): a hook line or paragraph, sometimes with keywords in brackets ("[남주/울보+쫄보/소꿉친구]"), warnings ("※ 원작 날조 주의", "※ 캐붕") and an update schedule note ("매일 오후 6시 연재").
- "genre" is one of 로맨스, 로맨스판타지, 판타지, 현대판타지, 무협, BL, 라이트노벨, 드라마 (pick what fits). Tags are keywords like 빙의, 회귀, 환생, 책빙의, 원작비틀기, 구원서사, 후회물, 착각계, 성장물.
- Authors use pen names. Length counts characters.`,

    site_pictbland: `pictBLand (ピクブラ), a Japanese illustration and novel SNS where fans post quietly: many works are for followers only or behind a password, and authors keep away from search and from people outside the fandom.
- In REAL WORLD mode most works here are ナマモノ ("nmmn": real-person fiction about people of this world — celebrities, idols, actors, streamers, athletes and so on). nmmn authors hide names: real people appear only as romanized initials or fan nicknames (for example "srng", "ckne", "hnnm"), never by full name in titles, captions or tags. Captions carry nmmn notes such as "※nmmn", "※ご本人様とは一切関係ありません", "※相互以外の方の閲覧はご遠慮ください", "※検索避けのため伏せ字", and the first tag is "nmmn".
- In FANDOM mode the works are ordinary fan fiction of the work, written in this site's quiet style.
- Titles are short. The caption (the summary) is a short note from the author: what the work is (a pairing, a point of view such as "srng視点", an AU), warnings, "閲覧する前に" requests, update notes.
- Tags are few hashtags without spaces (2 to 6): "nmmn" or the fandom, the pairing in initials, and a word or two (女体化, 年齢操作, 死ネタ…).
- Long works form a series ("series" is the series name). Authors use short handles (for example ずきち, 米びつ, ゆるり). Length counts characters (字).`,

    password_rule: `PASSWORDS: on this site most authors lock their works with a password that only fans who know the source can work out. For EVERY work give:
- "password": the answer, short (usually 2 to 12 characters) and exact: half-width letters and/or digits (most common), or a short word in kana. Base it on one concrete fact from <story_context>: a character's birthday ("0214"), age, height, a name, surname or nickname in romaji, a pairing's initials in the order fans use, the date or a number from an event, a place, an item, a recurring word.
- "pass_hint": the hint the author shows next to the password box, short, in the same language as the listing's title and summary, in the site's style. It says which fact is asked for and in what form, never the answer itself (for example "右の誕生日4桁", "攻めの名前 ローマ字小文字", "二人が出会った場所 ひらがな", "CP英字 左右"). The answer must follow unambiguously from the hint and the story.
- "password_alts": the same answer as a reader may rightly write it in other languages, so that it can be solved in the language of the story in <story_context> and in the language of this listing: a name as the story spells it, a word or a place translated, kana or kanji for a romaji answer. Each is a complete answer on its own. [] when the answer reads the same in every language (digits, initials).
- Vary the kinds of passwords across the works. In REAL WORLD mode use only facts the author could know (public ones).`,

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
      "password": "", "password_alts": [], "pass_hint": "", "pass_hint_tr": "",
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
- "password", "password_alts" and "pass_hint": only where the site guide asks for them, else "" and []. "pass_hint_tr": see the language rules, else "".
- "popularity": 1 (barely noticed) to 5 (one of the most popular works of the fandom).
Escape double quotes inside strings.`,

    // ---- options shared by every generation
    mention_char: `STRICT — ONLY {{char}}: works (and anything written about them) may feature, mention and discuss {{char}}, but must not mention, name, describe or allude to {{user}} or any other person from the story or the world information — not by name, nickname, title, appearance or role. Where the story involves others, write about {{char}} alone and leave everyone else out. This overrides every other instruction in this request that asks for anyone else.`,
    mention_npc: `Named side characters of the story — anyone who appears in the story or the world information besides {{char}} and {{user}} — DO appear too: alongside {{char}} and {{user}}, let works feature or mention them (as subjects of a work, side characters in it, or people whose public moments inspired it), as far as people in this world would know them.`,
    mention_none: `STRICT — NO STORY PEOPLE: do not mention, name, describe or allude to {{char}}, {{user}} or any other person from the story or the world information — not by name, nickname, title, appearance or role. No work is about them or about what they did. Write about other people and subjects of this world instead (its own public figures, popular works, places and happenings). This overrides every other instruction in this request that asks for them.`,
    knowledge_real: `STRICT — WHAT PEOPLE IN THIS WORLD CAN KNOW: everyone who writes, tags or comments here lives in the world of the story and was not there for most of it. They only know what is public in their world: news and official announcements, broadcasts, public records, posts, photos and videos online, things said or done in public, rumors, and what they happened to see themselves. The story material in this request shows far more than that; use it only to judge what became public and how it looks from outside.
- Before using any detail of the story, ask how an outsider would have learned it. If there is no plausible public source, they do not know it.
- Unknown to them unless it became public: private conversations and the exact words said in them, thoughts and feelings, secrets and hidden identities, confessions, what happened behind closed doors or with only the people involved present, private nicknames, plans, and relationships nobody announced.
- Never state such details as facts and never quote private lines. A work or comment may only touch them as the writer's invention, guess, wish or headcanon, or as a rumor, clearly framed that way (speculation, "what if", "rumor has it", self-indulgent AU), and it usually gets them partly wrong.
- Public facts may be used as facts, though people still exaggerate, misremember and argue about them.`,
    brief_real: `The writer of this work lives in that world and only knows what is public there. Write the notes from an outsider's point of view: only what people of that world could have learned (news, official announcements, broadcasts, public records, posts online, rumors, things done or said in public), as outsiders see it, including common rumors and misunderstandings. Leave out everything only the people involved could know: private conversations and the exact words said in them, thoughts and feelings, secrets, hidden identities, what happened in private.`,
    exclude_content: `NEVER include any of the following anywhere in what you write — titles, summaries, tags, story text, comments, names — not even partly, reworded, abbreviated, misspelled on purpose or hinted at. Where something would call for one of them, write it differently instead. This overrides every other instruction in this request. The list was written by the user (it may be in any language, separated by commas or new lines; follow its intent):
{{items}}`,
    banned_phrases: `The user keeps a list of phrases they never want to see. Do not use any of them anywhere in what you write (titles, summaries, tags, story text, comments and names) — not in another language, not with a different ending, and not reworded so that it says the same thing. Find a different way to put it.
Phrases: {{list}}`,

    // ---- languages and translation
    language_native: `Write titles, summaries, tags, series names and author names in {{language}}, the way {{site}} users write them.`,
    language_fixed: `Write titles, summaries, tags, series names and the fandom, relationship and character names in {{language}}, keeping {{site}}'s conventions naturally adapted into {{language}}. Use only {{language}}; personal names and brand names may stay as they are. Author names may use any script a {{language}}-speaking user would pick.`,
    language_foreign: `This is a {{language}}-localized version of {{site}}, whose users normally write in {{native}}. The site guide's example tags and phrases are written in {{native}} — never copy them; use natural {{language}} equivalents with the same meaning.`,
    translation_same: `ALSO fill "title_tr" and "summary_tr" with natural {{translation}} translations, "pass_hint_tr" with the translation of "pass_hint" (when there is one), and "tags_tr" with the {{translation}} translation of each tag (same order and number as "tags"). Leave a field empty ("" or []) when the original is already in {{translation}}.`,
    translate_system: `You are a professional translator of fandom and web fiction text.`,
    tail: '',
    reasoning_min: `Answer right away. Do not think out loud, do not write a reasoning, analysis or <think> section, and do not plan step by step before answering — output only what is asked for.`,
    translate: `Translate the "text" of every item into natural {{translation}}, the way {{translation}}-speaking fans would write it. Keep the tone, line breaks (\\n), fandom slang and formatting. Keep personal names as they are, or transliterate them only when that is how {{translation}} speakers would write them. Tags stay short like tags. If a text is already in {{translation}}, return "" for it. Reply with JSON only, in this exact shape: {"items":[{"id":0,"text":"..."}]}`,
    translate_comments_same: `Fill "body_tr" with a natural {{translation}} translation of each comment; leave it empty when the comment is already in {{translation}}.`,
    translate_text: `Translate the fan fiction passage in <passage> into natural {{translation}}, as a skilled literary translator would. Keep the paragraph breaks, the tone, the voice and the formatting. Keep personal names as they are, or transliterate them only when that is how {{translation}} speakers write them. Output only the translation.`,

    // ---- writing a work
    work_mode_work: `The story in <canon> is a published work of fiction with a fandom. The work in <work> is fan fiction about it, written by a fan who knows the story so far. {{user}} is the protagonist of the original and {{char}} a main character.`,
    work_mode_real: `The story in <canon> happened for real in its world. The work in <work> was written by someone living in that world, who only knows what is public there (news, rumors, broadcasts, posts online, what they saw themselves); private scenes of the story stay unknown to them or appear only as guesses. A work about real people of that world follows real-person fiction conventions. Nobody in that world knows they are in a story.`,
    brief_task: `Write reference notes (a canon brief) for writing the work in <work>, using the story in <story_context>: the characters the work involves (names, looks, personalities, speech styles, how they relate to each other), the setting and world rules, and the events, lines and details its premise builds on. Leave out what the work will not need. Write the notes in {{notes_language}}, compact. {{length_rule}} Output only the notes.`,
    brief_length: `Keep them to at most about {{max}} characters.`,
    outline_task: `Plan the chapters of the work in <work>. {{shape}}
Build on the work's premise, tags and summary, the canon in <canon>, and the user's plot notes in <plot_notes> if there are any. Each chapter gets a title and a plan of two to four sentences saying what happens in it. Write the titles in {{language}} and the plans in {{notes_language}}.`,
    outline_complete: `It has {{total}} chapter(s) and is complete: the last chapter brings the story to its ending.`,
    outline_ongoing: `It is still being updated: plan its first {{total}} chapter(s). The story goes on after them, so the last of these chapters ends on a hook, not an ending.`,
    outline_abandoned: `The author stopped updating it after {{total}} chapter(s): plan those chapters. The last one leaves the main plot unresolved.`,
    outline_add: `Plan only chapter {{n}}, which follows the chapters already planned in <outline>. The work is still being updated, so this chapter does not end the story.`,
    outline_format: `OUTPUT FORMAT: Return ONLY a JSON object, with no code fences and no commentary:
{"chapters": [{"title": "", "title_tr": "", "plan": ""}]}
{{title_tr_rule}} Escape double quotes inside strings.`,
    outline_chars: `Also decide how long each chapter is and give it as "chars" in every chapter object: a whole number of characters of story text. Base the lengths on the listing in <work>: it gives the work's length as {{length}} over {{chapters}} chapter(s), about {{per}} characters per chapter on average. Keep the chapters close to that length overall, but let them differ the way a real author's chapters do: a quiet or transitional chapter is shorter, a turning point, a confession or the ending is longer.`,
    write_task: `Write the next passage of chapter {{n}} of the work in <work>, continuing exactly where <chapter_so_far> ends (or opening the chapter if nothing is written yet). Follow the chapter plan in <outline> if there is one. Write about {{chars}} characters{{words}} of new story text. Do not repeat, summarize or rewrite what is already written.`,
    write_mid: `Do not end the chapter yet: stop at a natural pause in the middle of it.`,
    write_end_next: `This passage ends chapter {{n}}: bring the chapter to a natural close that leads into the next chapter.`,
    write_end_complete: `This passage ends chapter {{n}}, the final chapter: bring the whole story to its ending.`,
    write_end_ongoing: `This passage ends chapter {{n}}, the newest update of a work that is still being written: end the chapter on a hook; the story is not over.`,
    write_end_abandoned: `This passage ends chapter {{n}}, the last update the author ever posted: end the chapter without resolving the main plot (readers do not know yet that it was the last one).`,
    write_format: `Write the passage in {{language}}. Output only the story text — no title, no author's notes, no commentary. After it, on a new line, add <recap>one to three short English sentences on what happened in this passage</recap> and nothing after that.`,

    // ---- comments
    comments_task: `Write {{count}} new reader comments on chapter {{n}} of the work in <work>, the way {{site}} readers post them. React to what happens in <chapter>: feelings, favorite moments and lines, theories, requests, questions, praise for the author. Vary the commenters (regulars and first-time readers), lengths and tones. The author, {{author}}, may reply to a few comments under that same name. New comments may reply to the comments in <comments>; do not repeat them. Write the comments in {{language}}.`,
    comments_complete: `This is the final chapter of the complete work: readers react to the ending too.`,
    comments_abandoned: `This chapter is the last update: it was posted long ago and the work has not been updated since. Some comments, especially later ones, ask for an update or wonder whether the author will come back.`,
    comments_ao3: `AO3 comments: usernames (or "Guest"), often long and excited, quoting lines, keysmashes, talk of leaving kudos; the author replies warmly.`,
    comments_lofter: `LOFTER comments (评论): short Chinese reactions such as 太太写得太好了, 啊啊啊啊, 蹲更新, 太太我爱你, emoji; the author (太太) replies briefly.`,
    comments_postype: `Postype comments (댓글): casual, warm Korean such as 작가님 너무 좋아요ㅠㅠ, 다음 편 기다릴게요, heart emoji; the author replies with thanks.`,
    comments_pixiv: `pixiv comments (コメント): short, polite, gushing Japanese such as 素敵なお話をありがとうございます！, 続きを楽しみにしています; sometimes only a stamp, written as (stamp: …); the author replies.`,
    comments_joara: `Joara comments (코멘트): Korean web novel reader comments such as 작가님 건필하세요, 잘 보고 갑니다, 다음 화 기대돼요, typo reports and reactions to the plot; the author sometimes replies.`,
    comments_pictbland: `pictBLand comments (コメント): only the author and the commenter can see a comment, so they read like private letters to the author — polite, warm Japanese impressions and thanks (素敵なお話をありがとうございました, 〇〇さんの書く二人が大好きです), favorite moments, sometimes long; the author replies politely to some.`,
    comments_format: `OUTPUT FORMAT: Return ONLY a JSON object, with no code fences and no commentary:
{"comments": [{"author": "", "body": "use \\n for line breaks", "body_tr": "", "reply_to": -1, "time": ""}]}
"reply_to" is the number N of the comment [cN] this one replies to, or -1 for a new comment. The new comments are numbered after the existing ones (the first new one is [c{{next}}]). "time" is a relative time written the way {{site}} shows it. {{tr_rule}} Escape double quotes inside strings.`,
};

// Labels of the prompt editor (order = order in the list)
export const PROMPT_LABELS = {
    system_list: '역할 · 목록 만들기 (확장 프롬프트 방식에서만)',
    system_write: '역할 · 개요·본문 쓰기 (확장 프롬프트 방식에서만)',
    system_brief: '역할 · 원작 자료 요약 (확장 프롬프트 방식에서만)',
    system_comments: '역할 · 댓글 쓰기 (확장 프롬프트 방식에서만)',
    tail: '맨 밑 프롬프트 (켰을 때만 — 요청 맨 끝 메시지)',
    reasoning_min: '추론 최소화 지시 (설정의 연결에서 켰을 때만)',
    mode_work: '목록 · 작품 모드 ({{fandom_rule}}=작품 제목 규칙)',
    mode_real: '목록 · 현실 모드',
    fandom_known: '목록 · 작품 제목이 정해져 있을 때 ({{fandom}}=제목)',
    fandom_new: '목록 · 작품 제목을 새로 정할 때',
    task: '목록 · 만들기 지시 ({{count}}=작품 수)',
    existing: '목록 · 이미 있는 작품 안내',
    topic: '목록 · 주제/요청 ({{topic}}=입력한 내용)',
    site_ao3: '사이트 · AO3',
    site_lofter: '사이트 · LOFTER',
    site_postype: '사이트 · 포스타입',
    site_pixiv: '사이트 · pixiv',
    site_joara: '사이트 · 조아라',
    site_pictbland: '사이트 · pictBLand',
    password_rule: '사이트 · pictBLand 비밀번호와 힌트',
    format: '목록 · 출력 형식 (고치면 결과를 못 읽을 수 있어요)',
    mention_char: '현실 모드 언급 범위 · 캐릭터만 언급',
    mention_npc: '현실 모드 언급 범위 · 주변 인물도 언급',
    mention_none: '현실 모드 언급 범위 · 인물 언급 금지',
    knowledge_real: '현실 모드 · 공개된 것만 알기 (설정에서 켰을 때)',
    brief_real: '현실 모드 · 원작 자료 요약을 공개된 것만으로 (설정에서 켰을 때)',
    exclude_content: '넣지 않을 것 ({{items}}=적은 목록)',
    banned_phrases: 'Slop-killer 금지어 ({{list}}=금지어)',
    language_native: '언어 · 사이트 기본 언어',
    language_fixed: '언어 · 지정한 언어',
    language_foreign: '언어 · 다른 나라 사이트를 지정 언어로 쓸 때',
    translation_same: '번역 · 목록 만들 때 같이',
    translate_system: '번역 · 역할',
    translate: '번역 · 목록·댓글 따로 번역',
    translate_comments_same: '번역 · 댓글 만들 때 같이',
    translate_text: '번역 · 본문',
    work_mode_work: '본문 · 작품 모드 설명',
    work_mode_real: '본문 · 현실 모드 설명',
    brief_task: '본문 · 원작 자료 요약 ({{length_rule}}=아래 분량 지시, {{max}}=요청할 글자 수)',
    brief_length: '본문 · 원작 자료 요약 분량 지시 ({{max}}=설정의 "원작 자료 요약 분량", 0이면 안 넣어요)',
    outline_task: '개요 · 만들기 지시 ({{shape}}=작품 형태)',
    outline_complete: '개요 · 완결',
    outline_ongoing: '개요 · 연재 중',
    outline_abandoned: '개요 · 미완 (연재 중단)',
    outline_add: '개요 · 한 화 추가 ({{n}}=화)',
    outline_format: '개요 · 출력 형식 (고치면 결과를 못 읽을 수 있어요)',
    outline_chars: '개요 · 화별 글자 수를 AI가 정할 때 ({{length}}=목록의 분량, {{chapters}}=화수, {{per}}=화당 평균 글자 수)',
    write_task: '본문 · 이어 쓰기 ({{n}}=화, {{chars}}=분량)',
    write_mid: '본문 · 화 중간에서 멈추기',
    write_end_next: '본문 · 화 끝내기 (다음 화가 있을 때)',
    write_end_complete: '본문 · 마지막 화 끝내기 (완결)',
    write_end_ongoing: '본문 · 최신 화 끝내기 (연재 중)',
    write_end_abandoned: '본문 · 마지막 화 끝내기 (미완)',
    write_format: '본문 · 출력 형식 (<recap> 줄을 지우면 앞 내용 기억이 약해져요)',
    comments_task: '댓글 · 만들기 지시 ({{count}}=개수, {{n}}=화)',
    comments_complete: '댓글 · 완결작 마지막 화',
    comments_abandoned: '댓글 · 미완작 마지막 화',
    comments_ao3: '댓글 · AO3',
    comments_lofter: '댓글 · LOFTER',
    comments_postype: '댓글 · 포스타입',
    comments_pixiv: '댓글 · pixiv',
    comments_joara: '댓글 · 조아라',
    comments_pictbland: '댓글 · pictBLand',
    comments_format: '댓글 · 출력 형식 (고치면 결과를 못 읽을 수 있어요)',
};
