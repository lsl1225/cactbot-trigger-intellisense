import { parentPort } from 'node:worker_threads';
import { Analysis } from './analysis/service';
import type { Request, Reply } from './protocol';

const engine = new Analysis(__dirname);
parentPort!.on('message', (request: Request | { close: string }) => {
  if ('close' in request) return engine.close(request.close);
  const { id, op, uri, version, text, pos, syntax, byPath } = request;
  const reply: Reply = { id };
  try {
    const doc = engine.open(uri, version, text);
    if (byPath || doc.registration.found)
      reply.result = op === 'diagnostics' ? doc.diagnostics(syntax) : doc[op](pos);
    else engine.close(uri);
  } catch (error) {
    engine.close(uri);
    reply.error = String(error);
  }
  parentPort!.postMessage(reply);
});
