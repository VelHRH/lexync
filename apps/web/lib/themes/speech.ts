import { existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { languageName } from '@lexync/domain';

export const GEMINI_SPEECH_MODEL = 'gemini-3.8-flash-tts';
export const GEMINI_SPEECH_VOICE = 'Kore';

export type SpeechRequest = {
  text: string;
  languageTag: string;
  style: 'expression' | 'sentence';
};

const speechStyles: Record<SpeechRequest['style'], string> = {
  expression: 'saying one word or phrase clearly at a natural pace',
  sentence: 'reading one sentence aloud clearly at a natural pace, speaking it rather than singing it',
};

export type SynthesizedSpeech = {
  audio: Uint8Array<ArrayBuffer>;
  mimeType: 'audio/wav';
  durationMs: number;
};

export type SpeechProvider = {
  synthesize(request: SpeechRequest): Promise<SynthesizedSpeech>;
};

function chunkId(bytes: Uint8Array, offset: number) {
  return String.fromCharCode(...bytes.subarray(offset, offset + 4));
}

export function wavDurationMs(audio: Uint8Array): number {
  if (audio.length < 12 || chunkId(audio, 0) !== 'RIFF' || chunkId(audio, 8) !== 'WAVE') throw new Error('The synthesised audio is not a WAV.');
  const view = new DataView(audio.buffer, audio.byteOffset, audio.byteLength);
  let byteRate = 0;
  let offset = 12;
  while (offset + 8 <= audio.length) {
    const id = chunkId(audio, offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === 'fmt ' && body + 12 <= audio.length) byteRate = view.getUint32(body + 8, true);
    if (id === 'data') {
      const dataSize = Math.min(size, audio.length - body);
      if (!byteRate || !dataSize) break;
      return Math.max(1, Math.round((dataSize / byteRate) * 1000));
    }
    offset = body + size + (size % 2);
  }
  throw new Error('The synthesised WAV holds no audio.');
}

function wav(samples: Int16Array, sampleRate: number) {
  const audio = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(audio.buffer);
  const write = (offset: number, text: string) => [...text].forEach((character, index) => view.setUint8(offset + index, character.charCodeAt(0)));
  write(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, index) => view.setInt16(44 + index * 2, sample, true));
  return audio;
}

export class DeterministicSpeechProvider implements SpeechProvider {
  async synthesize({ text }: SpeechRequest): Promise<SynthesizedSpeech> {
    const sampleRate = 8000;
    const durationMs = 300 + [...text].length * 60;
    const pitch = 220 + ([...text].reduce((sum, character) => sum + (character.codePointAt(0) ?? 0), 0) % 220);
    const samples = new Int16Array(Math.round((sampleRate * durationMs) / 1000));
    samples.forEach((_, index) => {
      samples[index] = Math.round(Math.sin((2 * Math.PI * pitch * index) / sampleRate) * 6000);
    });
    const audio = wav(samples, sampleRate);
    return { audio, mimeType: 'audio/wav', durationMs: wavDurationMs(audio) };
  }
}

export class HeldSpeechProvider implements SpeechProvider {
  private readonly inner: SpeechProvider;
  private readonly holdFilePath: string;

  constructor(inner: SpeechProvider, holdFilePath: string) {
    this.inner = inner;
    this.holdFilePath = holdFilePath;
  }

  async synthesize(request: SpeechRequest): Promise<SynthesizedSpeech> {
    while (existsSync(this.holdFilePath)) await delay(100);
    return this.inner.synthesize(request);
  }
}

export class GeminiSpeechProvider implements SpeechProvider {
  private readonly apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async synthesize({ text, languageTag, style }: SpeechRequest): Promise<SynthesizedSpeech> {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_SPEECH_MODEL}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.apiKey },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        contents: [{
          role: 'user',
          parts: [{ text, speech_metadata: { style: `a native ${languageName(languageTag)} speaker ${speechStyles[style]}` } }],
        }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          responseFormat: { audio: { mimeType: 'AUDIO_WAV' } },
          speechConfig: { voiceConfig: { voice: GEMINI_SPEECH_VOICE } },
        },
      }),
    });
    if (!response.ok) throw new Error(`The speech provider answered ${response.status}.`);
    const body = await response.json() as { candidates?: { content?: { parts?: { inlineData?: { data?: string } }[] } }[] };
    const data = body.candidates?.[0]?.content?.parts?.find((part) => part.inlineData?.data)?.inlineData?.data;
    if (!data) throw new Error('The speech provider returned no audio.');
    const audio = new Uint8Array(Buffer.from(data, 'base64'));
    return { audio, mimeType: 'audio/wav', durationMs: wavDurationMs(audio) };
  }
}

export function createSpeechProvider(): SpeechProvider {
  const provider = process.env.LEXYNC_GENERATION_PROVIDER;
  if (provider === 'deterministic') {
    const holdFilePath = process.env.LEXYNC_SPEECH_HOLD_FILE;
    return holdFilePath ? new HeldSpeechProvider(new DeterministicSpeechProvider(), holdFilePath) : new DeterministicSpeechProvider();
  }
  if (provider === 'gemini') {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error('GEMINI_API_KEY is required for the Gemini speech provider.');
    return new GeminiSpeechProvider(apiKey);
  }
  throw new Error('LEXYNC_GENERATION_PROVIDER must be explicitly set to deterministic or gemini.');
}
