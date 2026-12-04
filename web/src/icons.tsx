// The one place icons come from (DESIGN.md §5): Phosphor, duotone by default,
// fill for the active state, motion from a small fixed vocabulary.

import type { Icon as PhIcon, IconWeight } from '@phosphor-icons/react';

export {
  ArrowUpRightIcon,
  ArrowsClockwiseIcon,
  BombIcon,
  CalendarCheckIcon,
  CaretRightIcon,
  ChartLineUpIcon,
  CheckIcon,
  CheckCircleIcon,
  CherriesIcon,
  CircleNotchIcon,
  CloverIcon,
  ClockCountdownIcon,
  CopyIcon,
  CrownIcon,
  CubeIcon,
  DiamondIcon,
  FlaskIcon,
  GameControllerIcon,
  GiftIcon,
  HandCoinsIcon,
  InfoIcon,
  JarIcon,
  LightningIcon,
  ListChecksIcon,
  LockSimpleIcon,
  MagnifyingGlassIcon,
  MinusIcon,
  MonitorPlayIcon,
  PackageIcon,
  PaperPlaneTiltIcon,
  PlayIcon,
  PlusIcon,
  PokerChipIcon,
  RocketIcon,
  ShareFatIcon,
  ShieldCheckIcon,
  SortAscendingIcon,
  SortDescendingIcon,
  StarIcon,
  XCircleIcon,
  SpadeIcon,
  StackIcon,
  TimerIcon,
  TrophyIcon,
  SparkleIcon,
  SpeakerHighIcon,
  StopIcon,
  TicketIcon as PhTicketIcon,
  TrendUpIcon,
  TriangleIcon,
  UserIcon,
  UsersThreeIcon,
  WalletIcon,
} from '@phosphor-icons/react';

export type Motion = 'pop' | 'tap' | 'wiggle' | 'bob' | 'spin' | 'draw';

export type Tone = 'ticket' | 'hot' | 'win' | 'gram' | 'muted';

const TONE: Record<Tone, { fg: string; bg: string }> = {
  ticket: { fg: 'text-ticket', bg: 'bg-ticket/14' },
  hot: { fg: 'text-hot', bg: 'bg-hot/14' },
  win: { fg: 'text-win', bg: 'bg-win/14' },
  gram: { fg: 'text-gram', bg: 'bg-gram/14' },
  muted: { fg: 'text-muted', bg: 'bg-panel-2' },
};

/** An icon with the design system's defaults. `size` in px (or any CSS length). */
export function I({
  icon: C,
  size = 20,
  weight = 'duotone',
  motion,
  className = '',
}: {
  icon: PhIcon;
  size?: number | string;
  weight?: IconWeight;
  motion?: Motion;
  className?: string;
}) {
  return <C size={size} weight={weight} aria-hidden="true" className={`ic ${motion ? `ic-${motion}` : ''} ${className}`} />;
}

/** A block's icon on its accent tile: 40 px, 12 radius, accent at 14%. */
export function IconBadge({ icon, tone = 'ticket', motion, size = 40 }: { icon: PhIcon; tone?: Tone; motion?: Motion; size?: number }) {
  const t = TONE[tone];
  return (
    <span className={`flex shrink-0 items-center justify-center rounded-xl ${t.bg} ${t.fg}`} style={{ width: size, height: size }}>
      <I icon={icon} size={Math.round(size * 0.56)} motion={motion} />
    </span>
  );
}
