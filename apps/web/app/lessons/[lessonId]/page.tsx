import { notFound } from 'next/navigation';
import { LessonRunner } from '../../../components/LessonRunner';
import { parseReviewNotice } from '../../../lib/themes/notice';

const LESSON_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function LessonPage({ params, searchParams }: { params: Promise<{ lessonId: string }>; searchParams: Promise<{ notice?: string | string[]; returns?: string | string[] }> }) {
  const [{ lessonId }, { notice, returns }] = await Promise.all([params, searchParams]);
  if (!LESSON_ID.test(lessonId)) notFound();
  return <LessonRunner lessonId={lessonId} reviewNotice={parseReviewNotice(notice, returns)} />;
}
