// Share the renderer's data-only allowlist with the offline style archive tool.
import fs from 'node:fs';
import { parseSettings } from '../lib/settings.mjs';
import { validateTheme } from './theme.mjs';

try {
  validateTheme(parseSettings(fs.readFileSync(0, 'utf8')));
} catch {
  process.exitCode = 1;
}
