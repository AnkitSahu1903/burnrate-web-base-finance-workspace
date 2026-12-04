import mongoose from 'mongoose';
import { StaffAudit, Website, WebsiteVersion } from './admin-models.js';
import { withRegistrationTransaction } from './database.js';

export const siteId = 'burnrate';

export async function publishSnapshot(saved, snapshot, actor, session, previous, restores) {
  const version = saved.version + 1;
  const at = new Date();
  await WebsiteVersion.create([{ version, snapshot, at, actor: actor.name, reason: actor.reason, restores }], { session });
  await StaffAudit.create([{ staff: actor.id, actor: actor.name, action: restores === undefined ? 'website.published' : 'website.restored',
    target: siteId, reason: actor.reason, requestId: actor.requestId, before: { version: saved.version, ...previous },
    after: { version, ...snapshot }, at }], { session });
  saved.live = snapshot;
  saved.version = version;
  saved.publishedAt = at;
  return { version };
}

export async function activateDueSite(now = new Date()) {
  if (mongoose.connection.readyState !== 1) return;
  const filter = { _id: siteId, 'scheduled.at': { $lte: now } };
  if (!await Website.exists(filter)) return;
  await withRegistrationTransaction(async (session) => {
    const saved = await Website.findOne(filter).session(session);
    if (!saved?.scheduled?.snapshot) return;
    const { snapshot, actor, staff, reason, requestId } = saved.scheduled;
    await publishSnapshot(saved, snapshot, { id: staff, name: actor, reason, requestId }, session, saved.live);
    if (JSON.stringify(saved.draft) === JSON.stringify(snapshot)) saved.draft = undefined;
    saved.scheduled = undefined;
    saved.revision += 1;
    await saved.save({ session });
  }, { required: true });
}


export function startWebsitePublishing() {
  let running = false;
  const processDue = async () => {
    if (running) return;
    running = true;
    try { await activateDueSite(); }
    catch (error) { console.error('Website publishing could not check the queue.', error.name, error.code ?? ''); }
    finally { running = false; }
  };
  void processDue();
  return setInterval(processDue, 30_000).unref();
}
