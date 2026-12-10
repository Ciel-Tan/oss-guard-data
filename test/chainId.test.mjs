import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { chainIds, topChainId } from '../scripts/lib/chainId.mjs';

const fixtureDir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures/registry');

describe('chainIds', () => {
  it('single diff id returns itself', () => {
    const d0 = 'sha256:abc';
    assert.deepEqual(chainIds([d0]), [d0]);
  });

  it('chains two diff ids with OCI formula', () => {
    const d0 = 'sha256:aaa';
    const d1 = 'sha256:bbb';
    const expected = `sha256:${createHash('sha256').update(`${d0} ${d1}`).digest('hex')}`;
    assert.equal(chainIds([d0, d1])[1], expected);
  });

  it('alpine 3.20 fixture has topChainId = sole diff id', () => {
    const cfg = JSON.parse(
      readFileSync(join(fixtureDir, 'alpine320-config-amd64.json'), 'utf8'),
    );
    const diff = cfg.rootfs.diff_ids[0];
    assert.equal(topChainId(cfg.rootfs.diff_ids), diff);
  });
});