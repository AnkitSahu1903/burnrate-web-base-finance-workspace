import mongoose from 'mongoose';
import { PlatformSetting } from './admin-models.js';
import { HttpError } from './validation.js';

export const platformSettings = {
  'trial-enrollment': { label: 'Trial enrollment', description: 'Allow eligible accounts to start a BurnRate trial.' },
  'report-exports': { label: 'Report exports', description: 'Allow eligible workspaces to download PDF and Excel reports.' },
};

export async function settingEnabled(key) {
  if (mongoose.connection.readyState !== 1) return true;
  return (await PlatformSetting.findById(key).select('enabled').lean())?.enabled !== false;
}

export async function requirePlatformSetting(key) {
  if (!await settingEnabled(key)) {
    throw new HttpError(503, `${platformSettings[key].label} are temporarily paused.`, 'PLATFORM_FEATURE_PAUSED');
  }
}
