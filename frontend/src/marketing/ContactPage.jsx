import { Mail } from 'lucide-react';
import { Heading } from '@astryxdesign/core/Heading';
import { Link } from '@astryxdesign/core/Link';
import { Stack } from '@astryxdesign/core/Stack';
import { DesignSlot, DesignText, useDesign } from './VisualDesign.jsx';
import { defaultWebsite } from '../../../shared/website.js';
import { PublicContactForm } from './CmsContent.jsx';
import contactLetter from './contact-letter.jpg';
import { plans } from './pricing.js';

export function ContactPage({ site = defaultWebsite, preview, record = () => {} }) {
  const { mark } = useDesign();
  const copy = site.content.contact;
  const title = ['Contact Team', 'Contact BurnRate'].includes(copy.title) ? defaultWebsite.content.contact.title : copy.title;
  const email = copy.email && copy.email !== 'ankitsahu1936@gmail.com' ? copy.email : defaultWebsite.content.contact.email;
  const params = new URLSearchParams(window.location.search);
  const plan = plans.find(({ id }) => id === params.get('plan'));
  const billing = params.get('billing');
  const planEnquiry = plan && (billing === 'monthly' || billing === 'yearly');
  const subject = planEnquiry ? `BurnRate ${plan.name} plan enquiry (${billing} billing)` : undefined;
  const hasForm = site.cms?.contact.enabled;

  return <>
    <header {...mark('region.contact-hero')}><Stack className="landing-wrap landing-contact-hero" hAlign="center" paddingBlockStart={8} paddingBlockEnd={6}>
      <Heading level={1} id="landing-contact-title" className="landing-contact-hero-title" justify="center"><DesignText target="text.contact.heading">Contact us</DesignText></Heading>
    </Stack></header>
    <DesignSlot slot="after-contact-hero" />
    <section className="landing-wrap landing-contact-panel" aria-labelledby="landing-contact-intro-title" data-has-form={hasForm || undefined} {...mark('region.contact-panel')}>
      <Stack as="header" className="landing-contact-intro">
        <Stack className="landing-contact-copy" gap={3} hAlign="start">
          <h2 className="landing-page-title" id="landing-contact-intro-title"><DesignText target="copy.contact.title">{title}</DesignText></h2>
          <p>{planEnquiry ? `Ask us about the ${plan.name} plan and ${billing} billing.` : <DesignText target="copy.contact.description">{copy.description}</DesignText>}</p>
          <Stack className="landing-contact-email" direction="horizontal" vAlign="center" gap={2}>
            <Mail aria-hidden="true" strokeWidth={1.75} />
            <Link href={`mailto:${email}`} type="inherit" color="inherit" weight="semibold" hasUnderline><DesignText target="copy.contact.email">{email}</DesignText></Link>
          </Stack>
        </Stack>
        <img className="landing-contact-art" src={contactLetter} width="1320" height="880" fetchPriority="high"
          alt="An envelope sealed with a wax flame rests on a ledger." />
      </Stack>
      {hasForm && <PublicContactForm site={site} preview={preview} record={record} planSubject={subject} />}
    </section>
    <DesignSlot slot="after-contact-panel" />
  </>;
}
