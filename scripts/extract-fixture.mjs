#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'test/fixtures');

async function headAndMatches(url, matchers) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const text = await res.text();
  const lines = text.split('\n');
  const meta = lines.slice(0, 5).join('\n');
  const header = lines[5];
  const picked = new Set();
  for (const re of matchers) {
    for (const line of lines) {
      if (re.test(line)) {
        picked.add(line);
        break;
      }
    }
  }
  return `${meta}\n${header}\n${[...picked].join('\n')}\n`;
}

async function main() {
  mkdirSync(outDir, { recursive: true });
  const ec2 =
    'https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/20261209231659/us-east-1/index.csv';
  writeFileSync(
    join(outDir, 'ec2-us-east-1-slice.csv'),
    await headAndMatches(ec2, [
      /CRAJUW7BTXFMT2UJ.*0\.0104 per On Demand Linux t3\.micro/,
      /EBS:VolumeUsage\.gp3/,
      /NAT Gateway.*OnDemand|"Product Family","NAT Gateway"/,
      /On Demand Windows t3\.micro/,
    ]),
  );

  const rdsIndex = await fetch('https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/current/region_index.json');
  const rdsJson = await rdsIndex.json();
  const rdsCsv =
    'https://pricing.us-east-1.amazonaws.com' +
    rdsJson.regions['us-east-1'].currentVersionUrl.replace('.json', '.csv');
  writeFileSync(
    join(outDir, 'rds-us-east-1-slice.csv'),
    await headAndMatches(rdsCsv, [
      /postgres.*db\.t3\.micro/i,
      /Database Storage.*gp2/i,
    ]),
  );
  console.log('fixtures written');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});