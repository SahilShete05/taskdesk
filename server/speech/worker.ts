// The speech worker: runs transcribe.cpp in a child process of its own (engine.ts starts it), so a native crash or a
// model that eats memory never takes the service down, and ending the process frees every byte of the model. It keeps
// the last model loaded; engine.ts ends the worker after the person's idle time. IPC with `serialization: 'advanced'`
// (typed arrays pass as they are).
import type * as T from 'transcribe-cpp';

type Req =
  | { id: number; op: 'backends' }
  | { id: number; op: 'transcribe'; model: string; backend: T.Backend; threads: number; vad: string | null; filterSilence: boolean; pcm: Float32Array; language?: string; translate?: boolean; vocabulary?: string[] }
  | { id: number; op: 'info'; model: string; backend: T.Backend };

let lib: typeof T | null = null;
const load = async () => (lib ??= (await import(process.env.TASKDESK_TRANSCRIBE_MODULE || 'transcribe-cpp')) as typeof T);

let model: { key: string; m: T.TranscribeModel } | null = null;
let vad: { path: string; m: T.TranscribeModel; s: T.VadSession } | null = null;

async function modelFor(file: string, backend: T.Backend): Promise<T.TranscribeModel> {
  const key = `${file}\0${backend}`;
  if (model?.key === key) return model.m;
  model?.m.dispose();
  model = null;
  const t = await load();
  let m: T.TranscribeModel;
  try {
    m = await t.TranscribeModel.load(file, { backend });
  } catch (e) {
    // No GPU after all (a driver, a VM): the CPU always works.
    if (backend === 'cpu') throw e;
    m = await t.TranscribeModel.load(file, { backend: 'cpu' });
  }
  model = { key, m };
  return m;
}

async function vadFor(file: string): Promise<T.VadSession | null> {
  if (vad?.path === file) return vad.s;
  try {
    const t = await load();
    const m = await t.TranscribeModel.load(file, { backend: 'cpu' });
    if (m.vadInfo.sampleRate !== 16000) throw new Error('unsupported voice detector');
    vad = { path: file, m, s: m.createVadSession({ nThreads: 1 }) };
    return vad.s;
  } catch {
    return null;
  }
}

/** The model's own spelling of a language ("de-DE" where the catalog says "de"); "auto" sends none. */
function languageFor(m: T.TranscribeModel, language: string | undefined): string | undefined {
  if (!language || language === 'auto') return undefined;
  const tag = (v: string) => v.toLowerCase().replaceAll('_', '-');
  const advertised = m.capabilities.languages;
  return advertised.find((a) => a === language) ?? advertised.find((a) => tag(a) === tag(language)) ?? advertised.find((a) => tag(a).split('-')[0] === tag(language)) ?? language;
}

const RATE = 16000;

async function transcribe(r: Extract<Req, { op: 'transcribe' }>): Promise<{ text: string; ms: number; backend: string }> {
  const started = Date.now();
  const m = await modelFor(r.model, r.backend);
  let pieces: Float32Array[] = [r.pcm];
  const maxSamples = Math.floor((m.capabilities.maxAudioMs || 30_000) * RATE * 0.001 * 0.95);
  const longForm = m.supports('long_form');
  // Silence out (and long recordings cut at pauses for models that take only so much at once).
  if (r.vad && (r.filterSilence || (!longForm && r.pcm.length > maxSamples))) {
    const s = await vadFor(r.vad);
    if (s) {
      const res = await s.run(r.pcm, { minSilenceMs: 300, speechPadMs: 200, ...(longForm ? {} : { maxSpeechMs: Math.floor(maxSamples / RATE) * 1000 }) });
      if (r.filterSilence && !res.segments.length) return { text: '', ms: Date.now() - started, backend: m.backend };
      if (res.segments.length) {
        pieces = [];
        let cur: number[][] = [];
        let len = 0;
        const flush = () => {
          if (!len) return;
          const out = new Float32Array(len);
          let o = 0;
          for (const [a, b] of cur) {
            out.set(r.pcm.subarray(a, b), o);
            o += b - a;
          }
          pieces.push(out);
          cur = [];
          len = 0;
        };
        for (const seg of res.segments) {
          const a = r.filterSilence ? seg.startSample : (cur.length ? cur[cur.length - 1][1] : 0);
          const b = seg.endSample;
          if (!longForm && len + (b - a) > maxSamples) flush();
          cur.push([a, b]);
          len += b - a;
        }
        // Without the silence filter the last piece runs to the end of the audio: grow its length with it.
        if (!r.filterSilence && cur.length) {
          len += r.pcm.length - cur[cur.length - 1][1];
          cur[cur.length - 1][1] = r.pcm.length;
        }
        flush();
      }
    }
  }
  // Still too long and no voice detector: plain cuts.
  if (!longForm) pieces = pieces.flatMap((p) => (p.length <= maxSamples ? [p] : Array.from({ length: Math.ceil(p.length / maxSamples) }, (_, i) => p.subarray(i * maxSamples, (i + 1) * maxSamples))));
  const opts: T.TranscribeOptions = { language: languageFor(m, r.language) };
  if (r.translate && m.capabilities.supportsTranslate) {
    opts.task = 'translate';
    opts.targetLanguage = 'en';
  }
  if (r.vocabulary?.length && m.supports('vocabulary')) opts.vocabulary = r.vocabulary.slice(0, 100);
  const texts: string[] = [];
  for (const p of pieces) {
    const session = m.createSession({ nThreads: r.threads });
    try {
      texts.push((await session.run(p, opts)).text.trim());
    } finally {
      session.dispose();
    }
  }
  // Some models put a space before punctuation ("Tag , insbesondere ."): take it out.
  const text = texts.filter(Boolean).join(' ').replace(/\s+([,.;:!?])/g, '$1').replace(/\s+/g, ' ').trim();
  return { text, ms: Date.now() - started, backend: m.backend };
}

async function answer(msg: Req) {
  try {
    let value: unknown;
    if (msg.op === 'backends') {
      const t = await load();
      value = (await t.getAvailableBackendsAsync()).map((b) => ({ kind: b.kind, deviceType: b.deviceType, name: b.name, description: b.description }));
    } else if (msg.op === 'info') {
      const m = await modelFor(msg.model, msg.backend);
      value = { capabilities: m.capabilities, backend: m.backend, arch: m.arch };
    } else value = await transcribe(msg);
    process.send!({ id: msg.id, ok: true, value });
  } catch (e) {
    process.send!({ id: msg.id, ok: false, error: (e as Error).message || String(e) });
  }
}

// One request with a model at a time, in order: a request for another model unloads the one before (modelFor), which
// may still be in use. The device list uses no model and never waits.
let last: Promise<void> = Promise.resolve();
process.on('message', (msg: Req) => {
  if (msg.op === 'backends') void answer(msg);
  else last = last.then(() => answer(msg));
});
process.on('disconnect', () => process.exit(0));
