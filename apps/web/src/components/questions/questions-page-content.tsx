import { ErrorState } from '@/components/nett/error-state';
import { loadPickerData, loadReviewQueue } from '@/lib/data/questions';
import { QuestionStack } from './question-stack';

export async function QuestionsPageContent() {
  const [queue, picker] = await Promise.all([loadReviewQueue(), loadPickerData()]);
  if (!queue.ok) return <ErrorState error={queue.error} />;
  return <QuestionStack questions={queue.data} picker={picker.ok ? picker.data : null} variant="page" />;
}
