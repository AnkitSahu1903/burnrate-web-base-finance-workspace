import { DesignText } from './VisualDesign.jsx';
import { defaultWebsite } from '../../../shared/website.js';
import { PublicContactForm } from './CmsContent.jsx';
import { CornerOrbits } from '../ui.jsx';
import { plans } from './pricing.js';

export function ContactPage({ site = defaultWebsite, preview, record = () => {} }) {
  const copy = site.content.contact;
  const params = new URLSearchParams(window.location.search);
  const plan = plans.find(({ id }) => id === params.get('plan'));
  const billing = params.get('billing');
  const planEnquiry = plan && (billing === 'monthly' || billing === 'yearly');
  const subject = planEnquiry ? `BurnRate ${plan.name} plan enquiry (${billing} billing)` : undefined;
  const emailParams = new URLSearchParams({ view: 'cm', fs: '1', to: copy.email });
  if (subject) emailParams.set('su', subject);

  return <><section className="landing-contact landing-dark" aria-labelledby="landing-contact-title">
    <div className="auth-ambient" aria-hidden="true" data-motion><CornerOrbits /></div>
    <div className="landing-wrap">
      <div className="landing-section-heading" data-reveal>
        <h1 className="landing-page-title" id="landing-contact-title"><DesignText target="copy.contact.title">{copy.title}</DesignText> <span className="landing-heading-accent">BurnRate</span></h1>
        <p>{planEnquiry ? `Ask us about the ${plan.name} plan and ${billing} billing.` : <DesignText target="copy.contact.description">{copy.description}</DesignText>}</p>
        <a className="landing-button" href={`https://mail.google.com/mail/?${emailParams}`} target="_blank" rel="noopener noreferrer">
          Contact Us
        </a>
      </div>
    </div>
  </section>{site.cms && <PublicContactForm site={site} preview={preview} record={record} initialSubject={subject} />}</>;
}
