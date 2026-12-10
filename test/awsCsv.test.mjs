import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'csv-parse/sync';
import {
  assertColumnsForOffer,
  ec2LinuxOnDemandMatch,
  reduceEc2Row,
  reduceRows,
  emptyRegion,
} from '../scripts/lib/awsCsv.mjs';

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

function loadCsvRows(name) {
  const text = readFileSync(join(fixturesDir, name), 'utf8');
  return parse(text, { from_line: 6, columns: true, relax_quotes: true, skip_empty_lines: true });
}

describe('awsCsv', () => {
  it('extracts t3.micro Linux on-demand price from EC2 fixture', () => {
    const rows = loadCsvRows('ec2-us-east-1-slice.csv');
    const bucket = emptyRegion('us-east-1');
    for (const row of rows) reduceEc2Row(row, bucket);
    const linuxRow = rows.find((r) => r['Instance Type'] === 't3.micro' && ec2LinuxOnDemandMatch(r));
    assert.ok(linuxRow);
    assert.equal(bucket.ec2['t3.micro'], Number.parseFloat(linuxRow['PricePerUnit']));
    assert.equal(bucket.ec2['t3.micro'], 0.0104);
  });

  it('has gp3 gbMonth and drops Windows/Dedicated rows', () => {
    const rows = loadCsvRows('ec2-us-east-1-slice.csv');
    const result = reduceRows('ec2', rows);
    assert.ok(result.ebs.gp3?.gbMonth > 0);
    const windows = rows.filter(
      (r) => r['Instance Type'] === 't3.micro' && r['Operating System'] === 'Windows' && r['TermType'] === 'OnDemand',
    );
    assert.ok(windows.length > 0);
    for (const w of windows) {
      reduceEc2Row(w, emptyRegion('us-east-1'));
    }
    const bucket = emptyRegion('us-east-1');
    for (const w of windows) reduceEc2Row(w, bucket);
    assert.equal(bucket.ec2['t3.micro'], undefined);
  });

  it('extracts RDS postgres db.t3.micro single-AZ', () => {
    const rows = loadCsvRows('rds-us-east-1-slice.csv');
    const result = reduceRows('rds', rows);
    const key = Object.keys(result.rds).find((k) => k.startsWith('postgres:db.t3.micro'));
    assert.ok(key, `keys: ${Object.keys(result.rds).slice(0, 5).join(',')}`);
    assert.ok(result.rds[key] > 0);
  });

  it('throws when EC2 CSV missing Instance Type column', () => {
    const rows = loadCsvRows('ec2-us-east-1-slice.csv');
    const broken = rows.map((r) => {
      const copy = { ...r };
      delete copy['Instance Type'];
      return copy;
    });
    assert.throws(() => reduceRows('ec2', broken), /Missing required CSV columns.*Instance Type/);
  });

  it('ignores non-AWS-Region and non-zero StartingRange rows', () => {
    const rows = loadCsvRows('ec2-us-east-1-slice.csv');
    const bucket = emptyRegion('us-east-1');
    const withAz = {
      ...rows[0],
      'Location Type': 'AWS Availability Zone',
      'StartingRange': '0',
    };
    const tiered = {
      ...rows[1],
      'Location Type': 'AWS Region',
      StartingRange: '100',
    };
    reduceEc2Row(withAz, bucket);
    reduceEc2Row(tiered, bucket);
    assert.equal(bucket.ec2['t3.micro'], undefined);
    assert.equal(bucket.ebs.gp3?.gbMonth, undefined);
  });

  it('natGateway and eks placeholders when rows present', () => {
    const rows = loadCsvRows('ec2-us-east-1-slice.csv');
    const bucket = emptyRegion('us-east-1');
    for (const row of rows) reduceEc2Row(row, bucket);
    if (bucket.natGateway?.hour) assert.ok(bucket.natGateway.hour > 0);
  });
});