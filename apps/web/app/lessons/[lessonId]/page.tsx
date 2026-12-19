import { LessonRunner } from '../../../components/LessonRunner';

export default async function LessonPage({ params, searchParams }: { params: Promise<{ lessonId: string }>; searchParams: Promise<{ notice?: string | string[] }> }) {
  const [{ lessonId }, { notice }] = await Promise.all([params, searchParams]);
  return <LessonRunner lessonId={lessonId} reviewOnly={notice === 'review-only' || notice === 'source-finished'} sourceFinished={notice === 'source-finished'} />;
}
