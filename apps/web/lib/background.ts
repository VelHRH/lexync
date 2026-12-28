import { after } from 'next/server';

export function runAfterResponse(work: () => Promise<void>, onFailure: (error: unknown) => void) {
  after(async () => {
    try {
      await work();
    } catch (error) {
      onFailure(error);
    }
  });
}
