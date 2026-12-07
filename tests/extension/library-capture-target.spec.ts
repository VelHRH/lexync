import type { BrowserContext, Page } from '@playwright/test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { expect, test } from './fixtures';
import { chooseOption, themedSelect, themedSelectListbox } from '../support/select';

async function createLearningLanguage(learnerClient: SupabaseClient) {
  const { data, error } = await learnerClient.rpc('create_learning_language', { p_language_tag: 'it' });
  if (error) throw error;
  return data as { id: string };
}

async function createLibrary(learnerClient: SupabaseClient, learningLanguageId: string, name: string) {
  const { data, error } = await learnerClient.rpc('create_library', {
    p_answer_language_tag: 'en',
    p_learning_language_id: learningLanguageId,
    p_name: name,
  });
  if (error) throw error;
  return (data as { id: string }).id;
}

async function saveExpression(learnerClient: SupabaseClient, learningLanguageId: string, expression: string, translation: string, libraryId: string) {
  const { error } = await learnerClient.rpc('capture_learning_language_entry', {
    p_answer_language_tag: 'en',
    p_expression: expression,
    p_learning_language_id: learningLanguageId,
    p_library_id: libraryId,
    p_translation: translation,
  });
  if (error) throw error;
}

async function librariesOf(learnerClient: SupabaseClient, expression: string) {
  const { data, error } = await learnerClient.from('learning_vocabulary_entries').select('library_id').eq('expression', expression);
  if (error) throw error;
  return (data ?? []).map((row) => row.library_id as string);
}

async function openReadingPage(context: BrowserContext, path: string): Promise<Page> {
  await context.route(`http://127.0.0.1:54321${path}`, (route) => route.fulfill({
    body: `<!doctype html>
      <html lang="en">
        <head><meta charset="utf-8"><title>Italian reading</title></head>
        <body>
          <p>La <span id="saved-elsewhere">scoperta</span> apre una strada nuova e cambia il modo in cui osserviamo il mondo.</p>
          <p>Ogni <span id="saved-default">viaggio</span> accompagna la giornata, rende interessante il <span id="unknown">cammino</span> e invita a continuare.</p>
          <p>Leggere, ascoltare e parlare ogni giorno aiuta a imparare nuove parole italiane.</p>
        </body>
      </html>`,
    contentType: 'text/html',
  }));
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:54321${path}`);
  return page;
}

async function enableLearningMode(page: Page) {
  const prompt = page.getByRole('dialog', { name: 'Learning Mode' });
  await expect(prompt).toContainText('Italian');
  await prompt.getByRole('button', { name: 'Enable' }).click();
  await expect(page.getByRole('button', { name: 'Disable Learning Mode' })).toHaveText('Learning Mode is on');
}

test.describe('extension capture into a chosen Library', () => {
  test('page capture preselects the Default Library and saves into the chosen Library', async ({
    extensionContext,
    extensionPage,
    learnerClient,
  }) => {
    const language = await createLearningLanguage(learnerClient);
    const everyday = await createLibrary(learnerClient, language.id, 'Everyday');
    const travel = await createLibrary(learnerClient, language.id, 'Travel');
    await extensionPage.close();
    const page = await openReadingPage(extensionContext, '/library-page-capture');

    await enableLearningMode(page);
    await page.locator('#unknown').click();
    const capture = page.getByRole('dialog', { name: 'Capture Expression' });
    await expect(capture.getByLabel('Expression')).toHaveValue('cammino');
    await capture.getByLabel('Translation', { exact: true }).fill('path');
    await capture.getByRole('textbox', { name: 'Answer Language', exact: true }).fill('en');
    const confirmation = capture.getByRole('checkbox', { name: 'Confirm this Answer Language', exact: true });
    if (await confirmation.isVisible()) await confirmation.check();
    const library = capture.getByRole('combobox', { name: 'Library' });
    await expect(library).toHaveValue(everyday);
    await expect(library.getByRole('option')).toHaveText(['Everyday · Default', 'Travel']);
    await library.selectOption(travel);
    await capture.getByRole('button', { name: 'Save Vocabulary Entry' }).click();

    await expect(page.getByText('Vocabulary Entry saved. Click another word or select a phrase.', { exact: true })).toBeVisible();
    await expect.poll(() => librariesOf(learnerClient, 'cammino')).toEqual([travel]);
  });

  test('popup capture preselects the Default Library and saves into the chosen Library', async ({
    extensionPage,
    learnerClient,
  }) => {
    const language = await createLearningLanguage(learnerClient);
    const everyday = await createLibrary(learnerClient, language.id, 'Everyday');
    const travel = await createLibrary(learnerClient, language.id, 'Travel');
    await extensionPage.reload();

    await extensionPage.getByLabel('Expression', { exact: true }).fill('cammino');
    await extensionPage.getByLabel('Translation', { exact: true }).fill('path');
    await extensionPage.getByLabel('Answer Language', { exact: true }).fill('en');
    const label = 'Library';
    await expect(themedSelect(extensionPage, label)).toHaveAccessibleName(`${label} Everyday · Default`);
    await themedSelect(extensionPage, label).click();
    await expect(themedSelectListbox(extensionPage, label).getByRole('option')).toHaveText(['Everyday · Default', 'Travel']);
    await extensionPage.keyboard.press('Escape');
    await chooseOption(extensionPage, label, { label: 'Travel' });
    await extensionPage.getByRole('button', { name: 'Save Vocabulary Entry' }).click();

    await expect(extensionPage.getByText('Vocabulary entry saved')).toBeVisible();
    await expect(extensionPage.getByText('Saved to Travel')).toBeVisible();
    expect(await librariesOf(learnerClient, 'cammino')).toEqual([travel]);
    expect(await librariesOf(learnerClient, 'cammino')).not.toContain(everyday);
  });

  test('Learning Mode highlights Expressions saved in any Library of the Learning Language', async ({
    extensionContext,
    extensionPage,
    learnerClient,
  }) => {
    const language = await createLearningLanguage(learnerClient);
    const everyday = await createLibrary(learnerClient, language.id, 'Everyday');
    const travel = await createLibrary(learnerClient, language.id, 'Travel');
    await saveExpression(learnerClient, language.id, 'viaggio', 'journey', everyday);
    await saveExpression(learnerClient, language.id, 'scoperta', 'discovery', travel);
    await extensionPage.close();
    const page = await openReadingPage(extensionContext, '/library-highlights');

    await enableLearningMode(page);

    await expect(page.locator('[data-lexync-saved="true"]', { hasText: 'viaggio' })).toBeVisible();
    const elsewhere = page.locator('[data-lexync-saved="true"]', { hasText: 'scoperta' });
    await expect(elsewhere).toBeVisible();
    await elsewhere.hover();
    await expect(page.getByRole('tooltip')).toContainText('discovery');
    await expect(page.locator('[data-lexync-saved="true"]', { hasText: 'cammino' })).toHaveCount(0);
  });
});
