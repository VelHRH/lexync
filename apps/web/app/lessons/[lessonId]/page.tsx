import { LessonRunner } from '../../../components/LessonRunner';
import { parseReviewNotice } from '../../../lib/themes/notice';

export default async function LessonPage({ params, searchParams }: { params: Promise<{ lessonId: string }>; searchParams: Promise<{ notice?: string | string[]; returns?: string | string[] }> }) {
  const [{ lessonId }, { notice, returns }] = await Promise.all([params, searchParams]);
  return <LessonRunner lessonId={lessonId} reviewNotice={parseReviewNotice(notice, returns)} />;
}
