#!/usr/bin/env node
import { createWriteStream } from 'node:fs';
import { mkdir, writeFile, stat } from 'node:fs/promises';
import { createGzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { parse } from 'csv-parse';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  applyOfferRow,
  assertColumnsForOffer,
  emptyRegion,
  finalizeRegion,
} from './lib/awsCsv.mjs';

const BASE = 'https://pricing.us-east-1.amazonaws.com';

const OFFERS = [
  { code: 'AmazonEC2', key: 'ec2' },
  { code: 'AmazonRDS', key: 'rds' },
  { code: 'AmazonElastiCache', key: 'elasticache' },
  { code: 'AmazonEKS', key: 'eks' },
  { code: 'AWSELB', key: 'elb' },
  { code: 'AmazonDynamoDB', key: 'dynamodb' },
  { code: 'AWSLambda', key: 'lambda' },
  { code: 'AmazonS3', key: 's3' },
];

function parseArgs(argv) {
  let region = null;
  let outDir = 'aws-prices';
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--region') region = argv[++i];
    else if (argv[i] === '--out') outDir = argv[++i];
  }
  return { region, outDir };
}

function commercialRegions(regionIndex) {
  return Object.values(regionIndex.regions ?? {}).filter((r) => {
    const code = r.regionCode;
    return code && !code.startsWith('us-gov-') && !code.startsWith('cn-') && !code.includes('-dfw-');
  });
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

function csvUrlFromRegionEntry(entry) {
  const path = entry.currentVersionUrl.replace(/index\.json$/, 'index.csv');
  return `${BASE}${path}`;
}

async function streamOfferCsv(offerKey, url, bucket) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  if (!res.body) throw new Error(`No body for ${url}`);

  let headerChecked = false;
  const parser = parse({
    from_line: 6,
    columns: true,
    relax_quotes: true,
    skip_empty_lines: true,
  });

  const rowStream = Readable.fromWeb(res.body).pipe(parser);
  for await (const row of rowStream) {
    if (!headerChecked) {
      assertColumnsForOffer(offerKey, new Set(Object.keys(row)));
      headerChecked = true;
    }
    if (row['Publication Date'] && !bucket.publicationDate) {
      bucket.publicationDate = row['Publication Date'];
    }
    applyOfferRow(offerKey, row, bucket);
  }
  if (!headerChecked) {
    throw new Error(`Empty CSV from ${url}`);
  }
}

async function buildRegion(regionCode, outDir) {
  const bucket = emptyRegion(regionCode);
  bucket.generatedAt = new Date().toISOString();

  for (const offer of OFFERS) {
    const index = await fetchJson(`${BASE}/offers/v1.0/aws/${offer.code}/current/region_index.json`);
    const entry = index.regions?.[regionCode];
    if (!entry) continue;
    const csvUrl = csvUrlFromRegionEntry(entry);
  if (index.publicationDate && !bucket.publicationDate) {
      bucket.publicationDate = index.publicationDate;
    }
    await streamOfferCsv(offer.key, csvUrl, bucket);
  }

  const finalized = finalizeRegion(bucket);
  if (Object.keys(finalized.ec2).length === 0) {
    throw new Error(`Region ${regionCode}: ec2 map empty after build`);
  }

  await mkdir(outDir, { recursive: true });
  const gzPath = join(outDir, `${regionCode}.json.gz`);
  const json = JSON.stringify(finalized);
  await pipeline(Readable.from([json]), createGzip(), createWriteStream(gzPath));

  const st = await stat(gzPath);
  return { region: regionCode, bytes: st.size, publicationDate: finalized.publicationDate };
}

async function runPool(items, limit, fn) {
  const results = [];
  let i = 0;
  const workers = Array.from({ length: limit }, async () => {
    while (i < items.length) {
      const idx = i++;
      results[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return results;
}

async function main() {
  const { region, outDir } = parseArgs(process.argv);
  const ec2Index = await fetchJson(`${BASE}/offers/v1.0/aws/AmazonEC2/current/region_index.json`);
  const regions = region ? [{ regionCode: region }] : commercialRegions(ec2Index);

  const built = await runPool(regions, 4, async (r) => buildRegion(r.regionCode, outDir));

  const index = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    regions: Object.fromEntries(built.map((b) => [b.region, { file: `${b.region}.json.gz`, bytes: b.bytes }])),
  };
  await writeFile(join(outDir, 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});