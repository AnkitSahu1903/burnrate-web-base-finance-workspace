import { Mail } from 'lucide-react';
import { Link } from '@astryxdesign/core/Link';
import { Stack } from '@astryxdesign/core/Stack';
import { DesignText } from './VisualDesign.jsx';
import { defaultWebsite } from '../../../shared/website.js';
import { PublicContactForm } from './CmsContent.jsx';
import contactLetter from './contact-letter.jpg';
import { plans } from './pricing.js';

export function ContactPage({ site = defaultWebsite, preview, record = () => {} }) {
  const copy = site.content.contact;
  const title = copy.title === 'Contact Team' ? defaultWebsite.content.contact.title : copy.title;
  const email = copy.email && copy.email !== 'ankitsahu1936@gmail.com' ? copy.email : defaultWebsite.content.contact.email;
  const params = new URLSearchParams(window.location.search);
  const plan = plans.find(({ id }) => id === params.get('plan'));
  const billing = params.get('billing');
  const planEnquiry = plan && (billing === 'monthly' || billing === 'yearly');
  const subject = planEnquiry ? `BurnRate ${plan.name} plan enquiry (${billing} billing)` : undefined;
  const hasForm = site.cms?.contact.enabled;

  return <Stack as="section" className="landing-wrap landing-contact" aria-labelledby="landing-contact-title" data-has-form={hasForm || undefined}>
    <Stack as="header" className="landing-contact-intro">
      <Stack className="landing-contact-copy" gap={4} hAlign="start">
        <h1 className="landing-page-title" id="landing-contact-title"><DesignText target="copy.contact.title">{title}</DesignText></h1>
        <p>{planEnquiry ? `Ask us about the ${plan.name} plan and ${billing} billing.` : <DesignText target="copy.contact.description">{copy.description}</DesignText>}</p>
        <Stack className="landing-contact-email" direction="horizontal" vAlign="center" gap={2}>
          <Mail aria-hidden="true" strokeWidth={1.75} />
          <Link href={`mailto:${email}`} type="inherit" color="inherit" weight="semibold" hasUnderline>{email}</Link>
        </Stack>
      </Stack>
      <img className="landing-contact-art" src={contactLetter} width="1320" height="880" fetchPriority="high"
        alt="An envelope sealed with a wax flame rests on a ledger." />
    </Stack>
    {hasForm && <PublicContactForm site={site} preview={preview} record={record} planSubject={subject} />}
  </Stack>;
}
