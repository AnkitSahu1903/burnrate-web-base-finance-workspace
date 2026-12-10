import { Stack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { DesignText } from './VisualDesign.jsx';
import { defaultWebsite } from '../../../shared/website.js';
import { PublicContactForm } from './CmsContent.jsx';
import { CornerOrbits } from '../ui.jsx';
import { plans } from './pricing.js';

export function ContactPage({ site = defaultWebsite, preview, record = () => {} }) {
  const copy = site.content.contact;
  const email = copy.email && copy.email !== 'ankitsahu1936@gmail.com' ? copy.email : defaultWebsite.content.contact.email;
  const params = new URLSearchParams(window.location.search);
  const plan = plans.find(({ id }) => id === params.get('plan'));
  const billing = params.get('billing');
  const planEnquiry = plan && (billing === 'monthly' || billing === 'yearly');
  const subject = planEnquiry ? `BurnRate ${plan.name} plan enquiry (${billing} billing)` : undefined;

  return <>
    <section className="landing-contact landing-dark" aria-labelledby="landing-contact-title">
      <Stack className="auth-ambient" aria-hidden="true" data-motion><CornerOrbits /></Stack>
      <Stack className="landing-wrap">
        <Stack className="landing-section-heading" width="100%" data-reveal>
          <h1 className="landing-page-title" id="landing-contact-title"><DesignText target="copy.contact.title">{copy.title}</DesignText> <b className="landing-heading-accent">BurnRate</b></h1>
          <p>{planEnquiry ? `Ask us about the ${plan.name} plan and ${billing} billing.` : <DesignText target="copy.contact.description">{copy.description}</DesignText>}</p>
          <Text as="p" size="lg" weight="semibold" color="inherit" justify="center">{email}</Text>
        </Stack>
      </Stack>
    </section>
    {site.cms && <PublicContactForm site={site} preview={preview} record={record} initialSubject={subject} />}
  </>;
}
