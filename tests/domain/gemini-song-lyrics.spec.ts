import { expect, test } from '@playwright/test';
import { GeminiGenerationProvider, type SongLyricsRequest } from '../../apps/web/lib/dynamic-lessons/generation';

type GoogleGenAI = NonNullable<ConstructorParameters<typeof GeminiGenerationProvider>[1]>;

type Call = { contents: string; config: Record<string, unknown> };

function fakeClient(responses: unknown[]) {
  const calls: Call[] = [];
  const client = {
    models: {
      async generateContent(params: Call) {
        calls.push(params);
        return responses.shift();
      },
    },
  } as unknown as GoogleGenAI;
  return { calls, client };
}

const request: SongLyricsRequest = {
  artist: 'Rosalía',
  track: 'Malamente',
  album: 'El Mal Querer',
  learningLanguageTag: 'es',
  answerLanguageTag: 'en',
  avoidExpressions: [],
};

const publishedLyrics = 'Malamente, eso es\nMal, mal, mal, mal';

const groundedSearch = {
  text: publishedLyrics,
  candidates: [{ groundingMetadata: { groundingChunks: [{ web: { uri: 'https://lyrics.example/malamente' } }] } }],
};

const structuredLines = {
  text: JSON.stringify({ lines: [{ text: 'Malamente, eso es', translation: 'Badly, that is it', expression: 'malamente', expressionTranslation: 'badly' }] }),
};

test.describe('finding song lyrics with Gemini', () => {
  test('searches the web without a JSON response, then structures the found lyrics without searching', async () => {
    const { calls, client } = fakeClient([groundedSearch, structuredLines]);

    const lyrics = await new GeminiGenerationProvider('test-key', client).findSongLyrics(request);

    expect(lyrics).toEqual({
      sources: ['https://lyrics.example/malamente'],
      lines: [{ text: 'Malamente, eso es', translation: 'Badly, that is it', expression: 'malamente', expressionTranslation: 'badly' }],
    });
    expect(calls).toHaveLength(2);
    expect(calls[0].config).toEqual({ tools: [{ googleSearch: {} }] });
    expect(calls[1].config).not.toHaveProperty('tools');
    expect(calls[1].config).toMatchObject({ responseMimeType: 'application/json' });
    expect(calls[1].contents).toContain(publishedLyrics);
  });

  test('returns no lines and does not structure lyrics the search did not ground', async () => {
    const { calls, client } = fakeClient([{ text: publishedLyrics, candidates: [{}] }]);

    const lyrics = await new GeminiGenerationProvider('test-key', client).findSongLyrics(request);

    expect(lyrics).toEqual({ sources: [], lines: [] });
    expect(calls).toHaveLength(1);
  });
});
