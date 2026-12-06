export type CaptureLibrary = { answerLanguageTag: string; id: string; isDefault: boolean; isPrimary: boolean; name: string };

export function parseCaptureLibraries(value: unknown): CaptureLibrary[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item !== 'object' || item === null) return [];
    const { answer_language_tag: answerLanguageTag, id, is_default: isDefault, is_primary: isPrimary, name } = item as Record<string, unknown>;
    if (typeof id !== 'string' || typeof name !== 'string') return [];
    return [{
      answerLanguageTag: typeof answerLanguageTag === 'string' ? answerLanguageTag : '',
      id,
      isDefault: isDefault === true,
      isPrimary: isPrimary === true,
      name,
    }];
  });
}

export function preselectedLibraryId(libraries: CaptureLibrary[], answerLanguageTag: string | null | undefined): string {
  return (libraries.find((library) => library.isDefault && library.answerLanguageTag === answerLanguageTag)
    ?? libraries.find((library) => library.isPrimary)
    ?? libraries[0])?.id ?? '';
}

export function captureLibraryLabel(library: CaptureLibrary): string {
  return library.isDefault ? `${library.name} · Default` : library.name;
}
