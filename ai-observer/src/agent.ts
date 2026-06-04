import type OpenAI from 'openai';
import { config } from './config.js';
import { chat } from './openrouter.js';
import { toolSchemas, executeTool } from './tools.js';
import { buildSystemPrompt } from './prompt.js';
import { loadCatalog, loadGuidelines } from './catalog.js';

// The dynamic, multi-round LLM investigation loop. The model decides which
// tools to call; this code executes them against the real backends and feeds
// the results back, round after round, until the model produces a final answer
// (no more tool calls) or we hit config.maxRounds.

export interface ToolCallTrace {
  round: number;
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  error?: string;
}

export interface AgentResult {
  answer: string;
  // The full tool-call path, returned so a real multi-step investigation is
  // observable and verifiably not hardcoded.
  trace: ToolCallTrace[];
  rounds: number;
  model: string;
}

type Msg = OpenAI.Chat.Completions.ChatCompletionMessageParam;

function parseArgs(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export async function runAgent(question: string): Promise<AgentResult> {
  const guidelines = await loadGuidelines().catch(() => '');
  const catalog = await loadCatalog().catch(() => '');
  const now = new Date().toISOString();

  const messages: Msg[] = [
    { role: 'system', content: buildSystemPrompt(guidelines, catalog, now) },
    { role: 'user', content: question },
  ];

  const trace: ToolCallTrace[] = [];

  for (let round = 1; round <= config.maxRounds; round += 1) {
    const completion = await chat(messages, toolSchemas);
    const msg = completion.choices[0]?.message;
    if (!msg) throw new Error('no_completion_choice');

    const toolCalls = msg.tool_calls ?? [];

    // Record the assistant turn (content and/or tool calls) so the model sees
    // its own prior reasoning on the next round.
    const assistant: OpenAI.Chat.Completions.ChatCompletionAssistantMessageParam = {
      role: 'assistant',
      content: msg.content ?? '',
    };
    if (toolCalls.length > 0) assistant.tool_calls = toolCalls;
    messages.push(assistant);

    // No tool calls => the model is done; this is the written insight.
    if (toolCalls.length === 0) {
      return { answer: msg.content ?? '', trace, rounds: round, model: config.openRouter.model };
    }

    // Execute each requested tool and append its result for the next round.
    for (const call of toolCalls) {
      if (call.type !== 'function') continue;
      const name = call.function.name;
      const args = parseArgs(call.function.arguments);
      const result = await executeTool(name, args);
      trace.push({ round, tool: name, args, ok: result.ok, error: result.error });
      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        content: JSON.stringify(result.ok ? result.data : { error: result.error }),
      });
    }
  }

  // Hit the step limit without a conclusion: force a final answer from the
  // evidence gathered so far (no tools, so the model must write text).
  messages.push({
    role: 'user',
    content:
      'You have reached the investigation step limit. Based on the evidence gathered so far, give your best written insight now, and state explicitly what remains uncertain.',
  });
  const finalCompletion = await chat(messages, undefined, 'none');
  const finalMsg = finalCompletion.choices[0]?.message;
  return {
    answer: finalMsg?.content ?? 'Investigation step limit reached without a conclusion.',
    trace,
    rounds: config.maxRounds,
    model: config.openRouter.model,
  };
}
