import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AIClient } from '@/ai/ai-client';
import { CloudAIProvider } from '@/ai/cloud-provider';
import { LocalAIProvider } from '@/ai/local-provider';
import { debugCode } from '@/coding/code-debugger';
import { explainCode } from '@/coding/code-explainer';
import { generateSolution } from '@/coding/solution-generator';
import { DEFAULT_SETTINGS, SUPPORTED_LANGUAGES } from '@/shared/constants';
import type { AISettings, ExtractedProblem } from '@/shared/types';

let server: http.Server;
let baseUrl = '';
let lastRequestBody: Record<string, unknown> | null = null;
let serverMode: 'ok' | 'auth_fail' | 'slow_stream' = 'ok';

const sampleProblem: ExtractedProblem = {
  id: 'guvi-odd-even',
  sourceUrl: 'https://www.guvi.in/code-kata/odd-or-even-sum/',
  platform: 'GUVI CodeKata',
  title: '1. Odd or Even Sum',
  statement: 'Given 2 numbers N and M add both and check whether sum is odd or even.',
  inputFormat: 'Two integers N and M',
  outputFormat: "'odd' or 'even'",
  constraints: ['1 <= N, M <= 10^5'],
  examples: [{ input: '9 2', output: 'odd' }],
  sampleTestCases: [{ input: '9 2', output: 'odd' }],
  detectedLanguage: 'Python',
  extractedAt: Date.now(),
  extractionWarnings: [],
};

beforeAll(async () => {
  server = http.createServer(async (req, res) => {
    if (serverMode === 'auth_fail') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Invalid API key' } }));
      return;
    }

    if (req.url === '/v1/models' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          data: [
            { id: 'qwen2.5-coder-7b-instruct', owned_by: 'local' },
            { id: 'qwen3.5-9b', owned_by: 'local' },
          ],
        })
      );
      return;
    }

    if (req.url === '/v1/chat/completions' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      lastRequestBody = JSON.parse(Buffer.concat(chunks).toString('utf-8')) as Record<string, unknown>;
      const messages = (lastRequestBody.messages as Array<{ role: string; content: string }>) ?? [];
      const userText = messages.map((m) => m.content).join('\n');

      if (serverMode === 'slow_stream') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Part1 ' } }] })}\n\n`);
        await new Promise((r) => setTimeout(r, 400));
        if (!res.writableEnded) {
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Part2' }, finish_reason: 'stop' }] })}\n\n`);
          res.write('data: [DONE]\n\n');
          res.end();
        }
        return;
      }

      let replyJson: unknown;
      if (userText.includes('"correctedCode"')) {
        replyJson = {
          errorType: 'syntax',
          errorExplanation: 'Missing closing parenthesis.',
          rootCause: 'Syntax error on line 2.',
          correctedCode: 'n, m = map(int, input().split())\nprint("odd" if (n + m) % 2 else "even")',
          changesExplanation: ['Added closing parenthesis.'],
        };
      } else if (userText.includes('"algorithmWalkthrough"')) {
        replyJson = {
          summary: 'Reads two integers and checks parity of their sum.',
          algorithmWalkthrough: ['Read N and M', 'Check (N + M) % 2'],
          importantVariables: [{ name: 'n', purpose: 'First integer' }],
          functions: [],
          timeComplexity: 'O(1)',
          spaceComplexity: 'O(1)',
        };
      } else {
        const langMatch = userText.match(/Target Language:\s*([^\n]+)/);
        const lang = langMatch?.[1]?.trim() || 'Python';
        replyJson = {
          language: lang,
          approach: 'Compute (N + M) % 2 directly.',
          code: `// ${lang} solution\nprint("odd")`,
          timeComplexity: 'O(1)',
          spaceComplexity: 'O(1)',
          edgeCases: ['Zero sum'],
          notes: ['Standard input'],
        };
      }

      const content = JSON.stringify(replyJson);
      if (lastRequestBody.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const mid = Math.floor(content.length / 2);
        res.write(`data: ${JSON.stringify({ model: lastRequestBody.model, choices: [{ delta: { content: content.slice(0, mid) } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ model: lastRequestBody.model, choices: [{ delta: { content: content.slice(mid) }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 } })}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            model: lastRequestBody.model,
            choices: [{ message: { content }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
          })
        );
      }
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      baseUrl = `http://127.0.0.1:${addr.port}/v1`;
      resolve();
    });
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('AI Provider & Coding Intelligence Integration', () => {
  it('tests real OpenAI-compatible connection, discovers models, and detects unreachable ports', async () => {
    serverMode = 'ok';
    const provider = new LocalAIProvider({
      ...DEFAULT_SETTINGS.ai.local,
      endpoint: baseUrl,
      model: 'qwen2.5-coder-7b-instruct',
    });

    const conn = await provider.testConnection();
    expect(conn.state).toBe('connected');
    expect(conn.models.map((m) => m.id)).toContain('qwen2.5-coder-7b-instruct');

    const offline = new LocalAIProvider({
      ...DEFAULT_SETTINGS.ai.local,
      endpoint: 'http://127.0.0.1:59999/v1',
      timeoutMs: 2500,
    });
    const offlineStatus = await offline.testConnection();
    expect(offlineStatus.state).toBe('disconnected');
  });

  it('reports auth_failed cleanly for invalid/missing cloud API keys', async () => {
    const missingKey = new CloudAIProvider({
      ...DEFAULT_SETTINGS.ai.cloud,
      endpoint: baseUrl,
      apiKey: '',
    });
    expect((await missingKey.testConnection()).state).toBe('auth_failed');

    serverMode = 'auth_fail';
    const badKey = new CloudAIProvider({
      ...DEFAULT_SETTINGS.ai.cloud,
      endpoint: baseUrl,
      apiKey: 'sk-bad',
    });
    expect((await badKey.testConnection()).state).toBe('auth_failed');
    serverMode = 'ok';
  });

  it('generates solutions across all 5 languages, explains, and debugs via streaming SSE', async () => {
    serverMode = 'ok';
    const aiClient = new AIClient();
    const aiSettings: AISettings = {
      ...DEFAULT_SETTINGS.ai,
      mode: 'local',
      local: {
        ...DEFAULT_SETTINGS.ai.local,
        endpoint: baseUrl,
        model: 'qwen2.5-coder-7b-instruct',
      },
    };

    for (const lang of SUPPORTED_LANGUAGES) {
      const deltas: string[] = [];
      const sol = await generateSolution({
        requestId: `sol-${lang}`,
        aiClient,
        aiSettings,
        problem: sampleProblem,
        language: lang,
        stream: true,
        onDelta: (d) => deltas.push(d),
      });
      expect(sol.solution.language).toBe(lang);
      expect(sol.solution.code).toContain(lang);
      expect(deltas.length).toBeGreaterThanOrEqual(2);
    }

    const exp = await explainCode({
      requestId: 'exp-1',
      aiClient,
      aiSettings,
      code: 'n, m = map(int, input().split())',
      language: 'Python',
      problem: sampleProblem,
    });
    expect(exp.explanation.timeComplexity).toBe('O(1)');

    const dbg = await debugCode({
      requestId: 'dbg-1',
      aiClient,
      aiSettings,
      code: 'print((n+m)',
      language: 'Python',
      compilerOutput: 'SyntaxError',
      problem: sampleProblem,
    });
    expect(dbg.debug.errorType).toBe('syntax');
    expect(dbg.debug.correctedCode).toContain('print');
  });

  it('supports request cancellation mid-stream', async () => {
    serverMode = 'slow_stream';
    const aiClient = new AIClient();
    const aiSettings: AISettings = {
      ...DEFAULT_SETTINGS.ai,
      mode: 'local',
      local: {
        ...DEFAULT_SETTINGS.ai.local,
        endpoint: baseUrl,
        model: 'qwen2.5-coder-7b-instruct',
      },
    };

    const promise = aiClient.complete({
      requestId: 'cancel-me',
      aiSettings,
      messages: [{ role: 'user', content: 'Hello' }],
      stream: true,
      onDelta: () => {
        aiClient.cancelRequest('cancel-me');
      },
    });

    await expect(promise).rejects.toThrow(/cancelled/i);
    serverMode = 'ok';
  });
});
