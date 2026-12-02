// Connections: main API · SillyTavern connection profile · API added in the panel (always through ST's server)
import { apiHost, clampInt, ctx, esc, getSettings, postBackend } from './core.js';
import { P, presetManager } from './gather.js';
import { secretTarget, usesStoredSecret } from './secrets.js';

// ---------------------------------------------------------------------------
// Connections: main API · SillyTavern connection profile · API added here (through ST's own proxy route)
// ---------------------------------------------------------------------------
export const API_KINDS = {
    openai: {
        label: 'OpenAI 호환', source: 'openai', example: 'https://api.openai.com/v1',
        hint: 'OpenAI 공식, OpenRouter, DeepSeek, 리버스 프록시, 로컬 서버처럼 /v1/chat/completions 형식을 따르는 곳에 써요. 곳마다 받는 값이 조금씩 달라서 안 되는 경우도 있으니, 저장하기 전에 테스트로 확인해 주세요. 주소는 /v1 까지만 적어 주세요.',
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
export const VERTEX_MODES = {
    express: 'Express — 실리태번에 저장한 Vertex API 키',
    full: 'Full — 실리태번에 저장한 서비스 계정 JSON',
    proxy: '리버스 프록시 — 주소 + 비밀번호',
};
// ST has no model list for Vertex, so offer common Gemini names (any other name can be typed)
const VERTEX_MODELS = ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash', 'gemini-2.0-flash-lite'];

function vertexUsesProxy(a) {
    return a?.kind === 'vertex' && a.vxMode === 'proxy';
}

export function apiWhere(a) {
    if (a?.kind === 'vertex' && !vertexUsesProxy(a)) return `${a.vxMode === 'full' ? '서비스 계정' : 'Express'} · ${a.vxRegion || 'us-central1'}`;
    return apiHost(a?.url);
}

export function normalizeApiUrl(kind, url) {
    const k = API_KINDS[kind] ?? API_KINDS.openai;
    return String(url ?? '').trim().replace(/\/+$/, '').replace(k.strip, '').replace(/\/+$/, '');
}

export function validApiUrl(url) {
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

export function customApis() {
    return getSettings().customApis;
}

/** What a connection value points at: '' main API · '<uuid>' an ST profile · 'api:<id>' an API added here. */
export function resolveConnection(value) {
    const id = value === 'main' ? '' : (value || '');
    if (!id) return { type: 'main' };
    if (id.startsWith('api:')) return { type: 'api', api: customApis().find(a => a.id === id.slice(4)) ?? null };
    return { type: 'profile', profile: connectionProfiles().find(p => p.id === id) ?? null };
}

export function connectionSummary(conn) {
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

export function connOptionsHtml(cur, { translation = false } = {}) {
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
function replyText(json) {
    const ch = json?.choices?.[0];
    let out = ch?.message?.content ?? ch?.text;
    if (out == null && Array.isArray(json?.content)) out = json.content;
    if (Array.isArray(out)) out = out.map(x => (typeof x === 'string' ? x : x?.text ?? '')).join('');
    return typeof out === 'string' ? out : null;
}

/** Request fields that pick the API, its address and its key (a stored key by id, else the proxy route). */
export function apiRoute(api) {
    const kind = API_KINDS[api.kind] ?? API_KINDS.openai;
    if (api.kind === 'vertex' && !vertexUsesProxy(api)) {
        return {
            chat_completion_source: 'vertexai',
            vertexai_auth_mode: api.vxMode === 'full' ? 'full' : 'express',
            vertexai_region: api.vxRegion || 'us-central1',
            ...(api.vxProject ? { vertexai_express_project_id: api.vxProject } : {}),
        };
    }
    if (usesStoredSecret(api)) {
        const t = secretTarget(api);
        return t.source === 'custom'
            ? { chat_completion_source: 'custom', custom_url: api.url, secret_id: api.secretId }
            : { chat_completion_source: t.source, secret_id: api.secretId };
    }
    const route = { chat_completion_source: kind.source, reverse_proxy: api.url, proxy_password: api.key || '' };
    if (api.kind === 'vertex') {
        Object.assign(route, { vertexai_auth_mode: 'express', vertexai_region: api.vxRegion || 'us-central1' });
        if (api.vxProject) route.vertexai_express_project_id = api.vxProject;
    }
    return route;
}

export async function callCustomApi(api, messages, signal, maxTokens = 0, info = null, extra = {}) {
    if (!String(api.model ?? '').trim()) throw new Error(`"${api.name}"에 모델이 정해지지 않았어요. 팬픽 창 설정의 연결에서 모델을 적어 주세요.`);
    const body = {
        ...apiRoute(api),
        model: String(api.model).trim(),
        messages,
        max_tokens: maxTokens || clampInt(getSettings().maxTokens, 256, 200000, 4000),
        stream: false,
        ...extra,
    };
    if (api.kind === 'claude' || api.kind === 'google' || api.kind === 'vertex') body.use_sysprompt = true;
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    let json;
    try {
        json = await postBackend('/api/backends/chat-completions/generate', body, signal);
    } catch (e) {
        if (e?.name === 'AbortError') throw e;
        const msg = String(e?.message ?? e);
        let hint = '';
        if (api.kind === 'vertex' && !vertexUsesProxy(api) && /key is required|Service Account|not found|credentials|401|403/i.test(msg)) {
            hint = ' — 실리태번 API 연결 화면(Chat Completion → Google Vertex AI)에 Vertex 키나 서비스 계정 JSON을 저장했는지, 인증 방식이 맞는지 확인해 주세요.';
        } else if (usesStoredSecret(api) && /401|403|unauthori[sz]ed|invalid.*key|api key|forbidden/i.test(msg)) {
            hint = ' — 실리태번 키 저장소에서 이 API의 키("깡깡 팬픽션 · 이름", 0.6.2까지 저장한 키는 "팬픽 피드 · 이름")가 지워졌거나 바뀌었을 수 있어요. API 수정에서 키를 다시 입력해 주세요.';
        }
        throw new Error(`${api.name}: ${msg}${hint}`);
    }
    const out = replyText(json);
    if (out == null) throw new Error(`${api.name}: 응답에서 글을 찾지 못했어요.`);
    if (info) info.finish = finishReason(json);
    return out;
}

/** Why the model stopped, when the reply says so ('length' = it hit the token limit); null when unknown. */
function finishReason(json) {
    const ch = json?.choices?.[0];
    const r = ch?.finish_reason ?? ch?.finishReason ?? json?.stop_reason ?? json?.candidates?.[0]?.finishReason ?? null;
    return r == null ? null : String(r);
}

function modelIds(json) {
    const arr = Array.isArray(json) ? json : (json?.data ?? json?.models ?? []);
    const ids = (Array.isArray(arr) ? arr : [])
        .map(m => (typeof m === 'string' ? m : (m?.id ?? m?.name ?? '')))
        .map(x => String(x).replace(/^models\//, '').trim())
        .filter(Boolean);
    return [...new Set(ids)].sort((a, b) => a.localeCompare(b)).slice(0, 500);
}

/** Models of an API (a saved one, or the form's values with the key as typed). */
export async function listApiModels(api) {
    if (api.kind === 'vertex') return [...VERTEX_MODELS];
    const route = apiRoute(api);
    return modelIds(await postBackend('/api/backends/chat-completions/status', route));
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

export async function listProfileModels(profile) {
    const map = ctx().CONNECT_API_MAP?.[profile.api];
    if (!map || map.selected !== 'openai' || !map.source) throw new Error('이 프로필은 목록을 불러올 수 없어요. 모델 이름을 직접 적어 주세요.');
    if (map.source === 'vertexai') return [...VERTEX_MODELS];
    if (profile.proxy && profile.proxy !== 'None') throw new Error('프록시를 쓰는 프로필이라 목록을 불러올 수 없어요. 모델 이름을 직접 적어 주세요.');
    const body = { chat_completion_source: map.source };
    if (profile['api-url']) body.custom_url = profile['api-url'];
    if (profile['secret-id']) body.secret_id = profile['secret-id'];
    return modelIds(await postBackend('/api/backends/chat-completions/status', body));
}

/**
 * Sends a list of { role, content } messages through the chosen connection and returns the reply text. `info`, when
 * given, gets `finish`: why the model stopped, where the connection tells (null otherwise).
 */
/** 추론 최소화: the instruction joins the first system message (or opens the request as one). The messages are not changed. */
function withReasoningNote(messages) {
    const note = P('reasoning_min').trim();
    if (!note) return messages;
    const i = messages.findIndex(m => m?.role === 'system');
    if (i < 0) return [{ role: 'system', content: note }, ...messages];
    return messages.map((m, k) => (k === i ? { ...m, content: `${m.content}\n\n${note}` } : m));
}

export async function callModel(messages, signal, connValue, modelOverride = '', tokenLimit = 0, info = null) {
    const c = ctx();
    if (info) info.finish = null;
    const s = getSettings();
    const conn = resolveConnection(connValue);
    const forced = String(modelOverride ?? '').trim();
    const maxTokens = Math.max(clampInt(s.maxTokens, 256, 200000, 4000), Number(tokenLimit) || 0);
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');   // stopped while the request was being prepared
    // 추론 최소화: an instruction for every model, plus SillyTavern's lowest reasoning effort where a request can carry it
    const lowEffort = s.minReasoning ? { reasoning_effort: 'min', include_reasoning: false } : {};
    if (s.minReasoning) messages = withReasoningNote(messages);

    if (conn.type === 'api') {
        if (!conn.api) throw new Error('골라 둔 API가 지워졌어요. 팬픽 창 설정의 연결에서 다시 골라 주세요.');
        return callCustomApi(forced ? { ...conn.api, model: forced } : conn.api, messages, signal, maxTokens, info, lowEffort);
    }
    if (conn.type === 'profile') {
        if (!connectionManagerOn()) throw new Error('Connection Manager 확장이 꺼져 있어요. 다른 연결을 고르거나 확장을 다시 켜 주세요.');
        if (!conn.profile) throw new Error('골라 둔 연결 프로필이 없어졌어요. 팬픽 창 설정의 연결에서 다시 골라 주세요.');
        const svc = c.ConnectionManagerRequestService;
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const model = forced || String(s.modelOverrides[conn.profile.id] ?? '').trim();
        const prompt = svc.constructPrompt(messages, conn.profile.id);
        const vertex = vertexProfileFields(conn.profile);
        // the whole reply (to see why the model stopped), its text read the way SillyTavern reads it
        const raw = typeof c.extractMessageFromData === 'function';
        const apiType = c.CONNECT_API_MAP?.[conn.profile.api]?.selected === 'openai' ? 'openai' : 'textgenerationwebui';
        let res;
        try {
            res = await svc.sendRequest(conn.profile.id, prompt, maxTokens, {
                stream: false,
                signal,
                extractData: !raw,
                // Merging the preset rebuilds the request from the preset's settings; Vertex loses its sign-in fields that way
                includePreset: !vertex && presetFitsProfile(conn.profile),
                includeInstruct: true,
            }, { ...(vertex ?? {}), ...(model ? { model } : {}), ...lowEffort });
        } catch (e) {
            if (e?.name === 'AbortError' || e?.cause?.name === 'AbortError' || signal?.aborted) throw new DOMException('Aborted', 'AbortError');
            const msg = String(e?.cause?.message || e?.message || e);
            throw new Error(`${conn.profile.name ?? '연결 프로필'}: ${msg}`, { cause: e });
        }
        if (typeof res === 'string') return res;
        if (raw) {
            if (info) info.finish = finishReason(res);
            return String(c.extractMessageFromData(res, apiType) ?? '');
        }
        return res?.content ?? '';
    }

    // Main API (generateRaw takes no AbortSignal, so check afterwards)
    const out = await c.generateRaw({ prompt: messages, responseLength: maxTokens, trimNames: false });
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return out;
}
