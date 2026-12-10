#!/usr/bin/env node
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  entriesFromManifests,
  PLATFORMS,
  pruneStaleEntries,
  touchDigest,
  upsertEntry,
} from './lib/baseImagesIndex.mjs';
import {
  getConfigBlob,
  getManifestList,
  getPlatformManifest,
  headManifestListDigest,
  pickManifestDigest,
} from './lib/registry.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_PATH = join(ROOT, 'config/base-images.json');
const OUT_PATH = join(ROOT, 'base-images/index.json');

function rotateWorklist(images, now) {
  const week = Math.floor(Date.parse(now.toISOString()) / (7 * 24 * 60 * 60 * 1000));
  const offset = week % images.length;
  return [...images.slice(offset), ...images.slice(0, offset)];
}

function flattenJobs(config) {
  const jobs = [];
  for (const img of config.images) {
    for (const t of img.tags) {
      jobs.push({ ...img, tag: t.tag, cycle: t.cycle, variant: t.variant ?? '' });
    }
  }
  return jobs;
}

async function loadExisting() {
  try {
    const raw = await readFile(OUT_PATH, 'utf8');
    return JSON.parse(raw);
  } catch {
    return { schemaVersion: 1, generatedAt: null, entries: [] };
  }
}

export async function processJob(job, existingEntries, nowIso, registry = {}) {
  const head = registry.headManifestListDigest ?? headManifestListDigest;
  const getList = registry.getManifestList ?? getManifestList;
  const getManifest = registry.getPlatformManifest ?? getPlatformManifest;
  const getConfig = registry.getConfigBlob ?? getConfigBlob;

  const listDigest = await head(job.repository, job.tag);
  const touched = touchDigest(existingEntries, listDigest, nowIso);
  if (touched > 0) return { updated: false, rateLimited: false };

  const { token, manifestList } = await getList(job.repository, job.tag);
  const platformPayloads = [];
  for (const platform of PLATFORMS) {
    const md = pickManifestDigest(manifestList, platform);
    if (!md) continue;
    const manifest = await getManifest(job.repository, md, token);
    const cfgDigest = manifest.config?.digest;
    if (!cfgDigest) continue;
    const config = await getConfig(job.repository, cfgDigest, token);
    platformPayloads.push({ platform, manifestDigest: md, config });
  }

  const newRows = entriesFromManifests({
    registry: job.registry,
    repository: job.repository,
    tag: job.tag,
    tier: job.tier,
    eolProduct: job.eolProduct,
    cycle: job.cycle,
    variant: job.variant,
    listDigest,
    platformPayloads,
    nowIso,
  });
  for (const row of newRows) upsertEntry(existingEntries, row);
  return { updated: true, rateLimited: false };
}

export async function buildBaseImagesIndex({ now = () => new Date(), registry } = {}) {
  const config = JSON.parse(await readFile(CONFIG_PATH, 'utf8'));
  const nowIso = now().toISOString();
  const existing = await loadExisting();
  let entries = pruneStaleEntries(existing.entries ?? [], nowIso);

  const jobs = rotateWorklist(flattenJobs(config), now());
  let rateLimited = false;
  let processed = 0;

  for (const job of jobs) {
    try {
      await processJob(job, entries, nowIso, registry);
      processed++;
    } catch (err) {
      if (err?.code === 'RATE_LIMITED' || err?.status === 429) {
        rateLimited = true;
        break;
      }
      console.error(`Skip ${job.repository}:${job.tag}:`, err?.message ?? err);
    }
  }

  const index = {
    schemaVersion: 1,
    generatedAt: nowIso,
    entries,
    meta: rateLimited ? { partial: true, processedJobs: processed } : undefined,
  };
  await mkdir(dirname(OUT_PATH), { recursive: true });
  await writeFile(OUT_PATH, `${JSON.stringify(index, null, 2)}\n`, 'utf8');
  return { index, rateLimited, processed };
}

const invoked = process.argv[1]?.endsWith('build-base-images.mjs');
if (invoked) {
  buildBaseImagesIndex().then((r) => {
    console.log(
      `Wrote ${OUT_PATH} (${r.index.entries.length} entries, processed ${r.processed}, rateLimited=${r.rateLimited})`,
    );
  });
}