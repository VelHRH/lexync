import type { SupabaseClient } from '@supabase/supabase-js';
import type { GenerationProvider } from '../dynamic-lessons/generation';
import type { MusicArtist, MusicCatalog, MusicThemeSource } from './music';

type SimilarArtistInput = {
  provider: Pick<GenerationProvider, 'proposeSimilarArtist'>;
  catalog: MusicCatalog;
  source: MusicThemeSource;
  learningLanguageTag: string;
};

export async function findSimilarArtist({ provider, catalog, source, learningLanguageTag }: SimilarArtistInput): Promise<MusicArtist | null> {
  const candidate = await provider.proposeSimilarArtist({ artistName: source.artist.name, excludeArtists: source.previousArtists, learningLanguageTag });
  const artist = await catalog.findArtist(typeof candidate?.artistName === 'string' ? candidate.artistName : '');
  const explored = new Set([source.artist.name, ...source.previousArtists].map((name) => name.toLocaleLowerCase()));
  return !artist || artist.id === source.artist.id || explored.has(artist.name.toLocaleLowerCase()) ? null : artist;
}

export async function saveArtistProposal(client: SupabaseClient, themeId: string, source: MusicThemeSource, proposal: MusicArtist): Promise<void> {
  const { error } = await client.rpc('update_theme_source', { p_theme_id: themeId, p_source: { ...source, proposal }, p_source_position: null });
  if (error) throw error;
}
