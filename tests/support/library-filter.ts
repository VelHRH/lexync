import { expect, type Locator, type Page } from '@playwright/test';

export type ProgressFilterChoice = 'all' | 'new' | 'in-practice' | 'learned';

const CHIP_LABELS: Record<ProgressFilterChoice, string> = {
  all: 'All',
  'in-practice': 'In practice',
  learned: 'Learned',
  new: 'New',
};

export function progressStateFilter(page: Page): Locator {
  return page.getByRole('radiogroup', { name: 'Vocabulary Progress State' });
}

export function progressStateChip(page: Page, choice: ProgressFilterChoice): Locator {
  return progressStateFilter(page).getByRole('radio', { name: CHIP_LABELS[choice], exact: true });
}

export async function chooseProgressState(page: Page, choice: ProgressFilterChoice) {
  await progressStateChip(page, choice).check();
  await expect(progressStateChip(page, choice)).toBeChecked();
}
