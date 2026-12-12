import { useId } from 'react';
import { Tab, TabList } from '@astryxdesign/core/TabList';

export function ViewTabs({ label, value, onChange, views, size, layout, hasDivider = true }) {
  const id = useId();

  return <>
    <TabList aria-label={label} role="tablist" value={value} onChange={onChange} size={size} layout={layout} hasDivider={hasDivider}>
      {views.map(({ key, label, icon }) => <Tab key={key} value={key} label={label} icon={icon} panelId={`${id}-${key}`} />)}
    </TabList>
    {views.map(({ key, label, content }) => <section key={key} className="view-tab-panel" id={`${id}-${key}`} role="tabpanel"
      aria-label={label} tabIndex={0} hidden={key !== value}>{key === value && content}</section>)}
  </>;
}
