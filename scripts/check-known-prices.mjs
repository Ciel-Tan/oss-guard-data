#!/usr/bin/env node
import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';

const KNOWN = {
  'ebs.gp3.gbMonth': 0.08,
  'ebs.io2.gbMonth': 0.125,
  'ec2.t3.micro': 0.0104,
  'ec2.m5.large': 0.096,
  'nlb.hour': 0.0225,
  'lambda.gbSecond': 0.0000166667,
  's3.putPer1k': 0.005,
  'dynamodb.rcuHour': 0.00013,
  eksClusterHour: 0.1,
};

function readRegion(file) {
  const raw = gunzipSync(readFileSync(file)).toString('utf8');
  return JSON.parse(raw);
}

function getPath(obj, path) {
  switch (path) {
    case 'ebs.gp3.gbMonth':
      return obj.ebs?.gp3?.gbMonth;
    case 'ebs.io2.gbMonth':
      return obj.ebs?.io2?.gbMonth;
    case 'ec2.t3.micro':
      return obj.ec2?.['t3.micro'];
    case 'ec2.m5.large':
      return obj.ec2?.['m5.large'];
    case 'nlb.hour':
      return obj.nlb?.hour;
    case 'lambda.gbSecond':
      return obj.lambda?.gbSecond;
    case 's3.putPer1k':
      return obj.s3?.putPer1k;
    case 'dynamodb.rcuHour':
      return obj.dynamodb?.rcuHour;
    case 'eksClusterHour':
      return obj.eksClusterHour;
    default:
      return undefined;
  }
}

function main() {
  const file = process.argv[2];
  if (!file) {
    console.error('Usage: node scripts/check-known-prices.mjs <region.json.gz>');
    process.exit(1);
  }
  const region = readRegion(file);
  if (region.region !== 'us-east-1') {
    console.error(`Expected us-east-1 prices, got ${region.region}`);
    process.exit(1);
  }

  let failed = false;
  for (const [path, expected] of Object.entries(KNOWN)) {
    const actual = getPath(region, path);
    if (typeof actual !== 'number') {
      console.error(`MISSING ${path}`);
      failed = true;
      continue;
    }
    const tol = Math.abs(expected) * 0.01;
    if (Math.abs(actual - expected) > tol) {
      console.error(`DRIFT ${path}: expected ${expected}, got ${actual}`);
      failed = true;
    }
  }
  if (failed) process.exit(1);
  console.log('known prices OK');
}

main();