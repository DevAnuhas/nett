import {
  ArrowDownToLine,
  ChartColumn,
  House,
  ListChecks,
  MessageCircleQuestionMark,
  Rows3,
  Settings,
  Target,
  Users,
} from 'lucide-react';
import type { NavIcon as NavIconName } from '@/lib/nav';

const ICONS = {
  home: House,
  timeline: Rows3,
  questions: MessageCircleQuestionMark,
  import: ArrowDownToLine,
  spending: ChartColumn,
  people: Users,
  plan: Target,
  rules: ListChecks,
  settings: Settings,
} as const;

export function NavIcon({ name, className }: { name: NavIconName; className?: string }) {
  const Icon = ICONS[name];
  return <Icon aria-hidden="true" size={22} strokeWidth={1.75} className={className} />;
}
