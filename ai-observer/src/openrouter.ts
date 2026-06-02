import OpenAI from 'openai';
import { config } from './config.js';

// OpenRouter is OpenAI-compatible, so we reuse the OpenAI SDK with a custom
// baseURL. The client is created lazily so the service can boot without a key;
// the key is only required once we actually call the model.
let client: OpenAI | null = null;

export function getClient(): OpenAI {
  if (!client) {
    if (!config.openRouter.apiKey) {
      throw new Error('OPENROUTER_API_KEY is not set');
    }
    client = new OpenAI({
      apiKey: config.openRouter.apiKey,
      baseURL: config.openRouter.baseUrl,
    });
  }
  return client;
}

type Msg = OpenAI.Chat.Completions.ChatCompletionMessageParam;
type Tool = OpenAI.Chat.Completions.ChatCompletionTool;

// One chat turn. Pass tools to let the model call them; omit them (or pass
// toolChoice 'none') to force a final text answer.
export async function chat(
  messages: Msg[],
  tools?: Tool[],
  toolChoice: 'auto' | 'none' = 'auto'
): Promise<OpenAI.Chat.Completions.ChatCompletion> {
  const params: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming = {
    model: config.openRouter.model,
    messages,
    temperature: 0,
  };
  if (tools && tools.length > 0) {
    params.tools = tools;
    params.tool_choice = toolChoice;
  }
  return getClient().chat.completions.create(params);
}
