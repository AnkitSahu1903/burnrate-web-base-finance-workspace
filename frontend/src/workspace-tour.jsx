import {
  ArrowDownLeft, ArrowDownToLine, ArrowUpRight, BellRing, CalendarDays, ChartNoAxesCombined, ChartPie,
  CircleDollarSign, Compass, CreditCard, FileSpreadsheet, FileText, Gauge, LayoutDashboard, Mail,
  Pause, Play, Settings, SlidersHorizontal, TrendingDown, Users, Wallet,
} from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack, VStack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { api } from './api.js';
import { ErrorBox } from './ui.jsx';

export const workspaceTourSteps = [
  {
    route: 'overview',
    title: 'Welcome to BurnRate',
    description: 'BurnRate helps you track the money coming in and going out, understand how quickly you spend cash, and plan how long it will last. Follow the highlighted tabs to see where your records, reports, and workspace settings live.',
  },
  {
    route: 'overview',
    title: 'Overview',
    description: 'The summary cards show your cash position, income, expenses, and net burn. Net burn is how much more cash goes out than comes in. Look below the summary for recent transactions, or use the fiscal year selector to review another year.',
  },
  {
    route: 'transactions',
    title: 'Transactions and bank accounts',
    description: 'Record income and expenses by hand or import them from a CSV. In Bank accounts, upload statements and review matches before adding transactions to the ledger. Categories help you see where the money came from and where it went.',
  },
  {
    route: 'analytics',
    title: 'Analytics',
    description: 'Compare income and spending over time, break expenses down by category, and see what is driving changes in cash flow.',
    plan: 'Available on Growth and Team.',
  },
  {
    route: 'runway',
    title: 'Runway forecast',
    description: 'Runway estimates how long your available cash could last at the current rate of spending. Compare scenarios to see how changes in income or costs affect runway. Scheduled payments let you factor upcoming bills and receipts into your cash plans.',
    plan: 'Available on Growth and Team.',
  },
  {
    route: 'alerts',
    title: 'Alerts',
    description: 'See when your estimated runway drops below the threshold you set or when spending changes need attention. Update your runway threshold and email preferences in Settings.',
    plan: 'Available on Growth and Team.',
  },
  {
    route: 'reports',
    title: 'Reports',
    description: 'Choose a period and which transactions to include, preview your report, and export a PDF or spreadsheet to share with your team or accountant.',
    plan: 'Available on Growth and Team. Team also supports password-protected PDFs.',
  },
  {
    route: 'settings',
    title: 'Settings, team, and billing',
    description: 'Set your closing cash balance and manage categories in Settings. Workspace admins can manage team access on eligible plans. Open the account menu to update your profile, review your plan and billing, or reopen this tour.',
    tip: 'Start by recording or importing transactions and checking your cash balance in Settings.',
  },
];

const tourGraphics = {
  welcome: [ChartNoAxesCombined, ArrowDownLeft, ArrowUpRight, Compass],
  overview: [LayoutDashboard, Wallet, Gauge],
  transactions: [CircleDollarSign, ArrowDownLeft, ArrowUpRight],
  analytics: [ChartNoAxesCombined, ChartPie, TrendingDown],
  runway: [CalendarDays, Wallet, Gauge],
  alerts: [BellRing, TrendingDown, Mail],
  reports: [FileText, FileSpreadsheet, ArrowDownToLine],
  settings: [Settings, SlidersHorizontal, Users, CreditCard],
};

function TourGraphic({ kind, paused, toggleMotion }) {
  const [MainIcon, ...chips] = tourGraphics[kind];
  const motionLabel = paused ? 'Play tour animations' : 'Pause tour animations';

  return <VStack className="workspace-tour-illustration">
    <figure className="workspace-tour-art" data-art={kind} data-paused={paused || undefined} aria-hidden="true">
      <i className="workspace-tour-art-main">
        {kind === 'analytics'
          ? <i className="workspace-tour-art-bars"><i /><i /><i /></i>
          : <MainIcon />}
      </i>
      {chips.map((Icon, index) => <i className="workspace-tour-art-chip" key={index}><Icon /></i>)}
    </figure>
    <HStack className="workspace-tour-motion">
      <Button label={motionLabel} tooltip={motionLabel} isIconOnly size="sm" variant="ghost"
        icon={paused ? <Play size={14} /> : <Pause size={14} />} onClick={toggleMotion} />
    </HStack>
  </VStack>;
}

function useTourAnchor(guide, card, sidebarRef, index) {
  useLayoutEffect(() => {
    if (index === 0) return;
    const panel = guide.current;
    const sidebar = sidebarRef.current;
    const target = sidebar?.querySelector('[data-tour-target]');
    const scroller = card.current;
    if (!target || !panel || !scroller) return;

    panel.focus({ preventScroll: true });
    scroller.scrollTop = 0;
    const narrow = window.matchMedia('(max-width: 39.99rem)');
    function updatePosition() {
      const tab = target.getBoundingClientRect();
      const navigation = sidebar.getBoundingClientRect();
      const targetY = Math.min(navigation.bottom, Math.max(navigation.top, tab.top + tab.height / 2));
      const { offsetWidth, offsetHeight } = panel;
      const gap = parseFloat(getComputedStyle(panel).columnGap);
      const top = narrow.matches
        ? Math.min(navigation.bottom, tab.bottom) + gap
        : Math.max(gap, Math.min(targetY - offsetHeight / 2, window.innerHeight - offsetHeight - gap));
      const left = narrow.matches ? gap : navigation.right + gap;
      panel.style.setProperty('--tour-x', `${left}px`);
      panel.style.setProperty('--tour-y', `${top}px`);
      panel.style.setProperty('--tour-arrow', `${narrow.matches ? tab.left + tab.width / 2 - left : targetY - top}px`);
    }
    function revealTarget() {
      target.scrollIntoView({ block: 'nearest' });
      updatePosition();
    }
    revealTarget();
    const observer = new ResizeObserver(updatePosition);
    observer.observe(panel);
    observer.observe(sidebar);
    observer.observe(target);
    sidebar.addEventListener('scroll', updatePosition, { passive: true });
    window.addEventListener('resize', revealTarget);
    return () => {
      observer.disconnect();
      sidebar.removeEventListener('scroll', updatePosition);
      window.removeEventListener('resize', revealTarget);
    };
  }, [guide, card, sidebarRef, index]);
}

export function WorkspaceTour({ index, goToStep, pending, close, sidebarRef }) {
  const guide = useRef(null);
  const card = useRef(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [motionPaused, setMotionPaused] = useState(false);
  const step = workspaceTourSteps[index];
  const welcome = index === 0;
  const last = index === workspaceTourSteps.length - 1;
  useTourAnchor(guide, card, sidebarRef, index);

  async function finish() {
    if (!pending) {
      close();
      return;
    }
    setSaving(true);
    setError('');
    try {
      await api('/auth/workspace-tour', { method: 'POST' });
      close(true);
    } catch {
      setError('Couldn’t save your tour preference. Try again.');
      setSaving(false);
    }
  }

  const actions = <HStack gap={2} wrap="wrap" hAlign="end">
    <Button label={pending ? 'Skip tour' : 'Close tour'} variant="ghost" isDisabled={saving} onClick={finish} />
    {!welcome && <Button label="Back" isDisabled={saving} onClick={() => goToStep(index - 1)} />}
    <Button label={last ? 'Finish tour' : welcome ? 'Start tour' : 'Next'} variant="primary" isLoading={saving}
      onClick={last ? finish : () => goToStep(index + 1)} />
  </HStack>;

  const graphic = <TourGraphic key={welcome ? 'welcome' : step.route} kind={welcome ? 'welcome' : step.route}
    paused={motionPaused} toggleMotion={() => setMotionPaused((paused) => !paused)} />;

  if (welcome) return <Dialog isOpen purpose="required" onOpenChange={() => {}} width="min(34rem, 94vw)">
    <Layout
      header={<DialogHeader title={step.title} />}
      content={<LayoutContent>
        <VStack gap={3}>
          {graphic}
          <Text as="p">{step.description}</Text>
          <ErrorBox>{error}</ErrorBox>
        </VStack>
      </LayoutContent>}
      footer={<LayoutFooter>{actions}</LayoutFooter>}
    />
  </Dialog>;

  return <section ref={guide} className="workspace-tour-guide" aria-labelledby="workspace-tour-title" tabIndex={-1}>
    <section ref={card} className="workspace-tour-card">
      <Card elevation="high" padding={3}>
        <VStack gap={2} className="workspace-tour-step">
          <section className="workspace-tour-step-body" key={step.route}>
            <VStack gap={2}>
              <VStack gap={1}>
                <Text as="p" type="supporting" color="secondary">Step {index} of {workspaceTourSteps.length - 1}</Text>
                <Heading level={2}><Text id="workspace-tour-title" type="inherit">{step.title}</Text></Heading>
              </VStack>
              {graphic}
              <VStack gap={1}>
                <Text as="p">{step.description}</Text>
                {step.plan && <Text as="p" type="supporting" color="secondary">{step.plan}</Text>}
                {step.tip && <Text as="p" weight="semibold">{step.tip}</Text>}
              </VStack>
            </VStack>
          </section>
          <ErrorBox>{error}</ErrorBox>
          {actions}
        </VStack>
      </Card>
    </section>
  </section>;
}
