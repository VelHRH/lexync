import { expect, test, type Page } from '@playwright/test';
import { composeTheme, registerThemeLearner, signIn, spokenTopUp, themeState, type ThemeLearner } from './support/themes';

const WATER_CYCLE = [
  'The water cycle explains how the planet reuses its water again and again. Warm sunlight heats the ocean and causes evaporation, which lifts tiny water molecules into the atmosphere as vapor. As the vapor rises, a drop in temperature leads to condensation, and the vapor turns back into liquid drops that form clouds. Once those drops grow heavy, precipitation falls back to earth as rain or snow, feeding rivers, lakes, and groundwater below the surface. This simple loop repeats every day across the whole planet.',
  'Once precipitation reaches the ground, part of it sinks down to become groundwater while the rest runs off into streams. Plants pull up that groundwater through their roots and send water molecules back into the atmosphere through transpiration, joining the vapor already rising from evaporation nearby. The balance between evaporation, condensation, and precipitation depends on sunlight, wind, and local temperature each day.',
  'Cold air high in the atmosphere slows evaporation. Mountains force wet air up until condensation begins. Heavy precipitation then soaks the valley floor. Slow groundwater keeps wells full in summer. A sudden drop in temperature turns rain into hail. Every farmer reads the sky before sowing.',
];
const COVERED_DESCRIPTION = 'I want to work on evaporation, condensation, precipitation, groundwater, atmosphere, and temperature.';
const UNCOVERED_DESCRIPTION = 'I want to practise ordering food in a café';
const SENTENCES = WATER_CYCLE.flatMap((paragraph) => paragraph.split(/(?<=[.!?])\s+/));

function lessonQuestion(page: Page) {
  return page.getByRole('region', { name: 'Lesson question' });
}

async function nextQuestion(page: Page) {
  await page.getByRole('main').getByRole('button', { name: 'Continue' }).click();
  await expect.poll(async () => await page.getByRole('heading', { name: 'Lesson complete', exact: true }).count() > 0
    || await lessonQuestion(page).getByRole('radio', { disabled: false }).count() > 0, { timeout: 20_000 }).toBe(true);
}

async function completeLesson(page: Page) {
  while (await lessonQuestion(page).count()) {
    await lessonQuestion(page).getByRole('radio').first().check();
    await expect(page.getByRole('main').getByRole('button', { name: 'Continue' })).toBeEnabled();
    await nextQuestion(page);
  }
  await expect(page.getByRole('heading', { name: 'Lesson complete' })).toBeVisible();
}

async function uploadWaterCycle(page: Page) {
  await page.goto('/materials');
  const region = page.getByRole('region', { name: 'Learning Materials', exact: true });
  const input = region.getByLabel('Learning Material file');
  await expect(input).toBeEnabled();
  await input.setInputFiles({ name: 'water-cycle.txt', mimeType: 'text/plain', buffer: Buffer.from(`${WATER_CYCLE.join('\n\n')}\n`, 'utf8') });
  const material = region.getByRole('listitem').filter({ hasText: 'water-cycle.txt' });
  await expect(material).toBeVisible();
  await expect(material.getByText(/^(Processing|Failed)$/)).toHaveCount(0, { timeout: 30_000 });
}

async function libraryEntries(learner: ThemeLearner, libraryId: string) {
  const { data, error } = await learner.client.from('learning_vocabulary_entries').select('expression').eq('library_id', libraryId);
  if (error) throw error;
  return data.map((entry) => entry.expression);
}

async function continueFromHome(page: Page, name: string) {
  await page.goto('/');
  const card = page.locator('[data-ui="theme-continue"]');
  await expect(card.getByRole('heading', { name: `Continue: ${name}` })).toBeVisible();
  await card.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
  await expect(lessonQuestion(page)).toBeVisible();
}

test.describe('web Theme from Learning Materials', () => {
  test('builds a Theme from the Learning Material that covers the description, sentence by sentence, then continues as a general topic', async ({ page }) => {
    test.setTimeout(180_000);
    const learner = await registerThemeLearner('theme-material', { access: true });
    await signIn(page, learner.account);
    await uploadWaterCycle(page);

    await composeTheme(page, COVERED_DESCRIPTION);
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    await expect(lessonQuestion(page)).toBeVisible();

    const [theme] = (await themeState(learner.client)).themes;
    expect(theme).toMatchObject({ source_kind: 'learning_material', source_position: { step: 1, passageIndex: 2, sentence: 4, next: { passageIndex: 2, sentence: 5 } } });
    const first = await libraryEntries(learner, theme.library_id);
    expect(first).toHaveLength(12);

    const revealed = page.locator('[data-ui="lesson-feedback-card"] .lesson-correction-example:has(.lesson-correction-example-sentence)');
    let marked = false;
    for (let attempt = 0; attempt < 12 && !marked; attempt += 1) {
      await lessonQuestion(page).getByRole('radio').first().check();
      await expect(page.locator('[data-ui="lesson-feedback-card"]')).toBeVisible();
      if (await revealed.count()) {
        const sentence = (await revealed.locator('.lesson-correction-example-sentence').textContent()) ?? '';
        expect(SENTENCES.slice(0, 12)).toContain(sentence.trim());
        await expect(revealed.locator('.lesson-correction-example-translation')).toHaveText(`${sentence.trim()} (en)`);
        expect(first).toContain((await revealed.locator('mark').textContent()) ?? '');
        marked = true;
      }
      await nextQuestion(page);
    }
    expect(marked).toBe(true);
    await completeLesson(page);
    const prepared = await spokenTopUp(learner);

    await continueFromHome(page, theme.name);
    const [continued] = (await themeState(learner.client)).themes;
    expect(continued).toMatchObject({ source_kind: 'learning_material', source_position: { step: 2, subtopic: expect.any(String) } });
    expect(continued.source_position).not.toHaveProperty('passageIndex');
    await expect(page.locator('[data-ui="lesson-source-position"]')).toHaveText(`Subtopic · ${(continued.source_position as { subtopic: string }).subtopic}`);
    const grown = await libraryEntries(learner, theme.library_id);
    expect(grown).toEqual(expect.arrayContaining(prepared.senses.map((sense) => sense.expression)));
    expect(grown).toHaveLength(12 + prepared.senses.length);
    expect(new Set(grown.map((expression) => expression.toLocaleLowerCase())).size).toBe(grown.length);
    const { data: examples, error } = await learner.client.from('examples').select('text');
    if (error) throw error;
    const texts = examples.map((example) => example.text);
    for (const sentence of SENTENCES) expect(texts.filter((text) => text === sentence)).toHaveLength(1);
  });

  test('builds a Theme from the web when no Learning Material covers the description', async ({ page }) => {
    test.setTimeout(90_000);
    const learner = await registerThemeLearner('theme-material-uncovered', { access: true });
    await signIn(page, learner.account);
    await uploadWaterCycle(page);

    await composeTheme(page, UNCOVERED_DESCRIPTION);
    await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
    const [theme] = (await themeState(learner.client)).themes;
    expect(theme).toMatchObject({ source_kind: 'general_topic', source_position: { step: 1 } });
  });
});
