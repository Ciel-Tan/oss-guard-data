const DOCKER_REGISTRY = 'https://registry-1.docker.io';
const DOCKER_AUTH = 'https://auth.docker.io';

const ACCEPT_INDEX =
  'application/vnd.oci.image.index.v1+json,application/vnd.docker.distribution.manifest.list.v2+json';
const ACCEPT_MANIFEST =
  'application/vnd.oci.image.manifest.v1+json,application/vnd.docker.distribution.manifest.v2+json';

function dockerAuthHeader() {
  const user = process.env.DOCKERHUB_USERNAME;
  const pass = process.env.DOCKERHUB_TOKEN;
  if (user && pass) {
    return `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
  }
  return null;
}

async function fetchToken(repository) {
  const url = `${DOCKER_AUTH}/token?service=registry.docker.io&scope=repository:${repository}:pull`;
  const headers = { Accept: 'application/json' };
  const basic = dockerAuthHeader();
  if (basic) headers.Authorization = basic;
  const res = await fetch(url, { headers });
  if (!res.ok) {
    const err = new Error(`Token HTTP ${res.status} for ${repository}`);
    err.status = res.status;
    throw err;
  }
  const body = await res.json();
  return body.token;
}

async function registryFetch(path, { method = 'GET', accept, token, body } = {}) {
  const headers = { Accept: accept ?? ACCEPT_MANIFEST };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${DOCKER_REGISTRY}${path}`, { method, headers, body });
  return res;
}

export async function headManifestListDigest(repository, tag) {
  const token = await fetchToken(repository);
  const res = await registryFetch(`/v2/${repository}/manifests/${tag}`, {
    method: 'HEAD',
    accept: ACCEPT_INDEX,
    token,
  });
  if (res.status === 429) {
    const err = new Error('Rate limited');
    err.code = 'RATE_LIMITED';
    throw err;
  }
  if (!res.ok) {
    const err = new Error(`HEAD manifest list HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.headers.get('docker-content-digest') ?? res.headers.get('etag')?.replace(/"/g, '');
}

export async function getManifestList(repository, tag) {
  const token = await fetchToken(repository);
  const res = await registryFetch(`/v2/${repository}/manifests/${tag}`, {
    accept: ACCEPT_INDEX,
    token,
  });
  if (res.status === 429) {
    const err = new Error('Rate limited');
    err.code = 'RATE_LIMITED';
    throw err;
  }
  if (!res.ok) {
    const err = new Error(`GET manifest list HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return { token, manifestList: await res.json() };
}

export async function getPlatformManifest(repository, digest, token) {
  const res = await registryFetch(`/v2/${repository}/manifests/${digest}`, {
    accept: ACCEPT_MANIFEST,
    token,
  });
  if (res.status === 429) {
    const err = new Error('Rate limited');
    err.code = 'RATE_LIMITED';
    throw err;
  }
  if (!res.ok) {
    const err = new Error(`GET manifest HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

export async function getConfigBlob(repository, digest, token) {
  const res = await registryFetch(`/v2/${repository}/blobs/${digest}`, { token });
  if (res.status === 429) {
    const err = new Error('Rate limited');
    err.code = 'RATE_LIMITED';
    throw err;
  }
  if (!res.ok) {
    const err = new Error(`GET config HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

export function pickManifestDigest(manifestList, platform) {
  const [os, arch] = platform.split('/');
  const hit =
    manifestList.manifests?.find(
      (m) => m.platform?.os === os && m.platform?.architecture === arch,
    ) ?? null;
  return hit?.digest ?? null;
}