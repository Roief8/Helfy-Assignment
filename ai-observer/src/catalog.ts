import { readFile } from 'node:fs/promises';
import { config } from './config.js';

// Loads the metric catalog and guidelines from the mounted docs directory
// (single source of truth shared with the running system and dashboards).

export async function loadCatalog(): Promise<string> {
  return readFile(config.catalogPath, 'utf8');
}

export async function loadGuidelines(): Promise<string> {
  return readFile(config.guidelinesPath, 'utf8');
}
