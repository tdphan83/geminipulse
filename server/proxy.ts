import type { Context } from 'hono';
import { config } from './config.js';
import { generateId } from './crypto.js';
import { adminDb, getUserPricingRules } from './firestore.js';
import { computeCost, DEFAULT_MODEL_PRICING, normalizeModelName } from './pricing.js';
import {
  markKeyFailure,
  markKeySuccess,
  resolveIncomingAuth,
  selectCandidateKeys,
  type CandidateKey,
  type VirtualKeyRecord,
} from './router.js';

interface ExtractedUsage {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  thinkingTokens: number;
  totalTokens: number;
}

interface FailoverEvent {
  accountName: string;
  keyLabel: string;
  statusCode: number;
  reason: string;
}

function parseUsageMetadata(obj: unknown): ExtractedUsage | null {
  if (!obj || typeof obj !== 'object') return null;
  const root = obj as Record<string, unknown>;
  const meta = (root.usageMetadata ?? root) as Record<string, unknown>;
  if (
    typeof meta.promptTokenCount !== 'number' &&
    typeof meta.candidatesTokenCount !== 'number' &&
    typeof meta.totalTokenCount !== 'number'
  ) {
    return null;
  }
  const inputTokens = Number(meta.promptTokenCount || 0);
  const outputTokens = Number(meta.candidatesTokenCount || 0);
  const cachedTokens = Number(meta.cachedContentTokenCount || 0);
  const thinkingTokens = Number(meta.thoughtsTokenCount || 0);
  const totalTokens = Number(meta.totalTokenCount || inputTokens + outputTokens + thinkingTokens);
  return { inputTokens, outputTokens, cachedTokens, thinkingTokens, totalTokens };
}

async function recordRequestLog(params: {
  ownerId: string | null;
  protocol: 'gemini' | 'openai';
  endpoint: string;
  model: string;
  candidate: CandidateKey | null;
  virtualKey: VirtualKeyRecord | null;
  usage: ExtractedUsage;
  latencyMs: number;
  statusCode: number;
  isStreaming: boolean;
  failoverChain: FailoverEvent[];
  errorMessage?: string;
}): Promise<{ costUsd: number; estimatedValueUsd: number }> {
  const rules = params.ownerId
    ? await getUserPricingRules(params.ownerId)
    : DEFAULT_MODEL_PRICING;
  const tier = params.candidate?.accountTier ?? 'paid';
  const cost = computeCost(params.model, params.usage, rules, tier);
  const genTokens = params.usage.outputTokens + params.usage.thinkingTokens;
  const tokensPerSec =
    params.latencyMs > 0 && genTokens > 0
      ? Math.round((genTokens / (params.latencyMs / 1000)) * 10) / 10
      : 0;

  if (params.ownerId) {
    const id = generateId('req');
    await adminDb
      .collection('request_logs')
      .doc(id)
      .set({
        ownerId: params.ownerId,
        timestamp: Date.now(),
        protocol: params.protocol,
        endpoint: params.endpoint,
        model: normalizeModelName(params.model),
        account_id: params.candidate?.accountId ?? '',
        account_name: params.candidate?.accountName ?? 'Direct Passthrough',
        api_key_id: params.candidate?.keyId ?? '',
        api_key_label: params.candidate?.keyLabel ?? 'Passthrough Key',
        virtual_key_id: params.virtualKey?.id ?? '',
        virtual_key_name: params.virtualKey?.name ?? 'Default Pool',
        input_tokens: params.usage.inputTokens,
        output_tokens: params.usage.outputTokens,
        cached_tokens: params.usage.cachedTokens,
        thinking_tokens: params.usage.thinkingTokens,
        total_tokens: params.usage.totalTokens,
        cost_usd: cost.costUsd,
        estimated_value_usd: cost.estimatedValueUsd,
        latency_ms: Math.max(1, Math.round(params.latencyMs)),
        tokens_per_sec: tokensPerSec,
        status_code: params.statusCode,
        is_streaming: params.isStreaming,
        failover_attempts: params.failoverChain.length,
        failover_chain: params.failoverChain,
        error_message: (params.errorMessage ?? '').slice(0, 500),
        is_simulated: false,
      })
      .catch(() => undefined);
  }

  if (params.candidate && params.statusCode >= 200 && params.statusCode < 300) {
    await markKeySuccess(params.candidate.keyId, params.usage.totalTokens, params.virtualKey?.id);
  }

  return { costUsd: cost.costUsd, estimatedValueUsd: cost.estimatedValueUsd };
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

async function fetchUpstreamWithFailover(params: {
  ownerId: string | null;
  pathAndQuery: string;
  method: string;
  bodyText: string | null;
  candidates: CandidateKey[];
  passthroughKey: string | null;
}): Promise<{
  response: Response | null;
  usedCandidate: CandidateKey | null;
  failoverChain: FailoverEvent[];
  networkError?: string;
}> {
  const failoverChain: FailoverEvent[] = [];

  if (params.candidates.length === 0 && params.passthroughKey) {
    const sep = params.pathAndQuery.includes('?') ? '&' : '?';
    const upstreamUrl = `${config.geminiUpstreamBase}${params.pathAndQuery}${sep}key=${encodeURIComponent(params.passthroughKey)}`;
    try {
      const response = await fetch(upstreamUrl, {
        method: params.method,
        headers: params.bodyText ? { 'Content-Type': 'application/json' } : undefined,
        body: params.bodyText ?? undefined,
      });
      return { response, usedCandidate: null, failoverChain };
    } catch (err) {
      return {
        response: null,
        usedCandidate: null,
        failoverChain,
        networkError: err instanceof Error ? err.message : 'Upstream connection failed',
      };
    }
  }

  let lastResponse: Response | null = null;
  let lastCandidate: CandidateKey | null = null;
  let lastNetworkError: string | undefined;

  for (let i = 0; i < params.candidates.length; i++) {
    const candidate = params.candidates[i];
    lastCandidate = candidate;
    const sep = params.pathAndQuery.includes('?') ? '&' : '?';
    const upstreamUrl = `${config.geminiUpstreamBase}${params.pathAndQuery}${sep}key=${encodeURIComponent(candidate.rawApiKey)}`;

    try {
      const res = await fetch(upstreamUrl, {
        method: params.method,
        headers: params.bodyText ? { 'Content-Type': 'application/json' } : undefined,
        body: params.bodyText ?? undefined,
      });

      if (res.ok) {
        return { response: res, usedCandidate: candidate, failoverChain };
      }

      const cloneText = await res.clone().text().catch(() => `HTTP ${res.status}`);
      let reason = `HTTP ${res.status}`;
      try {
        const parsed = JSON.parse(cloneText);
        reason = parsed?.error?.message || reason;
      } catch {
        reason = cloneText.slice(0, 180) || reason;
      }

      await markKeyFailure(params.ownerId, candidate.keyId, res.status, reason);

      const hasNext = i < params.candidates.length - 1;
      if (hasNext && (isRetryableStatus(res.status) || res.status === 401 || res.status === 403)) {
        failoverChain.push({
          accountName: candidate.accountName,
          keyLabel: candidate.keyLabel,
          statusCode: res.status,
          reason: reason.slice(0, 140),
        });
        continue;
      }

      lastResponse = res;
      break;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error';
      lastNetworkError = msg;
      await markKeyFailure(params.ownerId, candidate.keyId, 503, msg);
      if (i < params.candidates.length - 1) {
        failoverChain.push({
          accountName: candidate.accountName,
          keyLabel: candidate.keyLabel,
          statusCode: 503,
          reason: msg.slice(0, 140),
        });
        continue;
      }
    }
  }

  return {
    response: lastResponse,
    usedCandidate: lastCandidate,
    failoverChain,
    networkError: lastNetworkError,
  };
}

export async function handleGeminiNativeProxy(c: Context) {
  const start = performance.now();
  const url = new URL(c.req.url);
  const auth = await resolveIncomingAuth(c.req.raw.headers, url);
  if (auth.errorStatus) {
    return c.json(
      { error: { code: auth.errorStatus, message: auth.errorMessage, status: 'UNAUTHENTICATED' } },
      auth.errorStatus as 401
    );
  }

  const overrideAccountId = c.req.header('x-geminipulse-account-id');
  const candidates = await selectCandidateKeys(auth.ownerId, auth.virtualKey, overrideAccountId);
  if (candidates.length === 0 && !auth.passthroughApiKey) {
    return c.json(
      {
        error: {
          code: 503,
          message: 'Chưa có Google API Key nào hoạt động trong tài khoản của bạn.',
          status: 'UNAVAILABLE',
        },
      },
      503
    );
  }

  const rawPath = url.pathname;
  const modelMatch = rawPath.match(/\/models\/([^/:]+)/);
  const model = modelMatch ? decodeURIComponent(modelMatch[1]) : 'unknown';
  const isStreaming =
    rawPath.includes('streamGenerateContent') || url.searchParams.get('alt') === 'sse';

  const cleanParams = new URLSearchParams(url.searchParams);
  cleanParams.delete('key');
  const queryString = cleanParams.toString();
  const pathAndQuery = queryString ? `${rawPath}?${queryString}` : rawPath;

  const bodyText = c.req.method === 'GET' ? null : await c.req.text();
  const result = await fetchUpstreamWithFailover({
    ownerId: auth.ownerId,
    pathAndQuery,
    method: c.req.method,
    bodyText,
    candidates,
    passthroughKey: auth.passthroughApiKey,
  });

  if (!result.response) {
    await recordRequestLog({
      ownerId: auth.ownerId,
      protocol: 'gemini',
      endpoint: rawPath,
      model,
      candidate: result.usedCandidate,
      virtualKey: auth.virtualKey,
      usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0, thinkingTokens: 0, totalTokens: 0 },
      latencyMs: performance.now() - start,
      statusCode: 502,
      isStreaming,
      failoverChain: result.failoverChain,
      errorMessage: result.networkError || 'Upstream unavailable',
    });
    return c.json(
      { error: { code: 502, message: result.networkError || 'Upstream unavailable' } },
      502
    );
  }

  const upstream = result.response;

  if (isStreaming && upstream.ok && upstream.body) {
    const decoder = new TextDecoder();
    let sseBuffer = '';
    let latestUsage: ExtractedUsage = {
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      thinkingTokens: 0,
      totalTokens: 0,
    };

    const transform = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        controller.enqueue(chunk);
        sseBuffer += decoder.decode(chunk, { stream: true });
        const lines = sseBuffer.split('\n');
        sseBuffer = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (trimmed.startsWith('data:')) {
            const payload = trimmed.slice(5).trim();
            if (payload && payload !== '[DONE]') {
              try {
                const parsed = JSON.parse(payload);
                const u = parseUsageMetadata(parsed);
                if (u) latestUsage = u;
              } catch {
                // ignore partial line
              }
            }
          }
        }
      },
      async flush() {
        await recordRequestLog({
          ownerId: auth.ownerId,
          protocol: 'gemini',
          endpoint: rawPath,
          model,
          candidate: result.usedCandidate,
          virtualKey: auth.virtualKey,
          usage: latestUsage,
          latencyMs: performance.now() - start,
          statusCode: upstream.status,
          isStreaming: true,
          failoverChain: result.failoverChain,
        });
      },
    });

    const headers = new Headers();
    headers.set('Content-Type', upstream.headers.get('content-type') || 'text/event-stream');
    headers.set('Cache-Control', 'no-cache');
    headers.set('X-GeminiPulse-Account', result.usedCandidate?.accountName ?? 'Passthrough');
    headers.set('X-GeminiPulse-Key', result.usedCandidate?.keyLabel ?? 'Passthrough');
    headers.set('X-GeminiPulse-Failovers', String(result.failoverChain.length));

    return new Response(upstream.body.pipeThrough(transform), { status: upstream.status, headers });
  }

  const responseText = await upstream.text();
  const latencyMs = performance.now() - start;
  let usage: ExtractedUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    thinkingTokens: 0,
    totalTokens: 0,
  };
  let errorMessage = '';

  try {
    const parsed = JSON.parse(responseText);
    const extracted = parseUsageMetadata(parsed);
    if (extracted) usage = extracted;
    if (!upstream.ok) errorMessage = parsed?.error?.message || `HTTP ${upstream.status}`;
  } catch {
    if (!upstream.ok) errorMessage = responseText.slice(0, 300);
  }

  const cost = await recordRequestLog({
    ownerId: auth.ownerId,
    protocol: 'gemini',
    endpoint: rawPath,
    model,
    candidate: result.usedCandidate,
    virtualKey: auth.virtualKey,
    usage,
    latencyMs,
    statusCode: upstream.status,
    isStreaming: false,
    failoverChain: result.failoverChain,
    errorMessage,
  });

  const headers = new Headers();
  headers.set('Content-Type', upstream.headers.get('content-type') || 'application/json');
  headers.set('X-GeminiPulse-Account', result.usedCandidate?.accountName ?? 'Passthrough');
  headers.set('X-GeminiPulse-Key', result.usedCandidate?.keyLabel ?? 'Passthrough');
  headers.set('X-GeminiPulse-Failovers', String(result.failoverChain.length));
  headers.set('X-GeminiPulse-Tokens', String(usage.totalTokens));
  headers.set('X-GeminiPulse-Cost-USD', cost.costUsd.toFixed(6));

  return new Response(responseText, { status: upstream.status, headers });
}

export function handleOpenAIModels(c: Context) {
  const created = Math.floor(Date.now() / 1000);
  return c.json({
    object: 'list',
    data: DEFAULT_MODEL_PRICING.map((r) => ({
      id: r.model_pattern,
      object: 'model',
      created,
      owned_by: 'google',
    })),
  });
}

interface OpenAIMessage {
  role: string;
  content: string | Array<{ type: string; text?: string; image_url?: { url: string } }>;
}

function convertOpenAIToGeminiPayload(body: Record<string, unknown>): Record<string, unknown> {
  const messages = Array.isArray(body.messages) ? (body.messages as OpenAIMessage[]) : [];
  const systemParts: Array<{ text: string }> = [];
  const contents: Array<{ role: string; parts: Array<Record<string, unknown>> }> = [];

  for (const msg of messages) {
    const parts: Array<Record<string, unknown>> = [];
    if (typeof msg.content === 'string') {
      parts.push({ text: msg.content });
    } else if (Array.isArray(msg.content)) {
      for (const item of msg.content) {
        if (item.type === 'text' && item.text) parts.push({ text: item.text });
        else if (item.type === 'image_url' && item.image_url?.url) {
          const m = item.image_url.url.match(/^data:([^;]+);base64,(.+)$/);
          if (m) parts.push({ inlineData: { mimeType: m[1], data: m[2] } });
        }
      }
    }
    if (msg.role === 'system' || msg.role === 'developer') {
      for (const p of parts) if (typeof p.text === 'string') systemParts.push({ text: p.text });
    } else {
      contents.push({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts: parts.length > 0 ? parts : [{ text: '' }],
      });
    }
  }

  const generationConfig: Record<string, unknown> = {};
  if (typeof body.temperature === 'number') generationConfig.temperature = body.temperature;
  if (typeof body.top_p === 'number') generationConfig.topP = body.top_p;
  if (typeof body.max_tokens === 'number') generationConfig.maxOutputTokens = body.max_tokens;
  if (typeof body.max_completion_tokens === 'number')
    generationConfig.maxOutputTokens = body.max_completion_tokens;
  if (Array.isArray(body.stop)) generationConfig.stopSequences = body.stop;
  else if (typeof body.stop === 'string') generationConfig.stopSequences = [body.stop];

  const rf = body.response_format as { type?: string } | undefined;
  if (rf?.type === 'json_object') generationConfig.responseMimeType = 'application/json';

  const payload: Record<string, unknown> = { contents };
  if (systemParts.length > 0) payload.systemInstruction = { parts: systemParts };
  if (Object.keys(generationConfig).length > 0) payload.generationConfig = generationConfig;
  return payload;
}

function extractGeminiCandidateText(parsed: Record<string, unknown>): {
  text: string;
  finishReason: string | null;
} {
  const candidates = Array.isArray(parsed.candidates)
    ? (parsed.candidates as Array<Record<string, unknown>>)
    : [];
  const first = candidates[0];
  if (!first) return { text: '', finishReason: null };
  const content = first.content as { parts?: Array<{ text?: string; thought?: boolean }> } | undefined;
  const parts = Array.isArray(content?.parts) ? content.parts : [];
  const text = parts
    .filter((p) => typeof p.text === 'string' && !p.thought)
    .map((p) => p.text)
    .join('');

  const rawReason = typeof first.finishReason === 'string' ? first.finishReason : null;
  let finishReason: string | null = null;
  if (rawReason === 'STOP') finishReason = 'stop';
  else if (rawReason === 'MAX_TOKENS') finishReason = 'length';
  else if (rawReason === 'SAFETY') finishReason = 'content_filter';
  else if (rawReason) finishReason = rawReason.toLowerCase();

  return { text, finishReason };
}

export async function handleOpenAIChatCompletions(c: Context) {
  const start = performance.now();
  const url = new URL(c.req.url);
  const auth = await resolveIncomingAuth(c.req.raw.headers, url);
  if (auth.errorStatus) {
    return c.json(
      { error: { message: auth.errorMessage, type: 'authentication_error', code: auth.errorStatus } },
      auth.errorStatus as 401
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: { message: 'Invalid JSON body', type: 'invalid_request_error' } }, 400);
  }

  const rawModel =
    typeof body.model === 'string' && body.model.trim() ? body.model.trim() : 'gemini-2.5-flash';
  const model = normalizeModelName(rawModel);
  const isStreaming = body.stream === true;

  const overrideAccountId = c.req.header('x-geminipulse-account-id');
  const candidates = await selectCandidateKeys(auth.ownerId, auth.virtualKey, overrideAccountId);
  if (candidates.length === 0 && !auth.passthroughApiKey) {
    return c.json(
      {
        error: {
          message: 'Chưa có Google API Key nào hoạt động trong tài khoản của bạn.',
          type: 'service_unavailable',
        },
      },
      503
    );
  }

  const geminiPayload = convertOpenAIToGeminiPayload(body);
  const action = isStreaming ? 'streamGenerateContent?alt=sse' : 'generateContent';
  const pathAndQuery = `/v1beta/models/${encodeURIComponent(model)}:${action}`;

  const result = await fetchUpstreamWithFailover({
    ownerId: auth.ownerId,
    pathAndQuery,
    method: 'POST',
    bodyText: JSON.stringify(geminiPayload),
    candidates,
    passthroughKey: auth.passthroughApiKey,
  });

  if (!result.response) {
    await recordRequestLog({
      ownerId: auth.ownerId,
      protocol: 'openai',
      endpoint: '/v1/chat/completions',
      model,
      candidate: result.usedCandidate,
      virtualKey: auth.virtualKey,
      usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0, thinkingTokens: 0, totalTokens: 0 },
      latencyMs: performance.now() - start,
      statusCode: 502,
      isStreaming,
      failoverChain: result.failoverChain,
      errorMessage: result.networkError || 'Upstream error',
    });
    return c.json({ error: { message: result.networkError || 'Upstream error', type: 'api_error' } }, 502);
  }

  const upstream = result.response;
  const completionId = `chatcmpl-${generateId('gp')}`;
  const created = Math.floor(Date.now() / 1000);

  if (!upstream.ok) {
    const errText = await upstream.text();
    let msg = `Upstream error HTTP ${upstream.status}`;
    try {
      msg = JSON.parse(errText)?.error?.message || msg;
    } catch {
      msg = errText.slice(0, 300) || msg;
    }
    await recordRequestLog({
      ownerId: auth.ownerId,
      protocol: 'openai',
      endpoint: '/v1/chat/completions',
      model,
      candidate: result.usedCandidate,
      virtualKey: auth.virtualKey,
      usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0, thinkingTokens: 0, totalTokens: 0 },
      latencyMs: performance.now() - start,
      statusCode: upstream.status,
      isStreaming,
      failoverChain: result.failoverChain,
      errorMessage: msg,
    });
    return c.json(
      { error: { message: msg, type: 'upstream_error', code: upstream.status } },
      upstream.status as 500
    );
  }

  if (isStreaming && upstream.body) {
    const decoder = new TextDecoder();
    const encoder = new TextEncoder();
    let buffer = '';
    let latestUsage: ExtractedUsage = {
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      thinkingTokens: 0,
      totalTokens: 0,
    };

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const reader = upstream.body!.getReader();
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() ?? '';

            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed.startsWith('data:')) continue;
              const payload = trimmed.slice(5).trim();
              if (!payload || payload === '[DONE]') continue;
              try {
                const parsed = JSON.parse(payload) as Record<string, unknown>;
                const u = parseUsageMetadata(parsed);
                if (u) latestUsage = u;
                const { text, finishReason } = extractGeminiCandidateText(parsed);
                if (text || finishReason) {
                  const chunk = {
                    id: completionId,
                    object: 'chat.completion.chunk',
                    created,
                    model,
                    choices: [
                      {
                        index: 0,
                        delta: text ? { role: 'assistant', content: text } : {},
                        finish_reason: finishReason,
                      },
                    ],
                  };
                  controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
                }
              } catch {
                // ignore partial frame
              }
            }
          }

          const usageChunk = {
            id: completionId,
            object: 'chat.completion.chunk',
            created,
            model,
            choices: [],
            usage: {
              prompt_tokens: latestUsage.inputTokens,
              completion_tokens: latestUsage.outputTokens + latestUsage.thinkingTokens,
              total_tokens: latestUsage.totalTokens,
              prompt_tokens_details: { cached_tokens: latestUsage.cachedTokens },
              completion_tokens_details: { reasoning_tokens: latestUsage.thinkingTokens },
            },
          };
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(usageChunk)}\n\n`));
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        } finally {
          await recordRequestLog({
            ownerId: auth.ownerId,
            protocol: 'openai',
            endpoint: '/v1/chat/completions',
            model,
            candidate: result.usedCandidate,
            virtualKey: auth.virtualKey,
            usage: latestUsage,
            latencyMs: performance.now() - start,
            statusCode: upstream.status,
            isStreaming: true,
            failoverChain: result.failoverChain,
          });
          controller.close();
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'X-GeminiPulse-Account': result.usedCandidate?.accountName ?? 'Passthrough',
        'X-GeminiPulse-Key': result.usedCandidate?.keyLabel ?? 'Passthrough',
        'X-GeminiPulse-Failovers': String(result.failoverChain.length),
      },
    });
  }

  const rawJson = (await upstream.json()) as Record<string, unknown>;
  const usage = parseUsageMetadata(rawJson) ?? {
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    thinkingTokens: 0,
    totalTokens: 0,
  };
  const { text, finishReason } = extractGeminiCandidateText(rawJson);

  const cost = await recordRequestLog({
    ownerId: auth.ownerId,
    protocol: 'openai',
    endpoint: '/v1/chat/completions',
    model,
    candidate: result.usedCandidate,
    virtualKey: auth.virtualKey,
    usage,
    latencyMs: performance.now() - start,
    statusCode: upstream.status,
    isStreaming: false,
    failoverChain: result.failoverChain,
  });

  return c.json(
    {
      id: completionId,
      object: 'chat.completion',
      created,
      model,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: text },
          finish_reason: finishReason || 'stop',
        },
      ],
      usage: {
        prompt_tokens: usage.inputTokens,
        completion_tokens: usage.outputTokens + usage.thinkingTokens,
        total_tokens: usage.totalTokens,
        prompt_tokens_details: { cached_tokens: usage.cachedTokens },
        completion_tokens_details: { reasoning_tokens: usage.thinkingTokens },
      },
    },
    200,
    {
      'X-GeminiPulse-Account': result.usedCandidate?.accountName ?? 'Passthrough',
      'X-GeminiPulse-Key': result.usedCandidate?.keyLabel ?? 'Passthrough',
      'X-GeminiPulse-Failovers': String(result.failoverChain.length),
      'X-GeminiPulse-Tokens': String(usage.totalTokens),
      'X-GeminiPulse-Cost-USD': cost.costUsd.toFixed(6),
    }
  );
}
