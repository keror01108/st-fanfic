// Fanfic Feed for SillyTavern
// Lists of fictional fanfiction / parody works (AO3, LOFTER, Postype, pixiv, Joara) that fans would post
// about the current chat — read either as a fictional work (its fandom) or as real events (people of that world).
// A listing can be opened and written chapter by chapter, a little at a time, with reader comments per chapter.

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
    promptMode: 'ext',           // 'ext' = this extension's prompts · 'preset' = picked toggles of a SillyTavern preset
    presetSource: 'current',     // 'current' | 'name:<preset name>' (preset mode)
    presetPicks: {},             // preset name → [prompt identifiers sent with every request]
    prompts: {},                 // user edits of DEFAULT_PROMPTS
    promptSaves: [],             // 따로 저장한 프롬프트: [{ id, key, name, text }]
    promptUse: {},               // item key → id of the saved prompt used instead of it
    extraWork: '',               // 추가 지시 · 작품 모드 (every generation in that mode)
    extraReal: '',               // 추가 지시 · 현실 모드
    excludeContent: '',          // 넣지 않을 것 (every generation)
    npcMention: 'auto',          // 현실 모드: story side characters — auto | on | off
    useSlopKiller: false,        // when Slop-killer is installed: put its saved banned phrases into list (and later text) requests
    maxTokens: 4000,
    workDefaults: { chapterChars: 5000, partChars: 2000, commentCount: 6 },   // last values used in a work's setup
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
// Fixed rule added to every request; not editable.
const SAFETY_RULE = 'Content rules: romantic or sexual content only involves adult characters, and nothing sexualizes anyone under 18. Never write about real people of the actual, real world.';

const DEFAULT_PROMPTS = {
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

    // ---- options shared by every generation
    npc_on: `Named side characters of the story — anyone who appears in the story or the world information besides {{char}} and {{user}} — DO appear: let some works feature or mention them (as subjects of a work, side characters in it, or people whose public moments inspired it), as far as people in this world would know them.`,
    npc_off: `Do NOT mention named side characters of the story — anyone who appears in the story or the world information besides {{char}} and {{user}} — not by name, nickname, title, appearance or role. Works may only involve {{char}}, {{user}} and people unrelated to the story. This overrides every other instruction in this request that asks for them.`,
    exclude_content: `NEVER include any of the following anywhere in what you write — titles, summaries, tags, story text, comments, names — not even partly, reworded, abbreviated, misspelled on purpose or hinted at. Where something would call for one of them, write it differently instead. This overrides every other instruction in this request. The list was written by the user (it may be in any language, separated by commas or new lines; follow its intent):
{{items}}`,
    banned_phrases: `The user keeps a list of phrases they never want to see. Do not use any of them anywhere in what you write (titles, summaries, tags, story text, comments and names) — not in another language, not with a different ending, and not reworded so that it says the same thing. Find a different way to put it.
Phrases: {{list}}`,

    // ---- languages and translation
    language_native: `Write titles, summaries, tags, series names and author names in {{language}}, the way {{site}} users write them.`,
    language_fixed: `Write titles, summaries, tags, series names and the fandom, relationship and character names in {{language}}, keeping {{site}}'s conventions naturally adapted into {{language}}. Use only {{language}}; personal names and brand names may stay as they are. Author names may use any script a {{language}}-speaking user would pick.`,
    language_foreign: `This is a {{language}}-localized version of {{site}}, whose users normally write in {{native}}. The site guide's example tags and phrases are written in {{native}} — never copy them; use natural {{language}} equivalents with the same meaning.`,
    translation_same: `ALSO fill "title_tr" and "summary_tr" with natural {{translation}} translations, and "tags_tr" with the {{translation}} translation of each tag (same order and number as "tags"). Leave a field empty ("" or []) when the original is already in {{translation}}.`,
    translate_system: `You are a professional translator of fandom and web fiction text.`,
    translate: `Translate the "text" of every item into natural {{translation}}, the way {{translation}}-speaking fans would write it. Keep the tone, line breaks (\\n), fandom slang and formatting. Keep personal names as they are, or transliterate them only when that is how {{translation}} speakers would write them. Tags stay short like tags. If a text is already in {{translation}}, return "" for it. Reply with JSON only, in this exact shape: {"items":[{"id":0,"text":"..."}]}`,
    translate_comments_same: `Fill "body_tr" with a natural {{translation}} translation of each comment; leave it empty when the comment is already in {{translation}}.`,
    translate_text: `Translate the fan fiction passage in <passage> into natural {{translation}}, as a skilled literary translator would. Keep the paragraph breaks, the tone, the voice and the formatting. Keep personal names as they are, or transliterate them only when that is how {{translation}} speakers write them. Output only the translation.`,

    // ---- writing a work
    work_mode_work: `The story in <canon> is a published work of fiction with a fandom. The work in <work> is fan fiction about it, written by a fan who knows the story so far. {{user}} is the protagonist of the original and {{char}} a main character.`,
    work_mode_real: `The story in <canon> happened for real in its world. The work in <work> was written by someone living in that world, who only knows what is public there (news, rumors, broadcasts, posts online, what they saw themselves); private scenes of the story stay unknown to them or appear only as guesses. A work about real people of that world follows real-person fiction conventions. Nobody in that world knows they are in a story.`,
    brief_task: `Write reference notes (a canon brief) for writing the work in <work>, using the story in <story_context>: the characters the work involves (names, looks, personalities, speech styles, how they relate to each other), the setting and world rules, and the events, lines and details its premise builds on. Leave out what the work will not need. Write the notes in {{notes_language}}, compact, at most about {{max}} characters. Output only the notes.`,
    outline_task: `Plan the chapters of the work in <work>. {{shape}}
Build on the work's premise, tags and summary, the canon in <canon>, and the user's plot notes in <plot_notes> if there are any. Each chapter gets a title and a plan of two to four sentences saying what happens in it. Write the titles in {{language}} and the plans in {{notes_language}}.`,
    outline_complete: `It has {{total}} chapter(s) and is complete: the last chapter brings the story to its ending.`,
    outline_ongoing: `It is still being updated: plan its first {{total}} chapter(s). The story goes on after them, so the last of these chapters ends on a hook, not an ending.`,
    outline_abandoned: `The author stopped updating it after {{total}} chapter(s): plan those chapters. The last one leaves the main plot unresolved.`,
    outline_add: `Plan only chapter {{n}}, which follows the chapters already planned in <outline>. The work is still being updated, so this chapter does not end the story.`,
    outline_format: `OUTPUT FORMAT: Return ONLY a JSON object, with no code fences and no commentary:
{"chapters": [{"title": "", "title_tr": "", "plan": ""}]}
{{title_tr_rule}} Escape double quotes inside strings.`,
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
    comments_format: `OUTPUT FORMAT: Return ONLY a JSON object, with no code fences and no commentary:
{"comments": [{"author": "", "body": "use \\n for line breaks", "body_tr": "", "reply_to": -1, "time": ""}]}
"reply_to" is the number N of the comment [cN] this one replies to, or -1 for a new comment. The new comments are numbered after the existing ones (the first new one is [c{{next}}]). "time" is a relative time written the way {{site}} shows it. {{tr_rule}} Escape double quotes inside strings.`,
};

// Labels of the prompt editor (order = order in the list)
const PROMPT_LABELS = {
    system_list: '역할 · 목록 만들기 (확장 프롬프트 방식에서만)',
    system_write: '역할 · 개요·본문 쓰기 (확장 프롬프트 방식에서만)',
    system_brief: '역할 · 원작 자료 요약 (확장 프롬프트 방식에서만)',
    system_comments: '역할 · 댓글 쓰기 (확장 프롬프트 방식에서만)',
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
    format: '목록 · 출력 형식 (고치면 결과를 못 읽을 수 있어요)',
    npc_on: '현실 모드 · 주변 인물 넣기',
    npc_off: '현실 모드 · 주변 인물 넣지 말기',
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
    brief_task: '본문 · 원작 자료 요약 ({{max}}=최대 글자 수)',
    outline_task: '개요 · 만들기 지시 ({{shape}}=작품 형태)',
    outline_complete: '개요 · 완결',
    outline_ongoing: '개요 · 연재 중',
    outline_abandoned: '개요 · 미완 (연재 중단)',
    outline_add: '개요 · 한 화 추가 ({{n}}=화)',
    outline_format: '개요 · 출력 형식 (고치면 결과를 못 읽을 수 있어요)',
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
    comments_format: '댓글 · 출력 형식 (고치면 결과를 못 읽을 수 있어요)',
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

function fillTpl(template, vars = {}) {
    const filled = String(template ?? '').replace(/\{\{(\w+)\}\}/g, (m, k) => (Object.hasOwn(vars, k) ? String(vars[k]) : m));
    return filled.includes('{{') ? substitute(filled) : filled;
}

/** A prompt item: a saved prompt applied in its place, the user's edit, or the default. */
function getPrompt(key) {
    const s = getSettings();
    const id = s.promptUse?.[key];
    const saved = id ? s.promptSaves.find(x => x && x.id === id && x.key === key && typeof x.text === 'string') : null;
    if (saved && saved.text.trim()) return saved.text;
    const custom = s.prompts?.[key];
    return (typeof custom === 'string' && custom.trim()) ? custom : (DEFAULT_PROMPTS[key] ?? '');
}

/** getPrompt with its placeholders (and SillyTavern macros) filled in. */
function P(key, vars = {}) {
    return fillTpl(getPrompt(key), vars);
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
    if (!Array.isArray(s.promptSaves)) s.promptSaves = [];
    for (const k of ['modelOverrides', 'extMemoryChoice', 'presetPicks', 'prompts', 'promptUse', 'workDefaults']) {
        if (!s[k] || typeof s[k] !== 'object' || Array.isArray(s[k])) s[k] = {};
    }
    delete s.slopKiller;   // 0.1.0 setting, replaced by useSlopKiller (off unless chosen)
    if (s.presetSource === 'off') s.presetSource = 'current';   // 0.1.0: whether a preset is used is now 프롬프트 방식
    if (!['ext', 'preset'].includes(s.promptMode)) s.promptMode = 'ext';
    if (!['auto', 'on', 'off'].includes(s.npcMention)) s.npcMention = 'auto';
    s.workDefaults = { ...defaultSettings.workDefaults, ...s.workDefaults };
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
        parts.push(P('language_native', { ...vars, language: SITES[site].lang }));
    } else {
        parts.push(P('language_fixed', { ...vars, language: fixed }));
        const native = SITES[site].code;
        if (langCode(fixed) !== native) parts.push(P('language_foreign', { ...vars, language: fixed, native: LANG_LABEL[native] }));
    }
    parts.push(translation && sameCall ? P('translation_same', { translation }) : 'Leave "title_tr", "summary_tr" and "tags_tr" empty.');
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
    if (getSettings().promptMode !== 'preset') return out;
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
    return `<banned_phrases>\n${P('banned_phrases', { list })}\n</banned_phrases>`;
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

async function callCustomApi(api, messages, signal, maxTokens = 0) {
    const kind = API_KINDS[api.kind] ?? API_KINDS.openai;
    if (!String(api.model ?? '').trim()) throw new Error(`"${api.name}"에 모델이 정해지지 않았어요. 팬픽 창 설정의 연결에서 모델을 적어 주세요.`);
    const body = {
        chat_completion_source: kind.source,
        reverse_proxy: api.url,
        proxy_password: api.key || '',
        model: String(api.model).trim(),
        messages,
        max_tokens: maxTokens || clampInt(getSettings().maxTokens, 256, 200000, 4000),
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
async function callModel(messages, signal, connValue, modelOverride = '', tokenLimit = 0) {
    const c = ctx();
    const s = getSettings();
    const conn = resolveConnection(connValue);
    const forced = String(modelOverride ?? '').trim();
    const maxTokens = Math.max(clampInt(s.maxTokens, 256, 200000, 4000), Number(tokenLimit) || 0);

    if (conn.type === 'api') {
        if (!conn.api) throw new Error('골라 둔 API가 지워졌어요. 팬픽 창 설정의 연결에서 다시 골라 주세요.');
        return callCustomApi(forced ? { ...conn.api, model: forced } : conn.api, messages, signal, maxTokens);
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
const STATUSES = ['complete', 'ongoing', 'abandoned'];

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

function findFic(id) {
    const st = hasChat() ? getChatStore() : null;
    if (!st || !id) return null;
    for (const list of Object.values(st.lists)) {
        const f = list.find(x => x.id === id);
        if (f) return f;
    }
    return null;
}

/** The language a work (and its comments) is written in. */
function ficLanguage(f) {
    return f.lang || SITES[f.site]?.lang || 'Korean';
}

/** Language of working notes (canon brief, chapter plans): the reading language, else Korean (the panel's language). */
function notesLanguage() {
    return resolvedTranslation() || 'Korean';
}

// ---------------------------------------------------------------------------
// Request pieces shared by every generation
// ---------------------------------------------------------------------------
function baseVars(site) {
    const c = ctx();
    return { char: c.name2 || 'Character', user: c.name1 || 'User', site: SITES[site]?.name ?? site };
}

/** 추가 지시 (per mode), 주변 인물 (현실 모드), 넣지 않을 것, Slop-killer 금지어, fixed content rules. */
async function ruleBlocks(mode, vars) {
    const s = getSettings();
    const out = [];
    const extra = String((mode === 'real' ? s.extraReal : s.extraWork) ?? '').trim();
    if (extra) out.push(`<extra_instructions>\n${extra}\n</extra_instructions>`);
    if (mode === 'real' && (s.npcMention === 'on' || s.npcMention === 'off')) out.push(`<side_characters>\n${P(s.npcMention === 'on' ? 'npc_on' : 'npc_off', vars)}\n</side_characters>`);
    const items = String(s.excludeContent ?? '').trim();
    if (items) out.push(`<excluded_content>\n${P('exclude_content', { ...vars, items })}\n</excluded_content>`);
    const banned = await bannedPhrasesBlock();
    if (banned) out.push(banned);
    out.push(`<content_rules>\n${SAFETY_RULE}\n</content_rules>`);
    return out;
}

/**
 * Messages of a request. Extension prompt mode: the item's own role prompt as the system message.
 * Preset prompt mode: the picked preset toggles in its place (before / after the request, as the preset orders them).
 */
async function assembleMessages(systemKey, vars, userParts) {
    const s = getSettings();
    const preset = await buildPresetMessages();
    const messages = [...preset.before];
    if (s.promptMode !== 'preset') messages.push({ role: 'system', content: P(systemKey, vars) });
    messages.push({ role: 'user', content: userParts.filter(Boolean).join('\n\n') });
    messages.push(...preset.after);
    return messages;
}

/** Connection used for a separate translation: the translation connection, or the generation connection when that is "같이". */
function translationConnection() {
    const s = getSettings();
    if (!s.translateConn) return { conn: s.profileId, model: '' };
    if (s.translateConn === 'main') return { conn: '', model: s.translateModel };
    return { conn: s.translateConn, model: s.translateModel };
}

// ---------------------------------------------------------------------------
// Tasks: one at a time, can be stopped, results dropped when the chat changed meanwhile
// ---------------------------------------------------------------------------
let busy = null;      // { controller, chatId, what, label, site, mode, ficId }
const FAIL_TITLE = {
    list: '목록을 만들지 못했어요',
    translate: '번역하지 못했어요',
    brief: '원작 자료를 정리하지 못했어요',
    outline: '개요를 만들지 못했어요',
    part: '본문을 쓰지 못했어요',
    comments: '댓글을 만들지 못했어요',
    trtext: '본문을 번역하지 못했어요',
};

function setBusyLabel(label) {
    if (!busy) return;
    busy.label = label;
    renderBar();
    rerenderView();
}

async function runTask(what, label, extra, fn) {
    if (busy) return false;
    if (!hasChat()) { toastr.warning('먼저 채팅을 열어 주세요.'); return false; }
    const chatId = currentChatId();
    const controller = new AbortController();
    busy = { controller, chatId, what, label, ...extra };
    renderBar();
    rerenderView();
    const same = () => currentChatId() === chatId;
    let ok = false;
    try {
        await fn(controller.signal, same);
        if (same()) await saveChatStoreNow();
        ok = true;
    } catch (e) {
        if (e?.name === 'AbortError') toastr.info('멈췄어요.');
        else if (e?.code === 'chat-changed') toastr.warning('만드는 동안 채팅이 바뀌어서 결과를 저장하지 않았어요.');
        else {
            console.error(`[${MODULE}] ${what} failed`, e);
            toastr.error(esc(e?.message ?? e), FAIL_TITLE[what] ?? '만들지 못했어요', { timeOut: 8000 });
        }
    } finally {
        busy = null;
        renderBar();
        rerenderView();
    }
    return ok;
}

function chatChangedError() {
    const e = new Error('chat changed');
    e.code = 'chat-changed';
    return e;
}

// ---------------------------------------------------------------------------
// Listings
// ---------------------------------------------------------------------------
async function buildListRequest(site, mode, count, topic) {
    const s = getSettings();
    const st = getChatStore();
    const vars = { ...baseVars(site), count, unit: SITES[site].unit };
    const lang = resolvedLanguage();
    const translation = resolvedTranslation();
    const sameCall = !!translation && !s.translateConn;
    const story = await buildContextBlock();

    let modeText;
    if (mode === 'work') {
        const known = st.fandom?.trim();
        const rule = known ? P('fandom_known', { fandom: known }) : P('fandom_new');
        modeText = P('mode_work', { ...vars, fandom_rule: rule });
    } else {
        modeText = P('mode_real', vars);
    }
    const existing = (st.lists[site] ?? []).filter(f => f.mode === mode).slice(0, 40).map(f => `- "${f.title}" by ${f.author}`);

    const messages = await assembleMessages('system_list', vars, [
        `<story_context>\n${story}\n</story_context>`,
        `<task>\n${modeText}\n\n${P('task', vars)}\n</task>`,
        `<site_style>\n${P(`site_${site}`, vars)}\n</site_style>`,
        existing.length ? `<already_listed>\n${P('existing', vars)}\n${existing.join('\n')}\n</already_listed>` : '',
        topic ? `<user_request>\n${P('topic', { ...vars, topic })}\n</user_request>` : '',
        `<language>\n${languageBlock(site, lang, translation, sameCall)}\n</language>`,
        ...(await ruleBlocks(mode, vars)),
        P('format', vars),
    ]);
    return { messages, lang: lang ?? '', translation, sameCall };
}

function generateList() {
    const s = getSettings();
    const site = selSite;
    const mode = selMode;
    const count = clampInt(s.listCount, 1, 15, 5);
    const topic = topicText.trim();
    return runTask('list', '목록 만드는 중', { site, mode }, async (signal, same) => {
        const req = await buildListRequest(site, mode, count, topic);
        const raw = await callModel(req.messages, signal, s.profileId);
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
        if (!same()) throw chatChangedError();
        const made = arr.map(o => normFic(o, site, mode, req.lang, req.sameCall ? req.translation : '')).filter(f => f.title);
        if (!made.length) throw new Error('응답에 제목이 있는 작품이 없었어요.');
        const st = getChatStore();
        const fandom = String(json?.fandom ?? '').trim();
        if (mode === 'work' && !st.fandom && fandom) st.fandom = fandom.slice(0, 200);
        st.lists[site] = [...made, ...(st.lists[site] ?? [])];
        listPages.set(`${site}:${mode}`, 1);
        await saveChatStoreNow();
        rerenderView();
        if (req.translation && !req.sameCall) {
            setBusyLabel('번역 중');
            await translateFicFields(made, req.translation, signal, same);
        }
    });
}

/** Translates [{ text }] with the translate prompt; returns the translations in the same order ('' = keep the original). */
async function translateTexts(texts, translation, signal) {
    const out = [];
    const { conn, model } = translationConnection();
    for (let i = 0; i < texts.length; i += 60) {
        const chunk = texts.slice(i, i + 60);
        const items = chunk.map((text, id) => ({ id, text }));
        const messages = [
            { role: 'system', content: P('translate_system') },
            { role: 'user', content: `${P('translate', { translation })}\n\n${JSON.stringify({ items })}` },
        ];
        const raw = await callModel(messages, signal, conn, model);
        let json;
        try { json = extractJson(raw); } catch { json = { items: salvageArray(raw, 'items') }; }
        const got = Array.isArray(json?.items) ? json.items : (Array.isArray(json) ? json : []);
        if (!got.length) throw new Error('번역 응답에서 결과를 찾지 못했어요.');
        const byId = new Map(got.map(x => [Number(x?.id), String(x?.text ?? '').trim()]));
        chunk.forEach((_, k) => out.push(byId.get(k) ?? ''));
    }
    return out;
}

async function translateFicFields(fics, translation, signal, same) {
    for (let i = 0; i < fics.length; i += 8) {
        const batch = fics.slice(i, i + 8);
        const texts = [];
        const where = [];
        for (const f of batch) {
            texts.push(f.title); where.push([f, 'title']);
            if (f.summary) { texts.push(f.summary); where.push([f, 'summary']); }
            f.tags.forEach((t, k) => { texts.push(t); where.push([f, 'tag', k]); });
        }
        const tr = await translateTexts(texts, translation, signal);
        if (!same()) throw chatChangedError();
        for (const f of batch) f.tags_tr = f.tags.map(() => '');
        where.forEach(([f, field, k], n) => {
            const t = tr[n] ?? '';
            if (field === 'title') f.title_tr = t.slice(0, 300);
            else if (field === 'summary') f.summary_tr = t.slice(0, 3000);
            else f.tags_tr[k] = t.slice(0, 120);
        });
        for (const f of batch) {
            if (!f.tags_tr.some(Boolean)) f.tags_tr = [];
            f.trLang = translation;
        }
        saveChatStoreSoon();
        rerenderView();
    }
}

/** The 번역 N button: every untranslated work of the open site and mode. */
function translateListed() {
    const translation = resolvedTranslation();
    if (!translation) { toastr.info('번역할 언어를 먼저 골라 주세요 (⚙ 설정 → 언어·번역).'); return; }
    const site = selSite;
    const mode = selMode;
    const pool = (getChatStore()?.lists[site] ?? []).filter(f => f.mode === mode && f.trLang !== translation);
    if (!pool.length) return;
    return runTask('translate', '번역 중', { site, mode }, (signal, same) => translateFicFields(pool, translation, signal, same));
}

// ---------------------------------------------------------------------------
// Works: setup, canon brief, outline, chapters written part by part, comments, translation
// ---------------------------------------------------------------------------
const STATUS_LABEL = { complete: '완결', ongoing: '연재 중', abandoned: '미완 (연재 중단)' };
const RATING_TEXT = { G: 'General Audiences', T: 'Teen And Up Audiences', M: 'Mature', E: 'Explicit', NR: 'Not Rated' };
const WARNING_TEXT = { none: 'No Archive Warnings Apply', unwarned: 'Creator Chose Not To Use Archive Warnings', violence: 'Graphic Depictions Of Violence', death: 'Major Character Death' };

function defaultSetup(f) {
    const d = getSettings().workDefaults;
    const total = f.kind === 'oneshot' ? 1 : Math.max(1, f.status === 'complete' ? (f.total || f.chapters) : f.chapters);
    return {
        kind: f.kind,
        total: clampInt(total, 1, 300, 1),
        status: f.status,
        chapterChars: clampInt(d.chapterChars, 500, 50000, 5000),
        partChars: clampInt(d.partChars, 300, 10000, 2000),
        commentCount: clampInt(d.commentCount, 1, 30, 6),
        plot: '',
    };
}

/** The work data of a listing (made on first open; not saved until something changes). */
function workOf(f) {
    if (!f.work || typeof f.work !== 'object') f.work = { setup: defaultSetup(f), brief: '', outline: [], chapters: [] };
    const w = f.work;
    w.setup = { ...defaultSetup(f), ...(w.setup ?? {}) };
    if (w.setup.kind === 'oneshot') w.setup.total = 1;
    if (!Array.isArray(w.outline)) w.outline = [];
    if (!Array.isArray(w.chapters)) w.chapters = [];
    if (typeof w.brief !== 'string') w.brief = '';
    return w;
}

function chapterOf(w, ci) {
    const ch = (w.chapters[ci] ??= { parts: [], done: false, comments: [] });
    if (!Array.isArray(ch.parts)) ch.parts = [];
    if (!Array.isArray(ch.comments)) ch.comments = [];
    return ch;
}

const charCount = (t) => Array.from(String(t ?? '')).length;
const chapterChars = (ch) => (ch?.parts ?? []).reduce((a, p) => a + charCount(p.text), 0);
const hasText = (w) => w.chapters.some(ch => ch?.parts?.length);

/** Keeps the listing (chapter count, status) in step with the work's setup. */
function syncListing(f) {
    const st = f.work.setup;
    f.kind = st.kind;
    f.status = st.status;
    f.chapters = st.kind === 'oneshot' ? 1 : st.total;
    if (st.kind === 'oneshot') f.total = 1;
    else if (st.status === 'complete') f.total = st.total;
    else if (st.status === 'ongoing') f.total = 0;
    else if (f.total && f.total < st.total) f.total = 0;
}

function workBlock(f) {
    const w = f.work;
    const st = w.setup;
    const shape = st.kind === 'oneshot'
        ? 'A one-shot (a single chapter)'
        : `${st.total} chapter(s), ${st.status === 'complete' ? 'complete' : st.status === 'ongoing' ? 'still being updated' : 'abandoned: the author stopped after these chapters'}`;
    const lines = [
        `Site: ${SITES[f.site].name}`,
        `Title: ${f.title}`,
        `Author (pen name): ${f.author}`,
        f.fandom ? `Fandom: ${f.fandom}` : '',
        `Rating: ${RATING_TEXT[f.rating]}`,
        `Warnings: ${f.warnings.map(x => WARNING_TEXT[x]).join(', ')}`,
        f.category.length ? `Category: ${f.category.join(', ')}` : '',
        f.relationships.length ? `Relationships: ${f.relationships.join(', ')}` : '',
        f.characters.length ? `Characters: ${f.characters.join(', ')}` : '',
        f.tags.length ? `Tags: ${f.tags.join(', ')}` : '',
        f.series ? `Series: ${f.series}` : '',
        f.genre ? `Genre: ${f.genre}` : '',
        f.summary ? `Summary: ${f.summary}` : '',
        `Shape: ${shape}`,
        `Each chapter is about ${st.chapterChars} characters long.`,
    ];
    return `<work>\n${lines.filter(Boolean).join('\n')}\n</work>`;
}

function plotBlock(f) {
    const plot = String(f.work.setup.plot ?? '').trim();
    return plot ? `<plot_notes>\nThe user's notes on how the story should go (they may be written in any language; follow their intent):\n${plot}\n</plot_notes>` : '';
}

function outlineBlock(f, current = -1) {
    const o = f.work.outline;
    if (!o.length) return '';
    return `<outline>\n${o.map((c, i) => `Chapter ${i + 1}${c.title ? `: ${c.title}` : ''}${i === current ? ' (THIS CHAPTER)' : ''}\n${c.plan || '(no plan)'}`).join('\n\n')}\n</outline>`;
}

function partRecap(p) {
    return p.recap || `(…${truncate(String(p.text ?? '').slice(-300), 300)})`;
}

function previousChaptersBlock(f, ci) {
    const w = f.work;
    const lines = [];
    for (let i = 0; i < ci; i++) {
        const ch = w.chapters[i];
        const recap = (ch?.parts ?? []).map(partRecap).join(' ');
        const plan = w.outline[i]?.plan;
        lines.push(`Chapter ${i + 1}${w.outline[i]?.title ? `: ${w.outline[i].title}` : ''} — ${recap || (plan ? `(not written; planned) ${plan}` : '(not written)')}`);
    }
    return lines.length ? `<previous_chapters>\n${lines.join('\n')}\n</previous_chapters>` : '';
}

function chapterSoFarBlock(parts) {
    if (!parts.length) return '<chapter_so_far>\n(nothing written yet)\n</chapter_so_far>';
    const earlier = parts.slice(0, -1).map(partRecap).join(' ');
    const last = String(parts.at(-1).text ?? '');
    const tail = last.length > 1800 ? `…${last.slice(-1800)}` : last;
    return `<chapter_so_far>\n${earlier ? `Earlier in this chapter: ${earlier}\n\n` : ''}The chapter so far ends with:\n${tail}\n</chapter_so_far>`;
}

async function workCommon(f) {
    const vars = { ...baseVars(f.site), author: f.author };
    return {
        vars,
        canon: `<canon>\n${f.work.brief}\n</canon>`,
        mode: `<about_the_work>\n${P(f.mode === 'real' ? 'work_mode_real' : 'work_mode_work', vars)}\n</about_the_work>`,
        rules: await ruleBlocks(f.mode, vars),
    };
}

/** Canon brief: the chat (and memory / world info) condensed once per work, then reused by every request of it. */
async function makeBrief(f, signal, same) {
    const vars = { ...baseVars(f.site), notes_language: notesLanguage(), max: 3000 };
    const story = await buildContextBlock();
    const messages = await assembleMessages('system_brief', vars, [
        `<story_context>\n${story}\n</story_context>`,
        workBlock(f),
        plotBlock(f),
        `<task>\n${P('brief_task', vars)}\n</task>`,
        `<content_rules>\n${SAFETY_RULE}\n</content_rules>`,
    ]);
    const raw = await callModel(messages, signal, getSettings().profileId);
    const text = stripThinking(raw).replace(/^```\w*\n?|```$/g, '').trim();
    if (!text) throw new Error('원작 자료 요약이 비어 있었어요.');
    if (!same()) throw chatChangedError();
    f.work.brief = text.slice(0, 12000);
    saveChatStoreSoon();
}

async function ensureBrief(f, signal, same) {
    if (f.work.brief.trim()) return;
    setBusyLabel('원작 자료 정리 중');
    await makeBrief(f, signal, same);
    rerenderView();
}

async function makeOutline(f, { addOne = false } = {}, signal, same) {
    const w = f.work;
    await ensureBrief(f, signal, same);
    setBusyLabel('개요 만드는 중');
    const c = await workCommon(f);
    const st = w.setup;
    const translation = resolvedTranslation();
    const language = ficLanguage(f);
    const n = w.outline.length + 1;
    const shape = addOne ? P('outline_add', { ...c.vars, n }) : P(`outline_${st.status}`, { ...c.vars, total: st.total });
    const trRule = translation && langCode(translation) !== langCode(language)
        ? `Fill "title_tr" with a natural ${translation} translation of each title.`
        : 'Leave "title_tr" empty.';
    const messages = await assembleMessages('system_write', c.vars, [
        c.canon,
        workBlock(f),
        c.mode,
        plotBlock(f),
        addOne ? outlineBlock(f) : '',
        `<task>\n${P('outline_task', { ...c.vars, shape, language, notes_language: notesLanguage() })}\n</task>`,
        ...c.rules,
        P('outline_format', { ...c.vars, title_tr_rule: trRule }),
    ]);
    const raw = await callModel(messages, signal, getSettings().profileId);
    let json;
    try { json = extractJson(raw); } catch (e) {
        const salvaged = salvageArray(raw, 'chapters');
        if (!salvaged.length) throw e;
        json = { chapters: salvaged };
    }
    const arr = (Array.isArray(json) ? json : json?.chapters) ?? [];
    const rows = arr.map(x => ({
        title: String(x?.title ?? '').trim().slice(0, 200),
        title_tr: String(x?.title_tr ?? '').trim().slice(0, 200),
        plan: String(x?.plan ?? '').trim().slice(0, 2000),
    })).filter(x => x.title || x.plan);
    if (!rows.length) throw new Error('응답에서 개요를 찾지 못했어요.');
    if (!same()) throw chatChangedError();
    if (addOne) {
        w.outline.push(rows[0]);
        if (st.total < w.outline.length) { st.total = w.outline.length; syncListing(f); }
    } else {
        w.outline = rows.slice(0, st.total);
    }
    saveChatStoreSoon();
}

function splitRecap(raw) {
    let text = stripThinking(raw).replace(/^```\w*\n?/, '').replace(/```\s*$/, '');
    let recap = '';
    const m = /<recap>([\s\S]*?)(?:<\/recap>|$)/i.exec(text);
    if (m) {
        recap = m[1].trim().slice(0, 600);
        text = text.slice(0, m.index);
    }
    return { text: text.replace(/\n{3,}/g, '\n\n').trim(), recap };
}

/** Writes the next part of a chapter (or writes the last part again). */
async function writePart(f, ci, { redo = false } = {}, signal, same) {
    const w = f.work;
    const st = w.setup;
    await ensureBrief(f, signal, same);
    setBusyLabel('쓰는 중');
    const ch = chapterOf(w, ci);
    const before = redo ? ch.parts.slice(0, -1) : ch.parts;
    const written = before.reduce((a, p) => a + charCount(p.text), 0);
    const remaining = st.chapterChars - written;
    const isLast = remaining <= st.partChars * 1.25;
    const target = Math.max(200, isLast ? Math.max(remaining, Math.round(st.partChars * 0.5)) : st.partChars);
    const language = ficLanguage(f);
    const n = ci + 1;
    const c = await workCommon(f);
    const cjk = ['ko', 'ja', 'zh'].includes(langCode(language));
    const words = cjk ? '' : ` (roughly ${Math.round(target / 5.5)} words)`;
    const finalChapter = n >= st.total;
    const ending = !isLast ? P('write_mid', c.vars) : finalChapter ? P(`write_end_${st.status}`, { ...c.vars, n }) : P('write_end_next', { ...c.vars, n });
    const messages = await assembleMessages('system_write', c.vars, [
        c.canon,
        workBlock(f),
        c.mode,
        plotBlock(f),
        outlineBlock(f, ci),
        previousChaptersBlock(f, ci),
        chapterSoFarBlock(before),
        `<task>\n${P('write_task', { ...c.vars, n, chars: target, words })}\n${ending}\n</task>`,
        ...c.rules,
        P('write_format', { ...c.vars, language }),
    ]);
    const raw = await callModel(messages, signal, getSettings().profileId, '', Math.ceil(target * 2) + 800);
    const { text, recap } = splitRecap(raw);
    if (!text) throw new Error('응답에 본문이 없었어요.');
    if (!same()) throw chatChangedError();
    const part = { text, recap, at: Date.now() };
    if (redo && ch.parts.length) ch.parts[ch.parts.length - 1] = part;
    else ch.parts.push(part);
    ch.done = isLast;
    saveChatStoreSoon();
}

function commentsBlock(comments) {
    if (!comments.length) return '<comments>\n(no comments yet)\n</comments>';
    return `<comments>\n${comments.map((x, i) => `[c${i}]${x.reply_to >= 0 ? ` (reply to c${x.reply_to})` : ''} ${x.author}: ${x.body}`).join('\n')}\n</comments>`;
}

async function makeComments(f, ci, signal, same) {
    const s = getSettings();
    const w = f.work;
    const st = w.setup;
    const ch = chapterOf(w, ci);
    if (!ch.parts.length) throw new Error('이 화에 아직 본문이 없어요. 먼저 본문을 써 주세요.');
    const n = ci + 1;
    const c = await workCommon(f);
    const language = ficLanguage(f);
    const translation = resolvedTranslation();
    const sameCall = !!translation && !s.translateConn && langCode(translation) !== langCode(language);
    const count = clampInt(st.commentCount, 1, 30, 6);
    const notes = [];
    if (n >= st.total && st.status === 'complete') notes.push(P('comments_complete', c.vars));
    if (n >= st.total && st.status === 'abandoned') notes.push(P('comments_abandoned', c.vars));
    const recap = ch.parts.map(partRecap).join(' ');
    const last = String(ch.parts.at(-1).text ?? '');
    const chapter = `<chapter>\nChapter ${n} of ${st.total}${w.outline[ci]?.title ? `: ${w.outline[ci].title}` : ''}\nWhat happens: ${recap}\nHow it ends:\n${last.length > 1500 ? `…${last.slice(-1500)}` : last}\n</chapter>`;
    const messages = await assembleMessages('system_comments', c.vars, [
        workBlock(f),
        c.mode,
        chapter,
        commentsBlock(ch.comments),
        `<task>\n${P('comments_task', { ...c.vars, count, n, language })}${notes.length ? `\n${notes.join('\n')}` : ''}\n</task>`,
        `<site_style>\n${P(`comments_${f.site}`, c.vars)}\n</site_style>`,
        ...c.rules,
        P('comments_format', { ...c.vars, next: ch.comments.length, tr_rule: sameCall ? P('translate_comments_same', { translation }) : 'Leave "body_tr" empty.' }),
    ]);
    const raw = await callModel(messages, signal, s.profileId);
    let json;
    try { json = extractJson(raw); } catch (e) {
        const salvaged = salvageArray(raw, 'comments');
        if (!salvaged.length) throw e;
        json = { comments: salvaged };
    }
    const arr = (Array.isArray(json) ? json : json?.comments) ?? [];
    if (!same()) throw chatChangedError();
    const startAt = ch.comments.length;
    const made = arr.map((x, k) => {
        const idx = startAt + k;
        const r = Number(x?.reply_to);
        return {
            author: String(x?.author ?? '').trim().slice(0, 100) || 'Guest',
            body: String(x?.body ?? '').trim().slice(0, 4000),
            body_tr: sameCall ? String(x?.body_tr ?? '').trim().slice(0, 4000) : '',
            reply_to: Number.isInteger(r) && r >= 0 && r < idx ? r : -1,
            time: String(x?.time ?? '').trim().slice(0, 60),
            trLang: sameCall ? translation : '',
        };
    }).filter(x => x.body);
    if (!made.length) throw new Error('응답에서 댓글을 찾지 못했어요.');
    ch.comments.push(...made);
    saveChatStoreSoon();
    if (translation && !sameCall && langCode(translation) !== langCode(language)) {
        rerenderView();
        setBusyLabel('댓글 번역 중');
        const tr = await translateTexts(made.map(x => x.body), translation, signal);
        if (!same()) throw chatChangedError();
        made.forEach((x, k) => { x.body_tr = (tr[k] ?? '').slice(0, 4000); x.trLang = translation; });
        saveChatStoreSoon();
    }
}

/** Translates the parts of a chapter that have no translation in the reading language yet. */
async function translateChapter(f, ci, signal, same) {
    const translation = resolvedTranslation();
    const ch = chapterOf(f.work, ci);
    const { conn, model } = translationConnection();
    const todo = ch.parts.filter(p => p.trLang !== translation);
    for (const p of todo) {
        const messages = [
            { role: 'system', content: P('translate_system') },
            { role: 'user', content: `<passage>\n${p.text}\n</passage>\n\n${P('translate_text', { translation })}` },
        ];
        const raw = await callModel(messages, signal, conn, model, Math.ceil(charCount(p.text) * 2.2) + 400);
        const text = stripThinking(raw).replace(/^```\w*\n?|```\s*$/g, '').replace(/<\/?passage>/gi, '').trim();
        if (!text) throw new Error('번역 결과가 비어 있었어요.');
        if (!same()) throw chatChangedError();
        p.text_tr = text;
        p.trLang = translation;
        saveChatStoreSoon();
        rerenderView();
    }
}

function workTask(f, what, label, fn) {
    return runTask(what, label, { ficId: f.id, site: f.site, mode: f.mode }, (signal, same) => fn(signal, same));
}

// ---------------------------------------------------------------------------
// Site pages
// ---------------------------------------------------------------------------
const AO3_RATING = RATING_TEXT;
const AO3_WARNING = WARNING_TEXT;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const PAGE_SIZE = 10;

// Words of each site shown around a work's text
const SITE_WORDS = {
    ao3: { chapter: (n) => `Chapter ${n}`, comments: 'Comments', author: 'Author', none: 'No comments yet.' },
    lofter: { chapter: (n) => `第${n}篇`, comments: '评论', author: '作者', none: '还没有评论' },
    postype: { chapter: (n) => `${n}화`, comments: '댓글', author: '작성자', none: '아직 댓글이 없어요' },
    pixiv: { chapter: (n) => `第${n}話`, comments: 'コメント', author: '作者', none: 'まだコメントはありません' },
    joara: { chapter: (n) => `${n}화`, comments: '코멘트', author: '작가', none: '아직 코멘트가 없어요' },
};

const num = (n) => Number(n || 0).toLocaleString('en-US');
const pad2 = (n) => String(n).padStart(2, '0');

/** Korean count style of Joara: 2,741 · 8.3만 · 252.9만 */
function koNum(n) {
    n = Number(n) || 0;
    if (n < 10000) return n.toLocaleString('en-US');
    const v = n / 10000;
    return `${v >= 100 ? Math.round(v) : Math.round(v * 10) / 10}만`;
}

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

/** Attributes of a list card: opens the work when clicked (not on the work page's own header). */
function cardAttrs(f, header) {
    return header ? '' : ` data-open="${esc(f.id)}" tabindex="0"`;
}

function delBtn(f, header) {
    if (header) return '';
    return `<button class="stff-del" data-act="del" data-id="${esc(f.id)}" title="이 작품 지우기"><i class="fa-solid fa-xmark"></i></button>`;
}

function writtenBadge(f, header) {
    if (header || !f.work?.chapters?.some(ch => ch?.parts?.length)) return '';
    const n = f.work.chapters.filter(ch => ch?.parts?.length).length;
    return `<span class="stff-written" title="본문을 쓴 화"><i class="fa-solid fa-book-open"></i> ${n}</span>`;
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

function renderAo3(f, header = false) {
    const tag = (t) => `<li><a>${t}</a></li>`;
    const warnTags = f.warnings.map(w => `<li class="warn"><strong><a>${esc(AO3_WARNING[w])}</a></strong></li>`).join('');
    const rels = f.relationships.map(r => tag(esc(r))).join('');
    const chars = f.characters.map(r => tag(esc(r))).join('');
    const free = f.tags.map((_, i) => tag(shownTag(f, i))).join('');
    const chapters = `${f.chapters}/${f.total || '?'}`;
    const language = f.lang || SITES.ao3.lang;
    return `<li class="stff-ao3-work"${cardAttrs(f, header)}>
        ${delBtn(f, header)}
        <div class="stff-ao3-head">
            ${ao3Squares(f)}
            <h4 class="stff-ao3-heading"><a class="stff-ao3-title">${shown(f, 'title')}</a> by <a class="stff-ao3-author">${esc(f.author)}</a> ${writtenBadge(f, header)}</h4>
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

function ao3Top() {
    return `<div class="stff-ao3-banner"><span class="stff-ao3-logo">Archive of Our Own</span><span class="stff-ao3-beta">beta</span></div>
        <div class="stff-ao3-nav"><span>Fandoms</span><span>Browse</span><span>Search</span><span>About</span></div>`;
}

function ao3Page(fics, st, extra, total) {
    const fandom = selMode === 'work' ? fandomName(st) : '';
    const heading = `${num(total)} Work${total === 1 ? '' : 's'}${fandom ? ` in <a>${esc(fandom)}</a>` : ''}`;
    return `<div class="stff-ao3">
        ${ao3Top()}
        <div class="stff-ao3-main">
            <h2 class="stff-ao3-h2">${heading}</h2>
            ${extra}
            <ol class="stff-ao3-list">${fics.map(f => renderAo3(f)).join('')}</ol>
        </div>
    </div>`;
}

// ---- LOFTER ----------------------------------------------------------------
function renderLofter(f, header = false) {
    const tags = [f.fandom, ...f.relationships].filter(Boolean).map(t => `<span>#${esc(t)}</span>`).join('')
        + f.tags.map((_, i) => `<span>#${shownTag(f, i)}</span>`).join('');
    const heat = f.stats.likes + f.stats.recommends + f.stats.comments;
    const coll = f.kind === 'series' || f.series
        ? `<div class="stff-lof-coll"><i class="fa-solid fa-layer-group"></i> 合集 · ${esc(f.series || f.title)} <span>${f.status === 'complete' ? `已完结 · 共${f.chapters}篇` : `更新至第${f.chapters}篇`}</span></div>`
        : '';
    return `<div class="stff-lof-card"${cardAttrs(f, header)}>
        ${delBtn(f, header)}
        <div class="stff-lof-user">
            <span class="stff-lof-avatar" style="${coverStyle({ title: f.author, author: '' })}">${esc(Array.from(f.author)[0] ?? '?')}</span>
            <span class="stff-lof-name">${esc(f.author)}</span>
            ${writtenBadge(f, header)}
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

function lofterTop(st) {
    const fandom = selMode === 'work' ? fandomName(st) : '';
    return `<div class="stff-lof-top"><span class="stff-lof-logo">LOFTER</span><span class="stff-lof-search"><i class="fa-solid fa-magnifying-glass"></i> ${esc(fandom || '同人')}</span></div>`;
}

function lofterPage(fics, st, extra, total) {
    const fandom = selMode === 'work' ? fandomName(st) : '';
    return `<div class="stff-lof">
        ${lofterTop(st)}
        ${fandom ? `<div class="stff-lof-taghead"><b>#${esc(fandom)}</b><span>${num(total)} 篇内容</span></div>` : ''}
        <div class="stff-lof-tabs"><span class="on">最新</span><span>热门</span><span>文章</span></div>
        ${extra}
        <div class="stff-lof-list">${fics.map(f => renderLofter(f)).join('')}</div>
    </div>`;
}

// ---- Postype ---------------------------------------------------------------
function renderPostype(f, header = false) {
    const tags = [f.fandom, ...f.relationships].filter(Boolean).map(t => `<span>#${esc(t)}</span>`).join('')
        + f.tags.map((_, i) => `<span>#${shownTag(f, i)}</span>`).join('');
    const adult = f.rating === 'E';
    return `<div class="stff-pt-card"${cardAttrs(f, header)}>
        ${delBtn(f, header)}
        <div class="stff-pt-body">
            ${f.series ? `<div class="stff-pt-series">${esc(f.series)} · ${f.chapters}화${f.status === 'complete' ? ' (완결)' : ''}</div>` : ''}
            <div class="stff-pt-title">${adult ? '<span class="stff-pt-adult">성인</span>' : ''}${shown(f, 'title')} ${writtenBadge(f, header)}</div>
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

function postypeTop(st) {
    const fandom = selMode === 'work' ? fandomName(st) : '';
    return `<div class="stff-pt-top"><span class="stff-pt-logo">POSTYPE</span><span class="stff-pt-search"><i class="fa-solid fa-magnifying-glass"></i> ${esc(fandom ? `#${fandom}` : '2차 창작')}</span></div>`;
}

function postypePage(fics, st, extra, total) {
    const fandom = selMode === 'work' ? fandomName(st) : '';
    return `<div class="stff-pt">
        ${postypeTop(st)}
        <div class="stff-pt-tabs"><span class="on">포스트</span><span>시리즈</span><span>채널</span></div>
        ${fandom ? `<div class="stff-pt-count">#${esc(fandom)} 포스트 ${num(total)}개</div>` : ''}
        ${extra}
        <div class="stff-pt-list">${fics.map(f => renderPostype(f)).join('')}</div>
    </div>`;
}

// ---- pixiv -----------------------------------------------------------------
function renderPixiv(f, header = false) {
    const tags = [f.fandom, ...f.relationships].filter(Boolean).map(t => `<span>#${esc(t)}</span>`).join('')
        + f.tags.map((_, i) => `<span>#${shownTag(f, i)}</span>`).join('');
    const minutes = Math.max(1, Math.round(f.length / 500));
    const r18 = f.rating === 'E' ? '<span class="stff-px-r18">R-18</span>' : '';
    return `<div class="stff-px-card"${cardAttrs(f, header)}>
        ${delBtn(f, header)}
        <div class="stff-px-cover" style="${coverStyle(f)}">
            ${r18}
            <span class="stff-px-covertitle">${esc(truncate(f.title, 24))}</span>
            ${f.series ? `<span class="stff-px-coverseries"><i class="fa-solid fa-book"></i> ${f.chapters}</span>` : ''}
        </div>
        <div class="stff-px-main">
            ${f.series ? `<div class="stff-px-series"><i class="fa-solid fa-book"></i> ${esc(f.series)} #${f.chapters}</div>` : ''}
            <div class="stff-px-title">${shown(f, 'title')} ${writtenBadge(f, header)}</div>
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

function pixivTop(st) {
    const fandom = selMode === 'work' ? fandomName(st) : '';
    return `<div class="stff-px-top"><span class="stff-px-logo">pixiv</span><span class="stff-px-search"><i class="fa-solid fa-magnifying-glass"></i> ${esc(fandom || '小説')}</span></div>`;
}

function pixivPage(fics, st, extra, total) {
    const fandom = selMode === 'work' ? fandomName(st) : '';
    return `<div class="stff-px">
        ${pixivTop(st)}
        <div class="stff-px-tabs"><span>トップ</span><span>イラスト</span><span>マンガ</span><span class="on">小説</span></div>
        ${fandom ? `<div class="stff-px-head"><b>${esc(fandom)}</b>の小説 <span>${num(total)}件</span></div>` : ''}
        ${extra}
        <div class="stff-px-list">${fics.map(f => renderPixiv(f)).join('')}</div>
    </div>`;
}

// ---- Joara (mobile search result look) -------------------------------------
function joaraTitlePrefix(f) {
    const t = String(f.title ?? '').trim();
    return !t.startsWith('[') && f.fandom ? `[${esc(f.fandom)}] ` : '';
}

function renderJoara(f, header = false) {
    const status = f.status === 'complete' ? '완결' : '무료 연재';
    const chips = [f.fandom, f.genre].filter(Boolean).map(t => `<span>${esc(t)}</span>`).join('');
    return `<div class="stff-jr-row"${cardAttrs(f, header)}>
        ${delBtn(f, header)}
        <div class="stff-jr-left">
            <div class="stff-jr-cover" style="${coverStyle(f)}">
                <span class="stff-jr-ctitle">${esc(truncate(f.title, 22))}</span>
                ${f.rating === 'E' ? '<b class="stff-jr-19">19</b>' : ''}
                <i class="fa-regular fa-star stff-jr-star"></i>
            </div>
            <div class="stff-jr-vote">투표하기 <i class="fa-solid fa-heart"></i></div>
        </div>
        <div class="stff-jr-info">
            <div class="stff-jr-meta">패러디 · ${status} · ${num(f.chapters)}화 ${writtenBadge(f, header)}</div>
            <div class="stff-jr-title">${joaraTitlePrefix(f)}${shown(f, 'title')}</div>
            <div class="stff-jr-author">${esc(f.author)}</div>
            ${f.summary ? `<div class="stff-jr-intro">${shown(f, 'summary', { block: true })}</div>` : ''}
            <div class="stff-jr-stats">
                <span><i class="fa-regular fa-eye"></i> ${koNum(f.stats.views)}</span>
                <span><i class="fa-solid fa-thumbs-up"></i> ${koNum(f.stats.likes)}</span>
                <span><i class="fa-solid fa-star"></i> ${koNum(f.stats.bookmarks)}</span>
                ${f.stats.comments ? `<span><i class="fa-solid fa-comment-dots"></i> ${koNum(f.stats.comments)}</span>` : ''}
            </div>
            ${chips ? `<div class="stff-jr-chips">${chips}</div>` : ''}
            ${f.tags.length && f.tags.some(Boolean) ? `<div class="stff-jr-tags">${f.tags.map((_, i) => `<span>#${shownTag(f, i)}</span>`).join('')}</div>` : ''}
        </div>
    </div>`;
}

function joaraTop(st, title = '') {
    const q = title || (selMode === 'work' ? fandomName(st) : '') || '패러디';
    return `<div class="stff-jr-top"><i class="fa-solid fa-chevron-left"></i><span class="stff-jr-q">${esc(q)}</span><i class="fa-solid fa-magnifying-glass"></i><i class="fa-solid fa-sliders"></i></div>`;
}

function joaraPage(fics, st, extra, total) {
    const all = (st.lists.joara ?? []).filter(f => f.mode === selMode);
    const keywords = all.filter(f => f.tags.length).length;
    return `<div class="stff-jr">
        ${joaraTop(st)}
        <div class="stff-jr-tabs"><span>전체 ${num(total)}</span><span class="on">제목 <b>${num(total)}</b></span><span>작가 0</span><span>키워드 ${num(keywords)}</span></div>
        ${extra}
        <div class="stff-jr-list">${fics.map(f => renderJoara(f)).join('')}</div>
    </div>`;
}

const SITE_PAGES = { ao3: ao3Page, lofter: lofterPage, postype: postypePage, pixiv: pixivPage, joara: joaraPage };
const SITE_CARDS = { ao3: renderAo3, lofter: renderLofter, postype: renderPostype, pixiv: renderPixiv, joara: renderJoara };

function siteTop(site, st, f) {
    switch (site) {
        case 'ao3': return ao3Top();
        case 'lofter': return lofterTop(st);
        case 'postype': return postypeTop(st);
        case 'pixiv': return pixivTop(st);
        default: return joaraTop(st, f?.title);
    }
}

function pagerHtml(page, pages) {
    if (pages <= 1) return '';
    const from = Math.max(1, Math.min(page - 2, pages - 4));
    const to = Math.min(pages, from + 4);
    const nums = [];
    for (let p = from; p <= to; p++) nums.push(`<button data-act="page" data-page="${p}" class="${p === page ? 'on' : ''}">${p}</button>`);
    return `<div class="stff-pager">
        <button data-act="page" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''} title="이전 페이지"><i class="fa-solid fa-chevron-left"></i></button>
        ${nums.join('')}
        <button data-act="page" data-page="${page + 1}" ${page >= pages ? 'disabled' : ''} title="다음 페이지"><i class="fa-solid fa-chevron-right"></i></button>
    </div>`;
}

// ---------------------------------------------------------------------------
// Work page
// ---------------------------------------------------------------------------
function paragraphs(text) {
    return String(text ?? '').split(/\n+/).map(t => t.trim()).filter(Boolean).map(t => `<p>${esc(t)}</p>`).join('');
}

function partHtml(p) {
    const translation = resolvedTranslation();
    const tr = translation && p.trLang === translation ? p.text_tr : '';
    if (!tr) return paragraphs(p.text);
    if (getSettings().trDisplay === 'both') return `${paragraphs(p.text)}<div class="stff-tr">${paragraphs(tr)}</div>`;
    return paragraphs(tr);
}

function commentHtml(f, x, i, children) {
    const translation = resolvedTranslation();
    const tr = translation && x.trLang === translation && x.body_tr ? x.body_tr : '';
    const both = getSettings().trDisplay === 'both';
    const body = tr ? (both ? `${esc(x.body).replace(/\n/g, '<br>')}<div class="stff-tr">${esc(tr).replace(/\n/g, '<br>')}</div>` : `<span title="${esc(x.body)}">${esc(tr).replace(/\n/g, '<br>')}</span>`) : esc(x.body).replace(/\n/g, '<br>');
    const op = x.author === f.author;
    return `<li class="stff-cmt${op ? ' op' : ''}">
        <div class="stff-cmt-head"><span class="stff-cmt-av" style="${coverStyle({ title: x.author, author: 'c' })}"></span><b>${esc(x.author)}</b>${op ? `<span class="stff-cmt-badge">${esc(SITE_WORDS[f.site].author)}</span>` : ''}<span class="stff-cmt-time">${esc(x.time)}</span></div>
        <div class="stff-cmt-body">${body}</div>
        ${children.length ? `<ul class="stff-cmt-replies">${children.join('')}</ul>` : ''}
    </li>`;
}

function commentsListHtml(f, comments) {
    const kids = comments.map(() => []);
    const roots = [];
    // replies nest under the comment they answer (in order); replies to replies go under the same root
    const rootOf = comments.map((x, i) => (x.reply_to >= 0 && x.reply_to < i ? x.reply_to : -1));
    const findRoot = (i) => { let r = i; let guard = 0; while (rootOf[r] >= 0 && guard++ < 50) r = rootOf[r]; return r; };
    comments.forEach((x, i) => {
        const r = rootOf[i] >= 0 ? findRoot(i) : -1;
        if (r >= 0 && r !== i) kids[r].push(i); else roots.push(i);
    });
    return roots.map(i => commentHtml(f, comments[i], i, kids[i].map(k => commentHtml(f, comments[k], k, [])))).join('');
}

function workSetupHtml(f) {
    const st = f.work.setup;
    const oneshot = st.kind === 'oneshot';
    const totalLabel = { complete: '전체 화수', ongoing: '지금까지 올라온 화수 (나중에 늘릴 수 있어요)', abandoned: '끊긴 화수 (이 화에서 연재가 멈춰요)' }[st.status];
    return `<div class="stff-wgrid">
        <label>형태<select data-w="kind"><option value="oneshot" ${oneshot ? 'selected' : ''}>단편</option><option value="series" ${oneshot ? '' : 'selected'}>연재 (여러 화)</option></select></label>
        <label>상태<select data-w="status">${STATUSES.map(k => `<option value="${k}" ${st.status === k ? 'selected' : ''}>${STATUS_LABEL[k]}</option>`).join('')}</select></label>
        ${oneshot ? '' : `<label>${totalLabel}<input type="number" data-w="total" min="1" max="300" value="${st.total}"></label>`}
        <label>${oneshot ? '전체 분량' : '회별 분량'} (글자)<input type="number" data-w="chapterChars" min="500" max="50000" step="500" value="${st.chapterChars}"></label>
        <label>한 번에 쓸 분량 (글자)<input type="number" data-w="partChars" min="300" max="10000" step="100" value="${st.partChars}"></label>
        <label>댓글 한 번에<input type="number" data-w="commentCount" min="1" max="30" value="${st.commentCount}"></label>
    </div>
    <label class="stff-wlabel">대략적인 전개 <small>선택 · 아무 언어나 OK</small></label>
    <textarea data-w="plot" rows="3" placeholder="예: 둘이 처음 만난 날로 돌아가는 회귀물. 중반에 오해가 생기고, 마지막엔 화해하며 끝.">${esc(st.plot)}</textarea>
    <p class="stff-whint">본문은 "한 번에 쓸 분량"씩 나눠서 만들어요. 화 분량에 닿으면 그 화가 끝나요.</p>`;
}

function workBriefHtml(f) {
    const w = f.work;
    const b = busy?.ficId === f.id;
    return `<p class="stff-whint">채팅·기억·월드 인포를 이 작품에 필요한 만큼만 한 번 정리해 두고, 개요·본문을 만들 때마다 이걸 써요. 직접 고쳐도 돼요.</p>
        <textarea data-w="brief" rows="6" placeholder="아직 없어요. 개요나 본문을 처음 만들 때 자동으로 만들어져요.">${esc(w.brief)}</textarea>
        <div class="stff-wrow"><button class="stff-btn" data-act="w-brief" ${busy ? 'disabled' : ''}>${b && busy.what === 'brief' ? '<i class="fa-solid fa-spinner fa-spin"></i> ' : ''}${w.brief.trim() ? '다시 만들기' : '지금 만들기'}</button></div>`;
}

function workOutlineHtml(f) {
    const w = f.work;
    const rows = w.outline.map((c, i) => `<div class="stff-orow">
        <div class="stff-orow-head"><b>${esc(SITE_WORDS[f.site].chapter(i + 1))}</b><input type="text" data-wo="title" data-i="${i}" value="${esc(c.title)}" placeholder="제목">${c.title_tr ? `<small>${esc(c.title_tr)}</small>` : ''}</div>
        <textarea data-wo="plan" data-i="${i}" rows="2" placeholder="이 화에서 일어날 일">${esc(c.plan)}</textarea>
    </div>`).join('');
    const canAdd = w.setup.kind === 'series' && w.setup.status === 'ongoing' && w.outline.length;
    return `<p class="stff-whint">화마다 제목과 할 일을 짧게 정해요. 없어도 본문은 쓸 수 있고, 고쳐 두면 그대로 따라 써요.</p>
        ${rows || '<p class="stff-whint">아직 개요가 없어요.</p>'}
        <div class="stff-wrow">
            <button class="stff-btn" data-act="w-outline" ${busy ? 'disabled' : ''}>${w.outline.length ? '개요 다시 만들기' : '개요 만들기'}</button>
            ${canAdd ? `<button class="stff-btn" data-act="w-outline-add" ${busy ? 'disabled' : ''}>다음 화 개요 추가</button>` : ''}
        </div>`;
}

function workSection(id, title, inner, openDefault) {
    const open = workSecOpen.has(id) || (openDefault && !workSecClosed.has(id));
    return `<details class="stff-wsec" data-wsec="${id}" ${open ? 'open' : ''}><summary>${title}</summary><div class="stff-wsec-body">${inner}</div></details>`;
}

function workLowerHtml(f) {
    const w = workOf(f);
    const st = w.setup;
    const words = SITE_WORDS[f.site];
    const ci = Math.min(Math.max(0, openChapter), st.total - 1);
    const ch = w.chapters[ci] ?? { parts: [], done: false, comments: [] };
    const len = chapterChars(ch);
    const mine = busy?.ficId === f.id;
    const translation = resolvedTranslation();

    const nav = st.kind === 'oneshot' ? '' : `<div class="stff-chapnav">${Array.from({ length: st.total }, (_, i) => {
        const c = w.chapters[i];
        const state = c?.done ? 'done' : c?.parts?.length ? 'part' : '';
        return `<button class="${i === ci ? 'on' : ''} ${state}" data-act="w-chap" data-i="${i}">${esc(words.chapter(i + 1))}${state === 'done' ? ' <i class="fa-solid fa-check"></i>' : ''}</button>`;
    }).join('')}${st.status === 'ongoing' ? '<button class="stff-chap-add" data-act="w-addch" title="한 화 늘리기"><i class="fa-solid fa-plus"></i></button>' : ''}</div>`;

    const title = w.outline[ci]?.title;
    const heading = st.kind === 'oneshot' ? '' : `<h3 class="stff-chap-title">${esc(words.chapter(ci + 1))}${title ? `: ${esc(title)}` : ''}</h3>`;
    const status = mine ? `<div class="stff-wbusy"><i class="fa-solid fa-spinner fa-spin"></i> ${esc(busy.label)}…</div>` : '';
    const untranslated = translation && ch.parts.some(p => p.trLang !== translation) && langCode(translation) !== langCode(ficLanguage(f));
    const canWrite = !busy;
    const textCtl = `<div class="stff-wrow stff-wctl">
        <span class="stff-wcount">${num(len)} / ${num(st.chapterChars)}자${ch.done ? ' · 이 화 완료' : ''}</span>
        ${!ch.done ? `<button class="stff-btn primary" data-act="w-write" ${canWrite ? '' : 'disabled'}><i class="fa-solid fa-feather"></i> ${ch.parts.length ? '이어 쓰기' : '쓰기 시작'} (약 ${num(Math.max(200, Math.min(st.partChars, Math.max(st.chapterChars - len, Math.round(st.partChars * 0.5)))))}자)</button>` : ''}
        ${!ch.done && ch.parts.length ? `<button class="stff-btn" data-act="w-end" ${canWrite ? '' : 'disabled'} title="더 쓰지 않고 이 화를 끝난 것으로 해요">여기서 이 화 끝내기</button>` : ''}
        ${ch.parts.length ? `<button class="stff-btn" data-act="w-redo" ${canWrite ? '' : 'disabled'}>마지막 부분 다시 쓰기</button><button class="stff-btn" data-act="w-dellast" ${canWrite ? '' : 'disabled'}>마지막 부분 지우기</button>` : ''}
        ${untranslated ? `<button class="stff-btn" data-act="w-tr" ${canWrite ? '' : 'disabled'}><i class="fa-solid fa-language"></i> 이 화 번역</button>` : ''}
        ${ch.done && ci + 1 < st.total ? `<button class="stff-btn primary" data-act="w-chap" data-i="${ci + 1}">${esc(words.chapter(ci + 2))}로 <i class="fa-solid fa-arrow-right"></i></button>` : ''}
    </div>`;

    const comments = ch.comments ?? [];
    const commentsHtml = ch.parts.length ? `<div class="stff-wcomments">
        <h4>${esc(words.comments)} <span>${comments.length}</span></h4>
        ${comments.length ? `<ul class="stff-cmt-list">${commentsListHtml(f, comments)}</ul>` : `<p class="stff-cmt-none">${esc(words.none)}</p>`}
        <div class="stff-wrow">
            <button class="stff-btn" data-act="w-comments" ${canWrite ? '' : 'disabled'}><i class="fa-regular fa-comments"></i> ${comments.length ? '댓글 더 만들기' : '댓글 만들기'} (${st.commentCount}개)</button>
            ${comments.length ? `<button class="stff-btn" data-act="w-clearcomments" ${canWrite ? '' : 'disabled'}>이 화 댓글 지우기</button>` : ''}
        </div>
    </div>` : '';

    return `${nav}
        <div class="stff-wchapter">
            ${heading}
            <div class="stff-wtext">${ch.parts.length ? ch.parts.map(partHtml).join('') : '<p class="stff-wempty">아직 본문이 없어요. 아래에서 쓰기 시작을 눌러 주세요.</p>'}</div>
            ${status}
            ${textCtl}
        </div>
        ${commentsHtml}`;
}

function renderWork() {
    const body = $id('stff_body');
    if (!body || view !== 'work') return;
    const f = findFic(openFicId);
    if (!f) { view = 'list'; renderAll(); return; }
    const w = workOf(f);
    const top = body.scrollTop;
    body.innerHTML = `<div class="stff-page stff-site-${f.site}"><div class="stff-work">
        ${siteTop(f.site, getChatStore(), f)}
        <div class="stff-whead">${f.site === 'ao3' ? `<ol class="stff-ao3-list">${renderAo3(f, true)}</ol>` : SITE_CARDS[f.site](f, true)}</div>
        <div class="stff-wtools">
            ${workSection('setup', '<i class="fa-solid fa-sliders"></i> 분량·전개 설정', workSetupHtml(f), !hasText(w))}
            ${workSection('brief', '<i class="fa-solid fa-scroll"></i> 원작 자료 요약', workBriefHtml(f), false)}
            ${workSection('outline', '<i class="fa-solid fa-list-ol"></i> 개요', workOutlineHtml(f), false)}
        </div>
        <div id="stff_wlower">${workLowerHtml(f)}</div>
    </div></div>`;
    body.scrollTop = top;
}

/** Redraws only the chapter list, the chapter and its comments (the setup form keeps focus and what is being typed). */
function renderWorkLower() {
    const box = $id('stff_wlower');
    const f = findFic(openFicId);
    if (!box || view !== 'work' || !f) return;
    box.innerHTML = workLowerHtml(f);
}

// Number fields of the setup: applied as typed, the lower part is redrawn a moment later — never inside a
// blur/change (a button click right after typing must not land on a redrawn button)
let workRedrawTimer = null;
function scheduleWorkRedraw(delay) {
    clearTimeout(workRedrawTimer);
    workRedrawTimer = setTimeout(() => { workRedrawTimer = null; renderWorkLower(); renderBar(); }, delay);
}

// ---------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------
let selSite = 'ao3';
let selMode = 'work';
let view = 'list';         // list | work | settings | wi
let backView = 'list';     // where the settings' 돌아가기 goes
let openFicId = null;
let openChapter = 0;
let topicText = '';
const listPages = new Map();   // 'site:mode' → page
const workSecOpen = new Set();
const workSecClosed = new Set();
let apiEdit = null;        // null | { id } ('' = new)
let apiTesting = false;
const apiModelCache = new Map();
let wiOpenBooks = new Set();
let wiFilter = '';
let prKey = Object.keys(PROMPT_LABELS)[0];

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
    ov.addEventListener('keydown', onKeyDown);
    ov.addEventListener('pointerdown', onPointerDown, true);
    // <details> remember whether they are open across re-renders ('toggle' does not bubble)
    ov.addEventListener('toggle', (e) => {
        const d = e.target;
        if (d?.dataset?.sec) { if (d.open) secOpen.add(d.dataset.sec); else secOpen.delete(d.dataset.sec); }
        if (d?.dataset?.wsec) {
            if (d.open) { workSecOpen.add(d.dataset.wsec); workSecClosed.delete(d.dataset.wsec); }
            else { workSecOpen.delete(d.dataset.wsec); workSecClosed.add(d.dataset.wsec); }
        }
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
    if (view !== 'work' || !findFic(openFicId)) view = 'list';
    $id('stff_overlay').classList.add('open');
    renderAll();
}

function closePanel() {
    $id('stff_overlay')?.classList.remove('open');
    apiEdit = null;
}

function renderAll() {
    if (!$id('stff_overlay')) return;
    document.querySelectorAll('#stff_overlay .stff-site').forEach(b => b.classList.toggle('on', b.dataset.site === selSite && (view === 'list' || view === 'work')));
    renderBar();
    rerenderView();
}

function rerenderView() {
    if (!isOpen()) return;
    if (view === 'settings') renderSettings();
    else if (view === 'wi') renderWorldInfo();
    else if (view === 'work') renderWork();
    else renderList();
}

function busyHtml() {
    return `<button class="stff-primary" data-act="stop"><i class="fa-solid fa-stop"></i> 중지</button><span class="stff-bar-info"><i class="fa-solid fa-spinner fa-spin"></i> ${esc(busy.label)}</span>`;
}

function renderBar() {
    const bar = $id('stff_bar');
    if (!bar) return;
    if (view === 'settings' || view === 'wi') {
        const title = view === 'wi' ? '참고할 월드 인포 (이 채팅)' : '설정';
        bar.innerHTML = `<button data-act="${view === 'wi' ? 'settings' : 'back'}"><i class="fa-solid fa-arrow-left"></i> 돌아가기</button><span class="stff-bar-title">${title}</span>${busy ? `<span class="stff-bar-gap"></span>${busyHtml()}` : ''}`;
        return;
    }
    if (view === 'work') {
        const f = findFic(openFicId);
        bar.innerHTML = `<button data-act="to-list"><i class="fa-solid fa-arrow-left"></i> 목록</button><span class="stff-bar-title stff-bar-work">${f ? shown(f, 'title') : ''}</span><span class="stff-bar-gap"></span>${busy ? busyHtml() : ''}`;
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
        <input id="stff_topic" type="text" maxlength="500" placeholder="주제/요청 (선택) — 예: 현대 AU 위주, 조연 커플링" value="${esc(topicText)}">
        ${busy ? busyHtml() : `<button class="stff-primary" data-act="generate" ${hasChat() ? '' : 'disabled'}><i class="fa-solid fa-wand-magic-sparkles"></i> 목록 생성</button>`}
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
    const all = (st.lists[selSite] ?? []).filter(f => f.mode === selMode);
    const key = `${selSite}:${selMode}`;
    const pages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
    const page = Math.min(Math.max(1, listPages.get(key) ?? 1), pages);
    listPages.set(key, page);
    const fics = all.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    const loading = busy && busy.what === 'list' && busy.site === selSite && busy.mode === selMode && page === 1
        ? `<div class="stff-loading"><i class="fa-solid fa-spinner fa-spin"></i> ${busy.label === '목록 만드는 중' ? '팬들이 글을 올리는 중…' : esc(busy.label)}</div>`
        : '';
    const empty = !all.length && !loading
        ? `<div class="stff-page-empty">아직 목록이 없어요.<br>위의 <b>목록 생성</b>을 누르면 ${esc(MODES[selMode].hint)} 목록을 만들어요.<br><small>작품을 누르면 본문과 댓글을 만들 수 있어요.</small></div>`
        : '';
    const scroll = body.scrollTop;
    body.innerHTML = `<div class="stff-page stff-site-${selSite}">${SITE_PAGES[selSite](fics, st, loading + empty, all.length)}${pagerHtml(page, pages)}</div>`;
    body.scrollTop = scroll;
}

function openWork(id) {
    const f = findFic(id);
    if (!f) return;
    openFicId = id;
    const w = workOf(f);
    openChapter = 0;
    for (let i = 0; i < w.setup.total; i++) {
        if (!w.chapters[i]?.done) { openChapter = i; break; }
    }
    view = 'work';
    renderAll();
    $id('stff_body').scrollTop = 0;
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
    const noUrl = kind === 'vertex' && (a?.vxMode ?? 'express') !== 'proxy';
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
        <input class="stff-af-url ${noUrl ? 'stff-hide' : ''}" type="url" maxlength="500" placeholder="${esc(API_KINDS[kind].example)}" value="${esc(a?.url ?? '')}">
        <div class="stff-row stff-af-keyrow ${noUrl ? 'stff-hide' : ''}">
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

const secOpen = new Set(['conn']);

function section(id, title, inner) {
    return `<details class="stff-sec" data-sec="${id}" ${secOpen.has(id) ? 'open' : ''}><summary>${title}</summary><div class="stff-sec-body">${inner}</div></details>`;
}

function promptModeHtml() {
    const s = getSettings();
    const preset = s.promptMode === 'preset';
    let presetPart = '';
    if (preset) {
        const names = presetNames();
        const cur = String(s.presetSource ?? 'current');
        const curName = currentPresetName();
        const choice = presetChoice();
        const blocks = readPresetBlocks(choice);
        const picks = choice ? presetPicks(choice.key) : new Set();
        let list = '';
        if (!blocks) list = '<p class="stff-hint">이 프리셋을 찾지 못했어요.</p>';
        else {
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
        presetPart = `<label>프리셋</label>
            <select id="stff_s_preset">
                <option value="current" ${cur === 'current' ? 'selected' : ''}>지금 쓰는 프리셋${curName ? ` (${esc(curName)})` : ''}</option>
                ${names.map(n => `<option value="name:${esc(n)}" ${cur === `name:${n}` ? 'selected' : ''}>${esc(n)}</option>`).join('')}
            </select>
            <p class="stff-hint">고른 토글이 확장의 "역할" 프롬프트 대신 들어가요. 작품 목록·본문·댓글을 만드는 지시와 출력 형식은 확장 프롬프트를 그대로 써요. 실리태번 본편의 켜짐/꺼짐은 바뀌지 않아요. {{user}}, {{char}}, {{getvar::…}} 같은 매크로, 프롬프트 템플릿 확장의 &lt;% %&gt;, 주점 도우미의 {{get_message_variable::…}}도 풀어서 넣어요. 롤플레이 답변 형식·상태창·사고 과정 토글은 빼는 게 좋아요.</p>
            ${list}`;
    }
    return `<label>프롬프트 방식</label>
        <select id="stff_s_promptmode">
            <option value="ext" ${preset ? '' : 'selected'}>확장 프롬프트로 생성</option>
            <option value="preset" ${preset ? 'selected' : ''}>실리태번 프리셋 프롬프트로 생성</option>
        </select>
        <p class="stff-hint">${preset ? '' : '이 확장의 프롬프트만 써요. 아래 "프롬프트 편집"에서 고치고 저장할 수 있어요.'}</p>
        ${presetPart}`;
}

function genRulesHtml() {
    const s = getSettings();
    return `<label>추가 지시 · 작품 모드 <small>작품 모드의 모든 생성(목록·개요·본문·댓글)에 붙어요. 아무 언어나 OK</small></label>
        <textarea data-set="extraWork" rows="3">${esc(s.extraWork)}</textarea>
        <label>추가 지시 · 현실 모드 <small>현실 모드의 모든 생성에 붙어요. 아무 언어나 OK</small></label>
        <textarea data-set="extraReal" rows="3">${esc(s.extraReal)}</textarea>
        <label>넣지 않을 것 <small>목록·본문·댓글에 넣지 않을 단어·요소·전개. 쉼표나 줄바꿈으로 구분, 아무 언어나 OK. 모든 사이트·두 모드에 적용돼요</small></label>
        <textarea data-set="excludeContent" rows="3" placeholder="예: 특정 커플링, 사망 소재, 욕설">${esc(s.excludeContent)}</textarea>
        <label>현실 모드 · 주변 인물(NPC) 언급 <small>이야기에 나오는 {{char}}·{{user}} 말고 다른 인물이 작품에 나오는지</small></label>
        <select data-set="npcMention">
            <option value="auto" ${s.npcMention === 'auto' ? 'selected' : ''}>AI가 알아서</option>
            <option value="on" ${s.npcMention === 'on' ? 'selected' : ''}>넣기</option>
            <option value="off" ${s.npcMention === 'off' ? 'selected' : ''}>넣지 말기</option>
        </select>`;
}

// ---- prompt editor (edit, 따로 저장, 적용) -----------------------------------
function appliedSave(key) {
    const s = getSettings();
    const id = s.promptUse[key];
    return id ? s.promptSaves.find(x => x && x.id === id && x.key === key) ?? null : null;
}

function promptItemLabel(key) {
    const label = PROMPT_LABELS[key] ?? key;
    const saved = appliedSave(key);
    if (saved) return `${label} ★ ${saved.name}${saved.text.trim() ? ' 적용 중' : ' (비어 있어 원래 항목 사용 중)'}`;
    return getSettings().prompts[key] ? `${label} · 수정됨` : label;
}

function promptEditorHtml() {
    const s = getSettings();
    if (!DEFAULT_PROMPTS[prKey]) prKey = Object.keys(PROMPT_LABELS)[0];
    const custom = s.prompts[prKey];
    const edited = typeof custom === 'string' && custom.trim();
    const saved = appliedSave(prKey);
    const order = Object.keys(PROMPT_LABELS);
    const saves = s.promptSaves.filter(x => x && DEFAULT_PROMPTS[x.key] !== undefined).sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
    const savesHtml = saves.length ? saves.map(x => {
        const on = s.promptUse[x.key] === x.id;
        return `<div class="stff-psave ${on ? 'on' : ''}" data-id="${esc(x.id)}">
            <div class="stff-hint"><b>${esc(PROMPT_LABELS[x.key] ?? x.key)}</b>을(를) 고친 프롬프트${on ? ' · <b>적용 중</b>' : ''}</div>
            <input type="text" class="stff-ps-name" maxlength="80" placeholder="이름" value="${esc(x.name)}">
            <textarea class="stff-ps-text" rows="6">${esc(x.text)}</textarea>
            <div class="stff-row">
                <button data-act="ps-${on ? 'off' : 'on'}" data-id="${esc(x.id)}">${on ? '적용 해제 (원래 항목으로)' : '적용 (원래 항목 대신 쓰기)'}</button>
                <button data-act="ps-item" data-id="${esc(x.id)}">원래 항목 보기</button>
                <button data-act="ps-del" data-id="${esc(x.id)}">삭제</button>
            </div>
        </div>`;
    }).join('') : '<p class="stff-hint">아직 없어요. 위에서 항목을 고치고 <b>따로 저장</b>을 누르면 여기에 쌓여요.</p>';
    return `<p class="stff-hint">모델이 읽는 프롬프트를 직접 고칠 수 있어요. 고친 내용은 바로 저장되고, <b>따로 저장</b>하면 이름을 붙여 두었다가 원래 항목 대신 골라 쓸 수 있어요. {{char}}, {{user}} 같은 실리태번 매크로도 돼요.</p>
        <select id="stff_pr_key">${order.map(k => `<option value="${k}" ${k === prKey ? 'selected' : ''}>${esc(promptItemLabel(k))}</option>`).join('')}</select>
        ${saved ? `<div class="stff-pr-use">${saved.text.trim()
            ? `<i class="fa-solid fa-star"></i> 지금은 따로 저장한 <b>${esc(saved.name)}</b>이(가) 이 항목 대신 쓰여요. 아래 내용은 적용을 풀면 다시 쓰여요.`
            : `<i class="fa-regular fa-star"></i> 따로 저장한 <b>${esc(saved.name)}</b>을(를) 적용했지만 비어 있어서, 지금은 아래 원래 항목이 쓰여요.`} <button data-act="ps-off" data-id="${esc(saved.id)}">적용 해제</button></div>` : ''}
        <textarea id="stff_pr_box" rows="10">${esc(edited ? custom : DEFAULT_PROMPTS[prKey])}</textarea>
        <div class="stff-row">
            <span class="stff-hint" id="stff_pr_state">${edited ? '수정됨' : '기본값'}</span>
            <span class="stff-bar-gap"></span>
            <button data-act="pr-saveas" title="지금 칸의 내용을 이름을 붙여 따로 저장해요">따로 저장</button>
            <button data-act="pr-reset">이 항목 기본값으로</button>
            <button data-act="pr-resetall">모두 기본값으로</button>
        </div>
        <details class="stff-psaves" ${saves.length && secOpen.has('psaves') ? 'open' : ''} data-sec="psaves"><summary>따로 저장한 프롬프트 <b>${saves.length}</b></summary>${savesHtml}</details>`;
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
        <label>목록·본문·댓글을 만들 연결</label>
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
        <label>최대 응답 토큰 <small>본문은 한 번에 쓸 분량에 맞춰 필요하면 더 늘려요</small></label>
        <input type="number" min="256" max="200000" step="256" data-set="maxTokens" value="${esc(s.maxTokens)}">`;

    const langHtml = `
        <label>생성 언어</label>
        <select id="stff_s_lang">${langOptions(s.language, '사이트 기본 언어 (AO3 영어 · LOFTER 중국어 · 포스타입 한국어 · pixiv 일본어 · 조아라 한국어)', 'native')}</select>
        <input type="text" id="stff_s_langcustom" class="${s.language === 'custom' ? '' : 'stff-hide'}" maxlength="60" placeholder="언어 이름 (예: 스페인어, Español)" value="${esc(s.customLanguage)}">
        <p class="stff-hint">목록을 만들 때의 언어예요. 본문과 댓글은 그 작품 목록이 만들어진 언어로 써요.</p>
        <label>번역</label>
        <select id="stff_s_tr">${langOptions(s.translateTo, '(번역 안 함)', '')}</select>
        <input type="text" id="stff_s_trcustom" class="${s.translateTo === 'custom' ? '' : 'stff-hide'}" maxlength="60" placeholder="언어 이름" value="${esc(s.customTranslate)}">
        <label>번역할 연결</label>
        <select id="stff_s_trconn">${connOptionsHtml(s.translateConn || '', { translation: true })}</select>
        <p class="stff-hint">"따로 안 함"이면 목록·댓글은 만들 때 같이 번역하고, 본문 번역은 위의 생성 연결로 해요.</p>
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

    const top = body.scrollTop;
    body.innerHTML = `<div class="stff-settings">
        ${section('conn', '<i class="fa-solid fa-plug"></i> 연결', connHtml)}
        ${section('lang', '<i class="fa-solid fa-language"></i> 언어·번역', langHtml)}
        ${section('pmode', '<i class="fa-solid fa-sliders"></i> 프롬프트 방식', promptModeHtml())}
        ${section('rules', '<i class="fa-solid fa-list-check"></i> 생성 지시', genRulesHtml())}
        ${section('pedit', '<i class="fa-solid fa-pen-to-square"></i> 프롬프트 편집', promptEditorHtml())}
        ${section('ref', '<i class="fa-solid fa-scroll"></i> 참고할 채팅', refHtml)}
        ${section('mem', '<i class="fa-solid fa-brain"></i> 장기기억 확장', memHtml)}
        ${section('wi', '<i class="fa-solid fa-book-atlas"></i> 월드 인포', wiHtml)}
        ${slopInstalled ? section('slop', '<i class="fa-solid fa-ban"></i> Slop-killer 금지어', slopSectionHtml()) : ''}
    </div>`;
    body.scrollTop = top;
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
        if (!(await confirmBox(`"${a.name}" API를 지울까요?`))) return;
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
    const conn = resolveConnection(which === 'gen' ? s.profileId : s.translateConn);
    try {
        el.disabled = true;
        let ids;
        if (conn.type === 'api' && conn.api) {
            ids = await listApiModels(conn.api);
            apiModelCache.set(`api:${conn.api.id}`, ids);
        } else if (conn.type === 'profile' && conn.profile) {
            ids = await listProfileModels(conn.profile);
            apiModelCache.set(`p:${conn.profile.id}`, ids);
        } else return;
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

async function inputBox(title, text, value) {
    const c = ctx();
    try {
        if (c.Popup?.show?.input) return await c.Popup.show.input(title, text, value);
    } catch { /* fall through */ }
    return window.prompt(title, value);
}

// ---- prompt editor actions ---------------------------------------------------------
async function onPromptAction(act, el) {
    const s = getSettings();
    if (act === 'pr-reset') { delete s.prompts[prKey]; saveSettings(); rerenderSettingsKeepScroll(); return; }
    if (act === 'pr-resetall') {
        if (!(await confirmBox('수정한 프롬프트를 모두 기본값으로 되돌릴까요? 따로 저장한 프롬프트는 지우지 않고, 적용만 풀어요.'))) return;
        s.prompts = {};
        s.promptUse = {};
        saveSettings();
        rerenderSettingsKeepScroll();
        return;
    }
    if (act === 'pr-saveas') {
        const text = $id('stff_pr_box')?.value ?? '';
        if (!text.trim()) { toastr.warning('저장할 내용이 비어 있어요.'); return; }
        const suggest = `${(PROMPT_LABELS[prKey] ?? prKey).replace(/\s*\(.*\)\s*$/, '')} (개조본)`;
        const name = await inputBox('따로 저장', '지금 칸의 내용을 따로 저장해요. 이름을 정해 주세요.', suggest);
        if (name == null || name === false) return;
        s.promptSaves.push({ id: `p${Date.now().toString(36)}${randomId(4)}`, key: prKey, name: String(name).trim().slice(0, 80) || suggest, text });
        secOpen.add('psaves');
        saveSettings();
        rerenderSettingsKeepScroll();
        toastr.success('따로 저장했어요. 쓰려면 아래 목록에서 <b>적용</b>을 누르세요.', '', { escapeHtml: false });
        return;
    }
    const x = s.promptSaves.find(v => v.id === el.dataset.id);
    if (!x) return;
    if (act === 'ps-on') s.promptUse[x.key] = x.id;
    if (act === 'ps-off' && s.promptUse[x.key] === x.id) delete s.promptUse[x.key];
    if (act === 'ps-item') { prKey = x.key; rerenderSettingsKeepScroll(); return; }
    if (act === 'ps-del') {
        if (!(await confirmBox(`"${x.name}"을(를) 지울까요?`))) return;
        s.promptSaves = s.promptSaves.filter(v => v !== x);
        if (s.promptUse[x.key] === x.id) delete s.promptUse[x.key];
    }
    saveSettings();
    rerenderSettingsKeepScroll();
}

// ---- work page actions ----------------------------------------------------------------
async function onWorkAction(act, el) {
    const f = findFic(openFicId);
    if (!f) return;
    const w = workOf(f);
    const ci = Math.min(Math.max(0, openChapter), w.setup.total - 1);
    switch (act) {
        case 'w-chap':
            openChapter = clampInt(el.dataset.i, 0, w.setup.total - 1, 0);
            renderWork();
            $id('stff_body').querySelector('.stff-chapnav')?.scrollIntoView({ block: 'start' });
            return;
        case 'w-addch':
            w.setup.total = Math.min(300, w.setup.total + 1);
            syncListing(f);
            saveChatStoreSoon();
            openChapter = w.setup.total - 1;
            renderWork();
            return;
        case 'w-brief':
            await workTask(f, 'brief', '원작 자료 정리 중', (signal, same) => makeBrief(f, signal, same));
            return;
        case 'w-outline':
            if (w.outline.length && !(await confirmBox('지금 개요를 새로 만든 개요로 바꿀까요?'))) return;
            await workTask(f, 'outline', '개요 만드는 중', (signal, same) => makeOutline(f, {}, signal, same));
            return;
        case 'w-outline-add':
            await workTask(f, 'outline', '개요 만드는 중', (signal, same) => makeOutline(f, { addOne: true }, signal, same));
            return;
        case 'w-write':
            await workTask(f, 'part', '쓰는 중', (signal, same) => writePart(f, ci, {}, signal, same));
            return;
        case 'w-redo':
            await workTask(f, 'part', '쓰는 중', (signal, same) => writePart(f, ci, { redo: true }, signal, same));
            return;
        case 'w-end':
            chapterOf(w, ci).done = true;
            saveChatStoreSoon();
            renderWork();
            return;
        case 'w-dellast': {
            const ch = chapterOf(w, ci);
            if (!ch.parts.length || !(await confirmBox('이 화의 마지막 부분을 지울까요?'))) return;
            ch.parts.pop();
            ch.done = false;
            saveChatStoreSoon();
            renderWork();
            return;
        }
        case 'w-tr':
            await workTask(f, 'trtext', '본문 번역 중', (signal, same) => translateChapter(f, ci, signal, same));
            return;
        case 'w-comments':
            await workTask(f, 'comments', '댓글 만드는 중', (signal, same) => makeComments(f, ci, signal, same));
            return;
        case 'w-clearcomments': {
            const ch = chapterOf(w, ci);
            if (!(await confirmBox('이 화의 댓글을 모두 지울까요?'))) return;
            ch.comments = [];
            saveChatStoreSoon();
            renderWork();
            return;
        }
        default:
    }
}

// ---- events ------------------------------------------------------------------
async function onClick(e) {
    if (workRedrawSkipped) {
        workRedrawSkipped = false;
        if (!e.target.closest('[data-act]')) scheduleWorkRedraw(0);
    }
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
    if (!el) {
        const card = e.target.closest('[data-open]');
        if (card && view === 'list' && !window.getSelection()?.toString()) openWork(card.dataset.open);
        return;
    }
    if (el.disabled) return;
    const act = el.dataset.act;
    if (act.startsWith('af-')) { e.preventDefault(); await onApiAction(act, el); return; }
    if (act.startsWith('pr-') || act.startsWith('ps-')) { e.preventDefault(); await onPromptAction(act, el); return; }
    if (act.startsWith('w-')) { e.preventDefault(); await onWorkAction(act, el); return; }
    switch (act) {
        case 'close': closePanel(); return;
        case 'settings':
            if (view === 'list' || view === 'work') backView = view;
            view = 'settings';
            renderAll();
            return;
        case 'back': view = backView === 'work' && findFic(openFicId) ? 'work' : 'list'; apiEdit = null; renderAll(); return;
        case 'to-list': view = 'list'; renderAll(); return;
        case 'generate': topicText = $id('stff_topic')?.value ?? topicText; generateList(); return;
        case 'stop': busy?.controller.abort(); return;
        case 'translate': translateListed(); return;
        case 'page': {
            listPages.set(`${selSite}:${selMode}`, Number(el.dataset.page) || 1);
            renderList();
            $id('stff_body').scrollTop = 0;
            return;
        }
        case 'clear': {
            if (!(await confirmBox(`${SITES[selSite].label} · ${MODES[selMode].label} 목록을 모두 지울까요? 쓴 본문과 댓글도 같이 지워져요.`)) || !hasChat()) return;
            const st = getChatStore();
            st.lists[selSite] = (st.lists[selSite] ?? []).filter(f => f.mode !== selMode);
            await saveChatStoreNow();
            renderBar();
            renderList();
            return;
        }
        case 'del': {
            if (!hasChat()) return;
            const f = findFic(el.dataset.id);
            if (f?.work && hasText(f.work) && !(await confirmBox(`"${f.title}"을(를) 지울까요? 쓴 본문과 댓글도 같이 지워져요.`))) return;
            const st = getChatStore();
            st.lists[selSite] = (st.lists[selSite] ?? []).filter(x => x.id !== el.dataset.id);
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
            getSettings().presetPicks[choice.key] = act === 'pre-none' ? [] : blocks.filter(b => !b.history && b.enabled && b.content.trim()).map(b => b.id);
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

function onKeyDown(e) {
    const t = e.target;
    if (e.key !== 'Enter' || e.isComposing) return;
    if (t.id === 'stff_topic') {
        e.preventDefault();
        topicText = t.value;
        if (!busy) generateList();
        return;
    }
    if (t.id === 'stff_wi_filter') { wiFilter = t.value; renderWorldInfo(); return; }
    const card = t.closest?.('[data-open]');
    if (card && t === card) openWork(card.dataset.open);
}

let inputTimer = null;
function onInput(e) {
    const t = e.target;
    if (t.dataset.set && (t.tagName === 'TEXTAREA' || t.type === 'text')) {
        clearTimeout(inputTimer);
        inputTimer = setTimeout(() => applySetting(t), 400);
        return;
    }
    if (t.dataset.w !== undefined) {
        applyWorkField(t, false);
        if (t.type === 'number') scheduleWorkRedraw(700);
        return;
    }
    if (t.dataset.wo !== undefined) { applyOutlineField(t); return; }
    switch (t.id) {
        case 'stff_topic': topicText = t.value; return;
        case 'stff_s_langcustom': getSettings().customLanguage = t.value; saveSettings(); return;
        case 'stff_s_trcustom': getSettings().customTranslate = t.value; saveSettings(); return;
        case 'stff_s_genmodel': {
            const s = getSettings();
            const conn = resolveConnection(s.profileId);
            if (conn.type === 'profile' && conn.profile) { s.modelOverrides[conn.profile.id] = t.value.trim(); saveSettings(); }
            return;
        }
        case 'stff_s_trmodel': getSettings().translateModel = t.value.trim(); saveSettings(); return;
        case 'stff_s_fandom': if (hasChat()) { getChatStore().fandom = t.value.trim(); saveChatStoreSoon(); } return;
        case 'stff_pr_box': {
            const s = getSettings();
            if (t.value.trim() === '' || t.value === DEFAULT_PROMPTS[prKey]) delete s.prompts[prKey];
            else s.prompts[prKey] = t.value;
            const state = $id('stff_pr_state');
            if (state) state.textContent = s.prompts[prKey] ? '수정됨' : '기본값';
            saveSettings();
            return;
        }
        default:
    }
    if (t.classList.contains('stff-ps-name') || t.classList.contains('stff-ps-text')) {
        const s = getSettings();
        const x = s.promptSaves.find(v => v.id === t.closest('.stff-psave')?.dataset.id);
        if (!x) return;
        if (t.classList.contains('stff-ps-name')) x.name = t.value.slice(0, 80); else x.text = t.value;
        saveSettings();
    }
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

/** A field of the open work's setup (or its canon brief) changed. */
function applyWorkField(t, rerender) {
    const f = findFic(openFicId);
    if (!f) return;
    const w = workOf(f);
    const key = t.dataset.w;
    const d = getSettings().workDefaults;
    if (key === 'brief') w.brief = t.value;
    else if (key === 'plot') w.setup.plot = t.value;
    else if (key === 'kind') w.setup.kind = t.value === 'oneshot' ? 'oneshot' : 'series';
    else if (key === 'status') w.setup.status = STATUSES.includes(t.value) ? t.value : 'complete';
    else {
        const lim = { total: [1, 300], chapterChars: [500, 50000], partChars: [300, 10000], commentCount: [1, 30] }[key];
        if (!lim) return;
        const n = Number(t.value);
        if (!Number.isFinite(n) || t.value === '') return;
        w.setup[key] = clampInt(n, lim[0], lim[1], w.setup[key]);
        if (key !== 'total') { d[key] = w.setup[key]; saveSettings(); }
    }
    if (w.setup.kind === 'oneshot') w.setup.total = 1;
    else if (key === 'kind' && w.setup.total < 2) w.setup.total = Math.max(2, f.chapters || 2);
    syncListing(f);
    saveChatStoreSoon();
    if (rerender) { renderWork(); renderBar(); }
}

// A click is coming: drop a pending lower redraw (the click's own action redraws what it changes)
function onPointerDown() {
    if (workRedrawTimer) { clearTimeout(workRedrawTimer); workRedrawTimer = null; workRedrawSkipped = true; }
}
let workRedrawSkipped = false;

function applyOutlineField(t) {
    const f = findFic(openFicId);
    if (!f) return;
    const row = f.work?.outline?.[Number(t.dataset.i)];
    if (!row) return;
    row[t.dataset.wo === 'title' ? 'title' : 'plan'] = t.value;
    saveChatStoreSoon();
}

async function onChange(e) {
    const t = e.target;
    const s = getSettings();
    if (t.id === 'stff_topic') return;
    if (t.dataset.set) {
        applySetting(t);
        if (t.dataset.set === 'trDisplay') rerenderView();
        return;
    }
    if (t.dataset.w !== undefined) {
        if (t.tagName === 'SELECT') { applyWorkField(t, false); setTimeout(() => { renderWork(); renderBar(); }, 0); }
        else if (t.type === 'number') { applyWorkField(t, false); scheduleWorkRedraw(250); }
        return;
    }
    if (t.dataset.wo !== undefined) return;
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
        case 'stff_s_promptmode':
            s.promptMode = t.value === 'preset' ? 'preset' : 'ext';
            saveSettings();
            rerenderSettingsKeepScroll();
            return;
        case 'stff_s_preset':
            s.presetSource = t.value;
            saveSettings();
            rerenderSettingsKeepScroll();
            return;
        case 'stff_pr_key':
            prKey = t.value;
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
    if (busy && busy.chatId !== currentChatId()) busy.controller.abort();
    listPages.clear();
    if (!isOpen()) { if (view === 'work') view = 'list'; return; }
    if (view === 'wi') view = 'settings';
    if (view === 'work' && !findFic(openFicId)) view = 'list';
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
