import { createHash } from 'node:crypto';

/** OCI image chain IDs from rootfs diff_ids (see design §5.13). */
export function chainIds(diffIds) {
  if (diffIds.length === 0) return [];
  const chain = [diffIds[0]];
  for (let i = 1; i < diffIds.length; i++) {
    const h = createHash('sha256')
      .update(`${chain[i - 1]} ${diffIds[i]}`)
      .digest('hex');
    chain.push(`sha256:${h}`);
  }
  return chain;
}

export function topChainId(diffIds) {
  const c = chainIds(diffIds);
  return c.length > 0 ? c[c.length - 1] : null;
}