// Settings view, prompt editor, world info picker and the API form
import { DEFAULT_PROMPTS, LANGUAGES, LIMIT_DEFAULTS, PROMPT_LABELS } from './config.js';
import { $id, chatKey, ctx, esc, getSettings, hasChat, limitOf, maxAttr, randomId, saveSettings, truncate } from './core.js';
import { apiModelCache, hooks, secOpen, ui } from './state.js';
import {
    currentPresetName,
    entryLabel,
    extMemorySlots,
    getWorldNames,
    linkedBooks,
    loadBookEntries,
    presetChoice,
    presetNames,
    presetPicks,
    readPresetBlocks,
    slopKillerInstalled,
    slopKillerPhrases,
    stripMarkup,
    WI_MODES,
    wiPickCount,
} from './gather.js';
import { fmtBytes, getChatStore, storeSizes } from './store.js';
import { deleteSecret, keyStorageNote, settleApiKey, usesStoredSecret } from './secrets.js';
import {
    API_KINDS,
    apiWhere,
    callCustomApi,
    connectionSummary,
    connOptionsHtml,
    customApis,
    listApiModels,
    listProfileModels,
    normalizeApiUrl,
    resolveConnection,
    validApiUrl,
    VERTEX_MODES,
} from './connect.js';
import { busy } from './generate.js';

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
    const a = ui.apiEdit?.id ? customApis().find(x => x.id === ui.apiEdit.id) : null;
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
            <input class="stff-af-key" type="password" autocomplete="off" maxlength="500" aria-label="API 키 또는 프록시 비밀번호" placeholder="${a?.secretId ? '저장된 키 있음 — 바꿀 때만 새로 입력' : 'API 키 / 프록시 비밀번호 (없으면 비워 두기)'}" value="${esc(a?.secretId ? '' : (a?.key ?? ''))}">
            <button data-act="af-eye" title="키 보기/숨기기" aria-label="키 보기/숨기기"><i class="fa-solid fa-eye"></i></button>
        </div>
        <div class="stff-row">
            <input class="stff-af-model" type="text" maxlength="200" placeholder="모델 이름 (예: gpt-4o-mini)" value="${esc(a?.model ?? '')}">
            <button data-act="af-models"><i class="fa-solid fa-list"></i> 목록 불러오기</button>
        </div>
        ${modelPickerHtml('stff-af-modelsel', a ? `api:${a.id}` : 'form', a?.model)}
        <p class="stff-hint stff-af-keynote"></p>
        <p class="stff-hint">요청은 언제나 실리태번 서버를 거쳐 그 주소로 가요.</p>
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

/** 화면: the screen theme. */
function screenHtml() {
    const s = getSettings();
    const opt = (v, label) => `<option value="${v}" ${(s.theme || 'theme') === v ? 'selected' : ''}>${label}</option>`;
    return `<label>화면 테마</label>
        <select data-set="theme">
            ${opt('theme', '테마 따라가기 (실리태번 테마 색)')}
            ${opt('light', '라이트')}
            ${opt('dark', '나이트')}
        </select>
        <p class="stff-hint">테마 따라가기는 창과 사이트 화면을 실리태번 테마 색으로 보여 줘요. 라이트는 각 사이트의 원래 밝은 모습, 나이트는 어두운 화면이에요. 사이트의 상징 색(AO3 빨강, pixiv 파랑 등)은 어느 테마에서나 그대로예요.</p>`;
}

/** 길이 제한: how long what is made or typed may be (0 = no limit), and how long the canon brief is asked to be. */
function limitsHtml() {
    const s = getSettings();
    const row = (key, label, hint = '') => `<label>${label} <small>${hint ? `${hint} · ` : ''}처음 값 ${LIMIT_DEFAULTS[key].toLocaleString()}</small></label>
        <input type="number" min="0" step="1" data-limit="${key}" value="${limitOf(key)}">`;
    const group = (title) => `<p class="stff-hint"><b>${title}</b></p>`;
    return `<p class="stff-hint"><b>0이면 제한 없음</b>이에요. 정해 두면 새로 만들거나 직접 고칠 때 그보다 긴 글은 잘리고, 입력 칸에도 그만큼만 적을 수 있어요. 이미 저장된 글이나 JSON으로 가져온 작품은 자르지 않아요. 처음 값은 예전부터 쓰던 제한이에요.</p>
        <label>원작 자료 요약 분량 <small>AI에게 이 글자 수 안으로 써 달라고 해요 · 0 = 분량을 정하지 않음 · 처음 값 3,000</small></label>
        <input type="number" min="0" step="500" data-set="briefChars" value="${esc(s.briefChars)}">
        ${group('작품 정보 (글자 수·개수)')}
        ${row('title', '작품 제목', '번역 포함')}
        ${row('author', '작가·댓글 작성자 이름')}
        ${row('fandom', '원작·시리즈')}
        ${row('genre', '장르')}
        ${row('tag', '태그·관계 하나', '번역 포함')}
        ${row('character', '등장인물 하나')}
        ${row('tags', '태그 개수')}
        ${row('relationships', '관계 개수')}
        ${row('characters', '등장인물 개수')}
        ${row('summary', '작품 소개', '번역 포함')}
        ${group('본문·개요 (글자 수)')}
        ${row('brief', '원작 자료 요약', '직접 적거나 AI가 만든 요약을 보관할 최대 길이')}
        ${row('plot', '대략적인 전개')}
        ${row('chapterTitle', '화 제목', '번역 포함')}
        ${row('plan', '개요의 화별 계획')}
        ${row('part', '본문 한 부분')}
        ${row('partTr', '본문 한 부분의 번역')}
        ${row('recap', '이어 쓰기용 요약')}
        ${group('댓글 (글자 수)')}
        ${row('comment', '댓글 하나', '번역 포함')}
        ${group('AI에게 보내는 캐릭터 카드·페르소나 (글자 수)')}
        ${row('cardDesc', '카드 설명')}
        ${row('cardPersonality', '카드 성격')}
        ${row('cardScenario', '카드 시나리오')}
        ${row('cardPersona', '페르소나 설명')}`;
}

function genRulesHtml() {
    const s = getSettings();
    return `<label>추가 지시 · 작품 모드 <small>작품 모드의 모든 생성(목록·개요·본문·댓글)에 붙어요. 아무 언어나 OK</small></label>
        <textarea data-set="extraWork" rows="3">${esc(s.extraWork)}</textarea>
        <label>추가 지시 · 현실 모드 <small>현실 모드의 모든 생성에 붙어요. 아무 언어나 OK</small></label>
        <textarea data-set="extraReal" rows="3">${esc(s.extraReal)}</textarea>
        <label>넣지 않을 것 <small>목록·본문·댓글에 넣지 않을 단어·요소·전개. 쉼표나 줄바꿈으로 구분, 아무 언어나 OK. 모든 사이트·두 모드에 적용돼요</small></label>
        <textarea data-set="excludeContent" rows="3" placeholder="예: 특정 커플링, 사망 소재, 욕설">${esc(s.excludeContent)}</textarea>
        <label>현실 모드 · 언급 범위 <small>이야기 속 인물을 누구까지 작품에 넣을지. 이름·생김새·별명으로 돌려 말하는 것도 막아요</small></label>
        <select data-set="mentionScope">
            <option value="all" ${s.mentionScope === 'all' ? 'selected' : ''}>모두 언급 (제한 없음)</option>
            <option value="char" ${s.mentionScope === 'char' ? 'selected' : ''}>캐릭터만 언급 (유저·주변 인물은 언급 안 함)</option>
            <option value="npc" ${s.mentionScope === 'npc' ? 'selected' : ''}>주변 인물도 언급 (캐릭터·유저와 함께 조연도 등장)</option>
            <option value="none" ${s.mentionScope === 'none' ? 'selected' : ''}>인물 언급 금지 (주연·주변 인물을 뺀 내용으로)</option>
        </select>
        <label class="stff-check"><input type="checkbox" data-set="realKnowledge" ${s.realKnowledge ? 'checked' : ''}><span>현실 모드 · 작가와 독자는 공개된 것만 알게 <small>(둘만의 대화, 속마음, 비밀처럼 채팅에서만 나온 일은 사실처럼 쓰지 않고, 추측·소문·날조로만 다뤄요. 원작 자료 요약도 바깥 사람이 알 수 있는 내용으로만 만들어요. 이미 만든 요약은 작품 화면의 원작 자료 요약에서 "다시 만들기"를 눌러야 바뀌어요)</small></span></label>`;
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
    if (!Object.hasOwn(DEFAULT_PROMPTS, ui.prKey)) ui.prKey = Object.keys(PROMPT_LABELS)[0];
    const custom = s.prompts[ui.prKey];
    const edited = typeof custom === 'string' && custom.trim();
    const saved = appliedSave(ui.prKey);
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
        <label class="stff-check"><input type="checkbox" data-set="tailEnabled" ${s.tailEnabled ? 'checked' : ''}><span>맨 밑 프롬프트 사용 <small>(목록의 "맨 밑 프롬프트" 내용을 목록·원작 자료 요약·개요·본문·댓글·번역 요청의 맨 끝에 메시지 하나로 붙여요. 확장 프롬프트 방식일 때만 들어가고, 연결 테스트에는 안 붙어요)</small></span></label>
        <label>맨 밑 프롬프트 롤</label>
        <select data-set="tailRole">
            <option value="user" ${s.tailRole === 'assistant' ? '' : 'selected'}>User</option>
            <option value="assistant" ${s.tailRole === 'assistant' ? 'selected' : ''}>Assistant (AI가 이 글에 이어서 답해요)</option>
        </select>
        <select id="stff_pr_key">${order.map(k => `<option value="${k}" ${k === ui.prKey ? 'selected' : ''}>${esc(promptItemLabel(k))}</option>`).join('')}</select>
        ${saved ? `<div class="stff-pr-use">${saved.text.trim()
            ? `<i class="fa-solid fa-star"></i> 지금은 따로 저장한 <b>${esc(saved.name)}</b>이(가) 이 항목 대신 쓰여요. 아래 내용은 적용을 풀면 다시 쓰여요.`
            : `<i class="fa-regular fa-star"></i> 따로 저장한 <b>${esc(saved.name)}</b>을(를) 적용했지만 비어 있어서, 지금은 아래 원래 항목이 쓰여요.`} <button data-act="ps-off" data-id="${esc(saved.id)}">적용 해제</button></div>` : ''}
        <textarea id="stff_pr_box" rows="10" ${ui.prKey === 'tail' ? 'placeholder="여기 적은 글이 요청 맨 끝에 붙어요 (위에서 &quot;맨 밑 프롬프트 사용&quot;을 켜야 들어가요). 예: 출력은 반드시 JSON 하나만."' : ''}>${esc(edited ? custom : DEFAULT_PROMPTS[ui.prKey])}</textarea>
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

export async function memoryListHtml() {
    const slots = await extMemorySlots(true);
    if (!slots.length) return '<p class="stff-hint">지금은 다른 확장이 넣은 기억이 없어요. 본 채팅에서 답변을 한 번 받으면 (기억 확장이 작동하면) 여기에 나타나요.</p>';
    return slots.map(x => `<label class="stff-check"><input type="checkbox" class="stff-mem-check" data-key="${esc(x.key)}" ${x.on ? 'checked' : ''}><span><b>${esc(x.label)}</b> <small>${esc(truncate(x.text.replace(/\s+/g, ' '), 90))} · ${x.text.length.toLocaleString()}자</small></span></label>`).join('');
}

export async function renderSettings() {
    const body = $id('stff_body');
    if (!body || ui.view !== 'settings') return;
    // a newer render (or another view / chat) wins over this one once it comes back from waiting
    const seq = ++ui.renderSeq;
    const chat = chatKey();
    const stale = () => seq !== ui.renderSeq || ui.view !== 'settings' || chatKey() !== chat || !body.isConnected;
    const s = getSettings();
    // asked from the server when the settings are opened, not every time they are drawn again
    const again = ui.slopCheck;
    ui.slopCheck = false;
    const slopInstalled = await slopKillerInstalled(again);
    if (stale()) return;
    const st = hasChat() ? getChatStore() : null;
    const conn = resolveConnection(s.profileId);
    const apis = customApis();

    const connHtml = `
        <label>목록·본문·댓글을 만들 연결</label>
        <select id="stff_s_conn">${connOptionsHtml(s.profileId || '')}</select>
        <p class="stff-hint">${esc(connectionSummary(conn))}</p>
        ${modelRowHtml('gen')}
        <label>직접 추가한 API <small>리버스 프록시·Vertex AI 포함</small></label>
        <div class="stff-api-list">${apis.length ? apis.map(a => `<div class="stff-api-item">
            <span><b>${esc(a.name)}</b> <small>${esc(API_KINDS[a.kind]?.label ?? a.kind)} · ${esc(apiWhere(a))} · ${esc(a.model || '모델 없음')}${a.secretId ? ' · 키: 실리태번 키 저장소' : a.key ? ' · 키: 확장 설정 파일' : ''}</small></span>
            <button data-act="af-edit" data-id="${esc(a.id)}" title="수정" aria-label="${esc(a.name)} 수정"><i class="fa-solid fa-pen"></i></button>
            <button data-act="af-del" data-id="${esc(a.id)}" title="지우기" aria-label="${esc(a.name)} 지우기"><i class="fa-solid fa-trash-can"></i></button>
        </div>`).join('') : '<p class="stff-hint">아직 없어요. 실리태번 연결 프로필을 고르거나 여기서 추가하세요.</p>'}</div>
        ${ui.apiEdit ? apiFormHtml() : '<button data-act="af-new"><i class="fa-solid fa-plus"></i> API 추가</button>'}
        <label>최대 응답 토큰 <small>본문은 한 번에 쓸 분량에 맞춰 필요하면 더 늘려요</small></label>
        <input type="number" min="256" max="200000" step="256" data-set="maxTokens" value="${esc(s.maxTokens)}">
        <label class="stff-check"><input type="checkbox" data-set="minReasoning" ${s.minReasoning ? 'checked' : ''}><span>추론 최소화 <small>(생각하는 모델이 추론을 최소로 — 연결 프로필·직접 추가한 API는 추론 강도를 최소로 보내고, 메인 API는 지시문만 붙어요. 목록·본문·댓글·번역 등 모든 요청에 들어가요. 빨라지고 토큰이 줄지만 글 품질이 조금 떨어질 수 있어요)</small></span></label>`;

    const langHtml = `
        <label>생성 언어</label>
        <select id="stff_s_lang">${langOptions(s.language, '사이트 기본 언어 (AO3 영어 · LOFTER 중국어 · 포스타입 한국어 · pixiv 일본어 · 조아라 한국어 · pictBLand 일본어)', 'native')}</select>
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
            <option value="replace" ${s.trDisplay === 'replace' ? 'selected' : ''}>번역만 (위의 "원문" 버튼으로 원문 보기)</option>
            <option value="both" ${s.trDisplay === 'both' ? 'selected' : ''}>원문 + 번역</option>
        </select>`;

    const refHtml = `
        <label>읽을 최근 메시지 수 <small>0 = 전부</small></label>
        <input type="number" min="0" data-set="contextMessages" value="${esc(s.contextMessages)}">
        <label>메시지 하나에서 읽을 최대 글자 수 <small>0 = 자르지 않음</small></label>
        <input type="number" min="0" step="100" data-set="storyMsgChars" value="${esc(s.storyMsgChars)}">
        <label class="stff-check"><input type="checkbox" data-set="includeCard" ${s.includeCard ? 'checked' : ''}><span>캐릭터 카드·페르소나 설명 넣기</span></label>
        <p class="stff-hint">카드·페르소나는 칸마다 "길이 제한"에 정한 길이까지 넣어요.</p>
        <label class="stff-check"><input type="checkbox" data-set="excludeSkipNarrator" ${s.excludeSkipNarrator ? 'checked' : ''}><span>내레이터(/sys) 메시지 빼기</span></label>
        <label>메시지에서 빼는 태그 <small>쉼표로 구분, 태그와 안의 내용이 통째로 빠져요</small></label>
        <textarea data-set="excludeTags" rows="3">${esc(s.excludeTags)}</textarea>
        <label>작품 모드에서 쓰는 작품 제목 <small>이 채팅 · 비워 두면 처음 만들 때 정해져요</small></label>
        <input type="text" id="stff_s_fandom" ${maxAttr('fandom')} ${st ? '' : 'disabled'} placeholder="${st ? '예: 별의 노래' : '채팅을 열어 주세요'}" value="${esc(st?.fandom ?? '')}">`;

    const memHtml = `
        <label class="stff-check"><input type="checkbox" data-set="extMemory" ${s.extMemory ? 'checked' : ''}><span>다른 확장의 기억·요약 넣기 (Memoria, Horae 등)</span></label>
        <p class="stff-hint">기억 확장이 실리태번 프롬프트에 넣어 둔 내용을 그대로 읽어요. 넣을 것만 고르세요.</p>
        <div id="stff_mem_list" class="stff-mem-list">불러오는 중…</div>
        <div class="stff-row"><button data-act="mem-refresh"><i class="fa-solid fa-rotate"></i> 새로 고침</button></div>
        <label>기억 최대 글자 수 <small>0 = 자르지 않음</small></label>
        <input type="number" min="0" step="500" data-set="extMemoryMax" value="${esc(s.extMemoryMax)}">`;

    const wiHtml = st
        ? `<label>참고 방식 <small>이 채팅</small></label>
            <select id="stff_s_wimode">${Object.entries(WI_MODES).map(([k, l]) => `<option value="${k}" ${st.wi.mode === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
            <div class="stff-row"><button data-act="wi-open"><i class="fa-solid fa-book-atlas"></i> 항목 고르기</button><span class="stff-hint">고른 항목 ${wiPickCount()}개</span></div>
            <label>월드 인포 최대 글자 수 <small>0 = 자르지 않음</small></label>
            <input type="number" min="0" step="500" data-set="wiMaxChars" value="${esc(s.wiMaxChars)}">`
        : `<p class="stff-hint">${hasChat() ? '불러오는 중이에요.' : '채팅을 열면 이 채팅에서 참고할 월드 인포를 고를 수 있어요.'}</p>`;

    const sz = st ? storeSizes() : null;
    const dataHtml = (sz
        ? `<p class="stff-hint">이 채팅의 팬픽 데이터: 작품 ${sz.count}편 · 목록 ${fmtBytes(sz.list)} · 본문 ${fmtBytes(sz.works)}. 채팅 파일에는 위치 표시(${fmtBytes(sz.chatFile)})만 남고, 데이터는 실리태번 서버의 사용자 파일(data/사용자/user/files, 이름이 stff-로 시작)에 따로 저장돼요. 그래서 채팅 저장이 무거워지지 않아요.</p>
            <p class="stff-hint">팬픽 창을 열 때 목록만 읽고, 작품의 본문은 그 작품을 열 때 읽어요. 저장할 때는 바뀐 파일만 써요.</p>
            <p class="stff-hint">작품마다 작품 화면의 "내보내기·용량"에서 JSON(다시 가져오기용)이나 Markdown(읽기용)으로 내보낼 수 있고, 목록 위의 <i class="fa-solid fa-file-import"></i> 버튼으로 JSON을 가져와요.</p>
            <p class="stff-hint">서버에 저장하지 못하면 위쪽에 "저장 안 됨 · 다시 저장"이 뜨고, 저장될 때까지 이 기기(브라우저 저장소)에 사본을 남겨 둬요.</p>
            <p class="stff-hint">채팅을 지워도 팬픽 데이터 파일은 남아요. 채팅을 지우기 전에 여기서 지우거나, 지운 뒤에 아래 "지운 채팅의 팬픽 데이터"에서 정리해 주세요.</p>
            <div class="stff-row"><button data-act="data-delete-all" ${busy ? 'disabled' : ''}><i class="fa-solid fa-trash-can"></i> 이 채팅의 팬픽 데이터 모두 지우기</button></div>`
        : `<p class="stff-hint">${hasChat() ? '불러오는 중이에요. 잠시 뒤 다시 열어 주세요.' : '채팅을 열면 그 채팅의 팬픽 데이터 크기가 여기에 나와요.'}</p>`)
        + orphanBoxHtml();

    const top = body.scrollTop;
    body.innerHTML = `<div class="stff-settings">
        ${section('screen', '<i class="fa-solid fa-display"></i> 화면', screenHtml())}
        ${section('conn', '<i class="fa-solid fa-plug"></i> 연결', connHtml)}
        ${section('lang', '<i class="fa-solid fa-language"></i> 언어·번역', langHtml)}
        ${section('pmode', '<i class="fa-solid fa-sliders"></i> 프롬프트 방식', promptModeHtml())}
        ${section('rules', '<i class="fa-solid fa-list-check"></i> 생성 지시', genRulesHtml())}
        ${section('limits', '<i class="fa-solid fa-ruler-horizontal"></i> 길이 제한', limitsHtml())}
        ${section('pedit', '<i class="fa-solid fa-pen-to-square"></i> 프롬프트 편집', promptEditorHtml())}
        ${section('ref', '<i class="fa-solid fa-scroll"></i> 참고할 채팅', refHtml)}
        ${section('mem', '<i class="fa-solid fa-brain"></i> 장기기억 확장', memHtml)}
        ${section('wi', '<i class="fa-solid fa-book-atlas"></i> 월드 인포', wiHtml)}
        ${slopInstalled ? section('slop', '<i class="fa-solid fa-ban"></i> Slop-killer 금지어', slopSectionHtml()) : ''}
        ${section('data', '<i class="fa-solid fa-box-archive"></i> 저장·백업', dataHtml)}
    </div>`;
    body.scrollTop = top;
    const form = body.querySelector('.stff-api-form');
    if (form) updateKeyNote(form);
    const memBox = $id('stff_mem_list');
    if (!memBox) return;
    const mem = await memoryListHtml();
    if (!stale() && memBox.isConnected) memBox.innerHTML = mem;
}

// ---- 지운 채팅의 팬픽 데이터 (저장·백업) -----------------------------------------------------
function orphanItemHtml(it, picked) {
    const date = it.mtime ? new Date(it.mtime).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' }) : '';
    const who = it.owner ? `${it.owner.name}${it.owner.gone ? ' (없는 캐릭터)' : ''}` : '';
    const titles = it.titles.length ? `${it.titles.slice(0, 3).join(' · ')}${it.titles.length > 3 ? ` 외 ${it.titles.length - 3}편` : ''}` : '';
    return `<label class="stff-check"><input type="checkbox" class="stff-orphan-pick" data-id="${esc(it.id)}" ${picked ? 'checked' : ''}><span>
        <b>${esc(it.chat || '(채팅 이름을 알 수 없음)')}</b>${who ? ` <small>${esc(who)}</small>` : ''}
        <span class="stff-pre-preview">작품 ${it.count}편 · 파일 ${it.files.length}개 · ${fmtBytes(it.bytes)}${date ? ` · 마지막 저장 ${esc(date)}` : ''}</span>
        ${titles ? `<span class="stff-pre-preview">${esc(titles)}</span>` : ''}
    </span></label>`;
}

/** Label of the delete button: how many of the data found are picked. */
export function orphanDeleteLabel() {
    const o = ui.orphan;
    const n = o?.items?.filter(x => o.picked.has(x.id)).length ?? 0;
    return { n, html: `<i class="fa-solid fa-trash-can"></i> 고른 데이터 지우기 (${n}개)` };
}

function orphanBoxHtml() {
    const o = ui.orphan;
    const working = o?.state === 'scanning' || o?.state === 'deleting';
    let result = '';
    if (working) result = `<p class="stff-hint" role="status"><i class="fa-solid fa-spinner fa-spin"></i> ${esc(o.step)}…</p>`;
    else if (o?.state === 'error') result = `<p class="stff-hint" role="status">${esc(o.error)}</p>`;
    else if (o?.state === 'done') {
        const del = orphanDeleteLabel();
        result = o.items.length
            ? `<p class="stff-hint" role="status">어느 채팅에서도 쓰지 않는 팬픽 데이터 ${o.items.length}개를 찾았어요. 지울 것만 남기고 체크를 풀어도 돼요.</p>
                <div class="stff-orphan-list">${o.items.map(it => orphanItemHtml(it, o.picked.has(it.id))).join('')}</div>
                <div class="stff-row"><button data-act="orphan-delete" ${del.n ? '' : 'disabled'}>${del.html}</button></div>`
            : '<p class="stff-hint" role="status">정리할 데이터가 없어요.</p>';
        if (o.recent) result += `<p class="stff-hint">최근 10분 안에 바뀐 데이터 ${o.recent}개는 다른 탭이나 기기에서 지금 만들고 있는 것일 수도 있어서 이번에는 뺐어요. 잠시 뒤에 다시 찾아 주세요.</p>`;
    }
    return `<div class="stff-subhead">지운 채팅의 팬픽 데이터</div>
        <p class="stff-hint">채팅을 지운 뒤 서버에 남은 팬픽 데이터를 찾아요. 어느 채팅이 쓰는지는 채팅 파일 안의 위치 표시로 확인해서, 이름을 바꾼 채팅·캐릭터, 아직 열지 않은 브랜치·체크포인트·복사한 채팅이 쓰는 데이터는 찾지 않아요. 캐릭터를 지울 때 채팅 파일을 남겨 뒀다면 그 채팅들의 데이터도 찾지 않아요.</p>
        <p class="stff-hint">서버가 모든 채팅과 파일을 훑어봐서 시간이 조금 걸릴 수 있어요.</p>
        <div class="stff-row"><button data-act="orphan-scan" ${working ? 'disabled' : ''}><i class="fa-solid fa-magnifying-glass"></i> ${o?.state === 'done' ? '다시 찾기' : '찾기'}</button></div>
        <div id="stff_orphan">${result}</div>`;
}

/** Redraws only the result of 지운 채팅의 팬픽 데이터 and its 찾기 button (the rest of the settings keeps its focus). */
export function renderOrphanBox() {
    const box = $id('stff_orphan');
    if (!box) return;
    const sec = box.parentElement;
    const tmp = document.createElement('div');
    tmp.innerHTML = orphanBoxHtml();
    box.replaceWith(tmp.querySelector('#stff_orphan'));
    const btn = sec?.querySelector('[data-act="orphan-scan"]');
    const fresh = tmp.querySelector('[data-act="orphan-scan"]');
    if (btn && fresh) { btn.disabled = fresh.disabled; btn.innerHTML = fresh.innerHTML; }
}

export function rerenderSettingsKeepScroll() {
    const body = $id('stff_body');
    const top = body?.scrollTop ?? 0;
    renderSettings().then(() => { if (body) body.scrollTop = top; });
}

// ---- world info picker -----------------------------------------------------
export async function renderWorldInfo() {
    const body = $id('stff_body');
    if (!body || ui.view !== 'wi') return;
    if (!getChatStore()) { ui.view = 'settings'; hooks.renderAll(); return; }
    const seq = ++ui.renderSeq;
    const chat = chatKey();
    const store = getChatStore();
    const names = getWorldNames();
    const linked = linkedBooks();
    const sorted = [...names].sort((a, b) => (linked[b] ? 1 : 0) - (linked[a] ? 1 : 0) || a.localeCompare(b));
    const filter = ui.wiFilter.trim().toLowerCase();
    const books = await Promise.all(sorted.map(async (name) => {
        const open = ui.wiOpenBooks.has(name) || !!filter;
        let entries = null;
        if (open) {
            try { entries = await loadBookEntries(name); } catch { entries = []; }
        }
        return { name, open, entries };
    }));
    if (seq !== ui.renderSeq || ui.view !== 'wi' || chatKey() !== chat || !body.isConnected) return;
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
        <input id="stff_wi_filter" type="text" placeholder="책·항목 검색 후 Enter" value="${esc(ui.wiFilter)}">
        ${names.length ? rows : '<p class="stff-hint">월드 인포 목록을 찾지 못했어요.</p>'}
    </div>`;
    body.scrollTop = top;
}

export function setBookPicks(book, uids) {
    const store = getChatStore();
    if (!store) return;
    if (uids.length) store.wi.picks[book] = uids.map(String);
    else delete store.wi.picks[book];
}

/** A pick turns picking on (auto → both, off → manual). Returns a note when the mode changed. */
export function wiModeAfterPick() {
    const store = getChatStore();
    if (!store) return '';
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

export function syncApiFormKind(box) {
    const kind = box.querySelector('.stff-af-kind').value;
    const vxMode = box.querySelector('.stff-af-vxmode').value;
    const k = API_KINDS[kind];
    box.querySelector('.stff-af-kindhint').textContent = k.hint;
    box.querySelector('.stff-af-url').placeholder = k.example;
    box.querySelector('.stff-af-vertex').classList.toggle('stff-hide', kind !== 'vertex');
    const noUrl = kind === 'vertex' && vxMode !== 'proxy';
    box.querySelector('.stff-af-url').classList.toggle('stff-hide', noUrl);
    box.querySelector('.stff-af-keyrow').classList.toggle('stff-hide', noUrl);
    updateKeyNote(box);
}

/** The note under the key field (where the key will be kept) and the key field's placeholder. */
export async function updateKeyNote(box) {
    if (!box?.isConnected) return;
    const a = readApiForm(box);
    const old = box.dataset.id ? customApis().find(x => x.id === box.dataset.id) : null;
    const note = await keyStorageNote(a);
    if (!box.isConnected) return;
    box.querySelector('.stff-af-keynote').textContent = note;
    const input = box.querySelector('.stff-af-key');
    if (old?.secretId) {
        input.placeholder = usesStoredSecret({ ...a, secretId: old.secretId, secretSlot: old.secretSlot })
            ? '저장된 키 있음 — 바꿀 때만 새로 입력'
            : '종류·주소가 바뀌었어요. 키를 다시 입력해 주세요';
    }
}

/** The form's API with its key: the key as typed, else the key stored for the API being edited. */
function formApiWithKey(box) {
    const a = readApiForm(box);
    const old = box.dataset.id ? customApis().find(x => x.id === box.dataset.id) : null;
    if (!a.key && old?.secretId) return { ...a, secretId: old.secretId, secretSlot: old.secretSlot };
    if (!a.key && old?.key) return { ...a, key: old.key };
    return a;
}

export async function onApiAction(act, el) {
    const s = getSettings();
    const box = el.closest('.stff-api-form');
    if (act === 'af-new') { ui.apiEdit = { id: '' }; rerenderSettingsKeepScroll(); return; }
    if (act === 'af-edit') { ui.apiEdit = { id: el.dataset.id }; rerenderSettingsKeepScroll(); return; }
    if (act === 'af-cancel') { ui.apiEdit = null; rerenderSettingsKeepScroll(); return; }
    if (act === 'af-del') {
        const a = customApis().find(x => x.id === el.dataset.id);
        if (!a) return;
        if (!(await confirmBox(`"${a.name}" API를 지울까요?${a.secretId ? ' 실리태번 키 저장소에 넣어 둔 이 API의 키도 같이 지워요.' : ''}`))) return;
        s.customApis = customApis().filter(x => x.id !== a.id);
        if (a.secretId) deleteSecret(a.secretSlot, a.secretId);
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
        const a = formApiWithKey(box);
        if (a.kind !== 'vertex' && !validApiUrl(a.url)) { toastr.warning('주소를 먼저 적어 주세요.'); return; }
        try {
            el.disabled = true;
            const ids = await listApiModels(a);
            const key = box.dataset.id ? `api:${box.dataset.id}` : 'form';
            apiModelCache.set(key, ids);
            const holder = box.isConnected ? box.querySelector('.stff-modelpick') : null;
            if (holder) holder.outerHTML = modelPickerHtml('stff-af-modelsel', key, a.model);
            toastr.success(`모델 ${ids.length}개를 불러왔어요.`);
        } catch (e) {
            toastr.error(esc(e?.message ?? e), '모델 목록을 불러오지 못했어요');
        } finally { el.disabled = false; }
        return;
    }
    if (act === 'af-test') {
        if (ui.apiTesting) return;
        const a = formApiWithKey(box);
        const problem = apiFormProblem(a);
        const out = box.querySelector('.stff-af-result');
        if (problem) { out.textContent = problem; return; }
        if (!a.model) { out.textContent = '모델 이름을 적어 주세요.'; return; }
        ui.apiTesting = true;
        out.textContent = '테스트 중…';
        try {
            const reply = await callCustomApi({ ...a, id: 'test' }, [{ role: 'user', content: 'Reply with the single word: OK' }], null);
            out.textContent = `성공: ${truncate(String(reply).trim(), 40)}`;
        } catch (e) {
            out.textContent = `실패: ${truncate(String(e?.message ?? e), 160)}`;
        } finally { ui.apiTesting = false; }
        return;
    }
    if (act === 'af-save') {
        const a = readApiForm(box);
        const problem = apiFormProblem(a);
        const out = box.querySelector('.stff-af-result');
        if (problem) { out.textContent = problem; return; }
        const id = box.dataset.id;
        const old = id ? customApis().find(x => x.id === id) ?? null : null;
        el.disabled = true;
        out.textContent = '저장 중…';
        let settled;
        try {
            settled = await settleApiKey(a, old, a.key);
        } catch (e) {
            out.textContent = `저장하지 못했어요: ${String(e?.message ?? e)}`;
            el.disabled = false;
            return;
        }
        const record = { ...a, ...settled.fields };
        if (!settled.fields.key) delete record.key;
        if (old) {
            delete old.key; delete old.secretId; delete old.secretSlot;
            Object.assign(old, record);
        } else {
            const nid = randomId(8);
            s.customApis.push({ id: nid, ...record });
            const formModels = apiModelCache.get('form');
            if (formModels) apiModelCache.set(`api:${nid}`, formModels);
            if (!s.profileId) s.profileId = `api:${nid}`;
        }
        if (settled.drop && settled.drop.id !== record.secretId) deleteSecret(settled.drop.slot, settled.drop.id);
        ui.apiEdit = null;
        saveSettings();
        rerenderSettingsKeepScroll();
    }
}

export async function loadModelsInto(which, el) {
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
        if (ui.view === 'settings') rerenderSettingsKeepScroll();
    } catch (e) {
        toastr.error(esc(e?.message ?? e), '모델 목록을 불러오지 못했어요');
    } finally { el.disabled = false; }
}

/** Yes/no question. `text` is plain text (titles and names come from the model or the user): escaped before SillyTavern's popup renders it as HTML. */
export async function confirmBox(text) {
    const c = ctx();
    try {
        if (c.Popup?.show?.confirm) return !!(await c.Popup.show.confirm(esc(text), ''));
        if (c.callGenericPopup && c.POPUP_TYPE) return !!(await c.callGenericPopup(esc(text), c.POPUP_TYPE.CONFIRM));
    } catch { /* fall through */ }
    return window.confirm(text);
}

/** A long plain text (escaped) in SillyTavern's popup, in a read-only box so it can be selected and copied. */
export async function textBox(title, text) {
    const c = ctx();
    const html = `<h3>${esc(title)}</h3><textarea class="text_pole stff-rawtext" readonly rows="16">${esc(text)}</textarea>`;
    try {
        if (c.callGenericPopup && c.POPUP_TYPE) { await c.callGenericPopup(html, c.POPUP_TYPE.TEXT, '', { wide: true, large: true }); return; }
    } catch { /* fall through */ }
    window.alert(text);
}

/** Reading view: `html` (already escaped) in SillyTavern's large popup, scrolled inside it (made for phones). */
export async function readBox(title, html) {
    const c = ctx();
    const body = `<h3>${esc(title)}</h3><div class="stff-read">${html}</div>`;
    try {
        if (c.callGenericPopup && c.POPUP_TYPE) {
            await c.callGenericPopup(body, c.POPUP_TYPE.TEXT, '', { wide: true, large: true, allowVerticalScrolling: true, leftAlign: true });
            return;
        }
    } catch { /* fall through */ }
    const tmp = document.createElement('div');
    tmp.innerHTML = html;
    window.alert(tmp.innerText);
}

async function inputBox(title, text, value) {
    const c = ctx();
    try {
        if (c.Popup?.show?.input) return await c.Popup.show.input(title, text, value);
    } catch { /* fall through */ }
    return window.prompt(title, value);
}

// ---- prompt editor actions ---------------------------------------------------------
export async function onPromptAction(act, el) {
    const s = getSettings();
    if (act === 'pr-reset') {
        if (s.prompts[ui.prKey] && !(await confirmBox('이 항목에서 고친 내용을 지우고 기본값으로 되돌릴까요?'))) return;
        delete s.prompts[ui.prKey];
        saveSettings();
        rerenderSettingsKeepScroll();
        return;
    }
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
        const suggest = `${(PROMPT_LABELS[ui.prKey] ?? ui.prKey).replace(/\s*\(.*\)\s*$/, '')} (개조본)`;
        const name = await inputBox('따로 저장', '지금 칸의 내용을 따로 저장해요. 이름을 정해 주세요.', suggest);
        if (name == null || name === false) return;
        s.promptSaves.push({ id: `p${Date.now().toString(36)}${randomId(4)}`, key: ui.prKey, name: String(name).trim().slice(0, 80) || suggest, text });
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
    if (act === 'ps-item') { ui.prKey = x.key; rerenderSettingsKeepScroll(); return; }
    if (act === 'ps-del') {
        if (!(await confirmBox(`"${x.name}"을(를) 지울까요?`))) return;
        s.promptSaves = s.promptSaves.filter(v => v !== x);
        if (s.promptUse[x.key] === x.id) delete s.promptUse[x.key];
    }
    saveSettings();
    rerenderSettingsKeepScroll();
}
