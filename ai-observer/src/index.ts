import express from 'express';
import { config } from './config.js';
import { runAgent } from './agent.js';

const app = express();
app.use(express.json());

app.get('/healthz', (_req, res) => {
  res.json({ ok: true });
});

// Single entry point: a natural-language question in, a written insight out.
app.post('/ask', async (req, res) => {
  const question = String((req.body as { question?: unknown })?.question ?? '').trim();
  if (!question) {
    res.status(400).json({ error: 'question_required' });
    return;
  }
  try {
    const result = await runAgent(question);
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: 'agent_failed', message });
  }
});

app.listen(config.port, () => {
  console.log(`ai-observer listening on :${config.port}`);
});
