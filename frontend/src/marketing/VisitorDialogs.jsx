import { Check, Cookie } from 'lucide-react';
import { Modal } from '../ui.jsx';

const confettiColors = ['#8052d1', '#ae83ee', '#21856c', '#62c8a4', '#e2a442', '#e17391'];
const confetti = Array.from({ length: 30 }, (_, index) => {
  const angle = (2 * Math.PI * index) / 30;
  const distance = 72 + (index * 19) % 60;
  return {
    '--confetti-x': `${Math.round(Math.cos(angle) * distance)}px`,
    '--confetti-y': `${Math.round(Math.sin(angle) * distance * .7)}px`,
    '--confetti-turn': `${100 + index * 37}deg`,
    '--confetti-color': confettiColors[index % confettiColors.length],
    '--confetti-delay': `${90 + (index % 5) * 24}ms`,
  };
});

export function CookiePreferences({ settings, save, close }) {
  const title = <><span className="cms-dialog-icon" aria-hidden="true"><Cookie size={25} /></span>Cookie preferences</>;
  const description = settings.analytics ? settings.consentMessage : 'This website uses essential cookies.';
  return <Modal title={title} description={description} close={close} className="cms-visitor-dialog cms-cookie-dialog">
    <div className="cms-dialog-actions">
      <button type="button" className="button secondary" onClick={() => save('decline')}>Essential only</button>
      {settings.analytics && <button type="button" className="landing-button" onClick={() => save('allow')}>Accept Cookies</button>}
    </div>
  </Modal>;
}

export function ContactSuccess({ message, preview, close, returnFocusRef }) {
  const title = <><span className="cms-dialog-icon" aria-hidden="true"><Check size={32} strokeWidth={2.5} /></span>
    {preview ? 'Enquiry confirmation preview' : 'Your contact details have been saved'}</>;
  return <Modal title={title} description={message} close={close} className="cms-visitor-dialog cms-contact-success" returnFocusRef={returnFocusRef}>
    <div className="cms-contact-confetti" aria-hidden="true">{confetti.map((style, index) => <i style={style} key={index} />)}</div>
    <button type="button" className="landing-button" onClick={close}>Done</button>
  </Modal>;
}
