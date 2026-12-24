import type { GenerationProvider, ThemeSenseCandidate } from '../dynamic-lessons/generation';
import type { ThemeAdvanceNeed } from './top-up';
import type { MusicResume, MusicSourcePosition, MusicThemeSource, MusicTrack } from './music';
import { ThemeGenerationError, trimmedText } from './validation';

export const MAX_LYRIC_SONGS_PER_LESSON = 4;

type LyricWalkInput = {
  provider: Pick<GenerationProvider, 'findSongLyrics'>;
  source: MusicThemeSource;
  resume: MusicResume;
  need: ThemeAdvanceNeed;
  languages: { learningLanguageTag: string; answerLanguageTag: string };
  step: number;
};

function expressionKey(expression: string) {
  return expression.normalize('NFC').toLocaleLowerCase();
}

function nextPoint(tracks: readonly MusicTrack[], trackIndex: number, line: number) {
  const track = tracks[trackIndex];
  return track ? { trackIndex, track: track.name, line } : null;
}

export async function walkLyricLines({ provider, source, resume, need, languages, step }: LyricWalkInput): Promise<{ senses: ThemeSenseCandidate[]; sourcePosition: MusicSourcePosition }> {
  const taken = new Set(need.avoidExpressions.map(expressionKey));
  const senses: ThemeSenseCandidate[] = [];
  let last = { trackIndex: resume.trackIndex, line: resume.line - 1 };
  let next: MusicResume | null = resume;
  for (let songs = 0; next && songs < MAX_LYRIC_SONGS_PER_LESSON && senses.length < need.maxSenses; songs += 1) {
    const trackIndex: number = next.trackIndex;
    const track = source.tracks[trackIndex];
    if (!track) {
      next = null;
      break;
    }
    const lyrics = await provider.findSongLyrics({ artist: source.artist.name, track: track.name, album: track.album, ...languages, avoidExpressions: need.avoidExpressions });
    const lines = Array.isArray(lyrics?.sources) && lyrics.sources.length > 0 && Array.isArray(lyrics.lines) ? lyrics.lines : [];
    let line: number = next.line;
    for (; line <= lines.length && senses.length < need.maxSenses; line += 1) {
      const candidate = lines[line - 1];
      const text = trimmedText(candidate?.text);
      const translation = trimmedText(candidate?.translation);
      const expression = trimmedText(candidate?.expression);
      const expressionTranslation = trimmedText(candidate?.expressionTranslation);
      const key = expressionKey(expression);
      if (!text || !translation || !expression || !expressionTranslation || taken.has(key) || !expressionKey(text).includes(key)) continue;
      taken.add(key);
      senses.push({ expression, translation: expressionTranslation, example: text, exampleTranslation: translation, song: track.name });
      last = { trackIndex, line };
    }
    next = line <= lines.length ? { trackIndex, line } : trackIndex + 1 < source.tracks.length ? { trackIndex: trackIndex + 1, line: 1 } : null;
  }
  if (!senses.length || (senses.length < need.minSenses && next)) throw new ThemeGenerationError(`the lyric lines gave too few new words (${senses.length} of ${need.minSenses})`);
  const track = source.tracks[last.trackIndex];
  return {
    senses,
    sourcePosition: {
      step,
      trackIndex: last.trackIndex,
      track: track.name,
      album: track.album,
      line: last.line,
      next: next ? nextPoint(source.tracks, next.trackIndex, next.line) : null,
    },
  };
}
