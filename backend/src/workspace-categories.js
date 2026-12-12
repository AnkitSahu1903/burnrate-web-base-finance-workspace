import { categoryLabels, categorySettings } from '../../shared/transaction-category.js';
import { Company } from './models.js';
import { withRegistrationTransaction } from './database.js';
import { choice, HttpError, string } from './validation.js';

export function withWorkspaceCategories(companyId, work) {
  return withRegistrationTransaction(async (session) => {
    await session.sql.query('select id from burnrate.companies where id = $1 for update', [String(companyId)]);
    const company = await Company.findById(companyId).session(session).lean();
    if (!company) throw new HttpError(404, 'Workspace not found.');
    return work(company, session);
  });
}

export function changeWorkspaceCategories(companyId, input) {
  const type = choice(input.type, ['expense', 'income'], 'category type');
  return withWorkspaceCategories(companyId, async (company, session) => {
    if (company.bankImportLease?.until > new Date()) throw new HttpError(409, 'A bank import is being saved. Try again in a moment.');
    const { mode, custom } = categorySettings(company, type);
    const action = choice(input.action, ['mode', 'add', 'rename', 'archive', 'restore'], 'category action');
    const settings = { mode, custom };

    if (action === 'mode') {
      settings.mode = choice(input.mode, ['default', 'custom'], 'category setup');
    } else {
      const item = action === 'add' ? null : custom.find(({ name }) => name === input.current);
      if (action !== 'add' && !item) throw new HttpError(409, 'This category changed. Reload workspace settings and try again.');
      if (action === 'add' || action === 'rename') {
        const name = string(input.name, 'Category name', 40);
        if (!/[\p{L}\p{N}]/u.test(name)) throw new HttpError(400, 'Enter a category name with a letter or number.');
        const existing = categoryLabels(company, type, name).name;
        if (existing && existing !== item?.name) throw new HttpError(409, 'This category name is already in use.');
        if (action === 'add') {
          if (custom.length >= 50) throw new HttpError(400, 'You can add up to 50 custom categories per type.');
          settings.mode = 'custom';
          settings.custom = [...custom, { name }];
        } else if (name !== item.name) {
          const aliases = [...new Set([...(item.aliases ?? []), item.name])].filter((alias) => alias !== name);
          settings.custom = custom.map((entry) => entry === item ? { ...item, name, aliases } : entry);
          await session.sql.query(`update burnrate.entries set category = $1, revision = coalesce(revision, 0) + 1
            where company_id = $2 and type = $3 and category = $4`, [name, String(companyId), type, item.name]);
          await session.sql.query(`update burnrate.bank_reviews set entry = jsonb_set(entry, '{category}', to_jsonb($1::text))
            where company_id = $2 and entry ->> 'type' = $3 and entry ->> 'category' = $4`, [name, String(companyId), type, item.name]);
          await session.sql.query('update burnrate.merchant_rules set category = $1 where company_id = $2 and type = $3 and category = $4',
            [name, String(companyId), type, item.name]);
        }
      } else {
        settings.custom = custom.map((entry) => entry === item ? { ...item, archived: action === 'archive' } : entry);
      }
    }
    return Company.findByIdAndUpdate(companyId, { $set: { transactionCategories: { ...company.transactionCategories, [type]: settings } } },
      { new: true, session });
  });
}
