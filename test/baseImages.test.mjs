import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  pruneStaleEntries,
  touchDigest,
  upsertEntry,
} from '../scripts/lib/baseImagesIndex.mjs';
import { buildBaseImagesIndex, processJob } from '../scripts/build-base-images.mjs';

const nowIso = '2026-12-10T12:00:00.000Z';
const oldIso = '2023-01-01T00:00:00.000Z';

describe('base image index merge', () => {
  it('updates lastSeen for existing digest', () => {
    const entries = [
      {
        registry: 'docker.io',
        repository: 'library/alpine',
        tag: '3.20',
        platform: 'linux/amd64',
        digest: 'sha256:list',
        firstSeen: oldIso,
        lastSeen: oldIso,
      },
    ];
    assert.equal(touchDigest(entries, 'sha256:list', nowIso), 1);
    assert.equal(entries[0].lastSeen, nowIso);
    assert.equal(entries[0].firstSeen, oldIso);
  });

  it('prunes entries older than 24 months', () => {
    const entries = [
      { lastSeen: oldIso, digest: 'sha256:old' },
      { lastSeen: nowIso, digest: 'sha256:new' },
    ];
    const kept = pruneStaleEntries(entries, nowIso);
    assert.equal(kept.length, 1);
    assert.equal(kept[0].digest, 'sha256:new');
  });

  it('simulated 429 stops after partial progress but keeps written entries', async () => {
    const calls = [];
    const registry = {
      async headManifestListDigest(repo, tag) {
        calls.push(`${repo}:${tag}`);
        if (calls.length >= 3) {
          const err = new Error('Rate limited');
          err.code = 'RATE_LIMITED';
          throw err;
        }
        return `sha256:head-${calls.length}`;
      },
      async getManifestList() {
        return { token: 't', manifestList: { manifests: [] } };
      },
      async getPlatformManifest() {
        throw new Error('should not fetch manifest on touch-only');
      },
      async getConfigBlob() {
        throw new Error('should not fetch config on touch-only');
      },
    };

    const entries = [
      {
        registry: 'docker.io',
        repository: 'library/a',
        tag: '1',
        platform: 'linux/amd64',
        digest: 'sha256:head-1',
        firstSeen: oldIso,
        lastSeen: oldIso,
      },
    ];

    let rateLimited = false;
    const jobs = [
      { registry: 'docker.io', repository: 'library/a', tag: '1', tier: 'os', eolProduct: 'a', cycle: '1', variant: '' },
      { registry: 'docker.io', repository: 'library/b', tag: '2', tier: 'os', eolProduct: 'b', cycle: '2', variant: '' },
      { registry: 'docker.io', repository: 'library/c', tag: '3', tier: 'os', eolProduct: 'c', cycle: '3', variant: '' },
    ];

    for (const job of jobs) {
      try {
        await processJob(job, entries, nowIso, registry);
      } catch (err) {
        if (err?.code === 'RATE_LIMITED') {
          rateLimited = true;
          break;
        }
        throw err;
      }
    }

    assert.equal(rateLimited, true);
    assert.equal(calls.length, 3);
    assert.ok(entries.some((e) => e.digest === 'sha256:head-1' && e.lastSeen === nowIso));
  });
});

describe('buildBaseImagesIndex', () => {
  it('exports a builder function', () => {
    assert.equal(typeof buildBaseImagesIndex, 'function');
    assert.equal(typeof upsertEntry, 'function');
  });
});