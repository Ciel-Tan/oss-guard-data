/**
 * Stream-friendly reducers for AWS Price List Bulk API CSV rows.
 */

const EC2_COMPUTE_REQUIRED = [
  'TermType',
  'Product Family',
  'Tenancy',
  'Operating System',
  'Pre Installed S/W',
  'CapacityStatus',
  'License Model',
  'Unit',
  'PricePerUnit',
  'Region Code',
  'Instance Type',
];

export function assertColumns(headerKeys, required, label) {
  const missing = required.filter((c) => !headerKeys.has(c));
  if (missing.length > 0) {
    throw new Error(`Missing required CSV columns for ${label}: ${missing.join(', ')}`);
  }
}

function price(row) {
  const v = Number.parseFloat(row['PricePerUnit'] ?? '');
  return Number.isFinite(v) ? v : null;
}

function normEngine(raw) {
  const e = (raw ?? '').toLowerCase();
  if (e.includes('aurora') && e.includes('postgres')) return 'aurora-postgresql';
  if (e.includes('aurora') && e.includes('mysql')) return 'aurora-mysql';
  if (e === 'postgresql' || e === 'postgres') return 'postgres';
  if (e === 'mysql') return 'mysql';
  if (e === 'mariadb') return 'mariadb';
  return null;
}

function cacheEngine(engine) {
  const e = (engine ?? '').toLowerCase();
  if (e.includes('redis')) return 'redis';
  if (e.includes('memcached')) return 'memcached';
  if (e.includes('valkey')) return 'valkey';
  return null;
}

export function emptyRegion(region) {
  return {
    schemaVersion: 1,
    region,
    generatedAt: new Date().toISOString(),
    publicationDate: '',
    ec2: {},
    ebs: {},
    rds: {},
    rdsStorage: {},
    elasticache: {},
    eksClusterHour: null,
    natGateway: null,
    alb: null,
    nlb: null,
    dynamodb: null,
    lambda: null,
    s3: null,
  };
}

export function reduceEc2Row(row, bucket) {
  const family = row['Product Family'];
  const term = row['TermType'];
  const unit = row['Unit'];
  const region = row['Region Code'];
  if (region && region !== bucket.region) return;

  if (family === 'Compute Instance') {
    if (term !== 'OnDemand' || unit !== 'Hrs') return;
    if (row['Tenancy'] !== 'Shared') return;
    if (row['Operating System'] !== 'Linux') return;
    if ((row['Pre Installed S/W'] ?? 'NA') !== 'NA') return;
    if (row['CapacityStatus'] !== 'Used') return;
    if (row['License Model'] !== 'No License required') return;
    const op = row['operation'] ?? '';
    if (op !== 'RunInstances' && !op.startsWith('RunInstances:')) return;
    if (op !== 'RunInstances') return;
    const it = row['Instance Type'];
    const p = price(row);
    if (!it || p === null) return;
    if (bucket.ec2[it] === undefined || p < bucket.ec2[it]) {
      bucket.ec2[it] = p;
    }
    return;
  }

  if (family === 'Storage' && term === 'OnDemand') {
    const vol = (row['Volume API Name'] ?? row['Volume Type'] ?? '').toLowerCase();
    if (!vol || !['gp2', 'gp3', 'io1', 'io2', 'st1', 'sc1', 'standard'].includes(vol)) return;
    const p = price(row);
    if (p === null) return;
    if (!bucket.ebs[vol]) bucket.ebs[vol] = {};
    const usage = row['usageType'] ?? '';
    if (unit === 'GB-Mo' || usage.includes('EBS:VolumeUsage')) {
      bucket.ebs[vol].gbMonth = p;
    } else if (unit === 'IOPS-Mo' || usage.includes('PIOPS')) {
      bucket.ebs[vol].iopsMonth = p;
    } else if (usage.includes('Throughput')) {
      bucket.ebs[vol].throughputMbpsMonth = p;
    }
    return;
  }

  if (family === 'NAT Gateway' && term === 'OnDemand') {
    const p = price(row);
    if (p === null) return;
    if (!bucket.natGateway) bucket.natGateway = { hour: null, gb: null };
    const desc = (row['PriceDescription'] ?? '').toLowerCase();
    if (unit === 'Hrs' || desc.includes('hour')) {
      bucket.natGateway.hour = p;
    } else if (unit === 'GB' || desc.includes(' processed')) {
      bucket.natGateway.gb = p;
    }
    return;
  }
}

export function reduceRdsRow(row, bucket) {
  if (row['TermType'] !== 'OnDemand') return;
  const region = row['Region Code'];
  if (region && region !== bucket.region) return;
  const family = row['Product Family'];
  const deployment = (row['Deployment Option'] ?? '').toLowerCase();
  const multi = deployment.includes('multi') ? 'multi' : 'single';

  if (family === 'Database Instance') {
    const engine = normEngine(row['Database Engine']);
    const cls = row['Instance Type'] ?? row['Database Instance Class'];
    const unit = row['Unit'];
    if (!engine || !cls || unit !== 'Hrs') return;
    const p = price(row);
    if (p === null) return;
    const key = `${engine}:${cls}:${multi}`;
    bucket.rds[key] = p;
    return;
  }

  if (family === 'Database Storage') {
    const st = (row['Storage Media'] ?? row['Volume Type'] ?? 'gp2').toLowerCase();
    const storageType = st.includes('gp3') ? 'gp3' : st.includes('gp2') ? 'gp2' : st.includes('io1') ? 'io1' : st.includes('io2') ? 'io2' : 'standard';
    const p = price(row);
    if (p === null || row['Unit'] !== 'GB-Mo') return;
    const key = `${storageType}:${multi}`;
    bucket.rdsStorage[key] = p;
  }
}

export function reduceElastiCacheRow(row, bucket) {
  if (row['TermType'] !== 'OnDemand' || row['Unit'] !== 'Hrs') return;
  if (row['Product Family'] !== 'Cache Instance') return;
  const region = row['Region Code'];
  if (region && region !== bucket.region) return;
  const engine = cacheEngine(row['Cache Engine'] ?? row['Product Family']);
  const node = row['Cache Node Type'] ?? row['Instance Type'];
  const p = price(row);
  if (!engine || !node || p === null) return;
  bucket.elasticache[`${engine}:${node}`] = p;
}

export function reduceEksRow(row, bucket) {
  if (row['TermType'] !== 'OnDemand' || row['Unit'] !== 'Hrs') return;
  const region = row['Region Code'];
  if (region && region !== bucket.region) return;
  const desc = (row['PriceDescription'] ?? '').toLowerCase();
  if (!desc.includes('cluster') && row['productFamily'] !== 'Compute') return;
  if (row['Product Family'] && !String(row['Product Family']).toLowerCase().includes('compute')) {
    if (!desc.includes('amazon eks')) return;
  }
  const p = price(row);
  if (p === null) return;
  if (bucket.eksClusterHour === null || p < bucket.eksClusterHour) {
    bucket.eksClusterHour = p;
  }
}

export function reduceElbRow(row, bucket) {
  if (row['TermType'] !== 'OnDemand') return;
  const region = row['Region Code'];
  if (region && region !== bucket.region) return;
  const family = row['Product Family'] ?? '';
  const p = price(row);
  if (p === null) return;
  const desc = (row['PriceDescription'] ?? '').toLowerCase();
  const unit = row['Unit'];
  if (family.includes('Load Balancer-Application') || desc.includes('application load balancer')) {
    if (!bucket.alb) bucket.alb = { hour: null, lcuHour: null };
    if (unit === 'Hrs' && desc.includes('loadbalancerusage')) bucket.alb.hour = p;
    if (unit === 'Hrs' && desc.includes('lcuusage')) bucket.alb.lcuHour = p;
    if (unit === 'Hrs' && bucket.alb.hour === null && !desc.includes('lcu')) bucket.alb.hour = p;
    return;
  }
  if (family.includes('Load Balancer-Network') || desc.includes('network load balancer')) {
    if (!bucket.nlb) bucket.nlb = { hour: null, lcuHour: null };
    if (unit === 'Hrs' && desc.includes('loadbalancerusage')) bucket.nlb.hour = p;
    if (unit === 'Hrs' && desc.includes('lcuusage')) bucket.nlb.lcuHour = p;
    if (unit === 'Hrs' && bucket.nlb.hour === null && !desc.includes('lcu')) bucket.nlb.hour = p;
  }
}

export function reduceDynamoRow(row, bucket) {
  if (row['TermType'] !== 'OnDemand') return;
  const region = row['Region Code'];
  if (region && region !== bucket.region) return;
  const group = (row['Group'] ?? '').toLowerCase();
  const p = price(row);
  if (p === null) return;
  if (!bucket.dynamodb) bucket.dynamodb = { rcuHour: null, wcuHour: null };
  if (group.includes('read') || (row['PriceDescription'] ?? '').toLowerCase().includes('read request')) {
    bucket.dynamodb.rcuHour = p;
  }
  if (group.includes('write') || (row['PriceDescription'] ?? '').toLowerCase().includes('write request')) {
    bucket.dynamodb.wcuHour = p;
  }
  if (row['Unit'] === 'ReadCapacityUnit-Hrs') bucket.dynamodb.rcuHour = p;
  if (row['Unit'] === 'WriteCapacityUnit-Hrs') bucket.dynamodb.wcuHour = p;
}

export function reduceLambdaRow(row, bucket) {
  if (row['TermType'] !== 'OnDemand') return;
  const region = row['Region Code'];
  if (region && region !== bucket.region) return;
  const p = price(row);
  if (p === null) return;
  if (!bucket.lambda) bucket.lambda = { requestPerMillion: null, gbSecond: null };
  const desc = (row['PriceDescription'] ?? '').toLowerCase();
  if (desc.includes('request') && row['Unit'] === 'Requests') {
    bucket.lambda.requestPerMillion = p * 1_000_000;
  }
  if (desc.includes('gb-second') || row['Unit'] === 'Lambda-GB-Second') {
    bucket.lambda.gbSecond = p;
  }
}

export function reduceS3Row(row, bucket) {
  if (row['TermType'] !== 'OnDemand') return;
  const region = row['Region Code'];
  if (region && region !== bucket.region) return;
  const p = price(row);
  if (p === null) return;
  if (!bucket.s3) bucket.s3 = { standardGbMonth: null, putPer1k: null, getPer1k: null };
  const desc = (row['PriceDescription'] ?? '').toLowerCase();
  if (row['Unit'] === 'GB-Mo' && desc.includes('storage')) bucket.s3.standardGbMonth = p;
  if (desc.includes('put') && row['Unit'] === 'Requests') bucket.s3.putPer1k = p * 1000;
  if (desc.includes('get') && row['Unit'] === 'Requests') bucket.s3.getPer1k = p * 1000;
}

/**
 * Test helper: apply rows from a fixture CSV for a given offer.
 * @param {'ec2'|'rds'|'elasticache'|'eks'|'elb'|'dynamodb'|'lambda'|'s3'} offer
 */
export function reduceRows(offer, rows, region = 'us-east-1') {
  assertColumnsForOffer(offer, new Set(Object.keys(rows[0] ?? {})));
  const bucket = emptyRegion(region);
  for (const row of rows) {
    applyOfferRow(offer, row, bucket);
  }
  return finalizeRegion(bucket);
}

export function assertColumnsForOffer(offer, headerKeys) {
  switch (offer) {
    case 'ec2':
      assertColumns(headerKeys, EC2_COMPUTE_REQUIRED, 'AmazonEC2');
      break;
    case 'rds':
      assertColumns(headerKeys, ['TermType', 'Product Family', 'Region Code', 'PricePerUnit', 'Unit'], 'AmazonRDS');
      break;
    default:
      assertColumns(headerKeys, ['TermType', 'Region Code', 'PricePerUnit'], offer);
  }
}

export function applyOfferRow(offer, row, bucket) {
  switch (offer) {
    case 'ec2':
      reduceEc2Row(row, bucket);
      break;
    case 'rds':
      reduceRdsRow(row, bucket);
      break;
    case 'elasticache':
      reduceElastiCacheRow(row, bucket);
      break;
    case 'eks':
      reduceEksRow(row, bucket);
      break;
    case 'elb':
      reduceElbRow(row, bucket);
      break;
    case 'dynamodb':
      reduceDynamoRow(row, bucket);
      break;
    case 'lambda':
      reduceLambdaRow(row, bucket);
      break;
    case 's3':
      reduceS3Row(row, bucket);
      break;
    default:
      break;
  }
}

export function finalizeRegion(bucket) {
  if (!bucket.publicationDate) {
    bucket.publicationDate = bucket.generatedAt;
  }
  if (bucket.natGateway && bucket.natGateway.hour === null) bucket.natGateway = null;
  if (bucket.alb && bucket.alb.hour === null) bucket.alb = null;
  if (bucket.nlb && bucket.nlb.hour === null) bucket.nlb = null;
  return bucket;
}

export function ec2LinuxOnDemandMatch(row) {
  return (
    row['TermType'] === 'OnDemand' &&
    row['Product Family'] === 'Compute Instance' &&
    row['Tenancy'] === 'Shared' &&
    row['Operating System'] === 'Linux' &&
    (row['Pre Installed S/W'] ?? 'NA') === 'NA' &&
    row['CapacityStatus'] === 'Used' &&
    row['License Model'] === 'No License required' &&
    row['Unit'] === 'Hrs' &&
    row['operation'] === 'RunInstances'
  );
}