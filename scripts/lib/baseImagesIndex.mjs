import { topChainId } from './chainId.mjs';

const PLATFORMS = ['linux/amd64', 'linux/arm64'];
const RETENTION_MS = 24 * 30 * 24 * 60 * 60 * 1000; // 24 months

export function pruneStaleEntries(entries, nowIso) {
  const cutoff = Date.parse(nowIso) - RETENTION_MS;
  return entries.filter((e) => Date.parse(e.lastSeen) >= cutoff);
}

export function touchDigest(entries, digest, nowIso) {
  let touched = 0;
  for (const e of entries) {
    if (e.digest === digest) {
      e.lastSeen = nowIso;
      touched++;
    }
  }
  return touched;
}

export function upsertEntry(entries, entry) {
  const idx = entries.findIndex(
    (e) =>
      e.registry === entry.registry &&
      e.repository === entry.repository &&
      e.tag === entry.tag &&
      e.platform === entry.platform &&
      e.digest === entry.digest,
  );
  if (idx >= 0) {
    entries[idx].lastSeen = entry.lastSeen;
    if (entry.firstSeen < entries[idx].firstSeen) entries[idx].firstSeen = entry.firstSeen;
    return;
  }
  entries.push(entry);
}

/**
 * Build index rows for one image tag across platforms from registry payloads.
 */
export function entriesFromManifests({
  registry,
  repository,
  tag,
  tier,
  eolProduct,
  cycle,
  variant,
  listDigest,
  platformPayloads,
  nowIso,
}) {
  const out = [];
  for (const { platform, manifestDigest, config } of platformPayloads) {
    const diffIds = config?.rootfs?.diff_ids ?? [];
    const top = topChainId(diffIds);
    if (!top) continue;
    out.push({
      registry,
      repository,
      tag,
      cycle,
      variant,
      tier,
      eolProduct,
      platform,
      digest: listDigest,
      topChainId: top,
      layerCount: diffIds.length,
      created: config.created ?? null,
      firstSeen: nowIso,
      lastSeen: nowIso,
      manifestDigest,
    });
  }
  return out;
}

export { PLATFORMS, RETENTION_MS };