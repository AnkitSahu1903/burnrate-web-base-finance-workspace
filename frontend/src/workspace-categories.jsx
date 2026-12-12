import { ArrowDownLeft, ArrowUpRight, ChevronDown, ListTree, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { HStack, Stack, VStack } from '@astryxdesign/core/Stack';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Selector } from '@astryxdesign/core/Selector';
import { TextInput } from '@astryxdesign/core/TextInput';
import { categoryColor, categoryOptions, categorySettings, defaultCategories } from '../../shared/transaction-category.js';
import { api } from './api.js';
import { CategoryIcon, ErrorBox, Modal } from './ui.jsx';
import { ViewTabs } from './ViewTabs.jsx';

function CategoryGroup({ company, type, canEdit, save, busy }) {
  const title = type === 'expense' ? 'Spending' : 'Income';
  const { mode, custom } = categorySettings(company, type);
  const [editing, setEditing] = useState(null);
  const [managedName, setManagedName] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const isCustom = mode === 'custom';
  const builtIn = categoryOptions(company, type).filter((item) => defaultCategories(type).includes(item));
  const tiles = [
    ...(isCustom ? custom : []),
    ...builtIn.map((name) => ({ name, builtIn: true })),
  ];
  const managed = custom.find((item) => item.name === managedName) ?? custom[0];

  async function update(action) {
    setError('');
    try {
      await save({ type, ...action });
      if (action.name) setManagedName(action.name.trim());
      setEditing(null);
    } catch (failure) {
      setError(failure.message);
    }
  }

  function edit(item) {
    setName(item.name);
    setError('');
    setEditing(item);
  }

  return <>
    <VStack gap={3}>
      <HStack justify="between" align="center" wrap="wrap" gap={2}>
        <SegmentedControl label={`${title} category setup`} value={mode} isDisabled={!canEdit || busy} onChange={(value) => update({ action: 'mode', mode: value })}>
          <SegmentedControlItem label="Default" value="default" />
          <SegmentedControlItem label="Custom setup" value="custom" />
        </SegmentedControl>
        {canEdit && isCustom && <Button label="Add category" icon={<Plus size={16} aria-hidden="true" />} size="sm"
          isDisabled={busy} onClick={() => edit({ name: '' })} />}
      </HStack>
      {isCustom && !custom.length && <p className="settings-note">Add a {title.toLowerCase()} category to build your setup.</p>}
      <ul className="category-tiles" key={mode} role="list" aria-label={`${title} categories`} data-grid={tiles.length > 4 || undefined}>
        {tiles.map(({ name, archived, builtIn }, index) => <li className="category-tile" key={name} data-archived={archived || undefined}
          style={{ '--tile-palette': categoryColor(name), '--tile-index': Math.min(index, 9) }}>
          <CategoryIcon category={name} />
          <strong>{name}</strong>
          {archived ? <small>Archived</small> : isCustom && builtIn && <small>Built-in</small>}
        </li>)}
      </ul>
      {isCustom && canEdit && managed && <details className="settings-disclosure category-management">
        <summary>Manage custom categories <ChevronDown size={16} aria-hidden="true" /></summary>
        <HStack gap={2} wrap="wrap" align="center">
          <Selector label="Category to manage" isLabelHidden value={managed.name} onChange={setManagedName} isDisabled={busy}
            options={custom.map(({ name }) => name)} hasSearch={custom.length > 8} size="sm" variant="secondary" width="min(100%, 16rem)" />
          <Button size="sm" label="Rename" aria-label={`Rename ${managed.name}`} isDisabled={busy} onClick={() => edit(managed)} />
          <Button size="sm" label={managed.archived ? 'Restore' : 'Archive'} isDisabled={busy}
            aria-label={`${managed.archived ? 'Restore' : 'Archive'} ${managed.name}`}
            onClick={() => update({ action: managed.archived ? 'restore' : 'archive', current: managed.name })} />
        </HStack>
      </details>}
      {!isCustom && custom.length > 0 && <p className="settings-note">Switch to Custom setup to use your saved categories again.</p>}
      {!editing && <ErrorBox>{error}</ErrorBox>}
    </VStack>
    {editing && <Modal title={editing.name ? 'Rename category' : 'Add category'} close={() => { if (!busy) setEditing(null); }}
      description={editing.name ? 'The new name will appear on existing transactions and pending bank reviews.' : `Create a category for ${type === 'income' ? 'income' : 'spending'}.`}>
      <form className="form-stack" onSubmit={(event) => {
        event.preventDefault();
        if (name.trim()) void update(editing.name ? { action: 'rename', current: editing.name, name } : { action: 'add', name });
      }}>
        <TextInput label="Category name" isRequired value={name} onChange={(value) => setName(value.slice(0, 40))} isDisabled={busy} />
        <ErrorBox>{error}</ErrorBox>
        <section className="modal-actions" aria-label="Category actions">
          <Button label="Cancel" onClick={() => setEditing(null)} isDisabled={busy} />
          <Button label={editing.name ? 'Save name' : 'Add category'} variant="primary" type="submit" isLoading={busy} isDisabled={!name.trim()} />
        </section>
      </form>
    </Modal>}
  </>;
}

export function WorkspaceCategories({ company, canEdit, replace, refreshed, notice, showOnOpen }) {
  const heading = useRef(null);
  const [type, setType] = useState('expense');
  const [busy, setBusy] = useState(false);
  async function save(body) {
    setBusy(true);
    try {
      replace(await api('/company/categories', { method: 'PATCH', body }));
      refreshed();
      notice('Transaction categories updated.');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!showOnOpen) return;
    const frame = requestAnimationFrame(() => {
      heading.current?.scrollIntoView({ block: 'start' });
      heading.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [showOnOpen]);

  return <section className="panel settings-card workspace-categories" aria-labelledby="workspace-categories-heading">
    <header className="settings-heading">
      <Stack as="span" className="feature-icon purple" aria-hidden="true"><ListTree size={20} /></Stack>
      <h2 id="workspace-categories-heading" ref={heading} tabIndex={-1}>Transaction categories</h2>
    </header>
    <ViewTabs label="Category type" value={type} onChange={setType} size="lg" layout="fill" hasDivider={false}
      views={[
        { key: 'expense', label: 'Spending', Icon: ArrowUpRight },
        { key: 'income', label: 'Income', Icon: ArrowDownLeft },
      ].map(({ key, label, Icon }) => ({
        key, label, icon: <Stack as="span" className="settings-tab-icon" aria-hidden="true"><Icon size={17} /></Stack>,
        content: <CategoryGroup {...{ company, canEdit, save, busy }} type={key} />,
      }))} />
  </section>;
}
