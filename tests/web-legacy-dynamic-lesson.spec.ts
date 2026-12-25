import { expect, test } from '@playwright/test';
import { seedDynamicLesson } from './support/database';
import { registerThemeLearner, signIn } from './support/themes';

test.describe('web legacy Dynamic Lesson', () => {
  test('a completed Dynamic Lesson stays in Lesson History and opens read-only', async ({ page, request }) => {
    const learner = await registerThemeLearner('legacy-dynamic', { access: true });
    const lessonId = seedDynamicLesson(learner.userId, learner.learningLanguageId, [
      { prompt: 'música', choices: ['music', 'song'], correctAnswer: 'music' },
      { prompt: 'canción', choices: ['music', 'song'], correctAnswer: 'song', selectedAnswer: 'music' },
    ], 'completed');
    await signIn(page, learner.account);

    await page.goto('/lessons/history');
    const lesson = page.locator('details').filter({ hasText: 'From your Learning Materials' });
    await expect(lesson).toHaveCount(1);
    await expect(lesson).toContainText('1/2');

    await page.goto(`/lessons/${lessonId}`);
    await expect(page.getByRole('heading', { name: 'Lesson complete', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Lesson question' })).toHaveCount(0);

    const { data: session } = await learner.client.auth.getSession();
    const response = await request.post('/api/dynamic-lessons', {
      headers: { Authorization: `Bearer ${session.session?.access_token}` },
      data: { learningLanguageId: learner.learningLanguageId, practiceRequest: 'travel' },
    });
    expect(response.status()).toBe(404);
  });
});
