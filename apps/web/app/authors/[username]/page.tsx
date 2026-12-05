import { connection } from 'next/server';
import { AuthenticatedApp } from '../../../components/AuthenticatedApp';
import { getChromeExtensionId } from '../../../lib/extensionRecommendation';
import { readNavigationCollapsed } from '../../../lib/navigationPreference';

export default async function AuthorRoute({ params }: { params: Promise<{ username: string }> }) {
  const { username } = await params;
  await connection();
  return <AuthenticatedApp navigationCollapsed={await readNavigationCollapsed()} extensionId={getChromeExtensionId(process.env.CHROME_EXTENSION_ID)} section="author" authorUsername={decodeURIComponent(username)} />;
}
