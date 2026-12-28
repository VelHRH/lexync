import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const speechHoldFile = path.resolve('test-results/speech-hold');

export function holdSpeech(): void {
  mkdirSync(path.dirname(speechHoldFile), { recursive: true });
  writeFileSync(speechHoldFile, '', 'utf8');
}

export function releaseSpeech(): void {
  rmSync(speechHoldFile, { force: true });
}
