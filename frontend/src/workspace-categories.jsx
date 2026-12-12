import { ListTree, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { HStack, VStack } from '@astryxdesign/core/Stack';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Table } from '@astryxdesign/core/Table';
import { TextInput } from '@astryxdesign/core/TextInput';
import { categoryOptions, categorySettings, defaultCategories } from '../../shared/transaction-category.js';
import { api } from './api.js';
import { ErrorBox, Modal } from './ui.jsx';
import { ViewTabs } from './ViewTabs.jsx';

function CategoryGroup({ company, type, canEdit, save, busy }) {
  const title = type === 'expense' ? 'Spending' : 'Income';
  const { mode, custom } = categorySettings(company, type);
  const [editing, setEditing] = useState(null);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const options = categoryOptions(company, type);
  const defaults = defaultCategories(type).filter((item) => options.includes(item));

  async function update(action) {
    setError('');
    try {
      await save({ type, ...action });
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
          <SegmentedControlItem label="Defaults + custom" value="default" />
          <SegmentedControlItem label="Custom setup" value="custom" />
        </SegmentedControl>
        {canEdit && <Button label="Add category" icon={<Plus size={16} aria-hidden="true" />} size="sm"
          isDisabled={busy} onClick={() => edit({ name: '' })} />}
      </HStack>
      {custom.length ? <Table density="compact" aria-label={`Custom ${title.toLowerCase()} categories`}>
        <thead><tr><th scope="col">Custom category</th><th scope="col">Status</th>{canEdit && <th scope="col">Actions</th>}</tr></thead>
        <tbody>{custom.map((item) => <tr key={item.name}>
          <th scope="row">{item.name}</th><td>{item.archived ? 'Archived' : 'Active'}</td>
          {canEdit && <td><HStack gap={1} wrap="wrap">
            <Button size="sm" variant="ghost" label="Rename" aria-label={`Rename ${item.name}`} isDisabled={busy} onClick={() => edit(item)} />
            <Button size="sm" variant="ghost" label={item.archived ? 'Restore' : 'Archive'} isDisabled={busy}
              aria-label={`${item.archived ? 'Restore' : 'Archive'} ${item.name}`}
              onClick={() => update({ action: item.archived ? 'restore' : 'archive', current: item.name })} />
          </HStack></td>}
        </tr>)}</tbody>
      </Table> : <p className="settings-note">No custom categories yet.</p>}
      <details className="settings-category-defaults">
        <summary>Built-in categories in this setup</summary>
        <p>{defaults.join(', ')}.</p>
      </details>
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
      <ListTree size={20} aria-hidden="true" />
      <h2 id="workspace-categories-heading" ref={heading} tabIndex={-1}>Transaction categories</h2>
    </header>
    <ViewTabs label="Category type" value={type} onChange={setType} views={[
      { key: 'expense', label: 'Spending', content: <CategoryGroup {...{ company, canEdit, save, busy }} type="expense" /> },
      { key: 'income', label: 'Income', content: <CategoryGroup {...{ company, canEdit, save, busy }} type="income" /> },
    ]} />
  </section>;
}
